/* eslint-disable no-param-reassign */
/* global fetch */
const crypto = require('crypto');
const httpStatus = require('http-status');
const config = require('../../config/config');
const ApiError = require('../../utils/ApiError');

const REQUEST_TIMEOUT_MS = 15000;
const MOBILE_MONEY_METHODS = ['ecocash', 'onemoney'];
const EXPRESS_METHODS = [...MOBILE_MONEY_METHODS, 'innbucks'];

const isExpressMethod = (method) => EXPRESS_METHODS.includes(method);
const isMobileMoneyMethod = (method) => MOBILE_MONEY_METHODS.includes(method);
const endpointForMethod = (method) => (isExpressMethod(method) ? '/remotetransaction' : '/initiatetransaction');

const sha512 = (value) => crypto.createHash('sha512').update(value).digest('hex').toUpperCase();

const amountToMajor = (amountMinor) => (amountMinor / 100).toFixed(2);

const majorToMinor = (amount) => {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
};

/**
 * Build the Paynow hash for an ordered list of values. Paynow concatenates the
 * values (URL-decoded, in message order) with the integration key and returns a
 * SHA-512 digest in upper case.
 */
const signValues = (values, key = config.payments.paynow.integrationKey) => {
  if (!key) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'Paynow is not configured',
      true,
      '',
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    );
  }
  return sha512(`${values.join('')}${key}`);
};

const buildHash = (fields, key) =>
  signValues(
    fields.map((field) => String(field.value)),
    key
  );

const safeDecode = (value) => {
  try {
    return decodeURIComponent(String(value).replace(/\+/g, ' '));
  } catch (error) {
    return String(value);
  }
};

/**
 * Parse an application/x-www-form-urlencoded payload without losing field order.
 * Paynow's hash covers the values in the order they were sent.
 */
const parseOrderedForm = (raw) => {
  const pairs = [];
  String(raw || '')
    .replace(/^\?/, '')
    .split('&')
    .filter(Boolean)
    .forEach((part) => {
      const index = part.indexOf('=');
      const key = safeDecode(index === -1 ? part : part.slice(0, index));
      const value = safeDecode(index === -1 ? '' : part.slice(index + 1));
      pairs.push([key, value]);
    });
  return pairs;
};

const toObject = (pairs) =>
  pairs.reduce((result, [key, value]) => {
    if (key) result[key] = value;
    return result;
  }, {});

const timingSafeEqual = (left, right) => {
  const a = Buffer.from(String(left).toUpperCase());
  const b = Buffer.from(String(right).toUpperCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const verifyHashPairs = (pairs, key = config.payments.paynow.integrationKey) => {
  const hashIndex = pairs.findIndex(([name]) => name.toLowerCase() === 'hash');
  if (hashIndex === -1) return false;
  const received = pairs[hashIndex][1];
  const values = pairs.filter(([name]) => name.toLowerCase() !== 'hash').map(([, value]) => value);
  return timingSafeEqual(signValues(values, key), received);
};

const verifyHash = (raw, key) => verifyHashPairs(parseOrderedForm(raw), key);

const assertConfigured = () => {
  if (!config.payments.paynow.integrationId || !config.payments.paynow.integrationKey) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'Paynow is not configured',
      true,
      '',
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    );
  }
};

const parseResponse = async (response) => {
  const text = await response.text();
  const pairs = parseOrderedForm(text);
  if (!response.ok) {
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      `Paynow returned HTTP ${response.status}`,
      true,
      '',
      'PAYMENT_PROVIDER_ERROR'
    );
  }
  if (pairs.length === 0) {
    throw new ApiError(httpStatus.BAD_GATEWAY, 'Paynow returned an empty response', true, '', 'PAYMENT_PROVIDER_ERROR');
  }
  const data = toObject(pairs);
  const hasHash = pairs.some(([name]) => name.toLowerCase() === 'hash');
  if (hasHash && !verifyHashPairs(pairs)) {
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      'Paynow response hash could not be verified',
      true,
      '',
      'PAYMENT_PROVIDER_INVALID_RESPONSE'
    );
  }
  // Paynow's validation errors (missing fields, duplicate reference, test-mode
  // restrictions) come back as status=Error with no hash. Surface the provider
  // message instead of disguising it as a hash failure.
  if (!hasHash && String(data.status || '').toLowerCase() !== 'error') {
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      'Paynow response hash could not be verified',
      true,
      '',
      'PAYMENT_PROVIDER_INVALID_RESPONSE'
    );
  }
  return data;
};

const post = async (path, fields) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.payments.paynow.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
      signal: controller.signal,
    });
    return await parseResponse(response);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      `Unable to reach Paynow: ${error.message}`,
      true,
      '',
      'PAYMENT_PROVIDER_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }
};

const mapStatus = (status) => {
  const normalized = String(status || '')
    .trim()
    .toLowerCase();
  if (normalized === 'paid' || normalized === 'awaiting delivery') return 'succeeded';
  if (normalized === 'cancelled' || normalized === 'canceled') return 'cancelled';
  if (normalized === 'failed' || normalized === 'error') return 'failed';
  if (normalized === 'refunded') return 'refunded';
  if (normalized === 'created' || normalized === 'sent' || normalized === 'pending') return 'processing';
  return 'requires_action';
};

