/* eslint-disable no-param-reassign, no-use-before-define */
const crypto = require('crypto');
const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { GiftCardOrder, Payment, Refund, WebhookEvent } = require('../models');
const paymentService = require('./payment.service');
const payoutService = require('./payout.service');
const payoutAccountService = require('./payoutAccount.service');
const auditService = require('./audit.service');
const giftCardPurchaseService = require('./giftCardPurchase.service');
const paymentDisputeService = require('./paymentDispute.service');
const { stripeProvider, paynowProvider } = require('./payments');

const STALE_PROCESSING_MS = 5 * 60 * 1000;

const payloadHash = (rawBody) => crypto.createHash('sha256').update(rawBody).digest('hex');

const eventExpiry = () => new Date(Date.now() + config.payments.webhookRetentionDays * 24 * 60 * 60 * 1000);

const processingLeaseExpiry = (now = new Date()) => new Date(now.getTime() + STALE_PROCESSING_MS);

const webhookInProgress = () =>
  new ApiError(
    httpStatus.CONFLICT,
    'Webhook event is already being processed; retry after the in-progress attempt records its outcome',
    true,
    '',
    'PAYMENT_WEBHOOK_IN_PROGRESS'
  );

const beginEvent = async ({ provider, eventId, type, rawBody }) => {
  const hash = payloadHash(rawBody);
  const storedPayload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const owner = crypto.randomUUID();
  const now = new Date();
  try {
    const event = await WebhookEvent.create({
      provider,
      eventId,
      type,
      status: 'processing',
      attempts: 1,
      payloadHash: hash,
      payload: storedPayload,
      processingOwner: owner,
      processingExpiresAt: processingLeaseExpiry(now),
      expireAt: eventExpiry(),
    });
    return { event, replay: false };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await WebhookEvent.findOne({ provider, eventId }).select('+payload');
    if (!existing) throw error;

    if (existing.payloadHash && existing.payloadHash !== hash) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Webhook event id was reused with a different payload',
        true,
        '',
        'PAYMENT_WEBHOOK_EVENT_CONFLICT'
      );
    }

    if (existing.status === 'processed' || existing.status === 'ignored') {
      return { event: existing, replay: true };
    }

    const online = existing.status === 'processing' && existing.processingExpiresAt;
    const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);
    const legacyStale = !existing.processingExpiresAt && existing.updatedAt <= staleBefore;
    if (existing.status === 'processing' && ((online && existing.processingExpiresAt > now) || (!online && !legacyStale))) {
      // The original attempt has not durably recorded its result. Do not
      // acknowledge the duplicate as complete; providers retry non-2xx.
      throw webhookInProgress();
    }

    const claim = {
      _id: existing._id,
      $or: [
        { status: 'failed' },
        { status: 'processing', processingExpiresAt: { $lte: now } },
        { status: 'processing', processingExpiresAt: null, updatedAt: { $lte: staleBefore } },
      ],
    };
    const claimed = await WebhookEvent.findOneAndUpdate(
      claim,
      {
        $set: {
          status: 'processing',
          processingOwner: owner,
          processingExpiresAt: processingLeaseExpiry(now),
          error: null,
          processedAt: null,
          payloadHash: hash,
        },
        $inc: { attempts: 1 },
      },
      { returnDocument: 'after' }
    ).select('+payload');
    if (!claimed) throw webhookInProgress();
    if (!claimed.payload) claimed.payload = storedPayload;
    return { event: claimed, replay: false };
  }
};

const reclaimStaleWebhookEvents = async ({ now = new Date(), limit = 100 } = {}) => {
  const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS);
  const due = await WebhookEvent.find({
    status: 'processing',
    $or: [{ processingExpiresAt: { $lte: now } }, { processingExpiresAt: null, updatedAt: { $lte: staleBefore } }],
  })
    .sort({ processingExpiresAt: 1, _id: 1 })
    .limit(limit)
    .select('_id');
  const ids = due.map((event) => event._id);
  if (!ids.length) return { reclaimed: 0 };
  const result = await WebhookEvent.updateMany(
    { _id: { $in: ids }, status: 'processing' },
    {
      $set: {
        status: 'failed',
        error: 'Webhook processing lease expired before an outcome was recorded',
        processedAt: now,
        processingOwner: null,
        processingExpiresAt: null,
      },
    }
  );
  return { reclaimed: result.modifiedCount || 0 };
};

