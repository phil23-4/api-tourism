const nodemailer = require('nodemailer');
const config = require('../../../src/config/config');

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({
    sendMail: jest.fn(),
    verify: jest.fn().mockResolvedValue(true),
  })),
}));

const emailService = require('../../../src/services/email.service');

const transport = nodemailer.createTransport.mock.results[0].value;

describe('email.service links', () => {
  beforeEach(() => {
    transport.sendMail.mockClear();
  });

  test('builds the reset-password link from CLIENT_URL', async () => {
    await emailService.sendResetPasswordEmail('traveller@example.com', 'reset-token');

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const message = transport.sendMail.mock.calls[0][0];
    expect(message.to).toBe('traveller@example.com');
    expect(message.text).toContain(`${config.clientUrl}/reset-password?token=reset-token`);
    expect(message.text).not.toContain('link-to-app');
  });

  test('builds the email-verification link from CLIENT_URL', async () => {
    await emailService.sendVerificationEmail('traveller@example.com', 'verify-token');

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const message = transport.sendMail.mock.calls[0][0];
    expect(message.to).toBe('traveller@example.com');
    expect(message.text).toContain(`${config.clientUrl}/verify-email?token=verify-token`);
    expect(message.text).not.toContain('link-to-app');
  });
});
