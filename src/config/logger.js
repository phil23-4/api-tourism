const winston = require('winston');
const config = require('./config');
const { currentRequestContext } = require('../utils/requestContext');

const enumerateErrorFormat = winston.format((info) => {
  if (info instanceof Error) {
    Object.assign(info, { message: info.stack });
  }
  return info;
});

const requestContextFormat = winston.format((info) => {
  const context = currentRequestContext();
  if (context && context.requestId && !info.requestId) Object.assign(info, { requestId: context.requestId });
  return info;
});

const developmentFormat = winston.format.combine(
  enumerateErrorFormat(),
  requestContextFormat(),
  winston.format.colorize(),
  winston.format.timestamp({ format: 'HH:mm:ss' }),
  winston.format.splat(),
  winston.format.printf(({ level, message, timestamp, requestId, stack }) => {
    const request = requestId ? ` [${requestId}]` : '';
    const trace = stack ? `\n${stack}` : '';
    return `${timestamp} ${level}: ${message}${request}${trace}`;
  })
);

const productionFormat = winston.format.combine(
  enumerateErrorFormat(),
  requestContextFormat(),
  winston.format.timestamp(),
  winston.format.uncolorize(),
  winston.format.splat(),
  winston.format.json()
);

const logger = winston.createLogger({
  level: config.env === 'development' ? 'debug' : 'info',
  defaultMeta: { service: 'zim-tourism-api' },
  format: config.env === 'production' ? productionFormat : developmentFormat,
  transports: [
    new winston.transports.Console({
      stderrLevels: ['error'],
    }),
  ],
});

module.exports = logger;
