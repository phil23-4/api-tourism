const { codeForStatus } = require('./errorCodes');

class ApiError extends Error {
  constructor(statusCode, message, isOperational = true, stack = '', errorCode = '') {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode || codeForStatus(statusCode);
    this.isOperational = isOperational;
    if (stack) {
      this.stack = stack;
    } else {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

module.exports = ApiError;
