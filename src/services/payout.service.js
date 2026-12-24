const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { hashIdempotencyKey } = require('../utils/idempotencyKey');
const { withTransaction } = require('../utils/transaction');
const { Booking, PaymentDispute, Payout, PayoutAccount, PayoutAvailability, User } = require('../models');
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

const normalizePayoutCurrency = (currency) => {
  if (currency === 'USD') return 'USD';
  if (currency === 'ZiG') return 'ZiG';
  throw new ApiError(httpStatus.BAD_REQUEST, 'Unsupported payout currency', true, '', 'PAYMENT_CURRENCY_UNSUPPORTED');
};

const ensurePayoutCurrency = async (currency) => {
  const safeCurrency = normalizePayoutCurrency(currency);
  try {
    await PayoutAvailability.updateOne(
      { currency: safeCurrency },
      { $setOnInsert: { currency: safeCurrency } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
};

const lockPayoutCurrency = async (currency, session) => {
  const safeCurrency = normalizePayoutCurrency(currency);
  await PayoutAvailability.findOneAndUpdate(
    { currency: safeCurrency },
    { $inc: { revision: 1 } },
    { session, returnDocument: 'after' }
  );
};

const assertSettlementFundsInSession = async (payout, session) => {
  await lockPayoutCurrency(payout.currency, session);
  const availability = await ledgerService.getPayoutAvailability(payout.currency, {
    session,
    excludePayoutId: payout._id,
  });
  if (availability.availableMinor < payout.amountMinor) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payout cannot be settled: only ${Math.max(0, availability.availableMinor)} settled, unreserved ${
        payout.currency
      } minor units are available`,
      true,
      '',
      'PAYOUT_INSUFFICIENT_BALANCE'
    );
  }
  return availability;
};

const assertPayoutSettlementFunds = async (payoutId) => {
  const found = await Payout.findById(payoutId).select('currency').lean();
  if (!found) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
  await ensurePayoutCurrency(found.currency);
  return withTransaction(async (session) => {
    const payout = await Payout.findById(payoutId).session(session);
    if (!payout) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
    if (payout.status === 'paid') return payout;
    if (!['pending', 'processing'].includes(payout.status)) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Payout cannot be settled from ${payout.status}`,
        true,
        '',
        'PAYOUT_INVALID_TRANSITION'
      );
    }
    await assertSettlementFundsInSession(payout, session);
    return payout;
  });
};