const markReplayFailure = async (event, actor, requestId, error) => {
  const message = String((error && error.message) || error || 'Replay failed').slice(0, 500);
  const filter = { _id: event._id, status: 'processing' };
  if (event.processingOwner) filter.processingOwner = event.processingOwner;
  const updated = await WebhookEvent.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'failed',
        error: message,
        processedAt: new Date(),
        processingOwner: null,
        processingExpiresAt: null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) throw new Error('Webhook replay lease was lost before the failure could be recorded');
  await auditService.recordAuditSafe({
    action: 'webhook.replay_failed',
    resourceType: 'webhook_event',
    resourceId: event._id,
    actor,
    requestId,
    metadata: { provider: event.provider, eventId: event.eventId, error: message },
  });
};

const replayEvent = async ({ webhookEventId, actor, requestId = null, reason = null }) => {
  const now = new Date();
  const current = await WebhookEvent.findById(webhookEventId).select('status payload').lean();
  if (!current) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Webhook event not found', true, '', 'WEBHOOK_EVENT_NOT_FOUND');
  }
  if (current.status !== 'failed') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only failed webhook events can be replayed',
      true,
      '',
      'WEBHOOK_EVENT_NOT_REPLAYABLE'
    );
  }
  if (!current.payload) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Webhook payload is no longer available',
      true,
      '',
      'WEBHOOK_PAYLOAD_UNAVAILABLE'
    );
  }
  const event = await WebhookEvent.findOneAndUpdate(
    { _id: webhookEventId, status: 'failed' },
    {
      $set: {
        status: 'processing',
        processingOwner: crypto.randomUUID(),
        processingExpiresAt: processingLeaseExpiry(now),
        error: null,
        processedAt: null,
        lastReplayedAt: now,
        lastReplayedBy: actor ? actor._id || actor.id : null,
      },
      $inc: { attempts: 1, replayCount: 1 },
    },
    { returnDocument: 'after' }
  ).select('+payload');
  if (!event) {
    throw new ApiError(httpStatus.CONFLICT, 'Webhook event changed concurrently', true, '', 'WEBHOOK_EVENT_NOT_REPLAYABLE');
  }
  if (event.payloadHash && payloadHash(event.payload) !== event.payloadHash) {
    const error = new Error('Stored webhook payload failed integrity validation');
    await markReplayFailure(event, actor, requestId, error);
    throw new ApiError(httpStatus.CONFLICT, error.message, true, '', 'WEBHOOK_PAYLOAD_INTEGRITY_FAILED');
  }

  try {
    let status;
    let paymentId = null;
    let giftCardOrderId = null;
    if (event.provider === 'stripe') {
      const parsed = JSON.parse(event.payload);
      const result = await processStripeEvent(parsed, requestId);
      status = result.ignored ? 'ignored' : 'processed';
      paymentId = result.paymentId || null;
      giftCardOrderId = result.giftCardOrderId || null;
    } else if (event.provider === 'paynow') {
      const parsed = paynowProvider.parseWebhook(Buffer.from(event.payload, 'utf8'), { verify: false });
      const result = await processPaynowEvent(parsed, requestId);
      status = result.ignored ? 'ignored' : 'processed';
      paymentId = result.paymentId || null;
      giftCardOrderId = result.giftCardOrderId || null;
    } else {
      throw new Error(`Unsupported webhook provider: ${event.provider}`);
    }
    await finishEvent(event, status, { paymentId, giftCardOrderId });
    await auditService.recordAuditSafe({
      action: 'webhook.replayed',
      resourceType: 'webhook_event',
      resourceId: event._id,
      actor,
      requestId,
      reason,
      metadata: { provider: event.provider, eventId: event.eventId, status, replayCount: event.replayCount },
    });
    return event;
  } catch (error) {
    await markReplayFailure(event, actor, requestId, error);
    throw error;
  }
};

