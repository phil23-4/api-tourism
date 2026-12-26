/* eslint-disable global-require */
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({
    sendMail: jest.fn(),
    verify: jest.fn().mockResolvedValue(true),
  })),
}));

const mockMailtrapTransport = jest.fn(() => ({ sendMail: jest.fn() }));
jest.mock('mailtrap', () => ({
  MailtrapTransport: (options) => mockMailtrapTransport(options),
}));

// Config validation needs these present; CI sets them but a bare local run does
// not, so provide them for this file and restore afterwards.
const REQUIRED_ENV = {
  JWT_SECRET: 'ci-test-secret-change-me',
  MONGODB_TEST_URL: 'mongodb://127.0.0.1:27017/zim_tourism_test',
};

// The transport is chosen once when the module loads, so each case resets the
// module registry and re-requires the service after setting the environment.
const loadService = () => {
  jest.resetModules();
  return require('../../../src/services/email.service');
};

describe('email.service Mailtrap API transport', () => {
  const original = {
    MAILTRAP_TOKEN: process.env.MAILTRAP_TOKEN,
    MAILTRAP_CATEGORY: process.env.MAILTRAP_CATEGORY,
  };
  const originalRequired = {
    JWT_SECRET: process.env.JWT_SECRET,
    MONGODB_TEST_URL: process.env.MONGODB_TEST_URL,
  };

  const restoreEnv = () => {
    Object.entries(original).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  };

  beforeAll(() => {
    Object.assign(process.env, REQUIRED_ENV);
  });

  afterAll(() => {
    Object.entries(originalRequired).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(() => {
    mockMailtrapTransport.mockClear();
    delete process.env.MAILTRAP_TOKEN;
    delete process.env.MAILTRAP_CATEGORY;
  });

  afterEach(restoreEnv);

  test('uses the Mailtrap transport when MAILTRAP_TOKEN is set', () => {
    process.env.MAILTRAP_TOKEN = 'mt-api-token';

    const service = loadService();
    const nodemailer = require('nodemailer');

    expect(mockMailtrapTransport).toHaveBeenCalledWith({ token: 'mt-api-token' });
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(1);
    expect(service.transport).toBe(nodemailer.createTransport.mock.results[0].value);
  });

  test('passes MAILTRAP_CATEGORY through to sendMail', async () => {
    process.env.MAILTRAP_TOKEN = 'mt-api-token';
    process.env.MAILTRAP_CATEGORY = 'Integration Test';

    const service = loadService();
    const nodemailer = require('nodemailer');
    const transport = nodemailer.createTransport.mock.results[0].value;

    await service.sendEmail('traveller@example.com', 'Subject', 'Body');
    expect(transport.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'traveller@example.com',
        subject: 'Subject',
        text: 'Body',
        category: 'Integration Test',
      })
    );
  });

  test('falls back to the SMTP transport when MAILTRAP_TOKEN is not set', () => {
    const service = loadService();
    const nodemailer = require('nodemailer');

    expect(mockMailtrapTransport).not.toHaveBeenCalled();
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(1);
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ connectionTimeout: expect.any(Number) })
    );
    expect(service.transport).toBe(nodemailer.createTransport.mock.results[0].value);
  });
});
