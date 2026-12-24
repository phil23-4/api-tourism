const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const { withTransaction } = require('../utils/transaction');
const { Booking, PaymentDispute } = require('../models');
const ledgerService = require('./ledger.service');
const auditService = require('./audit.service');

const DISPUTE_EVENTS = new Set([
  'charge.dispute.created',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
  'charge.dispute.closed',
]);

const normalizedStatus = (existing, object, eventType) => {
  if (object.status === 'won' || object.status === 'lost') return object.status;
  if (existing && ['won', 'lost', 'closed'].includes(existing.status)) return existing.status;
  if (eventType === 'charge.dispute.closed') return 'closed';
  if (eventType === 'charge.dispute.funds_reinstated') return 'won';
  return 'open';
};

const auditAction = (eventType, status) => {
  if (['won', 'lost', 'closed'].includes(status)) return 'payment.dispute_resolved';
  if (eventType === 'charge.dispute.created') return 'payment.dispute_opened';
  return 'payment.dispute_updated';
};

/**
 * Apply a Stripe dispute lifecycle event to normal payment accounting.
 * A dispute is idempotent by provider dispute id; funds are debited when
 * withdrawn and reinstated when the dispute is won/reinstated.
 */
const applyStripeDisputeEvent = async ({ payment, eventType, object, requestId = null }) => {
  if (!DISPUTE_EVENTS.has(eventType) || !object || !object.id) return null;
  const amountMinor = Number(object.amount);
  if (!Number.isInteger(amountMinor) || amountMinor < 1) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Stripe dispute amount is invalid', true, '', 'DISPUTE_AMOUNT_INVALID');
  }
  const currency = String(object.currency || payment.currency).toUpperCase();
  if (currency !== payment.currency) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Stripe dispute currency does not match the payment currency',
      true,
      '',
      'PAYMENT_CURRENCY_MISMATCH'
    );
  }

  const outcome = await withTransaction(async (session) => {
    const existing = await PaymentDispute.findOne({
      provider: 'stripe',
      providerDisputeId: object.id,
    }).session(session);
    const status = normalizedStatus(existing, object, eventType);
    const now = new Date();
    const update = {
      status,
      providerStatus: object.status || (existing && existing.providerStatus) || null,
      reason: object.reason || (existing && existing.reason) || null,
    };
    if (status !== 'open' && !(existing && existing.resolvedAt)) update.resolvedAt = now;
    if (eventType === 'charge.dispute.funds_withdrawn' && !(existing && existing.fundsWithdrawnAt)) {
      update.fundsWithdrawnAt = now;
    }
    if (eventType === 'charge.dispute.funds_reinstated' && !(existing && existing.fundsReinstatedAt)) {
      update.fundsReinstatedAt = now;
    }

    const dispute = await PaymentDispute.findOneAndUpdate(
      { provider: 'stripe', providerDisputeId: object.id },
      {
        $set: update,
        $setOnInsert: {
          payment: payment._id,
          booking: payment.booking,
          currency,
          amountMinor,
        },
      },
      { upsert: true, setDefaultsOnInsert: true, session, returnDocument: 'after' }
    );

    const holds = await PaymentDispute.aggregate([
      { $match: { booking: payment.booking, status: 'open' } },
      { $group: { _id: null, total: { $sum: '$amountMinor' } } },
    ]).session(session);
    await Booking.updateOne(
      { _id: payment.booking },
      { $set: { disputeHoldMinor: holds.length ? holds[0].total : 0 } },
      { session }
    );

    const ledgerMetadata = {
      provider: 'stripe',
      providerDisputeId: dispute.providerDisputeId,
      eventType,
      providerStatus: object.status || null,
    };
    if (dispute.fundsWithdrawnAt) {
      await ledgerService.recordAdjustment(
        {
          reference: `dispute-debit:${dispute.providerDisputeId}`,
          direction: 'out',
          account: 'platform_cash',
          amountMinor: dispute.amountMinor,
          currency: dispute.currency,
          payment: payment._id,
          booking: payment.booking,
          description: `Stripe dispute funds withdrawn (${dispute.providerDisputeId})`,
          metadata: ledgerMetadata,
        },
        session
      );
    }
    if (dispute.status === 'won' || dispute.fundsReinstatedAt) {
      await ledgerService.recordAdjustment(
        {
          reference: `dispute-reinstatement:${dispute.providerDisputeId}`,
          direction: 'in',
          account: 'platform_cash',
          amountMinor: dispute.amountMinor,
          currency: dispute.currency,
          payment: payment._id,
          booking: payment.booking,
          description: `Stripe dispute funds reinstated (${dispute.providerDisputeId})`,
          metadata: ledgerMetadata,
        },
        session
      );
    }
    return dispute;
  });

  await auditService.recordAuditSafe({
    action: auditAction(eventType, outcome.status),
    resourceType: 'payment_dispute',
    resourceId: outcome._id,
    requestId,
    metadata: {
      provider: 'stripe',
      providerDisputeId: outcome.providerDisputeId,
      payment: payment._id,
      booking: payment.booking,
      amountMinor: outcome.amountMinor,
      currency: outcome.currency,
      status: outcome.status,
      providerStatus: outcome.providerStatus,
      eventType,
    },
  });
  return outcome;
};

module.exports = { applyStripeDisputeEvent };