const finishEvent = async (event, status, { paymentId = null, giftCardOrderId = null, error = null } = {}) => {
  const filter = { _id: event._id, status: 'processing' };
  if (event.processingOwner) filter.processingOwner = event.processingOwner;
  const updated = await WebhookEvent.findOneAndUpdate(
    filter,
    {
      $set: {
        status,
        payment: paymentId,
        giftCardOrder: giftCardOrderId,
        error: error ? String(error).slice(0, 500) : null,
        processedAt: new Date(),
        processingOwner: null,
        processingExpiresAt: null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Webhook processing lease was lost before an outcome was recorded',
      true,
      '',
      'WEBHOOK_PROCESSING_LEASE_LOST'
    );
  }
  Object.assign(event, updated.toObject());
  return event;
};

const findStripePayment = async (object) => {
  const clauses = [];
  if (object && object.metadata && object.metadata.paymentId) {
    if (mongoose.Types.ObjectId.isValid(object.metadata.paymentId)) {
      clauses.push({ _id: object.metadata.paymentId });
    }
  }
  if (object && object.id) clauses.push({ provider: 'stripe', providerPaymentId: object.id });
  if (object && object.id) clauses.push({ provider: 'stripe', providerChargeId: object.id });
  if (object && object.payment_intent) {
    clauses.push({ provider: 'stripe', providerPaymentId: object.payment_intent });
  }
  if (object && object.charge) clauses.push({ provider: 'stripe', providerChargeId: object.charge });
  if (!clauses.length) return null;
  return Payment.findOne({ $or: clauses });
};

const findStripeGiftCardOrder = async (object) => {
  const clauses = [];
  if (object && object.metadata && object.metadata.giftCardOrderId) {
    if (mongoose.Types.ObjectId.isValid(object.metadata.giftCardOrderId)) {
      clauses.push({ _id: object.metadata.giftCardOrderId });
    }
  }
  if (object && object.id) clauses.push({ providerPaymentId: object.id }, { providerChargeId: object.id });
  if (object && object.payment_intent) clauses.push({ providerPaymentId: object.payment_intent });
  if (object && object.charge) clauses.push({ providerChargeId: object.charge });
  if (!clauses.length) return null;
  return GiftCardOrder.findOne({ provider: 'stripe', $or: clauses });
};

const processStripeEvent = async (event, requestId) => {
  const object = (event.data && event.data.object) || {};
  const payment = await findStripePayment(object);
  const giftCardOrder = payment ? null : await findStripeGiftCardOrder(object);
  const actor = null;

  switch (event.type) {
    case 'payment_intent.succeeded': {
      if (!payment && giftCardOrder) {
        const updatedOrder = await giftCardPurchaseService.markOrderPaidFromProvider({
          order: giftCardOrder,
          details: {
            amountMinor: object.amount,
            amountReceivedMinor: object.amount_received,
            currency: object.currency,
            providerChargeId: typeof object.latest_charge === 'string' ? object.latest_charge : null,
            providerPaymentId: object.id,
            providerStatus: object.status || 'succeeded',
          },
          actor: null,
          requestId,
        });
        return { giftCardOrderId: updatedOrder && updatedOrder._id };
      }
      if (!payment) return { ignored: true };
      const updated = await paymentService._services.markPaymentSucceeded(
        payment,
        {
          amountMinor: object.amount,
          amountReceivedMinor: object.amount_received,
          currency: object.currency,
          providerChargeId: typeof object.latest_charge === 'string' ? object.latest_charge : null,
          providerPaymentId: object.id,
          providerStatus: object.status || 'succeeded',
        },
        actor,
        requestId
      );
      return { paymentId: updated && updated._id };
    }
    case 'payment_intent.payment_failed': {
      if (!payment && giftCardOrder) {
        const failedOrder = await giftCardPurchaseService.markOrderFailed({
          order: giftCardOrder,
          failureCode: object.last_payment_error && object.last_payment_error.code,
          failureMessage: object.last_payment_error && object.last_payment_error.message,
        });
        return { giftCardOrderId: failedOrder && failedOrder._id };
      }
      if (!payment) return { ignored: true };
      const updated = await paymentService._services.markPaymentFailed(
        payment,
        {
          providerStatus: object.status || 'failed',
          failureCode: object.last_payment_error && object.last_payment_error.code,
          failureMessage: object.last_payment_error && object.last_payment_error.message,
        },
        actor,
        requestId
      );
      return { paymentId: updated && updated._id };
    }
    case 'payment_intent.amount_capturable_updated': {
      if (!payment) return { ignored: true };
      if (['requires_payment', 'requires_action', 'processing', 'requires_capture'].includes(payment.status)) {
        payment.status = 'requires_capture';
        payment.providerStatus = object.status || 'requires_capture';
        payment.lastSyncedAt = new Date();
        await payment.save();
      }
      return { paymentId: payment._id };
    }
    case 'payment_intent.canceled': {
      if (!payment && giftCardOrder) {
        const cancelledOrder = await giftCardPurchaseService.markOrderFailed({ order: giftCardOrder, cancelled: true });
        return { giftCardOrderId: cancelledOrder && cancelledOrder._id };
      }
      if (!payment) return { ignored: true };
      const updated = await paymentService._services.markPaymentCancelled(
        payment,
        { providerStatus: object.status || 'canceled' },
        actor,
        requestId
      );
      return { paymentId: updated && updated._id };
    }
    case 'charge.dispute.created':
    case 'charge.dispute.funds_withdrawn':
    case 'charge.dispute.funds_reinstated':
    case 'charge.dispute.closed': {
      if (payment) {
        const dispute = await paymentDisputeService.applyStripeDisputeEvent({
          payment,
          eventType: event.type,
          object,
          requestId,
        });
        return { paymentId: payment._id, disputeId: dispute && dispute._id };
      }
      if (!giftCardOrder) return { ignored: true };
      if (!['charge.dispute.created', 'charge.dispute.funds_withdrawn'].includes(event.type)) {
        return { ignored: true };
      }
      const updatedOrder = await giftCardPurchaseService.recordProviderReversal({
        order: giftCardOrder,
        kind: 'chargeback',
        providerReversalId: object.id,
        amountMinor: object.amount,
        currency: object.currency,
        actor: null,
        requestId,
      });
      return { giftCardOrderId: updatedOrder.order && updatedOrder.order._id };
    }
    case 'charge.refunded': {
      if (!payment && giftCardOrder) {
        const refunds = (object.refunds && object.refunds.data) || [];
        const succeeded = refunds.filter((refund) => refund && refund.id && refund.status === 'succeeded');
        if (refunds.length) {
          await succeeded.reduce(async (previous, refund) => {
            await previous;
            await giftCardPurchaseService.recordProviderReversal({
              order: giftCardOrder,
              kind: 'refund',
              providerReversalId: refund.id,
              amountMinor: refund.amount,
              currency: refund.currency || object.currency,
              actor: null,
              requestId,
            });
          }, Promise.resolve());
          if (succeeded.length) return { giftCardOrderId: giftCardOrder._id };
          return { ignored: true };
        }
        const alreadyReversed = giftCardOrder.reversedMinor || 0;
        const delta = (object.amount_refunded || 0) - alreadyReversed;
        if (delta > 0) {
          await giftCardPurchaseService.recordProviderReversal({
            order: giftCardOrder,
            kind: 'refund',
            providerReversalId: `charge_refund:${object.id}:${object.amount_refunded}`,
            amountMinor: delta,
            currency: object.currency,
            actor: null,
            requestId,
          });
          return { giftCardOrderId: giftCardOrder._id };
        }
        return { ignored: true };
      }
      if (!payment) return { ignored: true };
      const providerRefunds = (object.refunds && object.refunds.data) || [];
      let latestRefund = null;
      await providerRefunds
        .filter((item) => item && item.id && item.status === 'succeeded')
        .reduce(
          (promise, item) =>
            promise.then(async () => {
              latestRefund = await paymentService.recordExternalRefund(
                payment,
                {
                  amountMinor: item.amount,
                  providerRefundId: item.id,
                  providerStatus: item.status,
                  reason: 'Refund reported by Stripe',
                },
                requestId
              );
            }),
          Promise.resolve()
        );
      return { paymentId: payment._id, refundId: latestRefund && latestRefund._id };
    }
    case 'charge.refund.updated':
    case 'refund.updated': {
      if (!object.id) return { ignored: true };
      const localRefund = await Refund.findOne({ provider: 'stripe', providerRefundId: object.id });
      if (!localRefund) {
        if (object.status === 'succeeded' && !payment && giftCardOrder) {
          await giftCardPurchaseService.recordProviderReversal({
            order: giftCardOrder,
            kind: 'refund',
            providerReversalId: object.id,
            amountMinor: object.amount,
            currency: object.currency,
            actor: null,
            requestId,
          });
          return { giftCardOrderId: giftCardOrder._id };
        }
        if (object.status === 'succeeded' && payment) {
          const refund = await paymentService.recordExternalRefund(
            payment,
            {
              amountMinor: object.amount,
              providerRefundId: object.id,
              providerStatus: object.status,
              reason: 'Refund reported by Stripe',
            },
            requestId
          );
          return { paymentId: payment._id, refundId: refund && refund._id };
        }
        return { ignored: true };
      }
      if (object.status === 'succeeded') {
        await paymentService.completeRefund(
          localRefund,
          { providerRefundId: object.id, providerStatus: object.status },
          null,
          requestId,
          { providerVerified: true }
        );
      } else if (object.status === 'failed' || object.status === 'canceled') {
        await paymentService.failRefund(
          localRefund,
          { providerStatus: object.status, failureMessage: 'Stripe reported a failed refund' },
          null,
          requestId
        );
      }
      return { paymentId: localRefund.payment, refundId: localRefund._id };
    }
    case 'transfer.paid':
    case 'transfer.failed':
    case 'transfer.reversed': {
      const status = event.type === 'transfer.paid' ? 'paid' : 'failed';
      const reversedMinor = Number(object.amount_reversed);
      const payout = await payoutService.applyTransferEvent(object.id, status, requestId, {
        failureReason: event.type === 'transfer.reversed' ? 'Transfer reversed' : undefined,
        ...(event.type === 'transfer.reversed' && Number.isFinite(reversedMinor) ? { reversedMinor } : {}),
      });
      return { payoutId: payout && payout._id, ignored: !payout };
    }
    case 'account.updated': {
      const account = await payoutAccountService.applyAccountUpdate(object, requestId);
      return { payoutAccountId: account && account._id, ignored: !account };
    }
    default:
      return { ignored: true };
  }
};

const handleStripeWebhook = async ({ rawBody, signature, requestId }) => {
  if (!signature) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Missing Stripe-Signature header',
      true,
      '',
      'PAYMENT_WEBHOOK_INVALID_SIGNATURE'
    );
  }

  const event = stripeProvider.constructEvent(rawBody, signature);
  const eventId = event.id || payloadHash(rawBody);
  const { event: stored, replay } = await beginEvent({
    provider: 'stripe',
    eventId,
    type: event.type || 'unknown',
    rawBody,
  });
  if (replay) return { replay: true, event: stored };

  try {
    const result = await processStripeEvent(event, requestId);
    const status = result.ignored ? 'ignored' : 'processed';
    await finishEvent(stored, status, {
      paymentId: result.paymentId || null,
      giftCardOrderId: result.giftCardOrderId || null,
    });
    return { replay: false, event: stored, result };
  } catch (error) {
    await finishEvent(stored, 'failed', { error: error.message });
    logger.warn(`Stripe webhook ${event.id} failed: ${error.message}`);
    throw error;
  }
};

