const morgan = require('morgan');
const config = require('./config');
const logger = require('./logger');

morgan.token('message', (req, res) => res.locals.errorMessage || '');
morgan.token('requestId', (req) => req.id || '-');

const SENSITIVE_QUERY_PARAM =
  /([?&](?:token|access_token|accessToken|refresh_token|refreshToken|resetToken|verifyToken|apiKey|api_key|apikey|secret|secretKey|secret_key|password|passcode|signature|sig|id_token|code_verifier|code_challenge|session|sessionId)=)[^&#]*/gi;

const redactUrl = (url = '') =>
  url.replace(SENSITIVE_QUERY_PARAM, '$1[REDACTED]').replace(/(\/public\/invoices\/)[^/?#]+/gi, '$1[REDACTED]');

morgan.token('safeUrl', (req) => redactUrl(req.originalUrl));

const getIpFormat = () => (config.env === 'production' ? ':remote-addr - ' : '');
const successResponseFormat = `${getIpFormat()}:method :safeUrl :status - :response-time ms - requestId=:requestId`;
const errorResponseFormat = `${getIpFormat()}:method :safeUrl :status - :response-time ms - requestId=:requestId - message: :message`;

const successHandler = morgan(successResponseFormat, {
  skip: (req, res) => res.statusCode >= 400,
  stream: { write: (message) => logger.info(message.trim()) },
});

const errorHandler = morgan(errorResponseFormat, {
  skip: (req, res) => res.statusCode < 400,
  stream: { write: (message) => logger.warn(message.trim()) },
});

module.exports = {
  successHandler,
  errorHandler,
  redactUrl,
};
