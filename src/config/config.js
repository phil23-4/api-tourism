/* eslint-disable no-restricted-syntax */
const dotenv = require('dotenv');
const path = require('path');
const Joi = require('joi');
const { loadRuntimeSecrets } = require('./runtimeSecrets');

// Tests point DOTENV_CONFIG_PATH at an empty fixture so a developer's local
// .env (which may contain production settings) cannot change test behavior.
// Production never reads repository .env files: the platform injects runtime
// secrets, or SECRETS_DIR / NAME_FILE points at secret-store-mounted files.
const isProductionEnv = process.env.NODE_ENV === 'production';
loadRuntimeSecrets({
  env: process.env,
  directory: process.env.SECRETS_DIR || (isProductionEnv ? '/run/secrets' : undefined),
});
if (!isProductionEnv) {
  const envFile = process.env.DOTENV_CONFIG_PATH || path.join(__dirname, '../../.env');
  dotenv.config({ path: envFile, quiet: true });
}

const parseMfaPreviousKeys = (value, helpers) => {
  if (!value) return undefined;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    return helpers.error('any.invalid');
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return helpers.error('any.invalid');
  if (Object.keys(parsed).length > 20) return helpers.error('any.invalid');
  for (const [id, key] of Object.entries(parsed)) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || typeof key !== 'string' || key.length < 32) {
      return helpers.error('any.invalid');
    }
  }
  return parsed;
};

