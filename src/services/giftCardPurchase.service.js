/* eslint-disable no-await-in-loop, no-continue, no-param-reassign, no-restricted-syntax, no-use-before-define */
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const {
  GiftCard,
  GiftCardOrder,
  GiftCardOrderException,
  GiftCardOrderReversal,
  GiftCardTransaction,
  Notification,
} = require('../models');
const ApiError = require('../utils/ApiError');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const { createOpaqueToken, hashOpaqueToken } = require('../utils/opaqueToken');
const { hashCanonical } = require('../utils/canonical');
const { withTransaction } = require('../utils/transaction');
const auditService = require('./audit.service');
const giftCardService = require('./giftCard.service');
const ledgerService = require('./ledger.service');
const financialIntegrityService = require('./financialIntegrity.service');
const notificationService = require('./notification.service');
const logger = require('../config/logger');
const providers = require('./payments');

const RECEIPT_TOKEN_DAYS = 30;
const GIFT_CARD_VALIDITY_DAYS = 365;
const GIFT_CARD_PRODUCTS = Object.freeze([
  { id: 'usd-25', amountMinor: 2500, currency: 'USD', label: 'USD 25' },
  { id: 'usd-50', amountMinor: 5000, currency: 'USD', label: 'USD 50' },
  { id: 'usd-100', amountMinor: 10000, currency: 'USD', label: 'USD 100' },
  { id: 'usd-250', amountMinor: 25000, currency: 'USD', label: 'USD 250' },
  { id: 'zig-250', amountMinor: 25000, currency: 'ZiG', label: 'ZiG 250' },
  { id: 'zig-500', amountMinor: 50000, currency: 'ZiG', label: 'ZiG 500' },
  { id: 'zig-1000', amountMinor: 100000, currency: 'ZiG', label: 'ZiG 1,000' },
  { id: 'zig-2500', amountMinor: 250000, currency: 'ZiG', label: 'ZiG 2,500' },
]);

const invalidOrder = (message, code = 'GIFT_CARD_ORDER_INVALID') =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', code);

const productFor = (productId) => {
  const product = GIFT_CARD_PRODUCTS.find((entry) => entry.id === productId);
  if (!product) throw invalidOrder('Unknown gift-card product', 'GIFT_CARD_PRODUCT_NOT_FOUND');
  return product;
};

const availableProviders = (currency) =>
  providers.PROVIDERS.filter(
    (provider) => providers.isConfigured(provider) && providers.supportsCurrency(provider, currency)
  );

const listProducts = () =>
  GIFT_CARD_PRODUCTS.map((product) => ({
    ...product,
    providers: availableProviders(product.currency),
  })).filter((product) => product.providers.length);

const checkoutView = (order, extra = {}) => ({
  clientSecret: extra.clientSecret || null,
  redirectUrl: extra.redirectUrl || order.checkoutRedirectUrl || null,
  pollUrl: extra.pollUrl || order.checkoutPollUrl || null,
  instructions: extra.instructions || order.checkoutInstructions || null,
  authorizationCode: extra.authorizationCode || order.authorizationCode || null,
  authorizationExpires: extra.authorizationExpires || order.authorizationExpires || null,
});

const giftCardView = (card) => ({
  code: card.code,
  status: card.status,
  currency: card.currency,
  balanceMinor: card.status === 'active' ? card.balanceMinor : 0,
  expiresAt: card.expiresAt,
});

const orderView = (order, { giftCard = null } = {}) => ({
  id: String(order._id),
  reference: order.reference,
  status: order.status,
  amountMinor: order.amountMinor,
  currency: order.currency,
  provider: order.provider,
  method: order.method,
  purchaserName: order.purchaserName,
  recipientName: order.recipientName || order.purchaserName,
  createdAt: order.createdAt,
  paidAt: order.paidAt,
  fulfilledAt: order.fulfilledAt,
  reversedMinor: order.reversedMinor || 0,
  shortfallMinor: order.shortfallMinor || 0,
  reversedAt: order.reversedAt || null,
  ...(order.status === 'failed' || order.status === 'cancelled' ? { failureCode: order.failureCode || null } : {}),
  ...(giftCard ? { giftCard: giftCardView(giftCard) } : {}),
});

const providerPaymentObject = (order) => ({
  _id: order._id,
  reference: order.reference,
  provider: order.provider,
  method: order.method,
  amountMinor: order.amountMinor,
  currency: order.currency,
  metadata: { giftCardOrderId: String(order._id) },
  captureMethod: 'automatic',
});

const auditOrder = (order, action, actor, requestId, metadata = {}) =>
  auditService.recordAuditSafe({
    action,
    resourceType: 'gift_card_order',
    resourceId: order._id,
    actor,
    requestId,
    metadata: { reference: order.reference, provider: order.provider, currency: order.currency, ...metadata },
  });