const processPaynowEvent = async (parsed, requestId) => {
  const clauses = [{ providerReference: parsed.reference }];
  if (parsed.providerPaymentId) clauses.push({ providerPaymentId: parsed.providerPaymentId });
  const payment = await Payment.findOne({ provider: 'paynow', $or: clauses });
  const giftCardOrder = payment ? null : await GiftCardOrder.findOne({ provider: 'paynow', $or: clauses });
  if (!payment && !giftCardOrder) return { ignored: true, reason: 'unknown_reference' };

  if (giftCardOrder) {
    if (typeof parsed.amountMinor === 'number' && parsed.amountMinor !== giftCardOrder.amountMinor) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Paynow amount does not match the gift-card order amount',
        true,
        '',
        'GIFT_CARD_ORDER_AMOUNT_MISMATCH'
      );
    }
    const orderDetails = {
      amountMinor: parsed.amountMinor,
      amountReceivedMinor: parsed.amountMinor,
      currency: giftCardOrder.currency,
      providerPaymentId: parsed.providerPaymentId || giftCardOrder.providerPaymentId,
      providerStatus: parsed.data && parsed.data.status,
    };
    if (parsed.status === 'succeeded') {
      const updatedOrder = await giftCardPurchaseService.markOrderPaidFromProvider({
        order: giftCardOrder,
        details: orderDetails,
        actor: null,
        requestId,
      });
      return { giftCardOrderId: updatedOrder && updatedOrder._id };
    }
    if (parsed.status === 'refunded') {
      const reversed = await giftCardPurchaseService.recordProviderReversal({
        order: giftCardOrder,
        kind: 'refund',
        providerReversalId: `paynow:refund:${giftCardOrder.providerReference}:${parsed.amountMinor}`,
        amountMinor: parsed.amountMinor,
        currency: giftCardOrder.currency,
        actor: null,
        requestId,
      });
      return { giftCardOrderId: reversed.order && reversed.order._id };
    }
    if (parsed.status === 'cancelled') {
      const cancelledOrder = await giftCardPurchaseService.markOrderFailed({ order: giftCardOrder, cancelled: true });
      return { giftCardOrderId: cancelledOrder && cancelledOrder._id };
    }
    if (parsed.status === 'failed') {
      const failedOrder = await giftCardPurchaseService.markOrderFailed({
        order: giftCardOrder,
        failureCode: 'PAYMENT_FAILED',
        failureMessage: parsed.data && parsed.data.status,
      });
      return { giftCardOrderId: failedOrder && failedOrder._id };
    }
    giftCardOrder.providerStatus = parsed.data && parsed.data.status;
    giftCardOrder.providerPaymentId = parsed.providerPaymentId || giftCardOrder.providerPaymentId;
    await giftCardOrder.save();
    return { giftCardOrderId: giftCardOrder._id };
  }

  if (typeof parsed.amountMinor === 'number' && parsed.amountMinor !== payment.amountMinor) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Paynow amount does not match the payment amount',
      true,
      '',
      'PAYMENT_AMOUNT_MISMATCH'
    );
  }
  if (parsed.reference && payment.providerReference && parsed.reference !== payment.providerReference) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Paynow reference does not match the payment reference',
      true,
      '',
      'PAYMENT_REFERENCE_MISMATCH'
    );
  }

  const details = {
    amountMinor: parsed.amountMinor,
    amountReceivedMinor: parsed.amountMinor,
    currency: payment.currency,
    providerPaymentId: parsed.providerPaymentId || payment.providerPaymentId,
    providerStatus: parsed.data && parsed.data.status,
  };

  if (parsed.status === 'succeeded') {
    const updated = await paymentService._services.markPaymentSucceeded(payment, details, null, requestId);
    return { paymentId: updated && updated._id };
  }
  if (parsed.status === 'cancelled') {
    const updated = await paymentService._services.markPaymentCancelled(payment, details, null, requestId);
    return { paymentId: updated && updated._id };
  }
  if (parsed.status === 'failed') {
    const updated = await paymentService._services.markPaymentFailed(payment, details, null, requestId);
    return { paymentId: updated && updated._id };
  }
  if (parsed.status === 'refunded') {
    const refund = await paymentService.recordExternalRefund(
      payment,
      {
        amountMinor: parsed.amountMinor,
        providerRefundId: `paynow:${parsed.data.paynowreference || parsed.reference}`,
        providerStatus: 'refunded',
        reason: 'Refund reported by Paynow',
      },
      requestId
    );
    return { paymentId: payment._id, refundId: refund && refund._id };
  }

  if (!['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) {
    payment.status = 'processing';
    payment.providerStatus = parsed.data && parsed.data.status;
    payment.providerPaymentId = parsed.providerPaymentId || payment.providerPaymentId;
    payment.lastSyncedAt = new Date();
    await payment.save();
  }
  return { paymentId: payment._id };
};

const handlePaynowWebhook = async ({ rawBody, requestId }) => {
  const parsed = paynowProvider.parseWebhook(rawBody);
  const { event: stored, replay } = await beginEvent({
    provider: 'paynow',
    eventId: parsed.eventId,
    type: parsed.type,
    rawBody,
  });
  if (replay) return { replay: true, event: stored };

  try {
    const result = await processPaynowEvent(parsed, requestId);
    const status = result.ignored ? 'ignored' : 'processed';
    await finishEvent(stored, status, {
      paymentId: result.paymentId || null,
      giftCardOrderId: result.giftCardOrderId || null,
    });
    return { replay: false, event: stored, result };
  } catch (error) {
    await finishEvent(stored, 'failed', { error: error.message });
    logger.warn(`Paynow webhook ${parsed.eventId} failed: ${error.message}`);
    throw error;
  }
};

module.exports = {
  handleStripeWebhook,
  handlePaynowWebhook,
  processStripeEvent,
  processPaynowEvent,
  replayEvent,
  reclaimStaleWebhookEvents,
  _internal: { beginEvent, finishEvent, payloadHash },
};
