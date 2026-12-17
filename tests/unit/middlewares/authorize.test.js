const httpStatus = require('http-status');
const httpMocks = require('node-mocks-http');
const authorize = require('../../../src/middlewares/authorize');
const roleService = require('../../../src/services/role.service');

describe('authorize middleware', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('rejects an unauthenticated request', async () => {
    const next = jest.fn();
    await authorize('operations.read')(httpMocks.createRequest(), httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED }));
  });

  test('uses permissions resolved by auth() when present', async () => {
    const req = httpMocks.createRequest();
    req.user = { id: 'user-1', role: 'admin' };
    req.auth = { permissions: ['operations.read'] };
    const next = jest.fn();

    await authorize('operations.read')(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith();
  });

  test('does not grant implicit self-access when the userId matches the caller', async () => {
    const req = httpMocks.createRequest({ params: { userId: 'user-1' } });
    req.user = { id: 'user-1', role: 'user' };
    const next = jest.fn();
    jest.spyOn(roleService, 'getUserPermissions').mockResolvedValue(new Set());

    await authorize('operations.create')(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.FORBIDDEN, errorCode: 'PERMISSION_DENIED' })
    );
  });

  test('requires every declared permission', async () => {
    const req = httpMocks.createRequest();
    req.user = { id: 'user-1', role: 'custom' };
    const next = jest.fn();
    jest.spyOn(roleService, 'getUserPermissions').mockResolvedValue(new Set(['exports.create']));

    await authorize('exports.create', 'exports.download')(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: httpStatus.FORBIDDEN }));
  });
});
