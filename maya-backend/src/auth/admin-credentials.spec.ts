import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkAdminCredentials, isValidAdminToken } from './admin-credentials.js';
import { signTokenParts } from '../common/token-signature.js';

const ENV = { ADMIN_USERNAME: 'OpsLead', ADMIN_PASSWORD: 'long-random-pass-9', ADMIN_API_KEY: 'api-key-xyz' };

function adminJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.${signTokenParts(header, payload)}`;
}

describe('checkAdminCredentials', () => {
  it('accepts the configured username (any case, trimmed) and exact password', () => {
    expect(checkAdminCredentials(' opslead ', 'long-random-pass-9', ENV)).toBe(true);
  });

  it('rejects a wrong password or username', () => {
    expect(checkAdminCredentials('opslead', 'long-random-pass-8', ENV)).toBe(false);
    expect(checkAdminCredentials('someone', 'long-random-pass-9', ENV)).toBe(false);
  });

  it('no longer accepts the old built-in usernames and passwords', () => {
    for (const user of ['speakwithmaya', 'speakwtihmya', 'speakwtihmaya']) {
      for (const pass of ['admin123', 'admin 123']) {
        expect(checkAdminCredentials(user, pass, ENV)).toBe(false);
        expect(checkAdminCredentials(user, pass, {})).toBe(false);
      }
    }
  });

  it('refuses everyone when ADMIN_USERNAME or ADMIN_PASSWORD is not set', () => {
    expect(checkAdminCredentials('opslead', 'long-random-pass-9', { ADMIN_USERNAME: 'opslead' })).toBe(false);
    expect(checkAdminCredentials('', '', { ADMIN_USERNAME: '', ADMIN_PASSWORD: '' })).toBe(false);
  });
});

describe('isValidAdminToken', () => {
  const saved = process.env.JWT_SECRET;
  beforeEach(() => {
    process.env.JWT_SECRET = 'test-secret';
  });
  afterEach(() => {
    process.env.JWT_SECRET = saved;
  });
  const now = new Date('2026-12-13T00:00:00Z');
  const nowSec = Math.floor(now.getTime() / 1000);

  it('rejects the old unsigned maya-admin-portal-v1 token', () => {
    expect(isValidAdminToken('maya-admin-portal-v1:speakwithmaya', ENV, now)).toBe(false);
    expect(isValidAdminToken('maya-admin-portal-v1:opslead', ENV, now)).toBe(false);
  });

  it('accepts the ADMIN_API_KEY, with or without "Bearer "', () => {
    expect(isValidAdminToken('api-key-xyz', ENV, now)).toBe(true);
    expect(isValidAdminToken('Bearer api-key-xyz', ENV, now)).toBe(true);
    expect(isValidAdminToken('api-key-xy', ENV, now)).toBe(false);
  });

  it('accepts a signed, unexpired admin token from /v1/admin/login', () => {
    expect(isValidAdminToken(adminJwt({ sub: 'opslead', role: 'admin', exp: nowSec + 60 }), ENV, now)).toBe(true);
  });

  it('rejects expired, non-admin, unsigned or empty tokens', () => {
    expect(isValidAdminToken(adminJwt({ role: 'admin', exp: nowSec - 1 }), ENV, now)).toBe(false);
    expect(isValidAdminToken(adminJwt({ role: 'user', exp: nowSec + 60 }), ENV, now)).toBe(false);
    const [h, p] = adminJwt({ role: 'admin', exp: nowSec + 60 }).split('.');
    expect(isValidAdminToken(`${h}.${p}.forged`, ENV, now)).toBe(false);
    expect(isValidAdminToken('', ENV, now)).toBe(false);
    expect(isValidAdminToken('', {}, now)).toBe(false);
  });

  it('rejects an admin token with no expiry', () => {
    expect(isValidAdminToken(adminJwt({ role: 'admin' }), ENV, now)).toBe(false);
  });
});
