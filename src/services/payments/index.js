const httpStatus = require('http-status');
const config = require('../../config/config');
const ApiError = require('../../utils/ApiError');
const stripeProvider = require('./stripe.provider');
const paynowProvider = require('./paynow.provider');
const mockProvider = require('./mock.provider');

const PROVIDERS = ['stripe', 'paynow'];

const assertProvider = (name) => {
  if (!PROVIDERS.includes(name)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Unsupported payment provider: ${name}`,
      true,
      '',
      'PAYMENT_PROVIDER_UNSUPPORTED'
    );
  }
};

const getProvider = (name) => {
  assertProvider(name);
  if (config.payments.mock) return mockProvider;
  return name === 'stripe' ? stripeProvider : paynowProvider;
};

const supportedCurrencies = (name) => {
  assertProvider(name);
  return config.payments[name].supportedCurrencies;
};

const supportsCurrency = (name, currency) => supportedCurrencies(name).includes(currency);

/**
 * A provider is usable when the mock is enabled or the required credentials
 * exist. Callers turn false into a 503 with a stable error code.
 */
const isConfigured = (name) => {
  assertProvider(name);
  if (config.payments.mock) return true;
  if (name === 'stripe') return Boolean(config.payments.stripe.secretKey);
  return Boolean(config.payments.paynow.integrationId && config.payments.paynow.integrationKey);
};

const DEFAULT_METHODS = {
  stripe: ['card', 'other'],
  paynow: ['ecocash', 'onemoney', 'innbucks', 'paynow'],
};

const defaultMethod = (provider) => (provider === 'stripe' ? 'card' : 'paynow');

const isValidMethod = (provider, method) => DEFAULT_METHODS[provider].includes(method);
const isMobileMoneyMethod = (provider, method) => provider === 'paynow' && paynowProvider.isMobileMoneyMethod(method);

module.exports = {
  PROVIDERS,
  getProvider,
  supportedCurrencies,
  supportsCurrency,
  isConfigured,
  defaultMethod,
  isValidMethod,
  isMobileMoneyMethod,
  methods: DEFAULT_METHODS,
  stripeProvider,
  paynowProvider,
  mockProvider,
};