const envVarsSchema = Joi.object()
  .keys({
    NODE_ENV: Joi.string().valid('production', 'development', 'test').required(),
    PORT: Joi.number().default(3000),
    MONGODB_URL: Joi.string().uri().empty('').optional().description('Mongo DB url'),
    MONGODB_ATLAS_URL: Joi.string().uri().empty('').optional().description('Optional Mongo DB Atlas fallback url'),
    MONGODB_TEST_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Dedicated test database url; database name must end with _test'),
    SECRETS_DIR: Joi.string().optional().description('Managed secret-store mount containing credential files'),
    MONGODB_CONNECT_RETRIES: Joi.number().integer().min(1).default(5),
    MONGODB_CONNECT_RETRY_DELAY_MS: Joi.number().integer().min(0).default(5000),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: Joi.number().integer().min(1).default(5000),
    SHUTDOWN_TIMEOUT_MS: Joi.number().integer().min(1).default(10000),
    DELETED_RETENTION_DAYS: Joi.number().integer().min(1).default(90),
    PRIVACY_REQUEST_DUE_DAYS: Joi.number()
      .integer()
      .min(1)
      .max(90)
      .default(30)
      .description('Target response window in days for a data-subject privacy request'),
    PRIVACY_REQUEST_RETENTION_DAYS: Joi.number()
      .integer()
      .min(30)
      .max(3650)
      .default(1095)
      .description('Retention in days for privacy request records (TTL expireAt)'),
    BOOKING_HOLD_MINUTES: Joi.number().integer().min(1).default(15),
    BOOKING_FREE_CANCELLATION_HOURS: Joi.number().integer().min(0).default(48),
    BOOKING_REFUND_PERCENTAGE: Joi.number().min(0).max(100).default(100),
    NOTIFICATION_MAX_ATTEMPTS: Joi.number().integer().min(1).default(5),
    NOTIFICATION_BATCH_SIZE: Joi.number().integer().min(1).max(1000).default(100),
    NOTIFICATION_RETRY_BASE_SECONDS: Joi.number().integer().min(1).default(60),
    NOTIFICATION_LOCK_TIMEOUT_MINUTES: Joi.number().integer().min(1).default(10),
    UNSUBSCRIBE_TOKEN_MINUTES: Joi.number().integer().min(1).max(1440).default(60),
    REMINDER_HOURS_BEFORE_DEPARTURE: Joi.number().integer().min(1).default(24),
    REVIEW_REQUEST_DELAY_HOURS: Joi.number().integer().min(0).default(24),
    NOTIFICATIONS_MOCK: Joi.boolean()
      .default(false)
      .description('Use deterministic SMS/WhatsApp adapters; never allowed in production'),
    SMS_ENABLED: Joi.boolean().default(false).description('Enable the SMS notification channel'),
    SMS_PROVIDER: Joi.string().valid('twilio').default('twilio'),
    SMS_DEFAULT_COUNTRY_CODE: Joi.string().default('+263'),
    TWILIO_ACCOUNT_SID: Joi.string().empty('').optional(),
    TWILIO_AUTH_TOKEN: Joi.string().empty('').optional(),
    TWILIO_SMS_FROM: Joi.string().empty('').optional(),
    WHATSAPP_ENABLED: Joi.boolean().default(false).description('Enable the WhatsApp notification channel'),
    WHATSAPP_ACCESS_TOKEN: Joi.string().empty('').optional(),
    WHATSAPP_PHONE_NUMBER_ID: Joi.string().empty('').optional(),
    WHATSAPP_API_URL: Joi.string().uri().default('https://graph.facebook.com/v20.0'),
    PAYMENT_HOLD_MINUTES: Joi.number()
      .integer()
      .min(1)
      .default(30)
      .description('How long a booking hold is extended while a payment is in progress'),
    PAYMENTS_MOCK: Joi.boolean()
      .default(false)
      .description('Use the deterministic mock payment provider; never allowed in production'),
    PAYMENT_RECONCILE_STALE_MINUTES: Joi.number()
      .integer()
      .min(1)
      .default(15)
      .description('How old an unfinished payment must be before the reconciliation job re-checks it'),
    PAYMENT_RECONCILE_BATCH_SIZE: Joi.number().integer().min(1).max(1000).default(100),
    PAYMENT_WEBHOOK_RETENTION_DAYS: Joi.number()
      .integer()
      .min(1)
      .default(90)
      .description('How long processed webhook event ids are retained for replay protection'),
    PAYMENTS_ALLOW_MANUAL_REFUNDS: Joi.boolean()
      .default(true)
      .description('Allow refunds on rails without an automated refund API to be marked complete by an operator'),
    STRIPE_CAPTURE_METHOD: Joi.string()
      .valid('automatic', 'manual')
      .default('automatic')
      .description('Stripe PaymentIntent capture method'),
    STRIPE_SUPPORTED_CURRENCIES: Joi.string()
      .empty('')
      .default('USD')
      .description('Comma-separated ISO currencies accepted by the Stripe integration'),
    STRIPE_CONNECT_COUNTRY: Joi.string()
      .length(2)
      .uppercase()
      .default('ZW')
      .description('ISO country for Stripe Connect Express payout accounts'),
    STRIPE_CONNECT_REFRESH_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Frontend URL Stripe redirects to when an onboarding link expires'),
    STRIPE_CONNECT_RETURN_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Frontend URL Stripe redirects to after Connect onboarding completes'),
    PAYNOW_INTEGRATION_ID: Joi.string().empty('').optional().description('Paynow integration id'),
    PAYNOW_INTEGRATION_KEY: Joi.string().empty('').optional().description('Paynow integration key'),
    PAYNOW_RESULT_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Public URL Paynow posts transaction updates to; defaults to PUBLIC_API_URL plus /webhooks/paynow'),
    PAYNOW_RETURN_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Public URL the customer returns to after paying; defaults to CLIENT_URL'),
    PAYNOW_BASE_URL: Joi.string()
      .uri()
      .default('https://www.paynow.co.zw/interface')
      .description('Paynow interface base URL'),
    PAYNOW_SUPPORTED_CURRENCIES: Joi.string()
      .empty('')
      .default('USD,ZiG')
      .description('Comma-separated ISO currencies accepted by the Paynow integration'),
    CLIENT_URL: Joi.string().uri().default('http://localhost:3000'),
    PUBLIC_API_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Public base URL of the API, used for provider webhook defaults'),
    CORS_ORIGINS: Joi.string()
      .empty('')
      .custom((value, helpers) => {
        const origins = value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean);
        const invalid = origins.find((origin) => origin !== '*' && !/^https?:\/\/[^/\s]+\/?$/.test(origin));
        if (invalid) return helpers.error('any.invalid');
        return value;
      })
      .messages({
        'any.invalid': '{{#label}} must be a comma-separated list of http(s) origins or *',
      })
      .description('Comma-separated browser origins allowed by CORS; defaults to CLIENT_URL in production'),
    TRUST_PROXY: Joi.number()
      .integer()
      .min(0)
      .max(10)
      .default(0)
      .description('Number of reverse proxies in front of Express (0 disables trust proxy)'),
    HTTP_REQUEST_TIMEOUT_MS: Joi.number()
      .integer()
      .min(1000)
      .max(600000)
      .default(30000)
      .description('Maximum time to receive a complete HTTP request'),
    HTTP_HEADERS_TIMEOUT_MS: Joi.number()
      .integer()
      .min(1000)
      .max(600000)
      .default(15000)
      .description('Maximum time to receive request headers; must not exceed HTTP_REQUEST_TIMEOUT_MS'),
    HTTP_KEEP_ALIVE_TIMEOUT_MS: Joi.number()
      .integer()
      .min(1)
      .max(600000)
      .default(5000)
      .description('Idle keep-alive timeout for HTTP connections'),
    HTTP_MAX_HEADERS_COUNT: Joi.number()
      .integer()
      .min(1)
      .max(2000)
      .default(200)
      .description('Maximum number of HTTP request headers'),
    HTTP_BODY_LIMIT: Joi.string()
      .pattern(/^\d{1,7}(?:b|kb|mb)$/i)
      .default('1mb')
      .description('Maximum JSON, urlencoded, and webhook request body size'),
    HTTP_PARAMETER_LIMIT: Joi.number()
      .integer()
      .min(1)
      .max(10000)
      .default(1000)
      .description('Maximum number of urlencoded parameters per request'),
    METRICS_ENABLED: Joi.boolean()
      .default(false)
      .description('Expose Prometheus metrics at /metrics; production requires METRICS_TOKEN'),
    METRICS_TOKEN: Joi.string()
      .empty('')
      .min(16)
      .description('Bearer token required to scrape /metrics when enabled in production'),
    OTEL_ENABLED: Joi.boolean().default(false).description('Enable OpenTelemetry tracing'),
    OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('OTLP/HTTP trace endpoint; defaults to the OTel exporter default'),
    OTEL_SERVICE_NAME: Joi.string().default('zim-tourism-api').description('OpenTelemetry service.name resource'),
    OTEL_SAMPLE_RATE: Joi.number().min(0).max(1).default(0.1).description('Root trace sampling ratio between 0 and 1'),
    OPENAPI_SERVER_URL: Joi.string()
      .uri()
      .empty('')
      .optional()
      .description('Server URL embedded in the generated OpenAPI document'),
    SENTRY_DSN: Joi.string().uri().empty('').optional().description('Optional Sentry DSN for error tracking'),
    SENTRY_ENVIRONMENT: Joi.string().empty('').optional().description('Sentry environment; defaults to NODE_ENV'),
    RELEASE: Joi.string().empty('').optional().description('Release identifier attached to Sentry events'),
    AUDIT_RETENTION_DAYS: Joi.number().integer().min(1).default(365),
    BCRYPT_COST: Joi.number()
      .integer()
      .min(10)
      .max(15)
      .default(10)
      .description('bcrypt cost factor for password hashing; 10 is the minimum production target'),
    MFA_ISSUER: Joi.string().trim().max(100).default('Zim Tourism'),
    MFA_ENCRYPTION_KEY: Joi.string()
      .when('NODE_ENV', {
        is: 'production',
        then: Joi.string().min(32).required().invalid('replace-with-at-least-32-random-characters', Joi.ref('JWT_SECRET')),
        otherwise: Joi.string().empty('').min(32).optional(),
      })
      .messages({
        'any.required': 'MFA_ENCRYPTION_KEY is required in production',
        'any.invalid': 'MFA_ENCRYPTION_KEY must be independent from JWT_SECRET and not a placeholder in production',
      })
      .description('Independent key used to encrypt TOTP secrets and key recovery-code hashes; required in production'),
    MFA_ENCRYPTION_KEY_ID: Joi.string()
      .pattern(/^[A-Za-z0-9_-]{1,32}$/)
      .default('v1')
      .description('Version id written into new MFA ciphertext and recovery-code hashes'),
    MFA_ENCRYPTION_PREVIOUS_KEYS: Joi.string()
      .empty('')
      .optional()
      .custom(parseMfaPreviousKeys)
      .description('JSON object of previous MFA key ids to keys for rotation verification'),
    ADMIN_IP_ALLOWLIST_STATIC_CIDRS: Joi.string()
      .empty('')
      .optional()
      .description('Comma-separated CIDRs always allowed to satisfy the admin IP policy'),
    BULK_OPERATION_MAX_ITEMS: Joi.number().integer().min(1).max(10000).default(1000),
    APPROVAL_DEFAULT_TTL_HOURS: Joi.number().integer().min(1).max(720).default(24),
    EXPORT_RETENTION_DAYS: Joi.number().integer().min(1).max(365).default(7),
    EXPORT_MAX_ROWS: Joi.number().integer().min(1).max(10000000).default(100000),
    EXPORT_LEASE_SECONDS: Joi.number().integer().min(1).max(3600).default(300),
    WORKER_LEASE_SECONDS: Joi.number().integer().min(1).max(3600).default(60),
    WORKER_INPROCESS_ENABLED: Joi.boolean()
      .default(true)
      .description('Run due scheduled jobs from the API process when no external scheduler is configured'),
    WORKER_INPROCESS_INTERVAL_SECONDS: Joi.number().integer().min(5).max(3600).default(60),
    OAUTH_ACCESS_TOKEN_MINUTES: Joi.number().integer().min(1).max(1440).default(60),
    API_CLIENT_DEFAULT_QUOTA_PER_MINUTE: Joi.number().integer().min(1).max(10000).default(60),
    API_CLIENT_DEFAULT_QUOTA_PER_DAY: Joi.number().integer().min(1).max(1000000).default(10000),
    OUTBOUND_WEBHOOK_RETRY_BASE_SECONDS: Joi.number().integer().min(5).max(3600).default(60),
    OUTBOUND_WEBHOOK_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(8),
    OUTBOUND_WEBHOOK_TIMEOUT_MS: Joi.number().integer().min(100).max(30000).default(10000),
    OUTBOUND_WEBHOOK_RETENTION_DAYS: Joi.number().integer().min(1).max(365).default(90),
    REDIS_URL: Joi.string()
      .uri({ scheme: ['redis', 'rediss'] })
      .empty('')
      .optional()
      .description('Optional Redis URL for distributed rate limits, cache, and session listing cache'),
    REDIS_CACHE_TTL_SECONDS: Joi.number().integer().min(1).max(3600).default(30),
    REDIS_SESSION_CACHE_SECONDS: Joi.number().integer().min(1).max(300).default(15),
    MEDIA_ORPHAN_GRACE_HOURS: Joi.number().integer().min(1).max(8760).default(24),
    DB_PASSWORD: Joi.string().description('Database password'),
    JWT_SECRET: Joi.string()
      .required()
      .when('NODE_ENV', {
        is: 'production',
        then: Joi.string()
          .min(32)
          .invalid(
            'thisisasamplesecret',
            'change-me-to-a-long-random-string',
            'replace-with-at-least-32-random-characters',
            'changeme',
            'secret',
            'test-secret'
          )
          .required(),
        otherwise: Joi.string().required(),
      })
      .messages({
        'string.min': '{{#label}} must be at least 32 characters in production',
        'any.invalid': '{{#label}} must not use a sample or placeholder value in production',
      })
      .description('JWT secret key; at least 32 characters and not a sample value in production'),
    JWT_ISSUER: Joi.string().optional().description('Optional JWT issuer claim'),
    JWT_AUDIENCE: Joi.string().optional().description('Optional JWT audience claim'),
    JWT_ACCESS_EXPIRATION_MINUTES: Joi.number().default(30).description('minutes after which access tokens expire'),
    JWT_REFRESH_EXPIRATION_DAYS: Joi.number().default(30).description('days after which refresh tokens expire'),
    JWT_RESET_PASSWORD_EXPIRATION_MINUTES: Joi.number()
      .default(10)
      .description('minutes after which reset password token expires'),
    JWT_VERIFY_EMAIL_EXPIRATION_MINUTES: Joi.number()
      .default(60)
      .description('minutes after which verify email token expires'),
    JWT_REFRESH_ROTATION_GRACE_SECONDS: Joi.number()
      .integer()
      .min(0)
      .max(300)
      .default(10)
      .description(
        'seconds in which a simultaneous refresh may lose the rotation claim without triggering reuse revocation'
      ),
    SMTP_HOST: Joi.string().description('server that will send the emails'),
    SMTP_PORT: Joi.number().description('port to connect to the email server'),
    SMTP_USERNAME: Joi.string().description('username for email server'),
    SMTP_PASSWORD: Joi.string().description('password for email server'),
    SMTP_CONNECTION_TIMEOUT_MS: Joi.number()
      .integer()
      .min(100)
      .max(120000)
      .default(30000)
      .description('timeout for opening an SMTP connection in milliseconds'),
    SMTP_GREETING_TIMEOUT_MS: Joi.number()
      .integer()
      .min(100)
      .max(120000)
      .default(30000)
      .description('timeout for the SMTP greeting in milliseconds'),
    SMTP_SOCKET_TIMEOUT_MS: Joi.number()
      .integer()
      .min(100)
      .max(300000)
      .default(60000)
      .description('timeout for SMTP socket inactivity in milliseconds'),
    EMAIL_FROM: Joi.string().description('the from field in the emails sent by the app'),
    MAILTRAP_TOKEN: Joi.string()
      .empty('')
      .optional()
      .description('Mailtrap Email API token; when set, the Mailtrap transport is used instead of SMTP'),
    MAILTRAP_CATEGORY: Joi.string().empty('').optional().description('Mailtrap category label attached to API sends'),
    CLOUD_NAME: Joi.string().description('the cloud storage provider'),
    CLOUD_API_KEY: Joi.string().description('Cloudinary API Key'),
    CLOUD_API_SECRET: Joi.string().description('Cloudinary Secret'),
    CLOUD_PROJECT: Joi.string().description('Project name to store the files under'),
    STRIPE_SECRET_KEY: Joi.string().description('Stripe secret key'),
    STRIPE_WEBHOOK_SECRET: Joi.string().description('Stripe webhook secret'),
  })
  .or('MONGODB_URL', 'MONGODB_ATLAS_URL', 'MONGODB_TEST_URL')
  .unknown();

