/* global fetch */
const httpStatus = require('http-status');
const config = require('../../config/config');
const logger = require('../../config/logger');
const ApiError = require('../../utils/ApiError');
const { normalizePhone } = require('./phone');

const sendWhatsApp = async (to, text) => {
  const phone = normalizePhone(to, config.notifications.sms.defaultCountryCode);
  if (!phone) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'A valid mobile number is required for WhatsApp',
      true,
      '',
      'WHATSAPP_RECIPIENT_INVALID'
    );
  }

  if (config.notifications.mock) {
    logger.info(`Mock WhatsApp to ${phone}`);
    return { provider: 'mock', to: phone, id: `mock-whatsapp-${Date.now()}` };
  }

  const { accessToken, phoneNumberId, apiUrl } = config.notifications.whatsapp;
  if (!accessToken || !phoneNumberId) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'WhatsApp provider is not configured',
      true,
      '',
      'WHATSAPP_PROVIDER_NOT_CONFIGURED'
    );
  }

  const response = await fetch(`${apiUrl}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phone,
      type: 'text',
      text: { preview_url: false, body: String(text).slice(0, 4096) },
    }),
  });
  if (!response.ok) {
    throw new ApiError(
      httpStatus.BAD_GATEWAY,
      'WhatsApp provider rejected the message',
      true,
      '',
      'WHATSAPP_PROVIDER_ERROR'
    );
  }
  const data = await response.json();
  return { provider: 'meta', to: phone, id: data.messages && data.messages[0] ? data.messages[0].id : null };
};

module.exports = { sendWhatsApp, normalizePhone };
