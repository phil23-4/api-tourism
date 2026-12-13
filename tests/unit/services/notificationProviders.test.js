const config = require('../../../src/config/config');
const smsProvider = require('../../../src/services/notifications/sms.provider');
const whatsappProvider = require('../../../src/services/notifications/whatsapp.provider');
const { normalizePhone } = require('../../../src/services/notifications/phone');

describe('notification phone providers', () => {
  test('normalizes local and international numbers', () => {
    expect(normalizePhone('0771234567')).toBe('+263771234567');
    expect(normalizePhone('+263 77 123 4567')).toBe('+263771234567');
    expect(normalizePhone('00263771234567')).toBe('+263771234567');
    expect(normalizePhone('')).toBeNull();
  });

  test('uses the deterministic mock in test mode', async () => {
    expect(config.notifications.mock).toBe(true);
    await expect(smsProvider.sendSms('0771234567', 'hello')).resolves.toMatchObject({
      provider: 'mock',
      to: '+263771234567',
    });
    await expect(whatsappProvider.sendWhatsApp('0771234567', 'hello')).resolves.toMatchObject({
      provider: 'mock',
      to: '+263771234567',
    });
  });
});
