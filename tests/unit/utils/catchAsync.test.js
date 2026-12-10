const catchAsync = require('../../../src/utils/catchAsync');
const uploadService = require('../../../src/services/upload.service');

describe('catchAsync upload compensation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('cleans up uncommitted uploads before forwarding an error', async () => {
    const cleanup = jest.spyOn(uploadService, 'cleanupUploads').mockResolvedValue();
    const error = new Error('database failed');
    const next = jest.fn();
    const req = { uploadedAssets: [{ publicId: 'new-asset' }], uploadCommitted: false };

    await catchAsync(async () => {
      throw error;
    })(req, {}, next);

    expect(cleanup).toHaveBeenCalledWith([{ publicId: 'new-asset' }]);
    expect(req.uploadedAssets).toEqual([]);
    expect(next).toHaveBeenCalledWith(error);
  });

  test('does not delete assets that were committed before the error', async () => {
    const cleanup = jest.spyOn(uploadService, 'cleanupUploads').mockResolvedValue();
    const next = jest.fn();
    const req = { uploadedAssets: [{ publicId: 'kept' }], uploadCommitted: true };

    await catchAsync(async () => {
      throw new Error('response failed');
    })(req, {}, next);

    expect(cleanup).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});
