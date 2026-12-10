const httpStatus = require('http-status');
const uploadFiles = require('../../../src/middlewares/upload');
const uploadService = require('../../../src/services/upload.service');

const assetFor = (key) => ({
  path: `https://res.cloudinary.com/demo/image/upload/${key}.png`,
  filename: key,
  publicId: key,
  url: `https://res.cloudinary.com/demo/image/upload/${key}.png`,
});

describe('uploadFiles middleware', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('uploads a single file and records it for compensation', async () => {
    jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue(assetFor('photo'));
    const req = { uploadFolder: 'tourism/users', file: { buffer: Buffer.from('x'), originalname: 'a.png' } };
    const next = jest.fn();

    await uploadFiles({ transformation: [{ width: 500 }] })(req, {}, next);

    expect(req.file).toMatchObject({ path: assetFor('photo').path, filename: 'photo', publicId: 'photo' });
    expect(req.uploadedAssets).toEqual([assetFor('photo')]);
    expect(req.uploadCommitted).toBe(false);
    expect(next).toHaveBeenCalledWith();
  });

  test('uploads every field file and preserves field grouping', async () => {
    jest.spyOn(uploadService, 'uploadBuffer').mockImplementation(async (file) => assetFor(file.fieldname));
    const req = {
      uploadFolder: 'tourism/attractions',
      files: {
        mainImage: [{ fieldname: 'main', buffer: Buffer.from('a') }],
        images: [
          { fieldname: 'one', buffer: Buffer.from('b') },
          { fieldname: 'two', buffer: Buffer.from('c') },
        ],
      },
    };
    const next = jest.fn();

    await uploadFiles()(req, {}, next);

    expect(req.files.mainImage[0]).toMatchObject({ filename: 'main' });
    expect(req.files.images.map((file) => file.filename)).toEqual(['one', 'two']);
    expect(req.uploadedAssets).toHaveLength(3);
    expect(next).toHaveBeenCalledWith();
  });

  test('cleans up successful assets and forwards the error when one upload fails', async () => {
    jest
      .spyOn(uploadService, 'uploadBuffer')
      .mockResolvedValueOnce(assetFor('one'))
      .mockRejectedValueOnce(new Error('cloudinary down'));
    const cleanup = jest.spyOn(uploadService, 'cleanupUploads').mockResolvedValue();
    const req = {
      uploadFolder: 'tourism/attractions',
      files: { images: [{ originalname: 'one' }, { originalname: 'two' }] },
    };
    const next = jest.fn();

    await uploadFiles()(req, {}, next);

    expect(cleanup).toHaveBeenCalledWith([assetFor('one')]);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'cloudinary down' }));
  });

  test('rejects a missing upload folder', async () => {
    const next = jest.fn();

    await uploadFiles()({}, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: httpStatus.INTERNAL_SERVER_ERROR }));
  });
});