const initiateFields = ({ payment, user, method, phone, returnUrl }) => {
  const fields = [
    { name: 'id', value: config.payments.paynow.integrationId },
    { name: 'reference', value: payment.reference },
    { name: 'amount', value: amountToMajor(payment.amountMinor) },
    {
      name: 'additionalinfo',
      value:
        payment.metadata && payment.metadata.giftCardOrderId
          ? `Gift card order (${payment.reference})`
          : `Booking ${payment.booking} (${payment.reference})`,
    },
    { name: 'returnurl', value: returnUrl || config.payments.paynow.returnUrl },
    { name: 'resulturl', value: config.payments.paynow.resultUrl },
    { name: 'authemail', value: user && user.email ? user.email : '' },
    { name: 'status', value: 'Message' },
  ];
  if (isExpressMethod(method)) {
    const subscriberPhone = phone || (user && user.phone) || '';
    if (isMobileMoneyMethod(method) || subscriberPhone) {
      fields.push({ name: 'phone', value: subscriberPhone });
    }
    fields.push({ name: 'method', value: method });
  }
  return fields;
};

const createPayment = async ({ payment, user, method, phone, returnUrl }) => {
  assertConfigured();

  const fields = initiateFields({ payment, user, method, phone, returnUrl });
  const hash = buildHash(fields);
  const body = fields.concat([{ name: 'hash', value: hash }]).reduce((result, field) => {
    result[field.name] = field.value;
    return result;
  }, {});

  const data = await post(endpointForMethod(method), body);
  const status = String(data.status || '').toLowerCase();
  if (status !== 'ok') {
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      data.error || 'Paynow rejected the transaction',
      true,
      '',
      'PAYMENT_PROVIDER_ERROR'
    );
  }

  const authorizationCode = data.authorizationcode || null;
  const authorizationExpires = data.authorizationexpires || null;
  let instructions = data.instructions || null;
  if (!instructions && isMobileMoneyMethod(method)) {
    instructions = 'Approve the payment prompt on the phone number provided.';
  }
  if (!instructions && method === 'innbucks' && authorizationCode) {
    instructions = `Open the InnBucks app and use authorization code ${authorizationCode}.`;
  }

  return {
    providerPaymentId: data.paynowreference || payment.reference,
    providerReference: payment.reference,
    providerStatus: data.status,
    status: 'requires_action',
    pollUrl: data.pollurl || null,
    redirectUrl: data.browserurl || data.redirecturl || null,
    instructions,
    authorizationCode,
    authorizationExpires,
    raw: data,
  };
};

const retrievePayment = async (payment) => {
  if (!payment.pollUrl) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'This Paynow payment has no poll URL to check',
      true,
      '',
      'PAYMENT_NOT_SYNCABLE'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(payment.pollUrl, { method: 'POST', signal: controller.signal });
    const data = await parseResponse(response);
    if (String(data.status || '').toLowerCase() === 'error') {
      throw new ApiError(
        httpStatus.BAD_GATEWAY,
        data.error || 'Paynow could not return the transaction status',
        true,
        '',
        'PAYMENT_PROVIDER_ERROR'
      );
    }
    const status = mapStatus(data.status);
    const amountMinor = majorToMinor(data.amount);
    return {
      status,
      providerStatus: data.status,
      providerPaymentId: data.paynowreference || payment.providerPaymentId,
      amountMinor,
      currency: payment.currency,
      raw: data,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      `Unable to poll Paynow: ${error.message}`,
      true,
      '',
      'PAYMENT_PROVIDER_ERROR'
    );
  } finally {
    clearTimeout(timer);
  }
};

const refundPayment = async () => {
  throw new ApiError(
    httpStatus.CONFLICT,
    'Paynow does not expose an automated refund API; record the refund manually and mark it complete',
    true,
    '',
    'PAYMENT_PROVIDER_REFUND_UNSUPPORTED'
  );
};

const retrieveRefund = async () => {
  throw new ApiError(
    httpStatus.CONFLICT,
    'Paynow refunds are processed manually',
    true,
    '',
    'PAYMENT_PROVIDER_REFUND_UNSUPPORTED'
  );
};

const createTransfer = async () => {
  throw new ApiError(
    httpStatus.CONFLICT,
    'Paynow does not expose an automated payout API; use the manual payout flow',
    true,
    '',
    'PAYMENT_PROVIDER_PAYOUT_UNSUPPORTED'
  );
};

const parseWebhook = (rawBody, { verify = true } = {}) => {
  const pairs = parseOrderedForm(rawBody.toString('utf8'));
  const data = toObject(pairs);
  if (verify && !verifyHashPairs(pairs)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid Paynow webhook hash', true, '', 'PAYMENT_WEBHOOK_INVALID_SIGNATURE');
  }
  return {
    eventId: data.hash,
    type: `paynow.${String(data.status || 'update').toLowerCase()}`,
    data,
    status: mapStatus(data.status),
    amountMinor: majorToMinor(data.amount),
    reference: data.reference,
    providerPaymentId: data.paynowreference || null,
  };
};

module.exports = {
  createPayment,
  retrievePayment,
  refundPayment,
  retrieveRefund,
  createTransfer,
  parseWebhook,
  verifyHash,
  buildHash,
  isExpressMethod,
  isMobileMoneyMethod,
  endpointForMethod,
  parseOrderedForm,
  mapStatus,
  amountToMajor,
  majorToMinor,
  signValues,
};
