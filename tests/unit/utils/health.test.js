const { checkDatabase } = require('../../../src/utils/health');

describe('checkDatabase', () => {
  test('reports disconnected when Mongoose is not connected', async () => {
    await expect(checkDatabase({ readyState: 0 })).resolves.toEqual({ ready: false, state: 'disconnected' });
    await expect(checkDatabase(undefined)).resolves.toEqual({ ready: false, state: 'disconnected' });
  });

  test('reports connected when the admin ping succeeds', async () => {
    const connection = {
      readyState: 1,
      db: { admin: () => ({ ping: jest.fn().mockResolvedValue({ ok: 1 }) }) },
    };

    await expect(checkDatabase(connection)).resolves.toEqual({ ready: true, state: 'connected' });
  });

  test('reports unreachable when the admin ping fails', async () => {
    const connection = {
      readyState: 1,
      db: { admin: () => ({ ping: jest.fn().mockRejectedValue(new Error('no primary')) }) },
    };

    await expect(checkDatabase(connection)).resolves.toEqual({ ready: false, state: 'unreachable' });
  });
});
