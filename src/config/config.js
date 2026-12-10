const dotenv = require('dotenv');
const path = require('path');
const Joi = require('joi');

dotenv.config({ path: path.join(__dirname, '../../.env') });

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
    MONGODB_CONNECT_RETRIES: Joi.number().integer().min(1).default(5),
    MONGODB_CONNECT_RETRY_DELAY_MS: Joi.number().integer().min(0).default(5000),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: Joi.number().integer().min(1).default(5000),
    SHUTDOWN_TIMEOUT_MS: Joi.number().integer().min(1).default(10000),
    DELETED_RETENTION_DAYS: Joi.number().integer().min(1).default(90),
    CLIENT_URL: Joi.string().uri().default('http://localhost:3000'),
    AUDIT_RETENTION_DAYS: Joi.number().integer().min(1).default(365),
    DB_PASSWORD: Joi.string().description('Database password'),
    JWT_SECRET: Joi.string().required().description('JWT secret key'),
    JWT_ISSUER: Joi.string().optional().description('Optional JWT issuer claim'),
    JWT_AUDIENCE: Joi.string().optional().description('Optional JWT audience claim'),
    JWT_ACCESS_EXPIRATION_MINUTES: Joi.number().default(30).description('minutes after which access tokens expire'),
    JWT_REFRESH_EXPIRATION_DAYS: Joi.number().default(30).description('days after which refresh tokens expire'),
    JWT_RESET_PASSWORD_EXPIRATION_MINUTES: Joi.number()
      .default(10)
      .description('minutes after which reset password token expires'),
    JWT_VERIFY_EMAIL_EXPIRATION_MINUTES: Joi.number()
      .default(10)
      .description('minutes after which verify email token expires'),
    SMTP_HOST: Joi.string().description('server that will send the emails'),
    SMTP_PORT: Joi.number().description('port to connect to the email server'),
    SMTP_USERNAME: Joi.string().description('username for email server'),
    SMTP_PASSWORD: Joi.string().description('password for email server'),
    EMAIL_FROM: Joi.string().description('the from field in the emails sent by the app'),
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

const databaseUrl = envVars.MONGODB_URL || envVars.MONGODB_ATLAS_URL;

if (envVars.NODE_ENV !== 'test' && !databaseUrl) {
  throw new Error('Config validation error: "MONGODB_URL" or "MONGODB_ATLAS_URL" is required');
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
  softDelete: {
    retentionDays: envVars.DELETED_RETENTION_DAYS,
    auditRetentionDays: envVars.AUDIT_RETENTION_DAYS,
  },
  clientUrl: envVars.CLIENT_URL,
  jwt: {
    secret: envVars.JWT_SECRET,
    issuer: envVars.JWT_ISSUER,
    audience: envVars.JWT_AUDIENCE,
    accessExpirationMinutes: envVars.JWT_ACCESS_EXPIRATION_MINUTES,
    refreshExpirationDays: envVars.JWT_REFRESH_EXPIRATION_DAYS,
    resetPasswordExpirationMinutes: envVars.JWT_RESET_PASSWORD_EXPIRATION_MINUTES,
    verifyEmailExpirationMinutes: envVars.JWT_VERIFY_EMAIL_EXPIRATION_MINUTES,
  },
  email: {
    smtp: {
      host: envVars.SMTP_HOST,
      port: envVars.SMTP_PORT,
      auth: {
        user: envVars.SMTP_USERNAME,
        pass: envVars.SMTP_PASSWORD,
      },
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
    webhook_secret: envVars.STRIPE_WEBHOOK_SECRET,
  },
};
