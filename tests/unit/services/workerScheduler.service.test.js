const { createWorkerScheduler } = require('../../../src/services/workerScheduler.service');

describe('in-process worker scheduler', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('runs a due-job cycle immediately and then on the configured interval', async () => {
    jest.useFakeTimers();
    const summary = { selected: ['exports:process'], results: [], failed: 0 };
    const runDue = jest.fn().mockResolvedValue(summary);
    const scheduler = createWorkerScheduler({ runDue, intervalMs: 60000, log: { error: jest.fn() } });

    expect(scheduler.start()).toBe(true);
    expect(scheduler.start()).toBe(false);
    await jest.advanceTimersByTimeAsync(0);
    expect(runDue).toHaveBeenCalledTimes(1);
    expect(scheduler.getLastSummary()).toBe(summary);

    await jest.advanceTimersByTimeAsync(59999);
    expect(runDue).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(runDue).toHaveBeenCalledTimes(2);

    await scheduler.stop();
    await jest.advanceTimersByTimeAsync(120000);
    expect(runDue).toHaveBeenCalledTimes(2);
    expect(scheduler.isRunning()).toBe(false);
  });

  test('coalesces a concurrent cycle instead of running jobs twice', async () => {
    const runDue = jest.fn().mockResolvedValue({ selected: [], results: [], failed: 0 });
    const scheduler = createWorkerScheduler({ runDue, log: { error: jest.fn() } });

    const summary = { selected: [], results: [], failed: 0 };
    const [first, second] = await Promise.all([scheduler.runCycle(), scheduler.runCycle()]);
    expect(runDue).toHaveBeenCalledTimes(1);
    expect(first).toEqual(summary);
    expect(second).toEqual(summary);
  });

  test('logs a failed cycle and keeps scheduling later runs', async () => {
    jest.useFakeTimers();
    const log = { error: jest.fn() };
    const runDue = jest
      .fn()
      .mockRejectedValueOnce(new Error('worker unavailable'))
      .mockResolvedValue({ selected: [], results: [], failed: 0 });
    const scheduler = createWorkerScheduler({ runDue, intervalMs: 60000, log });

    scheduler.start();
    await jest.advanceTimersByTimeAsync(0);
    expect(log.error).toHaveBeenCalledWith(
      'In-process worker cycle failed',
      expect.objectContaining({ stack: expect.any(String) })
    );

    await jest.advanceTimersByTimeAsync(60000);
    expect(runDue).toHaveBeenCalledTimes(2);
    await scheduler.stop();
  });
});
