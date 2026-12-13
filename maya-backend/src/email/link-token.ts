import { createHmac, timingSafeEqual } from 'node:crypto';
import type { EmailCategory } from './email-store.js';

/**
 * Stateless links in email: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).
 * `confirm` carries the hash of the address it was made for, so changing the address voids it.
 * `unsub` never expires (unsubscribe links must keep working).
 * `invoice` opens one invoice PDF (`i` = invoice number) for an hour, so the app can open it in a browser.
 */
export interface LinkPayload {
  u: string;
  p: 'confirm' | 'unsub' | 'invoice';
  c?: EmailCategory;
  h?: string;
  /** Invoice number (`invoice` links). */
  i?: string;
  /** Expiry, seconds since epoch. */
  exp?: number;
}

const mac = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest();

export function signToken(secret: string, payload: LinkPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${mac(secret, body).toString('base64url')}`;
}

export function verifyToken(secret: string, token: string, now: Date = new Date()): LinkPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, sig] = parts;
  const want = mac(secret, body);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let p: any;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!p || typeof p.u !== 'string' || !['confirm', 'unsub', 'invoice'].includes(p.p)) return null;
  if (p.exp !== undefined && (typeof p.exp !== 'number' || p.exp * 1000 < now.getTime())) return null;
  return p as LinkPayload;
}
