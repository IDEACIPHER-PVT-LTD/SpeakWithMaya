import { describe, expect, it } from 'vitest';
import { withTimeout } from './with-timeout';

describe('withTimeout', () => {
  it('gives up on a promise that never settles', async () => {
    const started = Date.now();
    await withTimeout(new Promise(() => {}), 50);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('never throws, even when the work fails', async () => {
    await expect(withTimeout(Promise.reject(new Error('offline')), 50)).resolves.toBeUndefined();
  });
});