const providerLookup = (order) => ({
  ...providerPaymentObject(order),
  providerPaymentId: order.providerPaymentId,
  pollUrl: order.checkoutPollUrl,
  providerReference: order.providerReference,
});

const replayOrder = async (existing, receiptToken) => {
  let refreshed = existing;
  let providerResult = null;
  if (existing.status !== 'fulfilled' && existing.providerPaymentId) {
    try {
      providerResult = await providers.getProvider(existing.provider).retrievePayment(providerLookup(existing));
      if (providerResult.status === 'succeeded') {
        refreshed = await markOrderPaidFromProvider({
          order: existing,
          details: {
            amountMinor: providerResult.amountMinor || existing.amountMinor,
            currency: providerResult.currency || existing.currency,
            providerPaymentId: providerResult.providerPaymentId || existing.providerPaymentId,
            providerChargeId: providerResult.providerChargeId || existing.providerChargeId,
            providerStatus: providerResult.providerStatus || 'succeeded',
          },
          actor: null,
        });
      } else if (providerResult.status === 'failed') {
        refreshed = await markOrderFailed({
          order: existing,
          failureCode: providerResult.failureCode || 'PAYMENT_FAILED',
          failureMessage: providerResult.failureMessage,
        });
      } else if (providerResult.status === 'cancelled') {
        refreshed = await markOrderFailed({ order: existing, cancelled: true });
      } else {
        refreshed.providerStatus = providerResult.providerStatus || refreshed.providerStatus;
        await refreshed.save();
      }
    } catch (error) {
      logger.warn(`Unable to refresh replayed gift-card order ${existing.reference}: ${error.message}`);
    }
  }
  const giftCard = refreshed.giftCard ? await GiftCard.findById(refreshed.giftCard) : null;
  return {
    replayed: true,
    order: orderView(refreshed, { giftCard }),
    checkout: checkoutView(refreshed, providerResult || {}),
    receiptToken,
    receiptTokenExpiresAt: refreshed.receiptTokenExpiresAt,
  };
};

