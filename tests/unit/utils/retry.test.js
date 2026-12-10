const retry = require('../../../src/utils/retry');

describe('retry', () => {
  test('retries a transient failure and returns the successful value', async () => {
    let calls = 0;
    const onRetry = jest.fn();

    const result = await retry(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error('transient');
        return 'ok';
      },
      { retries: 3, delayMs: 0, onRetry }
    );

    expect(result).toBe('ok');
    expect(calls).toBe(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenNthCalledWith(1, expect.any(Error), 1);
    expect(onRetry).toHaveBeenNthCalledWith(2, expect.any(Error), 2);
  });

  test('throws the last error after exhausting attempts', async () => {
    let calls = 0;

    await expect(
      retry(
        async () => {
          calls += 1;
          throw new Error('permanent');
        },
        { retries: 2, delayMs: 0 }
      )
    ).rejects.toThrow('permanent');
    expect(calls).toBe(2);
  });
});
