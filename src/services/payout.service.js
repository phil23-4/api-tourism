const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { withTransaction } = require('../utils/transaction');
const { Booking, PaymentDispute, Payout, PayoutAccount, User } = require('../models');
const softDeleteService = require('./softDelete.service');
const ledgerService = require('./ledger.service');
const providers = require('./payments');

const isAdmin = (actor) => Boolean(actor && actor.role === 'admin');

const audit = (action, payout, actor, requestId, metadata = {}) =>
  softDeleteService
    .recordAudit({
      action,
      resourceType: 'payout',
      resourceId: payout._id,
      actor: actor ? { id: actor.id, role: actor.role } : null,
      requestId,
      metadata: {
        recipient: payout.recipient,
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        provider: payout.provider,
        ...metadata,
      },
    })
    .catch((error) => logger.warn(`Unable to write ${action} audit event: ${error.message}`));

const populatePayout = (query) => query.populate([{ path: 'recipient', select: 'username email role' }]);

const getOwnedPayout = async (actor, payoutId) => {
  const payout = await populatePayout(Payout.findById(payoutId));
  if (!payout) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
  const recipientId = payout.recipient && (payout.recipient._id || payout.recipient);
  if (!isAdmin(actor) && (!recipientId || recipientId.toString() !== actor.id.toString())) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this payout', true, '', 'FORBIDDEN');
  }
  return payout;
};

const assertBalance = async (currency, amountMinor) => {
  const balance = await ledgerService.getBalance(currency);
  const reserved = await Payout.aggregate([
    { $match: { currency, status: { $in: ['pending', 'processing'] } } },
    { $group: { _id: null, total: { $sum: '$amountMinor' } } },
  ]);
  const reservedMinor = reserved.length ? reserved[0].total : 0;
  if (amountMinor + reservedMinor > balance) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payout exceeds the available ${currency} balance of ${balance - reservedMinor} minor units`,
      true,
      '',
      'PAYOUT_INSUFFICIENT_BALANCE'
    );
  }
};

const createPayout = async (actor, payload, requestId, idempotencyKey) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can create a payout', true, '', 'FORBIDDEN');
  }

  const recipient = await User.findById(payload.recipient);
  if (!recipient) throw new ApiError(httpStatus.NOT_FOUND, 'Recipient not found', true, '', 'RECIPIENT_NOT_FOUND');

  if (payload.booking) {
    const booking = await Booking.findById(payload.booking);
    if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
    const openDispute = await PaymentDispute.exists({ booking: booking._id, status: 'open' });
    if (booking.disputeHoldMinor > 0 || openDispute) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Payout is blocked while a payment dispute is open for this booking',
        true,
        '',
        'PAYOUT_BLOCKED_BY_DISPUTE'
      );
    }
  }

  await assertBalance(payload.currency, payload.amountMinor);

  let providerAccountId = payload.providerAccountId || null;
  if (payload.provider === 'stripe_connect') {
    if (!config.payments.stripe.supportedCurrencies.includes(payload.currency)) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        `Stripe Connect does not support ${payload.currency} payouts`,
        true,
        '',
        'PAYMENT_CURRENCY_UNSUPPORTED'
      );
    }
    if (!config.payments.stripe.secretKey && !config.payments.mock) {
      throw new ApiError(
        httpStatus.SERVICE_UNAVAILABLE,
        'Stripe Connect is not configured',
        true,
        '',
        'PAYMENT_PROVIDER_NOT_CONFIGURED'
      );
    }
    if (!providerAccountId) {
      const payoutAccount = await PayoutAccount.findOne({
        user: recipient._id,
        provider: 'stripe_connect',
      });
      if (!payoutAccount) {
        throw new ApiError(
          httpStatus.BAD_REQUEST,
          'providerAccountId is required for Stripe Connect payouts',
          true,
          '',
          'PAYOUT_ACCOUNT_REQUIRED'
        );
      }
      if (!payoutAccount.onboardingComplete || !payoutAccount.payoutsEnabled || payoutAccount.status !== 'active') {
        throw new ApiError(
          httpStatus.CONFLICT,
          'The recipient must complete Stripe Connect onboarding before payouts',
          true,
          '',
          'PAYOUT_ACCOUNT_NOT_READY'
        );
      }
      providerAccountId = payoutAccount.providerAccountId;
    }
  }

  const payoutId = new mongoose.Types.ObjectId();
  const payout = await Payout.create({
    _id: payoutId,
    reference: `PO-${payoutId.toHexString().slice(-12).toUpperCase()}`,
    recipient: recipient._id,
    booking: payload.booking || null,
    amountMinor: payload.amountMinor,
    currency: payload.currency,
    provider: payload.provider,
    providerAccountId,
    status: 'pending',
    referenceNote: payload.reference || null,
    notes: payload.notes || null,
    requestedBy: actor.id,
    metadata: { idempotencyKey: idempotencyKey || null },
  });

  if (payload.provider === 'stripe_connect') {
    try {
      const result = await providers.getProvider('stripe').createTransfer({
        payout,
        providerAccountId,
      });
      payout.providerTransferId = result.providerTransferId || null;
      if (result.status === 'failed') {
        payout.status = 'failed';
        payout.failureReason = 'Stripe rejected the transfer';
      } else if (result.status === 'paid') {
        payout.status = 'paid';
        payout.processedAt = new Date();
      } else {
        payout.status = 'processing';
      }
      await payout.save();
      if (payout.status === 'paid') {
        await ledgerService.recordPayout(payout, actor);
        await audit('payout.paid', payout, actor, requestId, { providerTransferId: payout.providerTransferId });
      }
    } catch (error) {
      payout.status = 'failed';
      payout.failureReason = String(error.message || 'Transfer failed').slice(0, 500);
      await payout.save();
      await audit('payout.failed', payout, actor, requestId, { reason: 'provider_error' });
      if (error instanceof ApiError) throw error;
      logger.warn(`Stripe Connect transfer failed for ${payout.reference}: ${error.message}`);
      throw new ApiError(httpStatus.BAD_GATEWAY, 'Unable to send the payout', true, '', 'PAYMENT_PROVIDER_ERROR');
    }
  }

  await audit('payout.created', payout, actor, requestId, { idempotencyKey: idempotencyKey || null });
  return getOwnedPayout(actor, payout._id);
};

const listPayouts = async (actor, filter, options) => {
  const query = { ...filter };
  if (!isAdmin(actor)) query.recipient = actor.id;
  return Payout.paginate(query, { ...options, populate: 'recipient' });
};

const getPayout = (actor, payoutId) => getOwnedPayout(actor, payoutId);

const markPayoutPaid = async (actor, payoutId, payload, requestId) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can settle a payout', true, '', 'FORBIDDEN');
  }
  const payout = await Payout.findById(payoutId);
  if (!payout) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
  if (payout.status === 'paid') return getOwnedPayout(actor, payout._id);
  if (!['pending', 'processing'].includes(payout.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payout cannot be paid from ${payout.status}`,
      true,
      '',
      'PAYOUT_INVALID_TRANSITION'
    );
  }

  payout.status = 'paid';
  payout.processedAt = new Date();
  if (payload && payload.reference) payout.referenceNote = payload.reference;
  await payout.save();
  await ledgerService.recordPayout(payout, actor);
  await audit('payout.paid', payout, actor, requestId, { settledBy: 'operator' });
  return getOwnedPayout(actor, payout._id);
};