const createOrder = async ({ payload, idempotencyKey = null, requestId = null }) => {
  const product = productFor(payload.productId);
  const { provider } = payload;
  const method = payload.method || providers.defaultMethod(provider);
  if (!providers.isConfigured(provider)) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      `${provider} is not configured`,
      true,
      '',
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    );
  }
  if (!providers.supportsCurrency(provider, product.currency)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `${provider} does not support ${product.currency} payments`,
      true,
      '',
      'PAYMENT_CURRENCY_UNSUPPORTED'
    );
  }
  if (!providers.isValidMethod(provider, method)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `The ${method} payment method is not supported by ${provider}`,
      true,
      '',
      'PAYMENT_METHOD_UNSUPPORTED'
    );
  }
  if (providers.isMobileMoneyMethod(provider, method) && !payload.phone) {
    throw invalidOrder('A phone number is required for mobile money payments', 'PAYMENT_PHONE_REQUIRED');
  }
  if (idempotencyKey !== null && !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Idempotency-Key must be 8-128 characters',
      true,
      '',
      'IDEMPOTENCY_KEY_INVALID'
    );
  }
  const purchaserEmail = payload.purchaserEmail.trim().toLowerCase();
  const requestHash = idempotencyKey
    ? hashCanonical({
        productId: product.id,
        provider,
        method,
        phone: payload.phone || null,
        purchaserName: payload.purchaserName.trim(),
        purchaserEmail,
        recipientName: payload.recipientName || null,
        recipientEmail: payload.recipientEmail || payload.purchaserEmail,
      })
    : null;
  if (idempotencyKey) {
    const existing = await GiftCardOrder.findOne({ purchaserEmail, idempotencyKey });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Idempotency-Key was already used with different order details',
          true,
          '',
          'GIFT_CARD_ORDER_IDEMPOTENCY_CONFLICT'
        );
      }
      const replacementToken = createOpaqueToken();
      existing.receiptTokenHash = hashOpaqueToken(replacementToken);
      existing.receiptTokenExpiresAt = new Date(Date.now() + RECEIPT_TOKEN_DAYS * 24 * 60 * 60 * 1000);
      await existing.save();
      return replayOrder(existing, replacementToken);
    }
  }

  const now = new Date();
  const orderId = new mongoose.Types.ObjectId();
  const receiptToken = createOpaqueToken();
  let order;
  try {
    order = await GiftCardOrder.create({
      _id: orderId,
      reference: `GCO-${orderId.toHexString().slice(-12).toUpperCase()}`,
      amountMinor: product.amountMinor,
      currency: product.currency,
      provider,
      method,
      purchaserName: payload.purchaserName,
      purchaserEmail,
      recipientName: payload.recipientName || null,
      recipientEmail: (payload.recipientEmail || payload.purchaserEmail).toLowerCase(),
      status: 'pending_payment',
      providerReference: `GCO-${orderId.toHexString().slice(-12).toUpperCase()}`,
      receiptTokenHash: hashOpaqueToken(receiptToken),
      receiptTokenExpiresAt: new Date(now.getTime() + RECEIPT_TOKEN_DAYS * 24 * 60 * 60 * 1000),
      idempotencyKey,
      requestHash,
      metadata: { productId: product.id },
    });
  } catch (error) {
    if (error.code === 11000)
      throw new ApiError(
        httpStatus.CONFLICT,
        'Could not create a unique gift-card order',
        true,
        '',
        'GIFT_CARD_ORDER_CONFLICT'
      );
    throw error;
  }

  let result;
  try {
    result = await providers.getProvider(provider).createPayment({
      payment: providerPaymentObject(order),
      user: { username: order.purchaserName, email: order.purchaserEmail },
      method,
      phone: payload.phone,
      returnUrl: null,
    });
  } catch (error) {
    order.status = 'failed';
    order.failedAt = new Date();
    order.failureCode = error.errorCode || 'PAYMENT_PROVIDER_ERROR';
    order.failureMessage = String(error.message || 'Unable to start payment').slice(0, 500);
    await order.save();
    await auditOrder(order, 'gift_card.order_failed', null, requestId, { reason: 'provider_error' });
    if (error instanceof ApiError) throw error;
    throw new ApiError(httpStatus.BAD_GATEWAY, 'Unable to start the payment', true, '', 'PAYMENT_PROVIDER_ERROR');
  }

  order.providerPaymentId = result.providerPaymentId || null;
  order.providerChargeId = result.providerChargeId || null;
  order.providerReference = result.providerReference || order.providerReference;
  order.providerStatus = result.providerStatus || null;
  order.checkoutRedirectUrl = result.redirectUrl || null;
  order.checkoutPollUrl = result.pollUrl || null;
  order.checkoutInstructions = result.instructions || null;
  order.authorizationCode = result.authorizationCode || null;
  order.authorizationExpires = result.authorizationExpires || null;
  if (result.status === 'cancelled') {
    order.status = 'cancelled';
    order.cancelledAt = new Date();
  } else if (result.status === 'failed') {
    order.status = 'failed';
    order.failedAt = new Date();
    order.failureCode = result.failureCode || 'PAYMENT_FAILED';
    order.failureMessage = result.failureMessage || 'The provider rejected the payment';
  }
  await order.save();

  if (result.status === 'succeeded') {
    order = await markOrderPaidFromProvider({
      order,
      details: {
        amountMinor: result.amountMinor || order.amountMinor,
        amountReceivedMinor: result.amountReceivedMinor || order.amountMinor,
        currency: result.currency || order.currency,
        providerPaymentId: order.providerPaymentId,
        providerChargeId: order.providerChargeId,
        providerStatus: result.providerStatus || 'succeeded',
      },
      actor: null,
      requestId,
    });
  } else {
    await auditOrder(order, 'gift_card.order_created', null, requestId, { amountMinor: order.amountMinor });
  }

  return {
    order: orderView(order, { giftCard: order.giftCard ? await GiftCard.findById(order.giftCard) : null }),
    checkout: checkoutView(order, result),
    receiptToken,
    receiptTokenExpiresAt: order.receiptTokenExpiresAt,
  };
};