const { value: envVars, error } = envVarsSchema.prefs({ errors: { label: 'key' } }).validate(process.env);

if (error) {
  throw new Error(`Config validation error: ${error.message}`);
}

if (envVars.HTTP_HEADERS_TIMEOUT_MS > envVars.HTTP_REQUEST_TIMEOUT_MS) {
  throw new Error('Config validation error: "HTTP_HEADERS_TIMEOUT_MS" must not exceed "HTTP_REQUEST_TIMEOUT_MS"');
}

const databaseUrl = envVars.MONGODB_URL || envVars.MONGODB_ATLAS_URL;

if (envVars.NODE_ENV !== 'test' && !databaseUrl) {
  throw new Error('Config validation error: "MONGODB_URL" or "MONGODB_ATLAS_URL" is required');
}

if (envVars.METRICS_ENABLED && envVars.NODE_ENV === 'production' && !envVars.METRICS_TOKEN) {
  throw new Error('Config validation error: "METRICS_TOKEN" is required when METRICS_ENABLED=true in production');
}

if (
  envVars.METRICS_ENABLED &&
  envVars.NODE_ENV === 'production' &&
  /CHANGE_ME|replace-with|change-me/i.test(envVars.METRICS_TOKEN || '')
) {
  throw new Error('Config validation error: "METRICS_TOKEN" must not be a placeholder in production');
}

