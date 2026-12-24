const { createBarrier, deferred } = require('../../utils/interleaving');
const {
  providerTimeoutError,
  failBeforeProviderAccepts,
  succeedThenLoseResponse,
  deliverConcurrently,
} = require('../../utils/faultInjection');
const { runNodeProcess } = require('../../utils/processRestart');

describe('concurrent test helpers', () => {
  test('pauses every participant at a barrier and releases them together', async () => {
    const barrier = createBarrier(2);
    const events = [];
    const operation = async (name) => {
      events.push(`${name}:read`);
      await barrier.wait();
      events.push(`${name}:write`);
    };

    const running = Promise.all([operation('first'), operation('second')]);
    await barrier.released;

    expect(events.slice(0, 2)).toEqual(['first:read', 'second:read']);
    const firstWriteAt = events.findIndex((event) => event.endsWith(':write'));
    expect(events.slice(0, firstWriteAt)).toEqual(expect.arrayContaining(['first:read', 'second:read']));
    await running;
    expect(events.filter((event) => event.endsWith(':write')).sort()).toEqual(['first:write', 'second:write']);
  });

  test('rejects an invalid barrier size and reuse after release', async () => {
    expect(() => createBarrier(1)).toThrow(/at least two/);

    const barrier = createBarrier(2);
    await Promise.all([barrier.wait(), barrier.wait()]);
    await expect(barrier.wait()).rejects.toThrow(/already been released/);
  });

  test('provides an explicit deferred promise', async () => {
    const gate = deferred();
    let resumed = false;
    const waiting = gate.promise.then(() => {
      resumed = true;
    });

    expect(resumed).toBe(false);
    gate.resolve();
    await waiting;
    expect(resumed).toBe(true);
  });
});

describe('provider fault injection helpers', () => {
  test('times out before the provider accepts the request', async () => {
    await expect(failBeforeProviderAccepts()).rejects.toMatchObject({
      code: 'ETIMEDOUT',
      message: 'Simulated provider timeout',
    });
  });

  test('runs the provider operation once and then loses its successful response', async () => {
    let calls = 0;

    await expect(
      succeedThenLoseResponse(async () => {
        calls += 1;
        return { providerId: 'provider-success' };
      })
    ).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_LOST',
      providerResult: { providerId: 'provider-success' },
    });
    expect(calls).toBe(1);
  });

  test('delivers duplicate work concurrently and rejects invalid counts', async () => {
    const attempts = [];
    const results = await deliverConcurrently(async (index) => {
      attempts.push(index);
      return `delivery-${index}`;
    });

    expect(attempts.sort()).toEqual([0, 1]);
    expect(results).toEqual(['delivery-0', 'delivery-1']);
    expect(() => deliverConcurrently(() => undefined, 1)).toThrow(/at least two/);
  });

  test('exposes a provider timeout error with an explicit code', () => {
    expect(providerTimeoutError()).toMatchObject({ code: 'ETIMEDOUT' });
  });
});

describe('restart recovery helper', () => {
  test('runs a worker probe in a fresh process with the supplied environment', () => {
    const result = runNodeProcess('tests/fixtures/processProbe.js', {
      PHASE0_PROCESS_PROBE: 'worker-restarted',
    });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ probe: 'worker-restarted' });
  });
});
