import { createHash, timingSafeEqual } from 'node:crypto';
import { hasValidTokenSignature } from '../common/token-signature.js';

/** Admin settings read from the server environment; nothing here has a built-in default. */
export interface AdminEnv {
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_API_KEY?: string;
}

/** Constant-time string comparison (hashing first makes the lengths equal). */
function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Admin Portal login. Only ADMIN_USERNAME / ADMIN_PASSWORD from the environment are accepted;
 * if either is unset, nobody can log in.
 */
export function checkAdminCredentials(username: string, password: string, env: AdminEnv): boolean {
  const wantUser = (env.ADMIN_USERNAME ?? '').trim().toLowerCase();
  const wantPass = env.ADMIN_PASSWORD ?? '';
  if (!wantUser || !wantPass) return false;
  const userOk = safeEqual((username ?? '').trim().toLowerCase(), wantUser);
  const passOk = safeEqual((password ?? '').trim(), wantPass);
  return userOk && passOk;
}

/**
 * Admin token from x-admin-token or Authorization: either the ADMIN_API_KEY (scripts) or a
 * signed, unexpired token with role "admin" issued by POST /v1/admin/login.
 */
export function isValidAdminToken(token: string, env: AdminEnv, now: Date = new Date()): boolean {
  if (!token) return false;
  const clean = token.replace(/^Bearer\s+/i, '').trim();
  if (!clean) return false;

  if (env.ADMIN_API_KEY && safeEqual(clean, env.ADMIN_API_KEY)) return true;

  const parts = clean.split('.');
  if (parts.length !== 3) return false;
  const [header, payload, signature] = parts;
  try {
    if (!hasValidTokenSignature(header, payload, signature)) return false;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (typeof decoded.exp !== 'number' || Math.floor(now.getTime() / 1000) > decoded.exp) return false;
    return decoded.role === 'admin';
  } catch {
    return false;
  }
}