if (envVars.OTEL_ENABLED && envVars.NODE_ENV === 'production' && !envVars.OTEL_EXPORTER_OTLP_ENDPOINT) {
  throw new Error('Config validation error: "OTEL_EXPORTER_OTLP_ENDPOINT" is required when OTEL_ENABLED=true in production');
}

if (
  envVars.NODE_ENV === 'production' &&
  envVars.SENTRY_DSN &&
  /CHANGE_ME|examplePublicKey|replace-with/i.test(envVars.SENTRY_DSN)
) {
  throw new Error('Config validation error: "SENTRY_DSN" must not be a placeholder in production');
}

if (envVars.NODE_ENV === 'production' && envVars.RELEASE && /^CHANGE_ME|^replace-with/i.test(envVars.RELEASE)) {
  throw new Error('Config validation error: "RELEASE" must be a real release identifier in production');
}

if (envVars.PAYMENTS_MOCK && envVars.NODE_ENV === 'production') {
  throw new Error('Config validation error: "PAYMENTS_MOCK" cannot be enabled in production');
}

if (envVars.NOTIFICATIONS_MOCK && envVars.NODE_ENV === 'production') {
  throw new Error('Config validation error: "NOTIFICATIONS_MOCK" cannot be enabled in production');
}

if (envVars.NODE_ENV === 'production' && envVars.CORS_ORIGINS) {
  const productionOrigins = envVars.CORS_ORIGINS.split(',').map((origin) => origin.trim());
  if (productionOrigins.includes('*')) {
    throw new Error('Config validation error: "CORS_ORIGINS" cannot include "*" in production');
  }
}

