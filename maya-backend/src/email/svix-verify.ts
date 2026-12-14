import { createHmac, timingSafeEqual } from 'node:crypto';

/** Resend signs webhooks with Svix. We allow 5 minutes of clock difference (Svix states no value). */
const TOLERANCE_S = 5 * 60;

export type SvixHeaders = Record<string, string | string[] | undefined>;

function one(h: SvixHeaders, name: string): string | undefined {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * True when `svix-signature` holds a `v1,<base64>` entry equal to
 * HMAC-SHA256(base64-decoded secret after `whsec_`, `${id}.${timestamp}.${raw body}`).
 */
export function verifySvix(secret: string, headers: SvixHeaders, rawBody: Buffer, now: Date = new Date()): boolean {
  const id = one(headers, 'svix-id');
  const ts = one(headers, 'svix-timestamp');
  const sigs = one(headers, 'svix-signature');
  if (!id || !ts || !sigs || !/^\d+$/.test(ts)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(ts)) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const want = createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(`${id}.${ts}.`), rawBody]))
    .digest();
  return sigs.split(' ').some((entry) => {
    const [version, b64] = entry.split(',');
    if (version !== 'v1' || !b64) return false;
    const got = Buffer.from(b64, 'base64');
    return got.length === want.length && timingSafeEqual(got, want);
  });
}
