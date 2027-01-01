const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const httpStatus = require('http-status');
const jwt = require('jsonwebtoken');
const config = require('../config/config');
const ApiError = require('../utils/ApiError');
const { ApiClient, ApiClientUsage } = require('../models');
const { API_CLIENT_SCOPES, API_CLIENT_SCOPE_SET, DEFAULT_API_CLIENT_SCOPES } = require('../config/apiClients');
const auditService = require('./audit.service');
const { incrementCounter } = require('../utils/rateLimitCounter');

const DAY_MS = 24 * 60 * 60 * 1000;
const USAGE_RETENTION_DAYS = 180;
const MAX_USAGE_DAYS = 90;

const invalidClient = () => new ApiError(httpStatus.UNAUTHORIZED, 'Invalid client credentials', true, '', 'INVALID_CLIENT');
const clientNotFound = () => new ApiError(httpStatus.NOT_FOUND, 'API client not found', true, '', 'API_CLIENT_NOT_FOUND');
const invalidScopes = (message = 'Invalid or empty scopes') =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'INVALID_SCOPES');

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc || {});
const hashSecret = (secret) => bcrypt.hash(String(secret), config.auth.passwordHashCost);
const generateSecret = () => `zta_sk_${crypto.randomBytes(32).toString('base64url')}`;
const generateClientId = () => `zta_${crypto.randomBytes(12).toString('hex')}`;

const verifySecret = async (presented, storedHash) => {
  if (!presented || !storedHash) return false;
  try {
    return await bcrypt.compare(String(presented), String(storedHash));
  } catch (error) {
    return false;
  }
};

const normalizeScopes = (scopes, fallback = DEFAULT_API_CLIENT_SCOPES) => {
  const list = scopes === undefined ? [...fallback] : scopes;
  if (!Array.isArray(list) || !list.length) throw invalidScopes();
  const unique = [...new Set(list.map((scope) => String(scope).trim()).filter(Boolean))];
  if (!unique.length || unique.some((scope) => !API_CLIENT_SCOPE_SET.has(scope))) {
    throw invalidScopes(`Scopes must be a non-empty subset of: ${API_CLIENT_SCOPES.join(', ')}`);
  }
  return unique;
};

const clientView = (doc) => {
  const client = plain(doc);
  return {
    clientId: client.clientId,
    name: client.name,
    description: client.description || '',
    scopes: Array.isArray(client.scopes) ? client.scopes : [],
    quotaPerMinute: client.quotaPerMinute,
    quotaPerDay: client.quotaPerDay,
    active: Boolean(client.active),
    lastUsedAt: client.lastUsedAt || null,
    lastTokenIssuedAt: client.lastTokenIssuedAt || null,
    createdAt: client.createdAt || null,
    updatedAt: client.updatedAt || null,
  };
};

const daysAgoKey = (daysBack, now = new Date()) => {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysBack));
  return date.toISOString().slice(0, 10);
};

const dayKeyFor = (date = new Date()) => date.toISOString().slice(0, 10);

const getClientDoc = async (clientId) => {
  const client = await ApiClient.findOne({ clientId: { $eq: clientId } });
  if (!client) throw clientNotFound();
  return client;
};

const createClient = async ({ actor, input = {}, requestId } = {}) => {
  const scopes = normalizeScopes(input.scopes);
  const secret = generateSecret();
  const secretHash = await hashSecret(secret);
  let client;
  for (let attempt = 0; attempt < 3 && !client; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      client = await ApiClient.create({
        name: input.name,
        description: input.description || '',
        clientId: generateClientId(),
        secretHash,
        scopes,
        quotaPerMinute: input.quotaPerMinute || config.apiClients.defaultQuotaPerMinute,
        quotaPerDay: input.quotaPerDay || config.apiClients.defaultQuotaPerDay,
        active: true,
        tokenVersion: 1,
        createdBy: actor ? actor._id || actor.id : null,
      });
    } catch (error) {
      if (error.code !== 11000 || attempt === 2) throw error;
    }
  }
  await auditService.recordAuditSafe({
    action: 'api_client.created',
    resourceType: 'api_client',
    resourceId: client._id,
    actor,
    requestId,
    metadata: { clientId: client.clientId, scopes: client.scopes },
  });
  return { client: clientView(client), secret };
};

