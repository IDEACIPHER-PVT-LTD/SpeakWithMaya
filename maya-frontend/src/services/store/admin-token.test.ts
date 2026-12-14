import { describe, expect, it } from 'vitest';
import { isUsableAdminToken } from './admin-token';

const b64url = (o: object) =>
  btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (claims: object) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.sig`;
const NOW = Date.parse('2026-12-13T00:00:00Z');
const nowSec = NOW / 1000;

describe('isUsableAdminToken', () => {
  it('accepts an admin token that has not expired', () => {
    expect(isUsableAdminToken(jwt({ role: 'admin', exp: nowSec + 60 }), NOW)).toBe(true);
  });

  it('rejects the old maya-admin-portal-v1 token kept in older browsers', () => {
    expect(isUsableAdminToken('maya-admin-portal-v1:speakwithmaya', NOW)).toBe(false);
  });

  it('rejects expired, non-admin, malformed or missing tokens', () => {
    expect(isUsableAdminToken(jwt({ role: 'admin', exp: nowSec - 1 }), NOW)).toBe(false);
    expect(isUsableAdminToken(jwt({ role: 'user', exp: nowSec + 60 }), NOW)).toBe(false);
    expect(isUsableAdminToken('a.b.c', NOW)).toBe(false);
    expect(isUsableAdminToken(null, NOW)).toBe(false);
    expect(isUsableAdminToken('', NOW)).toBe(false);
  });
});