const clientUrl = envVars.CLIENT_URL.replace(/\/+$/, '');
const publicApiUrl = (envVars.PUBLIC_API_URL || `http://localhost:${envVars.PORT}/v1`).replace(/\/+$/, '');

const parseCurrencies = (value) =>
  value
    .split(',')
    .map((currency) => currency.trim())
    .filter(Boolean);

const parseList = (value = '') =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

// Tests never call a live payment gateway. The mock provider is selected for
// NODE_ENV=test unless a test explicitly overrides PAYMENTS_MOCK=false.
const paymentsMock = envVars.PAYMENTS_MOCK || envVars.NODE_ENV === 'test';
const notificationsMock = envVars.NOTIFICATIONS_MOCK || envVars.NODE_ENV === 'test';
// Signing keys are required to verify webhooks. Tests use a deterministic
// fallback so the suite can exercise verification without external secrets.
const stripeWebhookSecret =
  envVars.STRIPE_WEBHOOK_SECRET || (envVars.NODE_ENV === 'test' ? 'test-stripe-webhook-secret' : undefined);
const paynowIntegrationKey =
  envVars.PAYNOW_INTEGRATION_KEY || (envVars.NODE_ENV === 'test' ? 'test-paynow-integration-key' : undefined);

let corsOrigins = ['*'];
if (envVars.CORS_ORIGINS) {
  corsOrigins = envVars.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
} else if (envVars.NODE_ENV === 'production') {
  corsOrigins = [clientUrl];
}