const listClients = async ({ active, scope, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (active !== undefined && active !== null && active !== '') {
    filter.active = { $eq: active === true || active === 'true' };
  }
  if (scope) filter.scopes = { $eq: scope };
  const [docs, totalResults] = await Promise.all([
    ApiClient.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    ApiClient.countDocuments(filter),
  ]);
  return {
    results: docs.map(clientView),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getClient = async ({ clientId } = {}) => {
  const client = await getClientDoc(clientId);
  return clientView(client);
};

const updateClient = async ({ clientId, updates = {}, actor, requestId } = {}) => {
  const client = await getClientDoc(clientId);
  if (updates.name !== undefined) client.name = updates.name;
  if (updates.description !== undefined) client.description = updates.description || '';
  if (updates.scopes !== undefined) client.scopes = normalizeScopes(updates.scopes, client.scopes);
  if (updates.quotaPerMinute !== undefined) client.quotaPerMinute = updates.quotaPerMinute;
  if (updates.quotaPerDay !== undefined) client.quotaPerDay = updates.quotaPerDay;
  if (updates.active !== undefined) {
    const nextActive = Boolean(updates.active);
    if (client.active && !nextActive) client.tokenVersion += 1;
    client.active = nextActive;
  }
  await client.save();
  await auditService.recordAuditSafe({
    action: 'api_client.updated',
    resourceType: 'api_client',
    resourceId: client._id,
    actor,
    requestId,
    metadata: {
      clientId: client.clientId,
      active: client.active,
      scopes: client.scopes,
      quotaPerMinute: client.quotaPerMinute,
      quotaPerDay: client.quotaPerDay,
    },
  });
  return clientView(client);
};

const rotateSecret = async ({ clientId, actor, requestId } = {}) => {
  const client = await getClientDoc(clientId);
  const secret = generateSecret();
  client.secretHash = await hashSecret(secret);
  client.tokenVersion += 1;
  await client.save();
  await auditService.recordAuditSafe({
    action: 'api_client.secret_rotated',
    resourceType: 'api_client',
    resourceId: client._id,
    actor,
    requestId,
    metadata: { clientId: client.clientId, tokenVersion: client.tokenVersion },
  });
  return { client: clientView(client), secret };
};

const deactivateClient = async ({ clientId, actor, requestId } = {}) => {
  const client = await getClientDoc(clientId);
  client.active = false;
  client.tokenVersion += 1;
  await client.save();
  await auditService.recordAuditSafe({
    action: 'api_client.deactivated',
    resourceType: 'api_client',
    resourceId: client._id,
    actor,
    requestId,
    metadata: { clientId: client.clientId, tokenVersion: client.tokenVersion },
  });
  return clientView(client);
};

const signOptions = () => {
  const options = { algorithm: 'HS256' };
  if (config.jwt.issuer) options.issuer = config.jwt.issuer;
  if (config.jwt.audience) options.audience = config.jwt.audience;
  return options;
};

const verifyOptions = () => {
  const options = { algorithms: ['HS256'] };
  if (config.jwt.issuer) options.issuer = config.jwt.issuer;
  if (config.jwt.audience) options.audience = config.jwt.audience;
  return options;
};

const issueToken = async ({ clientId, clientSecret, scopes } = {}) => {
  if (!clientId || !clientSecret) throw invalidClient();
  const client = await ApiClient.findOne({ clientId: { $eq: clientId } }).lean();
  if (!client || !client.active || !(await verifySecret(clientSecret, client.secretHash))) throw invalidClient();

  const requested = typeof scopes === 'string' ? scopes.split(/\s+/).filter(Boolean) : [];
  if (requested.some((scope) => !client.scopes.includes(scope))) {
    throw invalidScopes('Requested scope is not allowed for this client');
  }
  const issuedScopes = requested.length ? [...new Set(requested)] : client.scopes;
  if (!issuedScopes.length) throw invalidScopes('Client has no scopes');
  const expiresIn = config.oauth.accessTokenMinutes * 60;
  const token = jwt.sign(
    {
      sub: client.clientId,
      clientId: client.clientId,
      type: 'client_credentials',
      scope: issuedScopes.join(' '),
      cv: client.tokenVersion,
      jti: crypto.randomUUID(),
    },
    config.jwt.secret,
    { ...signOptions(), expiresIn }
  );
  await ApiClient.updateOne({ _id: client._id }, { $set: { lastTokenIssuedAt: new Date() } });
  return {
    access_token: token,
    token_type: 'Bearer',
    expires_in: expiresIn,
    scope: issuedScopes.join(' '),
  };
};

const authenticateBearer = async (token) => {
  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, verifyOptions());
  } catch (error) {
    throw invalidClient();
  }
  if (!payload || payload.type !== 'client_credentials') throw invalidClient();
  const clientId = payload.clientId || payload.sub;
  const client = await ApiClient.findOne({ clientId: { $eq: clientId } }).lean();
  if (!client || !client.active || payload.cv !== client.tokenVersion) throw invalidClient();
  const tokenScopes = String(payload.scope || '')
    .split(/\s+/)
    .filter(Boolean);
  const scopes = tokenScopes.filter((scope) => API_CLIENT_SCOPE_SET.has(scope) && client.scopes.includes(scope));
  return { client, scopes };
};

const authenticateApiKey = async (rawKey) => {
  if (typeof rawKey !== 'string' || !rawKey) throw invalidClient();
  const dot = rawKey.indexOf('.');
  const colon = rawKey.indexOf(':');
  const indexes = [dot, colon].filter((index) => index > 0);
  if (!indexes.length) throw invalidClient();
  const splitAt = Math.min(...indexes);
  const clientId = rawKey.slice(0, splitAt);
  const secret = rawKey.slice(splitAt + 1);
  const client = await ApiClient.findOne({ clientId: { $eq: clientId } }).lean();
  if (!client || !client.active || !(await verifySecret(secret, client.secretHash))) throw invalidClient();
  return { client, scopes: [...client.scopes] };
};

const authenticateRequest = async ({ authorization, apiKey } = {}) => {
  if (authorization && /^Bearer\s+/i.test(authorization)) {
    return authenticateBearer(authorization.replace(/^Bearer\s+/i, '').trim());
  }
  if (apiKey) return authenticateApiKey(apiKey);
  throw new ApiError(httpStatus.UNAUTHORIZED, 'API client credentials required', true, '', 'UNAUTHORIZED');
};

const enforceQuota = async (client) => {
  const minute = await incrementCounter('api-client-minute', client.clientId, 60 * 1000);
  if (minute.totalHits > client.quotaPerMinute) {
    const error = new ApiError(
      httpStatus.TOO_MANY_REQUESTS,
      'API client per-minute quota exceeded',
      true,
      '',
      'RATE_LIMITED'
    );
    error.retryAfterSeconds = Math.max(1, Math.ceil((new Date(minute.resetTime).getTime() - Date.now()) / 1000));
    throw error;
  }
  const day = await incrementCounter('api-client-day', `${client.clientId}:${dayKeyFor()}`, DAY_MS);
  if (day.totalHits > client.quotaPerDay) {
    const error = new ApiError(httpStatus.TOO_MANY_REQUESTS, 'API client daily quota exceeded', true, '', 'RATE_LIMITED');
    error.retryAfterSeconds = Math.max(1, Math.ceil((new Date(day.resetTime).getTime() - Date.now()) / 1000));
    throw error;
  }
};

const recordRequestStart = async (client) => {
  const now = new Date();
  const day = dayKeyFor(now);
  const expireAt = new Date(now.getTime() + USAGE_RETENTION_DAYS * DAY_MS);
  await Promise.all([
    ApiClientUsage.updateOne(
      { client: client._id, day },
      { $inc: { requests: 1 }, $setOnInsert: { expireAt } },
      { upsert: true }
    ),
    ApiClient.updateOne({ _id: client._id }, { $set: { lastUsedAt: now } }),
  ]);
};

const recordRequestFinish = async ({ client, statusCode, durationMs }) => {
  const now = new Date();
  const day = dayKeyFor(now);
  const expireAt = new Date(now.getTime() + USAGE_RETENTION_DAYS * DAY_MS);
  const increments = { totalDurationMs: Math.max(0, Math.round(durationMs || 0)) };
  if (statusCode >= 500) increments.serverErrors = 1;
  else if (statusCode >= 400) increments.clientErrors = 1;
  await ApiClientUsage.updateOne(
    { client: client._id, day },
    { $inc: increments, $setOnInsert: { expireAt } },
    { upsert: true }
  );
};

const getUsage = async ({ clientId, days = 30, now = new Date() } = {}) => {
  const client = await getClientDoc(clientId);
  const safeDays = Math.min(MAX_USAGE_DAYS, Math.max(1, Number(days) || 30));
  const fromDay = daysAgoKey(safeDays - 1, now);
  const toDay = dayKeyFor(now);
  const rows = await ApiClientUsage.find({
    client: { $eq: client._id },
    day: { $gte: fromDay, $lte: toDay },
  })
    .sort({ day: 1 })
    .lean();
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const daily = [];
  for (let offset = safeDays - 1; offset >= 0; offset -= 1) {
    const day = daysAgoKey(offset, now);
    const row = byDay.get(day);
    daily.push({
      day,
      requests: row ? row.requests : 0,
      clientErrors: row ? row.clientErrors : 0,
      serverErrors: row ? row.serverErrors : 0,
      totalDurationMs: row ? row.totalDurationMs : 0,
    });
  }
  const summary = daily.reduce(
    (result, entry) => ({
      requests: result.requests + entry.requests,
      clientErrors: result.clientErrors + entry.clientErrors,
      serverErrors: result.serverErrors + entry.serverErrors,
      totalDurationMs: result.totalDurationMs + entry.totalDurationMs,
    }),
    { requests: 0, clientErrors: 0, serverErrors: 0, totalDurationMs: 0 }
  );
  return {
    client: clientView(client),
    range: { days: safeDays, fromDay, toDay },
    summary: {
      ...summary,
      totalErrors: summary.clientErrors + summary.serverErrors,
      averageDurationMs: summary.requests ? Math.round(summary.totalDurationMs / summary.requests) : 0,
    },
    daily,
  };
};

module.exports = {
  API_CLIENT_SCOPES,
  createClient,
  listClients,
  getClient,
  updateClient,
  rotateSecret,
  deactivateClient,
  issueToken,
  authenticateRequest,
  enforceQuota,
  recordRequestStart,
  recordRequestFinish,
  getUsage,
  _internal: { hashSecret, verifySecret, normalizeScopes, clientView, dayKeyFor, daysAgoKey },
};