const failPayout = async (actor, payoutId, payload, requestId) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can fail a payout', true, '', 'FORBIDDEN');
  }
  const payout = await Payout.findById(payoutId);
  if (!payout) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
  if (payout.status === 'failed') return getOwnedPayout(actor, payout._id);
  if (!['pending', 'processing'].includes(payout.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payout cannot be failed from ${payout.status}`,
      true,
      '',
      'PAYOUT_INVALID_TRANSITION'
    );
  }
  payout.status = 'failed';
  payout.failureReason = (payload && payload.reason) || 'Marked failed by an operator';
  await payout.save();
  await audit('payout.failed', payout, actor, requestId, { reason: payout.failureReason });
  return getOwnedPayout(actor, payout._id);
};

const applyTransferEvent = async (providerTransferId, status, requestId, metadata = {}) => {
  if (status === 'paid') {
    const payout = await Payout.findOne({ providerTransferId });
    if (!payout) return null;
    if (payout.status !== 'paid') {
      payout.status = 'paid';
      payout.processedAt = new Date();
      await payout.save();
      await ledgerService.recordPayout(payout, null);
      await audit('payout.paid', payout, null, requestId, { providerTransferId, ...metadata });
    }
    return payout;
  }
  if (status !== 'failed') return Payout.findOne({ providerTransferId });

  const outcome = await withTransaction(async (session) => {
    const payout = await Payout.findOne({ providerTransferId }).session(session);
    if (!payout) return null;
    const previousReversed = payout.reversedAmountMinor || 0;
    let reversedMinor;
    if (metadata.reversedMinor === undefined) {
      reversedMinor = payout.amountMinor;
    } else {
      const reported = Number(metadata.reversedMinor);
      reversedMinor = Number.isFinite(reported)
        ? Math.min(payout.amountMinor, Math.max(previousReversed, reported))
        : payout.amountMinor;
    }
    const delta = reversedMinor - previousReversed;
    const wasPaid = ['paid', 'partially_reversed'].includes(payout.status);
    if (!wasPaid && payout.status === 'failed' && delta <= 0) return { payout, delta: 0, changed: false };

    payout.reversedAmountMinor = reversedMinor;
    payout.status = reversedMinor >= payout.amountMinor ? 'failed' : 'partially_reversed';
    if (reversedMinor >= payout.amountMinor) {
      payout.failureReason = metadata.failureReason || 'Provider reported a failed transfer';
    } else {
      payout.failureReason = `Provider reversed ${reversedMinor} minor units`;
    }
    await payout.save({ session });

    if (wasPaid && delta > 0) {
      // Restore only the newly reversed portion. The cumulative reference makes
      // a replay/out-of-order event an idempotent no-op.
      await ledgerService.recordAdjustment(
        {
          reference: `payout-reversal:${payout._id}:${reversedMinor}`,
          direction: 'in',
          account: 'operator_payout',
          amountMinor: delta,
          currency: payout.currency,
          payout: payout._id,
          description: `Payout ${payout.reference} reversed (${reversedMinor} minor units cumulative)`,
          metadata: { payout: payout._id, providerTransferId, reversedMinor },
        },
        session
      );
    }
    return { payout, delta, changed: true };
  });
  if (!outcome) return null;
  if (outcome.changed) {
    await audit(outcome.payout.status === 'failed' ? 'payout.failed' : 'payout.reversed', outcome.payout, null, requestId, {
      providerTransferId,
      reversedMinor: outcome.payout.reversedAmountMinor,
      ...metadata,
    });
  }
  return outcome.payout;
};

module.exports = {
  createPayout,
  listPayouts,
  getPayout,
  markPayoutPaid,
  failPayout,
  applyTransferEvent,
};
