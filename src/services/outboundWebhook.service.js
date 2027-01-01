const crypto = require('crypto');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { encryptSecret, decryptSecret } = require('../utils/secretBox');
const { OUTBOUND_WEBHOOK_EVENT_SET, OUTBOUND_WEBHOOK_EVENTS } = require('../config/outboundWebhooks');
const { OutboundWebhook, OutboundWebhookDelivery } = require('../models');
const auditService = require('./audit.service');

const LOCK_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS_LOG = 25;

const webhookNotFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Outbound webhook not found', true, '', 'WEBHOOK_NOT_FOUND');
const deliveryNotFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Outbound webhook delivery not found', true, '', 'WEBHOOK_DELIVERY_NOT_FOUND');
const invalidUrl = (message) => new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'INVALID_WEBHOOK_URL');
const invalidEvents = () =>
  new ApiError(
    httpStatus.BAD_REQUEST,
    `events must be a non-empty subset of: ${OUTBOUND_WEBHOOK_EVENTS.join(', ')}`,
    true,
    '',
    'INVALID_WEBHOOK_EVENTS'
  );

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc || {});

const validateWebhookUrl = (value) => {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch (error) {
    throw invalidUrl('Webhook URL must be a valid URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw invalidUrl('Webhook URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw invalidUrl('Webhook URL must not contain credentials');
  }
  if (config.env === 'production') {
    if (parsed.protocol !== 'https:') throw invalidUrl('Webhook URL must use https in production');
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      hostname.endsWith('.localhost') ||
      hostname.startsWith('127.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
    ) {
      throw invalidUrl('Webhook URL must not target a private or loopback address in production');
    }
  }
  return parsed.toString();
};

const normalizeEvents = (events) => {
  if (!Array.isArray(events) || !events.length) throw invalidEvents();
  const unique = [...new Set(events.map((event) => String(event).trim()).filter(Boolean))];
  if (!unique.length || unique.some((event) => !OUTBOUND_WEBHOOK_EVENT_SET.has(event))) throw invalidEvents();
  return unique;
};

const webhookView = (doc) => {
  const webhook = plain(doc);
  return {
    id: String(webhook._id),
    name: webhook.name,
    url: webhook.url,
    events: Array.isArray(webhook.events) ? webhook.events : [],
    active: Boolean(webhook.active),
    secretPreview: webhook.secretPreview || null,
    lastDeliveryAt: webhook.lastDeliveryAt || null,
    lastSuccessAt: webhook.lastSuccessAt || null,
    lastFailureAt: webhook.lastFailureAt || null,
    failureCount: webhook.failureCount || 0,
    createdAt: webhook.createdAt || null,
    updatedAt: webhook.updatedAt || null,
  };
};

const deliveryView = (doc) => {
  const delivery = plain(doc);
  const webhook = delivery.webhook && typeof delivery.webhook === 'object' ? delivery.webhook : null;
  return {
    id: String(delivery._id),
    webhook: webhook ? { id: String(webhook._id), name: webhook.name, url: webhook.url } : String(delivery.webhook),
    eventId: delivery.eventId,
    eventType: delivery.eventType,
    payload: delivery.payload,
    status: delivery.status,
    attempts: delivery.attempts,
    maxAttempts: delivery.maxAttempts,
    nextAttemptAt: delivery.nextAttemptAt || null,
    lastAttemptAt: delivery.lastAttemptAt || null,
    deliveredAt: delivery.deliveredAt || null,
    lastStatusCode: delivery.lastStatusCode === undefined ? null : delivery.lastStatusCode,
    lastError: delivery.lastError || null,
    attemptsLog: Array.isArray(delivery.attemptsLog) ? delivery.attemptsLog : [],
    createdAt: delivery.createdAt || null,
    updatedAt: delivery.updatedAt || null,
  };
};

const generateSigningSecret = () => `whsec_${crypto.randomBytes(24).toString('base64url')}`;

const signPayload = (secret, timestamp, rawBody) =>
  crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

const signatureHeader = (secret, timestamp, rawBody) => `t=${timestamp},v1=${signPayload(secret, timestamp, rawBody)}`;

const verifySignature = ({ secret, rawBody, signature, toleranceSeconds = 300 } = {}) => {
  if (!secret || !signature || !rawBody) return false;
  const parts = Object.fromEntries(
    String(signature)
      .split(',')
      .map((part) => {
        const index = part.indexOf('=');
        if (index <= 0) return null;
        return [part.slice(0, index).trim(), part.slice(index + 1).trim()];
      })
      .filter((entry) => entry && entry[0] && entry[1])
  );
  if (!parts.t || !parts.v1) return false;
  const timestampNumber = Number(parts.t);
  if (!Number.isFinite(timestampNumber)) return false;
  if (toleranceSeconds > 0 && Math.abs(Math.floor(Date.now() / 1000) - timestampNumber) > toleranceSeconds) {
    return false;
  }
  const expected = signPayload(secret, parts.t, rawBody);
  const provided = Buffer.from(parts.v1);
  const expectedBuffer = Buffer.from(expected);
  return provided.length === expectedBuffer.length && crypto.timingSafeEqual(provided, expectedBuffer);
};

const createEndpoint = async ({ actor, input = {}, requestId } = {}) => {
  const url = validateWebhookUrl(input.url);
  const events = normalizeEvents(input.events);
  const secret = generateSigningSecret();
  const webhook = await OutboundWebhook.create({
    name: input.name,
    url,
    events,
    secretCiphertext: encryptSecret(secret),
    secretPreview: secret.slice(-4),
    active: input.active === undefined ? true : Boolean(input.active),
    createdBy: actor ? actor._id || actor.id : null,
  });
  await auditService.recordAuditSafe({
    action: 'outbound_webhook.created',
    resourceType: 'outbound_webhook',
    resourceId: webhook._id,
    actor,
    requestId,
    metadata: { url: webhook.url, events: webhook.events },
  });
  return { webhook: webhookView(webhook), secret };
};

const listEndpoints = async ({ active, event, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (active !== undefined && active !== null && active !== '') {
    filter.active = { $eq: active === true || active === 'true' };
  }
  if (event) filter.events = { $eq: event };
  const [docs, totalResults] = await Promise.all([
    OutboundWebhook.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    OutboundWebhook.countDocuments(filter),
  ]);
  return {
    results: docs.map(webhookView),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getEndpoint = async ({ webhookId } = {}) => {
  const webhook = await OutboundWebhook.findOne({ _id: { $eq: webhookId } });
  if (!webhook) throw webhookNotFound();
  return webhookView(webhook);
};

const updateEndpoint = async ({ webhookId, updates = {}, actor, requestId } = {}) => {
  const webhook = await OutboundWebhook.findOne({ _id: { $eq: webhookId } });
  if (!webhook) throw webhookNotFound();
  if (updates.name !== undefined) webhook.name = updates.name;
  if (updates.url !== undefined) webhook.url = validateWebhookUrl(updates.url);
  if (updates.events !== undefined) webhook.events = normalizeEvents(updates.events);
  if (updates.active !== undefined) webhook.active = Boolean(updates.active);
  await webhook.save();
  await auditService.recordAuditSafe({
    action: 'outbound_webhook.updated',
    resourceType: 'outbound_webhook',
    resourceId: webhook._id,
    actor,
    requestId,
    metadata: { active: webhook.active, url: webhook.url, events: webhook.events },
  });
  return webhookView(webhook);
};

const rotateEndpointSecret = async ({ webhookId, actor, requestId } = {}) => {
  const webhook = await OutboundWebhook.findOne({ _id: { $eq: webhookId } });
  if (!webhook) throw webhookNotFound();
  const secret = generateSigningSecret();
  webhook.secretCiphertext = encryptSecret(secret);
  webhook.secretPreview = secret.slice(-4);
  await webhook.save();
  await auditService.recordAuditSafe({
    action: 'outbound_webhook.secret_rotated',
    resourceType: 'outbound_webhook',
    resourceId: webhook._id,
    actor,
    requestId,
    metadata: { url: webhook.url },
  });
  return { webhook: webhookView(webhook), secret };
};

const deleteEndpoint = async ({ webhookId, actor, requestId } = {}) => {
  const webhook = await OutboundWebhook.findOneAndDelete({ _id: { $eq: webhookId } });
  if (!webhook) throw webhookNotFound();
  await OutboundWebhookDelivery.deleteMany({ webhook: webhook._id });
  await auditService.recordAuditSafe({
    action: 'outbound_webhook.deleted',
    resourceType: 'outbound_webhook',
    resourceId: webhook._id,
    actor,
    requestId,
    metadata: { url: webhook.url, events: webhook.events },
  });
};

const emitEvent = async ({ type, data = {}, eventId } = {}) => {
  if (!OUTBOUND_WEBHOOK_EVENT_SET.has(type)) {
    logger.warn(`Ignoring unknown outbound webhook event: ${type}`);
    return { queued: 0, eventId: null };
  }
  const endpoints = await OutboundWebhook.find({ active: true, events: { $eq: type } })
    .select('_id')
    .lean();
  if (!endpoints.length) return { queued: 0, eventId: null };
  const id = eventId || crypto.randomUUID();
  const createdAt = new Date();
  const payload = { id, type, createdAt: createdAt.toISOString(), data };
  const expireAt = new Date(createdAt.getTime() + config.outboundWebhooks.retentionDays * DAY_MS);
  const operations = endpoints.map((endpoint) => ({
    updateOne: {
      filter: { webhook: endpoint._id, eventId: id },
      update: {
        $setOnInsert: {
          webhook: endpoint._id,
          eventId: id,
          eventType: type,
          payload,
          status: 'pending',
          attempts: 0,
          maxAttempts: config.outboundWebhooks.maxAttempts,
          nextAttemptAt: createdAt,
          expireAt,
        },
      },
      upsert: true,
    },
  }));
  await OutboundWebhookDelivery.bulkWrite(operations, { ordered: false });
  return { queued: endpoints.length, eventId: id };
};

const emitEventSafe = async (event) => {
  try {
    return await emitEvent(event);
  } catch (error) {
    logger.warn(`Unable to enqueue outbound webhook event ${event && event.type}: ${error.message}`);
    return { queued: 0, eventId: null };
  }
};

const retryDelayMs = (attempts) => config.outboundWebhooks.retryBaseSeconds * 1000 * 2 ** Math.max(0, attempts - 1);

const attemptDelivery = async ({ delivery, fetchImpl, now = new Date() } = {}) => {
  const webhook = await OutboundWebhook.findById(delivery.webhook).lean();
  const attemptNumber = delivery.attempts;
  if (!webhook) {
    await OutboundWebhookDelivery.updateOne(
      { _id: delivery._id },
      {
        $set: {
          status: 'dead_letter',
          lockedUntil: null,
          lastAttemptAt: now,
          lastError: 'Webhook endpoint not found',
        },
        $push: {
          attemptsLog: {
            $each: [
              { attempt: attemptNumber, at: now, statusCode: null, durationMs: 0, error: 'Webhook endpoint not found' },
            ],
            $slice: -MAX_ATTEMPTS_LOG,
          },
        },
      }
    );
    return { status: 'dead_letter' };
  }
  if (!webhook.active) {
    await OutboundWebhookDelivery.updateOne(
      { _id: delivery._id },
      {
        $set: { status: 'dead_letter', lockedUntil: null, lastAttemptAt: now, lastError: 'Webhook endpoint is inactive' },
        $push: {
          attemptsLog: {
            $each: [
              { attempt: attemptNumber, at: now, statusCode: null, durationMs: 0, error: 'Webhook endpoint is inactive' },
            ],
            $slice: -MAX_ATTEMPTS_LOG,
          },
        },
      }
    );
    return { status: 'dead_letter' };
  }

  const secret = decryptSecret(webhook.secretCiphertext);
  const rawBody = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(now.getTime() / 1000);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.outboundWebhooks.timeoutMs);
  const startedAt = Date.now();
  let statusCode = null;
  let errorMessage = null;
  let ok = false;
  try {
    const httpFetch = fetchImpl || global.fetch;
    const response = await httpFetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'zim-tourism-webhooks/1.0',
        'X-Webhook-Id': delivery.eventId,
        'X-Webhook-Event': delivery.eventType,
        'X-Webhook-Attempt': String(attemptNumber),
        'X-Webhook-Signature': signatureHeader(secret, timestamp, rawBody),
      },
      body: rawBody,
      signal: controller.signal,
    });
    statusCode = response.status;
    ok = response.status >= 200 && response.status < 300;
    if (!ok) {
      const text = await response.text().catch(() => '');
      errorMessage = `HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`;
    }
  } catch (error) {
    errorMessage = error && error.name === 'AbortError' ? 'Delivery timed out' : error.message || 'Delivery failed';
  } finally {
    clearTimeout(timeout);
  }
  const durationMs = Math.max(0, Date.now() - startedAt);
  const finishedAt = new Date();
  const attempt = { attempt: attemptNumber, at: finishedAt, statusCode, durationMs, error: errorMessage };

  if (ok) {
    await Promise.all([
      OutboundWebhookDelivery.updateOne(
        { _id: delivery._id },
        {
          $set: {
            status: 'delivered',
            deliveredAt: finishedAt,
            lastAttemptAt: finishedAt,
            lockedUntil: null,
            lastStatusCode: statusCode,
            lastError: null,
          },
          $push: { attemptsLog: { $each: [attempt], $slice: -MAX_ATTEMPTS_LOG } },
        }
      ),
      OutboundWebhook.updateOne({ _id: webhook._id }, { $set: { lastDeliveryAt: finishedAt, lastSuccessAt: finishedAt } }),
    ]);
    return { status: 'delivered' };
  }

  const exhausted = attemptNumber >= delivery.maxAttempts;
  const nextAttemptAt = exhausted ? null : new Date(now.getTime() + retryDelayMs(attemptNumber));
  await Promise.all([
    OutboundWebhookDelivery.updateOne(
      { _id: delivery._id },
      {
        $set: {
          status: exhausted ? 'dead_letter' : 'retrying',
          lastAttemptAt: finishedAt,
          lockedUntil: null,
          lastStatusCode: statusCode,
          lastError: errorMessage,
          ...(exhausted ? {} : { nextAttemptAt }),
        },
        $push: { attemptsLog: { $each: [attempt], $slice: -MAX_ATTEMPTS_LOG } },
      }
    ),
    OutboundWebhook.updateOne(
      { _id: webhook._id },
      { $set: { lastDeliveryAt: finishedAt, lastFailureAt: finishedAt }, $inc: { failureCount: 1 } }
    ),
  ]);
  return { status: exhausted ? 'dead_letter' : 'retrying' };
};

