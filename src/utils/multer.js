const multer = require('multer');
const httpStatus = require('http-status');
const ApiError = require('./ApiError');

const uploadConfig = {
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB per file
    files: 9, // 1 main + 3 gallery images + 5 highlight-spot images
  },
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
};

const csvMimeTypes = ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel', 'application/octet-stream'];

const fileFilter = (req, file, cb) => {
  if (uploadConfig.allowedMimeTypes.includes(file.mimetype)) {
    return cb(null, true);
  }
  return cb(new ApiError(httpStatus.UNSUPPORTED_MEDIA_TYPE, `Unsupported file type: ${file.mimetype}`));
};

const mapMulterError = (err, { maxBytes = uploadConfig.limits.fileSize, maxFiles = uploadConfig.limits.files } = {}) => {
  const messages = {
    LIMIT_FILE_SIZE: `File too large. Maximum size is ${maxBytes / 1024 / 1024}MB`,
    LIMIT_FILE_COUNT: `Maximum ${maxFiles} files allowed`,
    LIMIT_UNEXPECTED_FILE: `Unexpected file field: ${err.field || 'unknown'}`,
  };

  const statusCode = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 413 : 400;
  return new ApiError(statusCode, messages[err.code] || 'File upload error');
};

const handleUpload = (upload, req, res, next, options) =>
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) return next(mapMulterError(err, options));
    if (err instanceof ApiError) return next(err);
    return next(new ApiError(httpStatus.BAD_REQUEST, err.message || 'File upload error'));
  });

const singleFile =
  (folder, fieldName, { maxBytes = uploadConfig.limits.fileSize } = {}) =>
  (req, res, next) => {
    req.uploadFolder = folder;
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: maxBytes, files: 1 },
      fileFilter,
    }).single(fieldName);

    return handleUpload(upload, req, res, next, { maxBytes });
  };

const multipleFiles = (folder, fields) => (req, res, next) => {
  req.uploadFolder = folder;
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: uploadConfig.limits.fileSize, files: uploadConfig.limits.files },
    fileFilter,
  }).fields(fields);

  return handleUpload(upload, req, res, next);
};

const singleCsvFile =
  (fieldName = 'file', { maxBytes = uploadConfig.limits.fileSize } = {}) =>
  (req, res, next) => {
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: maxBytes, files: 1 },
      fileFilter: (request, file, cb) => {
        if (csvMimeTypes.includes(file.mimetype)) return cb(null, true);
        return cb(
          new ApiError(
            httpStatus.UNSUPPORTED_MEDIA_TYPE,
            'Unsupported file type. Upload a UTF-8 text/csv file',
            true,
            '',
            'UNSUPPORTED_MEDIA_TYPE'
          )
        );
      },
    }).single(fieldName);

    return handleUpload(upload, req, res, next, { maxBytes, maxFiles: 1 });
  };

module.exports = {
  uploadConfig,
  singleFile,
  singleCsvFile,
  multipleFiles,
};
