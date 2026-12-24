const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const { redactUrl } = require('../config/morgan');
const { captureException } = require('../observability/sentry');
const ApiError = require('../utils/ApiError');
const { codeForStatus } = require('../utils/errorCodes');

const errorConverter = (err, req, res, next) => {
  let error = err;
  if (!(error instanceof ApiError)) {
    let statusCode;
    let message;
    let isOperational = false;

    let errorCode = '';
    if (error.code === 11000) {
      statusCode = httpStatus.CONFLICT;
      message = 'Duplicate field value';
      isOperational = true;
      errorCode = 'DUPLICATE_KEY';
    } else if (error instanceof mongoose.Error.ValidationError) {
      statusCode = httpStatus.BAD_REQUEST;
      message = error.message;
      isOperational = true;
      errorCode = 'VALIDATION_ERROR';
    } else if (error instanceof mongoose.Error.CastError) {
      statusCode = httpStatus.BAD_REQUEST;
      message = `Invalid ${error.path || 'value'}`;
      isOperational = true;
      errorCode = 'INVALID_ID';
    } else {
      statusCode =
        error.statusCode || (error instanceof mongoose.Error ? httpStatus.BAD_REQUEST : httpStatus.INTERNAL_SERVER_ERROR);
      message = error.message || httpStatus[statusCode];
      isOperational = Boolean(error.statusCode);
    }

    error = new ApiError(statusCode, message, isOperational, err.stack, errorCode);
  }
  next(error);
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  let { statusCode, message } = err;
  if (config.env === 'production' && !err.isOperational) {
    statusCode = httpStatus.INTERNAL_SERVER_ERROR;
    message = httpStatus[httpStatus.INTERNAL_SERVER_ERROR];
  }

  res.locals.errorMessage = err.message;

  if (config.env !== 'test') {
    const log = statusCode >= 500 ? logger.error.bind(logger) : logger.warn.bind(logger);
    log(err.message || 'Request error', {
      ...(statusCode >= 500 && { stack: err.stack }),
      requestId: req.id,
      method: req.method,
      path: redactUrl(req.originalUrl || req.url || ''),
      statusCode,
    });
  }

  if (statusCode >= 500) {
    captureException(err, {
      requestId: req.id,
      method: req.method,
      path: redactUrl(req.originalUrl || req.url || ''),
      statusCode,
      userId: req.user && req.user.id,
    });
  }

  const response = {
    code: statusCode,
    errorCode: statusCode === err.statusCode && err.errorCode ? err.errorCode : codeForStatus(statusCode),
    message,
    ...(err.isOperational && err.details !== undefined && { details: err.details }),
    ...(config.env === 'development' && { stack: err.stack }),
  };

  if (err.retryAfterSeconds) {
    res.set('Retry-After', String(err.retryAfterSeconds));
  }

  res.status(statusCode).send(response);
};

module.exports = {
  errorConverter,
  errorHandler,
};
