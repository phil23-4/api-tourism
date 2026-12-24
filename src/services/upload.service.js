const httpStatus = require('http-status');
const sharp = require('sharp');
const { cloudinary } = require('../config/cloudinary.config');
const ApiError = require('../utils/ApiError');
const logger = require('../config/logger');

const ALLOWED_FORMATS = new Set(['jpeg', 'jpg', 'png', 'gif', 'webp']);
const CLOUDINARY_FORMATS = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
const MAX_PIXELS = 50 * 1000 * 1000;

const TRANSFORMATIONS = {
  cover: [{ width: 2000, height: 1333, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
  userPhoto: [{ width: 500, height: 500, crop: 'fill', gravity: 'face', quality: 'auto', fetch_format: 'auto' }],
};

/**
 * Validate an image from its bytes, not just its client-supplied MIME type.
 * @param {Buffer} buffer
 * @returns {Promise<import('sharp').Metadata>}
 */
const validateImage = async (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Image file is empty');
  }

  let metadata;
  try {
    metadata = await sharp(buffer).metadata();
  } catch (error) {
    throw new ApiError(httpStatus.UNSUPPORTED_MEDIA_TYPE, 'Invalid or unsupported image file');
  }

  if (!ALLOWED_FORMATS.has(metadata.format)) {
    throw new ApiError(httpStatus.UNSUPPORTED_MEDIA_TYPE, `Unsupported image format: ${metadata.format || 'unknown'}`);
  }
  if (!metadata.width || !metadata.height) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Image dimensions could not be determined');
  }
  if (metadata.width * metadata.height > MAX_PIXELS) {
    throw new ApiError(httpStatus.REQUEST_ENTITY_TOO_LARGE, 'Image dimensions are too large');
  }

  return metadata;
};

/**
 * Upload one validated buffer to Cloudinary.
 * @param {Express.Multer.File} file
 * @param {Object} [options]
 * @param {string} options.folder
 * @param {Array} [options.transformation]
 * @returns {Promise<Object>} normalized asset with path/url/filename/publicId
 */
const uploadBuffer = async (file, { folder, transformation = TRANSFORMATIONS.cover } = {}) => {
  if (!folder) {
    throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Upload folder is not configured');
  }
  if (!file || !file.buffer) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Image file is required');
  }

  const metadata = await validateImage(file.buffer);

  let result;
  try {
    result = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
          allowed_formats: CLOUDINARY_FORMATS,
          transformation,
        },
        (error, response) => (error ? reject(error) : resolve(response))
      );
      uploadStream.on('error', reject);
      uploadStream.end(file.buffer);
    });
  } catch (error) {
    logger.error(`Cloudinary upload failed for ${folder}: ${error.message}`);
    throw new ApiError(httpStatus.BAD_GATEWAY, 'Image upload failed');
  }

  return {
    path: result.secure_url,
    url: result.secure_url,
    filename: result.public_id,
    publicId: result.public_id,
    bytes: result.bytes,
    format: result.format || metadata.format,
    width: result.width || metadata.width,
    height: result.height || metadata.height,
  };
};

/**
 * Best-effort deletion of Cloudinary assets. Never throws: cleanup must not
 * turn a successful database write into an API failure.
 * @param {Array<{publicId?: string}>} assets
 */
const cleanupUploads = async (assets = []) => {
  const publicIds = [...new Set(assets.map((asset) => asset && asset.publicId).filter(Boolean))];
  if (!publicIds.length) return;

  const results = await Promise.allSettled(
    publicIds.map((publicId) =>
      Promise.resolve().then(() => cloudinary.uploader.destroy(publicId, { resource_type: 'image' }))
    )
  );

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      logger.warn(`Failed to delete Cloudinary asset ${publicIds[index]}: ${result.reason && result.reason.message}`);
    }
  });
};

/**
 * Delete one Cloudinary asset for a workflow that must know the result before
 * removing its stable record (for example media orphan cleanup).
 * @param {string} publicId
 * @returns {Promise<Object>}
 */
const destroyAsset = async (publicId) => {
  try {
    const result = await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
    if (result.result !== 'ok' && result.result !== 'not found') {
      throw new Error(`Cloudinary returned ${result.result || 'an unknown result'}`);
    }
    return result;
  } catch (error) {
    logger.warn(`Failed to delete Cloudinary asset ${publicId}: ${error.message}`);
    throw error;
  }
};

/**
 * Collect every managed asset reference from a document.
 * @param {Object} document
 * @returns {Array<{publicId: string, url?: string}>}
 */
const collectAssets = (document) => {
  if (!document) return [];

  const assets = [];
  const add = (value) => {
    if (!value) return;
    if (Array.isArray(value)) {
      value.forEach(add);
      return;
    }
    if (value.publicId) assets.push({ publicId: value.publicId, url: value.url });
  };

  add(document.mainImage);
  add(document.images);
  add(document.cover);
  add(document.photo);
  (document.highlightSpots || []).forEach((spot) => add(spot.image));

  return [...new Map(assets.map((asset) => [asset.publicId, asset])).values()];
};

/**
 * Delete assets that were replaced by a new document state.
 * @param {Array} previousAssets
 * @param {Array} nextAssets
 */
const removeReplacedAssets = async (previousAssets = [], nextAssets = []) => {
  const nextIds = new Set(nextAssets.map((asset) => asset.publicId));
  await cleanupUploads(previousAssets.filter((asset) => !nextIds.has(asset.publicId)));
};

/**
 * Delete every managed asset belonging to a document.
 * @param {Object} document
 */
const removeDocumentAssets = async (document) => cleanupUploads(collectAssets(document));

module.exports = {
  TRANSFORMATIONS,
  validateImage,
  uploadBuffer,
  destroyAsset,
  cleanupUploads,
  collectAssets,
  removeReplacedAssets,
  removeDocumentAssets,
};