const issuePurchasedGiftCard = async (order, now) => {
  const existing = await GiftCard.findOne({ sourceOrder: order._id });
  if (existing) return existing;
  const expiresAt = new Date(now.getTime() + GIFT_CARD_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
  try {
    return await giftCardService.issueGiftCard({
      payload: {
        code: giftCardService.generatePurchaseCode(),
        amountMinor: order.amountMinor,
        currency: order.currency,
        purchaserName: order.purchaserName,
        purchaserEmail: order.purchaserEmail,
        recipientName: order.recipientName || order.purchaserName,
        recipientEmail: order.recipientEmail || order.purchaserEmail,
        expiresAt,
        sourceOrder: order._id,
        metadata: { giftCardOrder: order._id, provider: order.provider, reference: order.reference },
      },
      actor: null,
      requestId: null,
    });
  } catch (error) {
    if (error.code === 11000) {
      const winner = await GiftCard.findOne({ sourceOrder: order._id });
      if (winner) return winner;
    }
    throw error;
  }
};

const deliverGiftCard = async (order, giftCard) => {
  try {
    return await notificationService.enqueueGenericNotification({
      type: 'gift_card.purchased',
      channel: 'email',
      recipient: order.recipientEmail || order.purchaserEmail,
      template: 'gift_card.purchased',
      payload: {
        customerName: order.recipientName || order.purchaserName || 'traveller',
        giftCardCode: giftCard.code,
        amountMinor: giftCard.initialAmountMinor,
        currency: giftCard.currency,
        expiresAt: giftCard.expiresAt,
      },
      dedupeKey: `gift_card_order:${order._id}:recipient`,
      respectPreferences: false,
    });
  } catch (error) {
    logger.warn(`Unable to queue gift-card delivery for ${order._id}: ${error.message}`);
    return null;
  }
};

const markOrderPaidFromProvider = async ({ order, details, actor = null, requestId = null }) => {
  const expectedAmount = details.amountMinor === undefined ? order.amountMinor : details.amountMinor;
  if (expectedAmount !== order.amountMinor) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Provider amount does not match the gift-card order amount',
      true,
      '',
      'GIFT_CARD_ORDER_AMOUNT_MISMATCH'
    );
  }
  if (details.currency && String(details.currency).toUpperCase() !== order.currency) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Provider currency does not match the gift-card order currency',
      true,
      '',
      'GIFT_CARD_ORDER_CURRENCY_MISMATCH'
    );
  }

  const now = new Date();
  let paid = await GiftCardOrder.findOneAndUpdate(
    { _id: order._id, paidAt: null, giftCard: null },
    {
      $set: {
        status: 'paid',
        paidAt: now,
        providerPaymentId: details.providerPaymentId || order.providerPaymentId,
        providerChargeId: details.providerChargeId || order.providerChargeId,
        providerStatus: details.providerStatus || 'succeeded',
      },
    },
    { returnDocument: 'after' }
  );
  if (!paid) {
    const existing = await GiftCardOrder.findById(order._id);
    if (existing && existing.giftCard) {
      const existingCard = await GiftCard.findById(existing.giftCard);
      if (existingCard) await deliverGiftCard(existing, existingCard);
      return existing;
    }
    paid = existing;
  }
  if (!paid) throw new ApiError(httpStatus.NOT_FOUND, 'Gift-card order not found', true, '', 'GIFT_CARD_ORDER_NOT_FOUND');

  await ledgerService.recordGiftCardPurchase(paid, actor);
  let giftCard;
  try {
    giftCard = await issuePurchasedGiftCard(paid, now);
  } catch (error) {
    await auditOrder(paid, 'gift_card.order_failed', actor, requestId, {
      reason: 'fulfilment_error',
      error: String(error.message).slice(0, 200),
    });
    throw error;
  }
  await GiftCardOrder.updateOne(
    { _id: paid._id, paidAt: { $ne: null }, giftCard: null },
    { $set: { status: 'fulfilled', giftCard: giftCard._id, fulfilledAt: now } }
  );
  const finalized = await GiftCardOrder.findById(paid._id);
  if (finalized && finalized.giftCard) {
    await auditOrder(finalized, 'gift_card.order_fulfilled', actor, requestId, { giftCard: giftCard._id });
  }
  await deliverGiftCard(paid, giftCard);
  return finalized || paid;
};

const markOrderFailed = async ({ order, failureCode = 'PAYMENT_FAILED', failureMessage = null, cancelled = false }) => {
  const now = new Date();
  const update = cancelled
    ? { status: 'cancelled', cancelledAt: now, providerStatus: cancelled ? 'cancelled' : order.providerStatus }
    : {
        status: 'failed',
        failedAt: now,
        failureCode,
        failureMessage: failureMessage ? String(failureMessage).slice(0, 500) : null,
      };
  const updated = await GiftCardOrder.findOneAndUpdate(
    { _id: order._id, paidAt: null, giftCard: null },
    { $set: update },
    { returnDocument: 'after' }
  );
  return updated || GiftCardOrder.findById(order._id);
};

const getPublicOrder = async ({ orderId, receiptToken }) => {
  const now = new Date();
  const order = await GiftCardOrder.findOne({
    _id: orderId,
    receiptTokenHash: hashOpaqueToken(receiptToken),
    receiptTokenExpiresAt: { $gt: now },
  });
  if (!order) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Gift-card order not found', true, '', 'GIFT_CARD_ORDER_NOT_FOUND');
  }
  const giftCard = order.giftCard ? await GiftCard.findById(order.giftCard) : null;
  return { order: orderView(order, { giftCard }), ...(giftCard ? { giftCard: giftCardView(giftCard) } : {}) };
};

