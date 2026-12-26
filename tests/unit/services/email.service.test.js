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
    expect(message.html).toContain('Zim Tourism');
    expect(message.html).toContain('Reset password');
    expect(message.html).toContain(`${config.clientUrl}/reset-password?token=reset-token`);
  });

  test('builds the email-change confirmation link for the proposed address', async () => {
    await emailService.sendEmailChangeVerificationEmail('new@example.com', 'change+token');

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const message = transport.sendMail.mock.calls[0][0];
    expect(message.to).toBe('new@example.com');
    expect(message.text).toContain(`${config.clientUrl}/email-change/confirm?token=change%2Btoken`);
    expect(message.html).toContain(`${config.clientUrl}/email-change/confirm?token=change%2Btoken`);
    expect(message.html).toContain('Confirm email address');
  });

  test('notifies the old address about a requested email change without a token', async () => {
    await emailService.sendEmailChangeNoticeEmail('old@example.com', 'new@example.com');

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const message = transport.sendMail.mock.calls[0][0];
    expect(message.to).toBe('old@example.com');
    expect(message.text).toContain('new@example.com');
    expect(message.text).not.toContain('token=');
    expect(message.html).toContain('new@example.com');
    expect(message.html).not.toContain('token=');
  });

  test('builds the email-verification link from CLIENT_URL', async () => {
    await emailService.sendVerificationEmail('traveller@example.com', 'verify-token');

    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    const message = transport.sendMail.mock.calls[0][0];
    expect(message.to).toBe('traveller@example.com');
    expect(message.text).toContain(`${config.clientUrl}/verify-email?token=verify-token`);
    expect(message.text).not.toContain('link-to-app');
    expect(message.subject).toBe('Email Verification');
    expect(message.html).toContain('Zim Tourism');
    expect(message.html).toContain(`${config.clientUrl}/verify-email?token=verify-token`);
    expect(message.html).toContain('Verify email address');
  });
});

describe('email.service delivery safeguards', () => {
  test('passes the bounded SMTP timeouts to the transport', () => {
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionTimeout: config.email.smtp.connectionTimeout,
        greetingTimeout: config.email.smtp.greetingTimeout,
        socketTimeout: config.email.smtp.socketTimeout,
      })
    );
  });

  test('detects the capture-only Mailtrap sandbox host', () => {
    expect(emailService.isCaptureOnlySmtpHost('sandbox.smtp.mailtrap.io')).toBe(true);
    expect(emailService.isCaptureOnlySmtpHost('live.smtp.mailtrap.io')).toBe(false);
    expect(emailService.isCaptureOnlySmtpHost('smtp.example.com')).toBe(false);
    expect(emailService.isCaptureOnlySmtpHost(undefined)).toBe(false);
  });

  test('detects placeholder EMAIL_FROM domains', () => {
    expect(emailService.isPlaceholderFromAddress('bookings@example.com')).toBe(true);
    expect(emailService.isPlaceholderFromAddress('Zim Tourism <info@example.org>')).toBe(true);
    expect(emailService.isPlaceholderFromAddress('info@tourism.example.net')).toBe(false);
    expect(emailService.isPlaceholderFromAddress('info@zimbabwetourism.co.zw')).toBe(false);
  });
});
