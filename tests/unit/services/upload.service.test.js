const { PassThrough } = require('stream');
const { cloudinary } = require('../../../src/config/cloudinary.config');
const uploadService = require('../../../src/services/upload.service');
const logger = require('../../../src/config/logger');

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
  'base64'
);

const mockUploadStream = (result) =>
  jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((options, callback) => {
    const stream = new PassThrough();
    stream.on('finish', () => {
      setImmediate(() =>
        callback(null, {
          secure_url: `https://res.cloudinary.com/demo/image/upload/${options.folder}/asset.png`,
          public_id: `${options.folder}/asset`,
          bytes: png.length,
          format: 'png',
          width: 1,
          height: 1,
          ...result,
        })
      );
    });
    return stream;
  });

describe('upload.service', () => {
  beforeEach(() => {
    jest.spyOn(logger, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('validateImage', () => {
    test('accepts a valid image and returns metadata', async () => {
      await expect(uploadService.validateImage(png)).resolves.toMatchObject({ format: 'png', width: 1, height: 1 });
    });

    test('rejects a non-image buffer', async () => {
      await expect(uploadService.validateImage(Buffer.from('not an image'))).rejects.toMatchObject({
        statusCode: 415,
      });
    });
  });

  describe('uploadBuffer', () => {
    test('uploads to the configured folder and returns normalized asset fields', async () => {
      const uploadStream = mockUploadStream();

      const asset = await uploadService.uploadBuffer(
        { buffer: png, mimetype: 'image/png' },
        { folder: 'tourism/attractions', transformation: uploadService.TRANSFORMATIONS.cover }
      );

      expect(asset).toMatchObject({
        path: 'https://res.cloudinary.com/demo/image/upload/tourism/attractions/asset.png',
        filename: 'tourism/attractions/asset',
        publicId: 'tourism/attractions/asset',
        format: 'png',
        width: 1,
        height: 1,
      });
      expect(uploadStream).toHaveBeenCalledWith(
        expect.objectContaining({
          folder: 'tourism/attractions',
          resource_type: 'image',
          transformation: uploadService.TRANSFORMATIONS.cover,
        }),
        expect.any(Function)
      );
    });
  });

  describe('collectAssets', () => {
    test('collects and deduplicates managed assets', () => {
      const assets = uploadService.collectAssets({
        mainImage: { publicId: 'main', url: 'main-url' },
        images: [
          { publicId: 'gallery', url: 'gallery-url' },
          { publicId: 'main', url: 'main-url' },
        ],
        cover: { publicId: 'cover' },
        photo: { publicId: 'photo' },
        highlightSpots: [{ image: [{ publicId: 'highlight' }] }],
      });

      expect(assets.map((asset) => asset.publicId).sort()).toEqual(
        ['cover', 'gallery', 'highlight', 'main', 'photo'].sort()
      );
    });

    test('returns an empty array for a missing document', () => {
      expect(uploadService.collectAssets(null)).toEqual([]);
    });
  });

  describe('cleanupUploads', () => {
    test('destroys unique public ids and tolerates failures', async () => {
      const destroy = jest
        .spyOn(cloudinary.uploader, 'destroy')
        .mockResolvedValueOnce({ result: 'ok' })
        .mockRejectedValueOnce(new Error('already gone'));

      await uploadService.cleanupUploads([
        { publicId: 'one' },
        { publicId: 'one' },
        { publicId: 'two' },
        { publicId: undefined },
      ]);

      expect(destroy).toHaveBeenCalledTimes(2);
      expect(destroy).toHaveBeenCalledWith('one', { resource_type: 'image' });
      expect(destroy).toHaveBeenCalledWith('two', { resource_type: 'image' });
    });
  });

  describe('removeReplacedAssets', () => {
    test('deletes only assets absent from the next document state', async () => {
      const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' });

      await uploadService.removeReplacedAssets(
        [{ publicId: 'old' }, { publicId: 'kept' }],
        [{ publicId: 'kept' }, { publicId: 'new' }]
      );

      expect(destroy).toHaveBeenCalledTimes(1);
      expect(destroy).toHaveBeenCalledWith('old', { resource_type: 'image' });
    });
  });
});