const balanceForCard = (giftCard, now = new Date()) => ({
  status: giftCard.expiresAt && giftCard.expiresAt <= now && giftCard.status === 'active' ? 'expired' : giftCard.status,
  currency: giftCard.currency,
  balanceMinor: giftCard.status === 'active' ? giftCard.balanceMinor : 0,
  expiresAt: giftCard.expiresAt,
});

const checkBalance = async ({ code, email }) => {
  const normalizedCode = giftCardService.normalizeCode(code);
  const normalizedEmail = String(email).trim().toLowerCase();
  const giftCard = await GiftCard.findOne({
    code: normalizedCode,
    $or: [{ purchaserEmail: normalizedEmail }, { recipientEmail: normalizedEmail }],
  });
  if (!giftCard) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Gift card was not found', true, '', 'GIFT_CARD_NOT_FOUND');
  }
  if (giftCard.expiresAt && giftCard.expiresAt <= new Date() && giftCard.status === 'active') {
    await GiftCard.updateOne(
      { _id: giftCard._id, status: 'active', ...giftCardService.versionFilter(giftCard) },
      { $set: { status: 'expired' }, $inc: { version: 1 } }
    );
    return { giftCard: balanceForCard(await GiftCard.findById(giftCard._id)) };
  }
  return { giftCard: balanceForCard(giftCard) };
};

const synchronizeOrder = async ({ order, requestId = null }) => {
  if (!order || ['fulfilled', 'failed', 'cancelled'].includes(order.status) || !order.providerPaymentId) return order;
  let result;
  try {
    result = await providers.getProvider(order.provider).retrievePayment({
      _id: order._id,
      providerPaymentId: order.providerPaymentId,
      pollUrl: order.checkoutPollUrl,
      reference: order.providerReference,
      currency: order.currency,
    });
  } catch (error) {
    logger.warn(`Unable to sync gift-card order ${order.reference}: ${error.message}`);
    return order;
  }
  if (result.status === 'succeeded') {
    return markOrderPaidFromProvider({
      order,
      details: {
        amountMinor: result.amountMinor || order.amountMinor,
        currency: result.currency || order.currency,
        providerPaymentId: result.providerPaymentId || order.providerPaymentId,
        providerChargeId: result.providerChargeId || order.providerChargeId,
        providerStatus: result.providerStatus || 'succeeded',
      },
      actor: null,
      requestId,
    });
  }
  if (result.status === 'cancelled') {
    return markOrderFailed({ order, cancelled: true });
  }
  if (result.status === 'failed') {
    return markOrderFailed({
      order,
      failureCode: result.failureCode || 'PAYMENT_FAILED',
      failureMessage: result.failureMessage,
    });
  }
  order.providerStatus = result.providerStatus || order.providerStatus;
  order.providerPaymentId = result.providerPaymentId || order.providerPaymentId;
  await order.save();
  return order;
};

