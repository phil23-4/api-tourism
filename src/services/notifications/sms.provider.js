/* global fetch */
const httpStatus = require('http-status');
const config = require('../../config/config');
const logger = require('../../config/logger');
const ApiError = require('../../utils/ApiError');
const { normalizePhone } = require('./phone');

const sendSms = async (to, text) => {
  const phone = normalizePhone(to, config.notifications.sms.defaultCountryCode);
  if (!phone) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'A valid mobile number is required for SMS',
      true,
      '',
      'SMS_RECIPIENT_INVALID'
    );
  }

  if (config.notifications.mock) {
    logger.info(`Mock SMS to ${phone}`);
    return { provider: 'mock', to: phone, id: `mock-sms-${Date.now()}` };
  }

  const { accountSid, authToken, from } = config.notifications.sms;
  if (!accountSid || !authToken || !from) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'SMS provider is not configured',
      true,
      '',
      'SMS_PROVIDER_NOT_CONFIGURED'
    );
  }

  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: phone, From: from, Body: String(text).slice(0, 1600) }),
  });
  if (!response.ok) {
    throw new ApiError(httpStatus.BAD_GATEWAY, 'SMS provider rejected the message', true, '', 'SMS_PROVIDER_ERROR');
  }
  const data = await response.json();
  return { provider: 'twilio', to: phone, id: data.sid };
};

module.exports = { sendSms, normalizePhone };
