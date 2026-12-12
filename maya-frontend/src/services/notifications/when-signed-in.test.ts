import { describe, expect, it, vi } from 'vitest';
import { runWhenSignedIn } from './when-signed-in';

function store(token: string | null) {
  let current = token;
  const listeners = new Set<() => void>();
  return {
    getToken: () => current,
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    signIn(t: string) {
      current = t;
      listeners.forEach((l) => l());
    },
    listenerCount: () => listeners.size,
  };
}

describe('runWhenSignedIn', () => {
  it('runs at once when already signed in', () => {
    const s = store('tok');
    const fn = vi.fn();
    runWhenSignedIn(s.getToken, s.subscribe, fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits for the saved sign-in to load (app opened from a notification), then runs once', () => {
    const s = store(null);
    const fn = vi.fn();
    runWhenSignedIn(s.getToken, s.subscribe, fn);
    expect(fn).not.toHaveBeenCalled();
    s.signIn('tok');
    s.signIn('tok2');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(s.listenerCount()).toBe(0);
  });

  it('gives up after the timeout and stops listening', () => {
    vi.useFakeTimers();
    const s = store(null);
    const fn = vi.fn();
    runWhenSignedIn(s.getToken, s.subscribe, fn, 30_000);
    vi.advanceTimersByTime(30_001);
    s.signIn('tok');
    expect(fn).not.toHaveBeenCalled();
    expect(s.listenerCount()).toBe(0);
    vi.useRealTimers();
  });
});