const reconcilePendingOrders = async ({ olderThanMinutes = 5, limit = 25 } = {}) => {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
  const stats = {
    orders: 0,
    fulfilled: 0,
    errors: 0,
    checked: 0,
    succeeded: 0,
    failed: 0,
    stale: 0,
    deliveriesRepaired: 0,
    ledgerRepairs: 0,
  };
  const orders = await GiftCardOrder.find({
    $or: [
      { status: 'pending_payment', providerPaymentId: { $ne: null } },
      { status: 'paid', giftCard: null },
    ],
    createdAt: { $lte: cutoff },
  })
    .sort({ createdAt: 1 })
    .limit(limit);

  for (const order of orders) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      let updated;
      if (order.status === 'paid' && !order.giftCard) {
        updated = await markOrderPaidFromProvider({
          order,
          details: { amountMinor: order.amountMinor, currency: order.currency },
          actor: null,
          requestId: 'job:reconcile-payments',
        });
      } else {
        updated = await synchronizeOrder({ order, requestId: 'job:reconcile-payments' });
      }
      stats.orders += 1;
      stats.succeeded += 1;
      if (updated && updated.status === 'fulfilled') stats.fulfilled += 1;
      if (updated && ['pending_payment', 'paid'].includes(updated.status)) stats.stale += 1;
    } catch (error) {
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Gift-card order reconciliation failed for ${order.reference}: ${error.message}`);
    }
  }

  // A fulfilled order whose receipt notification was never queued is a missing
  // delivery side effect even though the card itself exists.
  const missingDelivery = await GiftCardOrder.aggregate([
    { $match: { status: { $in: ['paid', 'fulfilled', 'reversed'] }, giftCard: { $ne: null } } },
    {
      $lookup: {
        from: Notification.collection.name,
        let: { dedupeKey: { $concat: ['gift_card_order:', { $toString: '$_id' }, ':recipient'] } },
        pipeline: [{ $match: { $expr: { $eq: ['$dedupeKey', '$$dedupeKey'] } } }, { $limit: 1 }],
        as: 'delivery',
      },
    },
    { $match: { $expr: { $eq: [{ $size: '$delivery' }, 0] } } },
    { $limit: limit },
  ]);
  for (const order of missingDelivery) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      const card = await GiftCard.findById(order.giftCard);
      if (!card) throw new Error('Gift card for the order is missing');
      if (order.status === 'paid') {
        await GiftCardOrder.updateOne(
          { _id: order._id, status: 'paid', giftCard: order.giftCard },
          { $set: { status: 'fulfilled', fulfilledAt: order.fulfilledAt || new Date() } }
        );
      }
      const notification = await deliverGiftCard(order, card);
      if (!notification || !notification._id) throw new Error('Gift-card delivery notification was not queued');
      stats.deliveriesRepaired += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Gift-card delivery repair failed for order ${order.reference}: ${error.message}`);
    }
  }

  const purchaseIssues = await financialIntegrityService.findGiftCardPurchaseLedgerIssues({ limit });
  for (const issue of purchaseIssues.issues) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      if (issue.reason !== 'missing_ledger_entry') {
        stats.errors += 1;
        stats.failed += 1;
        stats.stale += 1;
        logger.warn(`Gift-card purchase ledger mismatch for order ${issue.resourceId}: ${issue.reason}`);
        continue;
      }
      const order = await GiftCardOrder.findById(issue.resourceId);
      if (!order) throw new Error('Gift-card order not found');
      await ledgerService.recordGiftCardPurchase(order, null);
      stats.ledgerRepairs += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Gift-card purchase ledger repair failed for order ${issue.resourceId}: ${error.message}`);
    }
  }

  const issueIssues = await financialIntegrityService.findGiftCardIssueLedgerIssues({ limit });
  for (const issue of issueIssues.issues) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      if (issue.reason !== 'missing_ledger_entry') {
        stats.errors += 1;
        stats.failed += 1;
        stats.stale += 1;
        logger.warn(`Gift-card issue ledger mismatch for card ${issue.resourceId}: ${issue.reason}`);
        continue;
      }
      const card = await GiftCard.findById(issue.resourceId);
      if (!card) throw new Error('Gift card not found');
      await ledgerService.recordGiftCardIssue(card, null);
      stats.ledgerRepairs += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Gift-card issue ledger repair failed for card ${issue.resourceId}: ${error.message}`);
    }
  }

  const transactionIssues = await financialIntegrityService.findGiftCardTransactionLedgerIssues({ limit });
  for (const issue of transactionIssues.issues) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      if (issue.reason !== 'missing_ledger_entry') {
        stats.errors += 1;
        stats.failed += 1;
        stats.stale += 1;
        logger.warn(`Gift-card transaction ledger mismatch for transaction ${issue.resourceId}: ${issue.reason}`);
        continue;
      }
      const transaction = await GiftCardTransaction.findById(issue.resourceId);
      if (!transaction) throw new Error('Gift-card transaction not found');
      const card = await GiftCard.findById(transaction.giftCard);
      if (!card) throw new Error('Gift card not found');
      if (transaction.type === 'redeem') {
        await ledgerService.recordGiftCardRedemption(card, { _id: transaction.booking }, transaction, null);
      } else if (transaction.type === 'refund') {
        await ledgerService.recordGiftCardRefund(card, null, transaction, null);
      } else {
        throw new Error('Unsupported gift-card transaction ledger repair');
      }
      stats.ledgerRepairs += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Gift-card transaction ledger repair failed for transaction ${issue.resourceId}: ${error.message}`);
    }
  }

  return stats;
};

const recomputeOrderReversals = async (order, session = null) => {
  let aggregate = GiftCardOrderReversal.aggregate([
    { $match: { order: order._id } },
    {
      $group: {
        _id: null,
        reversedMinor: { $sum: '$amountMinor' },
        shortfallMinor: { $sum: '$shortfallMinor' },
      },
    },
  ]);
  if (session) aggregate = aggregate.session(session);
  const rows = await aggregate;
  const reversedMinor = rows.length ? rows[0].reversedMinor : 0;
  const shortfallMinor = rows.length ? rows[0].shortfallMinor : 0;
  const fullyReversed = reversedMinor >= order.amountMinor;
  const updated = await GiftCardOrder.findOneAndUpdate(
    { _id: order._id },
    {
      $set: {
        reversedMinor,
        shortfallMinor,
        status: fullyReversed ? 'reversed' : 'fulfilled',
        reversedAt: fullyReversed ? order.reversedAt || new Date() : null,
      },
    },
    { ...(session && { session }), returnDocument: 'after' }
  );
  return updated;
};

const recordProviderReversal = async ({
  order,
  kind,
  providerReversalId,
  amountMinor,
  currency,
  actor = null,
  requestId = null,
}) => {
  if (!['refund', 'chargeback'].includes(kind)) throw invalidOrder('Unknown reversal kind', 'GIFT_CARD_REVERSAL_INVALID');
  if (!providerReversalId || String(providerReversalId).length > 200) {
    throw invalidOrder('A provider reversal id is required', 'GIFT_CARD_REVERSAL_INVALID');
  }
  if (!Number.isInteger(amountMinor) || amountMinor < 1) {
    throw invalidOrder('Reversal amount must be a positive integer', 'GIFT_CARD_REVERSAL_INVALID');
  }

  const outcome = await withTransaction(async (session) => {
    const freshOrder = await GiftCardOrder.findById(order._id).session(session);
    if (!freshOrder) {
      throw new ApiError(httpStatus.NOT_FOUND, 'Gift-card order not found', true, '', 'GIFT_CARD_ORDER_NOT_FOUND');
    }
    if (String(currency || '').toUpperCase() !== freshOrder.currency) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Reversal currency does not match the gift-card order currency',
        true,
        '',
        'GIFT_CARD_ORDER_CURRENCY_MISMATCH'
      );
    }
    if (!freshOrder.giftCard) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Gift-card order has not been fulfilled',
        true,
        '',
        'GIFT_CARD_ORDER_NOT_FULFILLED'
      );
    }

    const totals = await GiftCardOrderReversal.aggregate([
      { $match: { order: freshOrder._id } },
      { $group: { _id: null, amountMinor: { $sum: '$amountMinor' } } },
    ]).session(session);
    const existingTotal = totals.length ? totals[0].amountMinor : 0;
    let reversal = await GiftCardOrderReversal.findOne({
      provider: freshOrder.provider,
      providerReversalId,
    }).session(session);
    let isNew = false;

    if (reversal) {
      if (
        String(reversal.order) !== String(freshOrder._id) ||
        reversal.kind !== kind ||
        reversal.amountMinor !== amountMinor
      ) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Provider reversal id was already used with different details',
          true,
          '',
          'GIFT_CARD_REVERSAL_CONFLICT'
        );
      }
      if (existingTotal > freshOrder.amountMinor) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Reversal exceeds the gift-card order amount',
          true,
          '',
          'GIFT_CARD_REVERSAL_EXCEEDS_ORDER'
        );
      }
      // A pending reversal from an interrupted older attempt must also reserve
      // its amount on the order before it can be resumed.
      const revisedOrder = await GiftCardOrder.findOneAndUpdate(
        { _id: freshOrder._id },
        { $set: { reversedMinor: existingTotal } },
        { session, returnDocument: 'after' }
      );
      freshOrder.reversedMinor = revisedOrder ? revisedOrder.reversedMinor : existingTotal;

      if (reversal.status === 'completed') {
        const currentOrder = await recomputeOrderReversals(freshOrder, session);
        const exception = await GiftCardOrderException.findOne({ reversal: reversal._id }).session(session);
        return {
          reversal,
          order: currentOrder,
          exception,
          replayed: true,
          isNew: false,
        };
      }
    } else {
      if (existingTotal + amountMinor > freshOrder.amountMinor) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Reversal exceeds the gift-card order amount',
          true,
          '',
          'GIFT_CARD_REVERSAL_EXCEEDS_ORDER'
        );
      }
      const reservedOrder = await GiftCardOrder.findOneAndUpdate(
        { _id: freshOrder._id, giftCard: { $ne: null } },
        { $set: { reversedMinor: existingTotal + amountMinor } },
        { session, returnDocument: 'after' }
      );
      if (!reservedOrder) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift-card order has not been fulfilled',
          true,
          '',
          'GIFT_CARD_ORDER_NOT_FULFILLED'
        );
      }
      const [created] = await GiftCardOrderReversal.create(
        [
          {
            order: freshOrder._id,
            giftCard: freshOrder.giftCard,
            provider: freshOrder.provider,
            kind,
            providerReversalId,
            amountMinor,
            currency: freshOrder.currency,
            status: 'pending',
          },
        ],
        { session }
      );
      reversal = created;
      isNew = true;
    }

    const card = await GiftCard.findById(reversal.giftCard).select('+reversalIds').session(session);
    if (!card) {
      throw new ApiError(httpStatus.NOT_FOUND, 'Gift card not found', true, '', 'GIFT_CARD_NOT_FOUND');
    }

    const alreadyApplied = (card.reversalIds || []).some((id) => String(id) === String(reversal._id));
    const appliedMinor = alreadyApplied
      ? reversal.appliedMinor || 0
      : Math.min(reversal.amountMinor, card.balanceMinor || 0);
    if (!alreadyApplied && appliedMinor > 0) {
      const updatedCard = await GiftCard.findOneAndUpdate(
        {
          _id: card._id,
          balanceMinor: { $gte: appliedMinor },
          reversalIds: { $ne: reversal._id },
          ...giftCardService.versionFilter(card),
        },
        {
          $inc: { balanceMinor: -appliedMinor, version: 1 },
          $addToSet: { reversalIds: reversal._id },
        },
        { session, returnDocument: 'after' }
      );
      if (!updatedCard) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift-card balance changed while applying the reversal; retry',
          true,
          '',
          'GIFT_CARD_REVERSAL_RETRY'
        );
      }
      if (updatedCard.balanceMinor === 0) {
        await GiftCard.updateOne(
          { _id: updatedCard._id, balanceMinor: 0 },
          {
            $set: {
              status: 'void',
              voidedAt: new Date(),
              voidReason: `Provider ${reversal.kind}`,
            },
            $inc: { version: 1 },
          },
          { session }
        );
      }
    }

    reversal.appliedMinor = appliedMinor;
    reversal.shortfallMinor = reversal.amountMinor - appliedMinor;
    await reversal.save({ session });
    await ledgerService.recordGiftCardReversal(reversal, actor, session);

    let exception = null;
    if (reversal.shortfallMinor > 0) {
      exception = await GiftCardOrderException.findOneAndUpdate(
        { reversal: reversal._id },
        {
          $setOnInsert: {
            order: freshOrder._id,
            giftCard: freshOrder.giftCard,
            provider: freshOrder.provider,
            kind: reversal.kind,
            providerReversalId: reversal.providerReversalId,
            shortfallMinor: reversal.shortfallMinor,
            currency: freshOrder.currency,
            status: 'open',
          },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session }
      );
    }
    reversal.status = 'completed';
    reversal.processedAt = new Date();
    await reversal.save({ session });
    const updatedOrder = await recomputeOrderReversals(freshOrder, session);
    return { reversal, order: updatedOrder, exception, replayed: false, isNew };
  });

  const { reversal, order: updatedOrder, exception, replayed, isNew } = outcome;
  if (isNew) {
    await auditService.recordAuditSafe({
      action: 'gift_card.reversal_recorded',
      resourceType: 'gift_card_order_reversal',
      resourceId: reversal._id,
      actor,
      requestId,
      metadata: {
        order: reversal.order,
        provider: reversal.provider,
        kind: reversal.kind,
        amountMinor: reversal.amountMinor,
        appliedMinor: reversal.appliedMinor,
        shortfallMinor: reversal.shortfallMinor,
      },
    });
    if (exception) {
      await auditService.recordAuditSafe({
        action: 'gift_card.exception_recorded',
        resourceType: 'gift_card_order_exception',
        resourceId: exception._id,
        actor,
        requestId,
        metadata: { order: reversal.order, shortfallMinor: exception.shortfallMinor, currency: exception.currency },
      });
    }
  }
  return { reversal, order: updatedOrder, exception, replayed };
};

const listReversalExceptions = async ({ status, order, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (order) filter.order = order;
  const [results, totalResults] = await Promise.all([
    GiftCardOrderException.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    GiftCardOrderException.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const resolveReversalException = async ({ exceptionId, resolution, actor, requestId = null }) => {
  const exception = await GiftCardOrderException.findById(exceptionId);
  if (!exception) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Gift-card exception not found', true, '', 'GIFT_CARD_EXCEPTION_NOT_FOUND');
  }
  if (exception.status === 'resolved') return exception;
  exception.status = 'resolved';
  exception.resolution = resolution;
  exception.resolvedBy = actor ? actor._id || actor.id : null;
  exception.resolvedAt = new Date();
  await exception.save();
  await auditService.recordAuditSafe({
    action: 'gift_card.exception_resolved',
    resourceType: 'gift_card_order_exception',
    resourceId: exception._id,
    actor,
    requestId,
    metadata: { order: exception.order, shortfallMinor: exception.shortfallMinor, currency: exception.currency },
  });
  return exception;
};

module.exports = {
  GIFT_CARD_PRODUCTS,
  listProducts,
  createOrder,
  getPublicOrder,
  checkBalance,
  markOrderPaidFromProvider,
  markOrderFailed,
  synchronizeOrder,
  reconcilePendingOrders,
  recordProviderReversal,
  deliverGiftCard,
  listReversalExceptions,
  resolveReversalException,
  _internal: { orderView, giftCardView, checkoutView, providerPaymentObject },
};
