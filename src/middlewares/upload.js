const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const uploadService = require('../services/upload.service');

/**
 * Upload validated request files to Cloudinary and expose the same
 * `{ path, filename }` shape the controllers already understand.
 *
 * This middleware must run after Joi validation so invalid requests never
 * create external assets. It also records every uploaded asset on the
 * request so a failed database write can be compensated.
 *
 * @param {Object} [options]
 * @param {string} [options.folder] - overrides the folder set by Multer
 * @param {Array} [options.transformation]
 * @returns {import('express').RequestHandler}
 */
const uploadFiles =
  (options = {}) =>
  async (req, res, next) => {
    const folder = options.folder || req.uploadFolder;
    if (!folder) {
      return next(new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Upload folder is not configured'));
    }

    const uploaded = [];

    try {
      if (req.file) {
        const asset = await uploadService.uploadBuffer(req.file, {
          folder,
          transformation: options.transformation,
        });
        req.file = { ...req.file, ...asset };
        uploaded.push(asset);
      }

      if (req.files && !Array.isArray(req.files)) {
        const tasks = Object.entries(req.files).flatMap(([field, files]) =>
          files.map((file) =>
            uploadService.uploadBuffer(file, { folder, transformation: options.transformation }).then((asset) => {
              uploaded.push(asset);
              return { field, file, asset };
            })
          )
        );

        const results = await Promise.allSettled(tasks);
        const failed = results.find((result) => result.status === 'rejected');
        if (failed) throw failed.reason;

        const uploadedByField = {};
        results.forEach((result) => {
          const { field, file, asset } = result.value;
          uploadedByField[field] = uploadedByField[field] || [];
          uploadedByField[field].push({ ...file, ...asset });
        });
        Object.assign(req.files, uploadedByField);
      }

      req.uploadedAssets = uploaded;
      req.uploadCommitted = false;
      return next();
    } catch (error) {
      await uploadService.cleanupUploads(uploaded);
      return next(error);
    }
  };

module.exports = uploadFiles;
