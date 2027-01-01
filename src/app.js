const express = require('express');
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');
const compression = require('compression');
const cors = require('cors');
const passport = require('passport');
const httpStatus = require('http-status');
const config = require('./config/config');
const morgan = require('./config/morgan');
const { jwtStrategy } = require('./config/passport');
const { authLimiter, restoreLimiter, apiLimiter } = require('./middlewares/rateLimiter');
const routes = require('./routes/v1');
const webhookRoutes = require('./routes/webhooks.route');
const { errorConverter, errorHandler } = require('./middlewares/error');
const requestId = require('./middlewares/requestId');
const v2Envelope = require('./middlewares/v2Envelope');
const healthController = require('./controllers/health.controller');
const { metricsMiddleware, metricsEndpoint } = require('./observability/metrics');
const ApiError = require('./utils/ApiError');

const app = express();

// Required behind nginx, a load balancer, or a PaaS so req.ip is the client,
// not the proxy. Keep this at 0 when the app is exposed directly.
if (config.trustProxy > 0) {
  app.set('trust proxy', config.trustProxy);
}

// attach a request id before any logging middleware
app.use(requestId);

// Every JSON response under /v2 uses the normalized success/error envelope.
// Mount this early so body-parser, rate-limit and auth errors are normalized too.
app.use('/v2', v2Envelope);

// Prometheus metrics are recorded only when the endpoint is enabled.
app.use(metricsMiddleware);

if (config.env !== 'test') {
  app.use(morgan.successHandler);
  app.use(morgan.errorHandler);
}

// set security HTTP headers
app.use(helmet());

// Payment webhooks need the exact raw request bytes for signature verification.
// Mount them before the JSON/urlencoded parsers; they carry no auth and no CORS.
app.use('/v1/webhooks', express.raw({ type: () => true, limit: config.http.bodyLimit }), webhookRoutes);

// parse json request body
app.use(express.json({ limit: config.http.bodyLimit }));

// parse urlencoded request body
app.use(express.urlencoded({ extended: true, limit: config.http.bodyLimit, parameterLimit: config.http.parameterLimit }));

// Request payloads stay unmodified: this is a JSON API whose clients escape
// rendered values, schemas validate every input, and Helmet sets a strict CSP.
// The deprecated xss-clean global HTML-escaping middleware was removed.
const sanitizeRequest = mongoSanitize();
const isRawWebhookPath = (req) => req.path === '/v1/webhooks' || req.path.startsWith('/v1/webhooks/');
app.use((req, res, next) => {
  // Webhook bodies are raw Buffers verified by provider signatures. They have
  // no operator keys to strip, and walking a 1 MB buffer byte-by-byte before
  // the signature check is wasted work an unauthenticated caller could force.
  if (isRawWebhookPath(req)) return next();
  return sanitizeRequest(req, res, next);
});

// gzip compression
app.use(compression());

app.disable('x-powered-by');

// enable cors. Production is allowlisted through CORS_ORIGINS (or CLIENT_URL);
// development and test keep the permissive '*' default.
const allowedOrigins = config.cors.origins;
const allowAllOrigins = allowedOrigins.includes('*');
const corsOptions = {
  exposedHeaders: ['X-Request-Id', 'X-Deletion-Batch-Id', 'Idempotent-Replayed'],
  // Authentication uses bearer tokens, never cookies. Keep credentials off so
  // a wildcard origin can only be used with a token the browser already holds.
  credentials: false,
  origin: allowAllOrigins
    ? '*'
    : (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new ApiError(httpStatus.FORBIDDEN, 'Origin not allowed by CORS'));
      },
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// jwt authentication
app.use(passport.initialize());
passport.use('jwt', jwtStrategy);

// liveness and readiness probes
app.get('/health', healthController.health);
app.get('/ready', healthController.ready);
app.get('/metrics', apiLimiter, metricsEndpoint);

// Every limiter skips itself outside production. Auth routes keep stricter
// credential-attempt limits; authenticated routes also have a per-user quota
// applied by the auth middleware.
app.use('/v1/auth/restore-account', restoreLimiter);
app.use('/v2/auth/restore-account', restoreLimiter);
app.use('/v1/auth', authLimiter);
app.use('/v2/auth', authLimiter);
app.use(apiLimiter);

// v1 and v2 expose the same routes; v2 wraps responses in the normalized envelope.
app.use('/v1', routes);
app.use('/v2', routes);

// send back a 404 error for any unknown api request
app.use((req, res, next) => {
  next(new ApiError(httpStatus.NOT_FOUND, 'Not found'));
});

// convert error to ApiError, if needed
app.use(errorConverter);

// handle error
app.use(errorHandler);

module.exports = app;