const processDueDeliveries = async ({ limit = 50, now = new Date(), fetchImpl } = {}) => {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const counts = { claimed: 0, delivered: 0, failed: 0, retrying: 0, deadLettered: 0 };
  for (let processed = 0; processed < safeLimit; processed += 1) {
    // eslint-disable-next-line no-await-in-loop
    const delivery = await OutboundWebhookDelivery.findOneAndUpdate(
      {
        $or: [
          { status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } },
          { status: 'processing', lockedUntil: { $lte: now } },
        ],
      },
      {
        $set: { status: 'processing', lockedUntil: new Date(now.getTime() + LOCK_MS) },
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1, _id: 1 }, returnDocument: 'after' }
    ).lean();
    if (!delivery) break;
    counts.claimed += 1;
    // eslint-disable-next-line no-await-in-loop
    const outcome = await attemptDelivery({ delivery, fetchImpl, now });
    if (outcome.status === 'delivered') counts.delivered += 1;
    else {
      counts.failed += 1;
      if (outcome.status === 'dead_letter') counts.deadLettered += 1;
      else counts.retrying += 1;
    }
  }
  return counts;
};

const listDeliveries = async ({ webhookId, eventType, status, eventId, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (webhookId) filter.webhook = { $eq: webhookId };
  if (eventType) filter.eventType = { $eq: eventType };
  if (status) filter.status = { $eq: status };
  if (eventId) filter.eventId = { $eq: eventId };
  const [docs, totalResults] = await Promise.all([
    OutboundWebhookDelivery.find(filter)
      .populate('webhook', 'name url')
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    OutboundWebhookDelivery.countDocuments(filter),
  ]);
  return {
    results: docs.map(deliveryView),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getDelivery = async ({ deliveryId } = {}) => {
  const delivery = await OutboundWebhookDelivery.findOne({ _id: { $eq: deliveryId } })
    .populate('webhook', 'name url')
    .lean();
  if (!delivery) throw deliveryNotFound();
  return deliveryView(delivery);
};

const retryDelivery = async ({ deliveryId, actor, requestId } = {}) => {
  const previous = await OutboundWebhookDelivery.findOne({ _id: { $eq: deliveryId } })
    .select('status')
    .lean();
  if (!previous) throw deliveryNotFound();
  if (previous.status !== 'dead_letter') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only dead-lettered outbound webhook deliveries can be retried',
      true,
      '',
      'WEBHOOK_DELIVERY_NOT_RETRYABLE'
    );
  }
  const updated = await OutboundWebhookDelivery.findOneAndUpdate(
    { _id: { $eq: deliveryId } },
    {
      $set: {
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date(),
        lockedUntil: null,
        lastError: null,
        lastStatusCode: null,
      },
    },
    { returnDocument: 'after' }
  )
    .populate('webhook', 'name url')
    .lean();
  await auditService.recordAuditSafe({
    action: 'outbound_webhook.delivery_retried',
    resourceType: 'outbound_webhook',
    resourceId: updated.webhook && updated.webhook._id ? updated.webhook._id : updated.webhook,
    actor,
    requestId,
    metadata: { deliveryId: String(updated._id), eventId: updated.eventId, eventType: updated.eventType },
  });
  return deliveryView(updated);
};

module.exports = {
  signPayload,
  signatureHeader,
  verifySignature,
  validateWebhookUrl,
  createEndpoint,
  listEndpoints,
  getEndpoint,
  updateEndpoint,
  rotateEndpointSecret,
  deleteEndpoint,
  emitEvent,
  emitEventSafe,
  processDueDeliveries,
  listDeliveries,
  getDelivery,
  retryDelivery,
  _internal: { webhookView, deliveryView, retryDelayMs },
};
