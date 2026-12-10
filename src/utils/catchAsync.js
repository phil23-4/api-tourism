const uploadService = require('../services/upload.service');
const logger = require('../config/logger');

/**
 * Wrap an async controller. If a request uploaded assets but never committed
 * them (for example, the database write failed), best-effort delete those
 * assets before forwarding the error.
 */
const catchAsync = (fn) => (req, res, next) => {
  return Promise.resolve(fn(req, res, next)).catch(async (err) => {
    if (req.uploadedAssets && req.uploadedAssets.length && !req.uploadCommitted) {
      try {
        await uploadService.cleanupUploads(req.uploadedAssets);
      } catch (cleanupError) {
        logger.warn(`Failed to clean up uploaded assets after error: ${cleanupError.message}`);
      } finally {
        req.uploadedAssets = [];
      }
    }
    next(err);
  });
};

module.exports = catchAsync;
