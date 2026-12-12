import { describe, expect, it } from 'vitest';
import { createQueuedOffer } from './queued-offer';

describe('createQueuedOffer', () => {
  it('returns the queued reason once', () => {
    let now = 0;
    const q = createQueuedOffer<'daily_limit'>(10 * 60_000, () => now);
    q.set('daily_limit');
    expect(q.take()).toBe('daily_limit');
    expect(q.take()).toBeNull();
  });

  it('forgets an offer older than 10 minutes, so it never shows on a later call', () => {
    let now = 0;
    const q = createQueuedOffer<'daily_limit'>(10 * 60_000, () => now);
    q.set('daily_limit');
    now = 10 * 60_000 + 1;
    expect(q.take()).toBeNull();
  });

  it('clear() drops it', () => {
    const q = createQueuedOffer<'daily_limit'>(10 * 60_000, () => 0);
    q.set('daily_limit');
    q.clear();
    expect(q.take()).toBeNull();
  });
});