module.exports = {
  env: envVars.NODE_ENV,
  port: envVars.PORT,
  mongoose: {
    url: databaseUrl,
    testUrl: envVars.MONGODB_TEST_URL,
    connectRetries: envVars.MONGODB_CONNECT_RETRIES,
    connectRetryDelayMs: envVars.MONGODB_CONNECT_RETRY_DELAY_MS,
    serverSelectionTimeoutMs: envVars.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
  },
  shutdownTimeoutMs: envVars.SHUTDOWN_TIMEOUT_MS,
  notifications: {
    maxAttempts: envVars.NOTIFICATION_MAX_ATTEMPTS,
    batchSize: envVars.NOTIFICATION_BATCH_SIZE,
    retryBaseSeconds: envVars.NOTIFICATION_RETRY_BASE_SECONDS,
    lockTimeoutMinutes: envVars.NOTIFICATION_LOCK_TIMEOUT_MINUTES,
    unsubscribeTokenMinutes: envVars.UNSUBSCRIBE_TOKEN_MINUTES,
    reminderHoursBeforeDeparture: envVars.REMINDER_HOURS_BEFORE_DEPARTURE,
    reviewRequestDelayHours: envVars.REVIEW_REQUEST_DELAY_HOURS,
    mock: notificationsMock,
    sms: {
      enabled: envVars.SMS_ENABLED,
      provider: envVars.SMS_PROVIDER,
      defaultCountryCode: envVars.SMS_DEFAULT_COUNTRY_CODE,
      accountSid: envVars.TWILIO_ACCOUNT_SID,
      authToken: envVars.TWILIO_AUTH_TOKEN,
      from: envVars.TWILIO_SMS_FROM,
    },
    whatsapp: {
      enabled: envVars.WHATSAPP_ENABLED,
      accessToken: envVars.WHATSAPP_ACCESS_TOKEN,
      phoneNumberId: envVars.WHATSAPP_PHONE_NUMBER_ID,
      apiUrl: envVars.WHATSAPP_API_URL.replace(/\/+$/, ''),
    },
  },
  booking: {
    holdMinutes: envVars.BOOKING_HOLD_MINUTES,
    freeCancellationHours: envVars.BOOKING_FREE_CANCELLATION_HOURS,
    refundPercentage: envVars.BOOKING_REFUND_PERCENTAGE,
  },
  payments: {
    mock: paymentsMock,
    holdMinutes: envVars.PAYMENT_HOLD_MINUTES,
    reconcileStaleMinutes: envVars.PAYMENT_RECONCILE_STALE_MINUTES,
    reconcileBatchSize: envVars.PAYMENT_RECONCILE_BATCH_SIZE,
    webhookRetentionDays: envVars.PAYMENT_WEBHOOK_RETENTION_DAYS,
    allowManualRefunds: envVars.PAYMENTS_ALLOW_MANUAL_REFUNDS,
    stripe: {
      secretKey: envVars.STRIPE_SECRET_KEY,
      webhookSecret: stripeWebhookSecret,
      captureMethod: envVars.STRIPE_CAPTURE_METHOD,
      supportedCurrencies: parseCurrencies(envVars.STRIPE_SUPPORTED_CURRENCIES),
      connect: {
        country: envVars.STRIPE_CONNECT_COUNTRY,
        refreshUrl: envVars.STRIPE_CONNECT_REFRESH_URL || `${clientUrl}/payouts/onboarding/refresh`,
        returnUrl: envVars.STRIPE_CONNECT_RETURN_URL || `${clientUrl}/payouts/onboarding/complete`,
      },
    },
    paynow: {
      integrationId: envVars.PAYNOW_INTEGRATION_ID,
      integrationKey: paynowIntegrationKey,
      resultUrl: envVars.PAYNOW_RESULT_URL || `${publicApiUrl}/webhooks/paynow`,
      returnUrl: envVars.PAYNOW_RETURN_URL || clientUrl,
      baseUrl: envVars.PAYNOW_BASE_URL.replace(/\/+$/, ''),
      supportedCurrencies: parseCurrencies(envVars.PAYNOW_SUPPORTED_CURRENCIES),
    },
  },
  softDelete: {
    retentionDays: envVars.DELETED_RETENTION_DAYS,
    auditRetentionDays: envVars.AUDIT_RETENTION_DAYS,
  },
  privacy: {
    requestDueDays: envVars.PRIVACY_REQUEST_DUE_DAYS,
    requestRetentionDays: envVars.PRIVACY_REQUEST_RETENTION_DAYS,
  },
  operations: {
    maxItems: envVars.BULK_OPERATION_MAX_ITEMS,
  },
  approvals: {
    defaultTtlHours: envVars.APPROVAL_DEFAULT_TTL_HOURS,
  },
  worker: {
    leaseSeconds: envVars.WORKER_LEASE_SECONDS,
    inProcessEnabled: envVars.WORKER_INPROCESS_ENABLED,
    inProcessIntervalMs: envVars.WORKER_INPROCESS_INTERVAL_SECONDS * 1000,
  },
  oauth: {
    accessTokenMinutes: envVars.OAUTH_ACCESS_TOKEN_MINUTES,
  },
  apiClients: {
    defaultQuotaPerMinute: envVars.API_CLIENT_DEFAULT_QUOTA_PER_MINUTE,
    defaultQuotaPerDay: envVars.API_CLIENT_DEFAULT_QUOTA_PER_DAY,
  },
  outboundWebhooks: {
    retryBaseSeconds: envVars.OUTBOUND_WEBHOOK_RETRY_BASE_SECONDS,
    maxAttempts: envVars.OUTBOUND_WEBHOOK_MAX_ATTEMPTS,
    timeoutMs: envVars.OUTBOUND_WEBHOOK_TIMEOUT_MS,
    retentionDays: envVars.OUTBOUND_WEBHOOK_RETENTION_DAYS,
  },
  redis: {
    url: envVars.REDIS_URL || '',
    cacheTtlSeconds: envVars.REDIS_CACHE_TTL_SECONDS,
    sessionCacheSeconds: envVars.REDIS_SESSION_CACHE_SECONDS,
  },
  exports: {
    retentionDays: envVars.EXPORT_RETENTION_DAYS,
    maxRows: envVars.EXPORT_MAX_ROWS,
    leaseSeconds: envVars.EXPORT_LEASE_SECONDS,
  },
  auth: {
    passwordHashCost: envVars.BCRYPT_COST,
  },
  mfa: {
    issuer: envVars.MFA_ISSUER,
    encryptionKey: envVars.MFA_ENCRYPTION_KEY || envVars.JWT_SECRET,
    encryptionKeyId: envVars.MFA_ENCRYPTION_KEY_ID,
    previousEncryptionKeys: envVars.MFA_ENCRYPTION_PREVIOUS_KEYS || {},
  },
  security: {
    adminIpAllowlistStaticCidrs: parseList(envVars.ADMIN_IP_ALLOWLIST_STATIC_CIDRS),
  },
  media: {
    orphanGraceHours: envVars.MEDIA_ORPHAN_GRACE_HOURS,
  },
  clientUrl,
  publicApiUrl,
  cors: {
    origins: corsOrigins,
  },
  trustProxy: envVars.TRUST_PROXY,
  http: {
    requestTimeoutMs: envVars.HTTP_REQUEST_TIMEOUT_MS,
    headersTimeoutMs: envVars.HTTP_HEADERS_TIMEOUT_MS,
    keepAliveTimeoutMs: envVars.HTTP_KEEP_ALIVE_TIMEOUT_MS,
    maxHeadersCount: envVars.HTTP_MAX_HEADERS_COUNT,
    bodyLimit: envVars.HTTP_BODY_LIMIT,
    parameterLimit: envVars.HTTP_PARAMETER_LIMIT,
  },
  metrics: {
    enabled: envVars.METRICS_ENABLED,
    token: envVars.METRICS_TOKEN,
  },
  otel: {
    enabled: envVars.OTEL_ENABLED,
    endpoint: envVars.OTEL_EXPORTER_OTLP_ENDPOINT,
    serviceName: envVars.OTEL_SERVICE_NAME,
    sampleRate: envVars.OTEL_SAMPLE_RATE,
  },
  openapi: {
    serverUrl: envVars.OPENAPI_SERVER_URL || `http://localhost:${envVars.PORT}/v1`,
  },
  sentry: {
    dsn: envVars.SENTRY_DSN,
    environment: envVars.SENTRY_ENVIRONMENT || envVars.NODE_ENV,
    release: envVars.RELEASE || `zim-tourism-app@${process.env.npm_package_version || '1.0.0'}`,
  },
  jwt: {
    secret: envVars.JWT_SECRET,
    issuer: envVars.JWT_ISSUER,
    audience: envVars.JWT_AUDIENCE,
    accessExpirationMinutes: envVars.JWT_ACCESS_EXPIRATION_MINUTES,
    refreshExpirationDays: envVars.JWT_REFRESH_EXPIRATION_DAYS,
    resetPasswordExpirationMinutes: envVars.JWT_RESET_PASSWORD_EXPIRATION_MINUTES,
    verifyEmailExpirationMinutes: envVars.JWT_VERIFY_EMAIL_EXPIRATION_MINUTES,
    refreshRotationGraceSeconds: envVars.JWT_REFRESH_ROTATION_GRACE_SECONDS,
  },
  email: {
    smtp: {
      host: envVars.SMTP_HOST,
      port: envVars.SMTP_PORT,
      connectionTimeout: envVars.SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: envVars.SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: envVars.SMTP_SOCKET_TIMEOUT_MS,
      auth: {
        user: envVars.SMTP_USERNAME,
        pass: envVars.SMTP_PASSWORD,
      },
    },
    mailtrap: {
      token: envVars.MAILTRAP_TOKEN,
      category: envVars.MAILTRAP_CATEGORY,
    },
    from: envVars.EMAIL_FROM,
  },
  cloud: {
    name: envVars.CLOUD_NAME,
    api_key: envVars.CLOUD_API_KEY,
    api_secret: envVars.CLOUD_API_SECRET,
    project: envVars.CLOUD_PROJECT,
  },
  stripe: {
    secret_key: envVars.STRIPE_SECRET_KEY,
    webhook_secret: stripeWebhookSecret,
    capture_method: envVars.STRIPE_CAPTURE_METHOD,
    supported_currencies: parseCurrencies(envVars.STRIPE_SUPPORTED_CURRENCIES),
  },
};