const createPayout = async (actor, payload, requestId, idempotencyKey) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can create a payout', true, '', 'FORBIDDEN');
  }
  const scopedIdempotencyKey = hashIdempotencyKey(idempotencyKey);
  if (scopedIdempotencyKey) {
    const prior = await Payout.findOne({ requestedBy: actor.id, idempotencyKey: scopedIdempotencyKey });
    if (prior) return getOwnedPayout(actor, prior._id);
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

  let providerAccountId = null;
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
    const payoutAccount = await PayoutAccount.findOne({
      user: recipient._id,
      provider: 'stripe_connect',
    });
    if (!payoutAccount) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        'The recipient must have a Stripe Connect account before payouts',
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
    if (payload.providerAccountId && payload.providerAccountId !== payoutAccount.providerAccountId) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        'providerAccountId does not match the recipient connected account',
        true,
        '',
        'PAYOUT_ACCOUNT_MISMATCH'
      );
    }
    providerAccountId = payoutAccount.providerAccountId;
  }

  await ensurePayoutCurrency(payload.currency);
  const payoutId = new mongoose.Types.ObjectId();
  let payout;
  try {
    payout = await withTransaction(async (session) => {
      await lockPayoutCurrency(payload.currency, session);
      const availability = await ledgerService.getPayoutAvailability(payload.currency, { session });
      if (payload.amountMinor > availability.availableMinor) {
        throw new ApiError(
          httpStatus.CONFLICT,
          `Payout exceeds the available ${payload.currency} balance of ${Math.max(
            0,
            availability.availableMinor
          )} minor units`,
          true,
          '',
          'PAYOUT_INSUFFICIENT_BALANCE'
        );
      }
      const [created] = await Payout.create(
        [
          {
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
            idempotencyKey: scopedIdempotencyKey,
            metadata: { idempotencyKey: scopedIdempotencyKey },
          },
        ],
        { session }
      );
      return created;
    });
  } catch (error) {
    if (scopedIdempotencyKey && error.code === 11000) {
      const prior = await Payout.findOne({ requestedBy: actor.id, idempotencyKey: scopedIdempotencyKey });
      if (prior) return getOwnedPayout(actor, prior._id);
    }
    throw error;
  }

  if (payload.provider === 'stripe_connect') {
    try {
      await assertPayoutSettlementFunds(payout._id);
      const result = await providers.getProvider('stripe').createTransfer({
        payout,
        providerAccountId,
      });
      const providerTransferId = result.providerTransferId || null;
      if (result.status === 'paid') {
        const settled = await withTransaction(async (session) => {
          const updated = await Payout.findOneAndUpdate(
            { _id: payout._id, status: { $in: ['pending', 'processing'] } },
            {
              $set: {
                providerTransferId,
                status: 'paid',
                processedAt: new Date(),
              },
            },
            { session, returnDocument: 'after' }
          );
          if (!updated) return null;
          await ledgerService.recordPayout(updated, actor, session);
          return updated;
        });
        if (settled) {
          await audit('payout.paid', settled, actor, requestId, { providerTransferId });
        }
      } else if (result.status === 'failed') {
        const failed = await Payout.findOneAndUpdate(
          { _id: payout._id, status: { $in: ['pending', 'processing'] } },
          {
            $set: {
              providerTransferId,
              status: 'failed',
              failureReason: 'Stripe rejected the transfer',
            },
          },
          { returnDocument: 'after' }
        );
        if (failed) {
          await audit('payout.failed', failed, actor, requestId, { reason: 'provider_rejected', providerTransferId });
        }
      } else {
        await Payout.findOneAndUpdate(
          { _id: payout._id, status: 'pending' },
          { $set: { providerTransferId, status: 'processing' } }
        );
      }
    } catch (error) {
      const failed = await Payout.findOneAndUpdate(
        { _id: payout._id, status: { $in: ['pending', 'processing'] } },
        {
          $set: {
            status: 'failed',
            failureReason: String(error.message || 'Transfer failed').slice(0, 500),
          },
        },
        { returnDocument: 'after' }
      );
      if (failed) {
        await audit('payout.failed', failed, actor, requestId, { reason: 'provider_error' });
      }
      if (error instanceof ApiError) throw error;
      logger.warn(`Stripe Connect transfer failed for payout ${payout.reference}: ${error.message}`);
      throw new ApiError(httpStatus.BAD_GATEWAY, 'Unable to send the payout', true, '', 'PAYMENT_PROVIDER_ERROR');
    }
  }

  const current = await Payout.findById(payout._id);
  await audit('payout.created', current, actor, requestId, { idempotencyKey: scopedIdempotencyKey });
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
  const found = await Payout.findById(payoutId).select('currency').lean();
  if (!found) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
  await ensurePayoutCurrency(found.currency);
  const outcome = await withTransaction(async (session) => {
    const payout = await Payout.findById(payoutId).session(session);
    if (!payout) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
    if (payout.status === 'paid') return { payout, changed: false };
    if (!['pending', 'processing'].includes(payout.status)) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Payout cannot be paid from ${payout.status}`,
        true,
        '',
        'PAYOUT_INVALID_TRANSITION'
      );
    }
    await assertSettlementFundsInSession(payout, session);
    const set = { status: 'paid', processedAt: new Date() };
    if (payload && payload.reference) set.referenceNote = payload.reference;
    const updated = await Payout.findOneAndUpdate(
      { _id: payout._id, status: { $in: ['pending', 'processing'] } },
      { $set: set },
      { session, returnDocument: 'after' }
    );
    if (!updated) {
      const current = await Payout.findById(payout._id).session(session);
      if (current && current.status === 'paid') return { payout: current, changed: false };
      throw new ApiError(
        httpStatus.CONFLICT,
        'Payout changed while it was being settled',
        true,
        '',
        'PAYOUT_INVALID_TRANSITION'
      );
    }
    await ledgerService.recordPayout(updated, actor, session);
    return { payout: updated, changed: true };
  });
  if (outcome.changed) {
    await audit('payout.paid', outcome.payout, actor, requestId, { settledBy: 'operator' });
  }
  return getOwnedPayout(actor, payoutId);
};

const failPayout = async (actor, payoutId, payload, requestId) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can fail a payout', true, '', 'FORBIDDEN');
  }
  const payout = await Payout.findOneAndUpdate(
    { _id: payoutId, status: { $in: ['pending', 'processing'] } },
    { $set: { status: 'failed', failureReason: (payload && payload.reason) || 'Marked failed by an operator' } },
    { returnDocument: 'after' }
  );
  if (!payout) {
    const current = await Payout.findById(payoutId);
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
    if (current.status === 'failed') return getOwnedPayout(actor, current._id);
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payout cannot be failed from ${current.status}`,
      true,
      '',
      'PAYOUT_INVALID_TRANSITION'
    );
  }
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
