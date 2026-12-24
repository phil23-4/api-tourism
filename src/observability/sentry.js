const Sentry = require('@sentry/node');
const Transport = require('winston-transport');
const config = require('../config/config');
const logger = require('../config/logger');

let initialized = false;
let SentryWinstonTransport;

const getSentryWinstonTransport = () => {
  if (!SentryWinstonTransport) {
    SentryWinstonTransport = Sentry.createSentryWinstonTransport(Transport);
  }
  return SentryWinstonTransport;
};

const initSentry = () => {
  if (!config.sentry.dsn || initialized) return false;

  try {
    Sentry.init({
      dsn: config.sentry.dsn,
      environment: config.sentry.environment,
      release: config.sentry.release,
      // OpenTelemetry (see tracing.js) owns tracing and exports spans to Sentry.
      enableOpenTelemetrySetup: false,
      integrations: [
        Sentry.openTelemetryIntegration(),
        // The error middleware captures server errors itself, with request context.
        Sentry.expressIntegration({ shouldHandleError: false }),
      ],
      sendDefaultPii: false,
    });

    // Forward the application's existing Winston logs to Sentry Logs.
    logger.add(new (getSentryWinstonTransport())());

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
