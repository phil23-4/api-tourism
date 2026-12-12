const Sentry = require('@sentry/node');
const config = require('../config/config');
const logger = require('../config/logger');

let initialized = false;

const initSentry = () => {
  if (!config.sentry.dsn || initialized) return false;

  try {
    Sentry.init({
      dsn: config.sentry.dsn,
      environment: config.sentry.environment,
      release: config.sentry.release,
      // Tracing is handled by the OpenTelemetry pipeline, not Sentry.
      tracesSampleRate: 0,
      sendDefaultPii: false,
    });
    initialized = true;
    return true;
  } catch (error) {
    logger.warn('Unable to initialize Sentry', { error: error.message });
    return false;
  }
};

const captureException = (error, context = {}) => {
  if (!initialized) return;

  Sentry.withScope((scope) => {
    if (context.requestId) scope.setTag('request_id', context.requestId);
    if (context.method) scope.setTag('http.method', context.method);
    if (context.statusCode) scope.setTag('http.status_code', String(context.statusCode));
    if (context.path) scope.setExtra('path', context.path);
    if (context.userId) scope.setUser({ id: String(context.userId) });
    Sentry.captureException(error);
  });
};

const shutdownSentry = async () => {
  if (!initialized) return;
  await Sentry.flush(2000);
};

module.exports = { initSentry, captureException, shutdownSentry };
