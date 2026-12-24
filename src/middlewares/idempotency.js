const crypto = require('crypto');
const httpStatus = require('http-status');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { redactUrl } = require('../config/morgan');
const { IdempotencyKey } = require('../models');

const HEADER = 'Idempotency-Key';
const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const TTL_MS = 24 * 60 * 60 * 1000;

const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => ({ ...result, [key]: canonicalize(value[key]) }), {});
  }
  return value;
};

const requestHash = (req) => {
  const payload = { method: req.method, path: req.originalUrl || req.url, body: canonicalize(req.body || {}) };
  if (req.file && req.file.buffer) {
    payload.fileSha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  }
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
};

const idempotency = async (req, res, next) => {
  const key = req.get(HEADER);
  if (!key) return next();

  // eslint-disable-next-line security/detect-possible-timing-attacks
  if (!KEY_PATTERN.test(key)) {
    return next(
      new ApiError(httpStatus.BAD_REQUEST, 'Idempotency-Key must be 8-128 characters', true, '', 'IDEMPOTENCY_KEY_INVALID')
    );
  }
  if (!req.user) {
    return next(new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate', true, '', 'UNAUTHORIZED'));
  }

  const hash = requestHash(req);
  const scope = { user: req.user.id, key };
  const expiry = new Date(Date.now() + TTL_MS);

  const replay = (record) => {
    res.set('Idempotent-Replayed', 'true');
    if (record.contentType) res.set('Content-Type', record.contentType);
    return res.status(record.responseStatus).send(record.responseBody);
  };

  let record;
  try {
    record = await IdempotencyKey.create({
      ...scope,
      method: req.method,
      path: redactUrl(req.originalUrl || req.url || ''),
      requestHash: hash,
      expiresAt: expiry,
    });
  } catch (error) {
    if (error.code !== 11000) return next(error);

    const existing = await IdempotencyKey.findOne(scope);
    if (!existing) return next(error);
    // Both values are SHA-256 digests, not secrets.
    // eslint-disable-next-line security/detect-possible-timing-attacks
    if (existing.requestHash !== hash) {
      return next(
        new ApiError(
          httpStatus.CONFLICT,
          'Idempotency-Key was already used with a different request body',
          true,
          '',
          'IDEMPOTENCY_KEY_REUSED'
        )
      );
    }
    if (existing.state === 'completed') return replay(existing);

    if (existing.state === 'retryable') {
      const resumed = await IdempotencyKey.findOneAndUpdate(
        { _id: existing._id, state: 'retryable' },
        { $set: { state: 'processing', expiresAt: expiry } },
        { returnDocument: 'after' }
      );
      if (!resumed) {
        return next(
          new ApiError(
            httpStatus.CONFLICT,
            'A request with this Idempotency-Key is still in progress',
            true,
            '',
            'IDEMPOTENCY_IN_PROGRESS'
          )
        );
      }
      record = resumed;
    } else {
      // A processing record whose handler disappeared has an unknown outcome.
      // Never delete it and rerun the mutation: that can duplicate a committed
      // write. It remains IN_PROGRESS (and expires at the TTL) until an
      // explicit retryable outcome is recorded.
      return next(
        new ApiError(
          httpStatus.CONFLICT,
          'A request with this Idempotency-Key is still in progress',
          true,
          '',
          'IDEMPOTENCY_IN_PROGRESS'
        )
      );
    }
  }

  req.idempotencyKey = key;
  req.idempotencyRecordId = record._id;

  // Capture the response before it is written. Successful responses are stored
  // for replay. A 5xx/timeout is a retryable outcome, not a release of the key:
  // the same request may retry while a changed request is rejected. Definitive
  // 4xx failures release the key so the client can correct and retry.
  const originalSend = res.send.bind(res);
  const sendOriginal = (payload) => {
    res.send = originalSend;
    return originalSend(payload);
  };
  res.send = function sendWithIdempotency(body) {
    const status = res.statusCode;
    const contentType = res.getHeader('content-type');
    let save;
    if (status >= 200 && status < 300) {
      save = IdempotencyKey.updateOne(
        { _id: record._id, state: 'processing' },
        { $set: { state: 'completed', responseStatus: status, responseBody: body, contentType } }
      ).then((result) => {
        if (!result.matchedCount) throw new Error('The idempotency completion record no longer exists');
      });
    } else if (status >= 500 || status === 408) {
      save = IdempotencyKey.updateOne(
        { _id: record._id, state: 'processing' },
        { $set: { state: 'retryable', responseStatus: status, responseBody: body, contentType } }
      ).then((result) => {
        if (!result.matchedCount) throw new Error('The idempotency retry record no longer exists');
      });
    } else {
      save = IdempotencyKey.deleteOne({ _id: record._id }).then((result) => {
        if (!result.deletedCount) throw new Error('The idempotency failure record no longer exists');
      });
    }

    save.then(
      () => sendOriginal(body),
      (error) => {
        logger.error(
          `Unable to persist idempotency outcome for ${req.method} ${req.originalUrl || req.url}: ${error.message}`,
          {
            requestId: req.id,
          }
        );
        if (res.headersSent) {
          sendOriginal(body);
          return;
        }
        res.statusCode = httpStatus.INTERNAL_SERVER_ERROR;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        sendOriginal(
          JSON.stringify({
            code: httpStatus.INTERNAL_SERVER_ERROR,
            errorCode: 'IDEMPOTENCY_COMPLETION_FAILED',
            message:
              'The request outcome could not be persisted. Retry with the same Idempotency-Key after the service recovers.',
          })
        );
      }
    );
    return res;
  };

  return next();
};

module.exports = idempotency;
