import { describe, expect, it } from 'vitest';
import { safeAppLink } from './push-link';

describe('safeAppLink', () => {
  it('keeps in-app paths', () => {
    expect(safeAppLink('/dashboard')).toBe('/dashboard');
    expect(safeAppLink('/history?x=1')).toBe('/history?x=1');
  });

  it('rejects links that a browser would resolve to another site', () => {
    for (const bad of ['//evil.com', '/\\evil.com', '/\\/evil.com', 'https://evil.com', 'dashboard', '/a b', 42, null]) {
      expect(safeAppLink(bad)).toBeNull();
    }
  });
});
