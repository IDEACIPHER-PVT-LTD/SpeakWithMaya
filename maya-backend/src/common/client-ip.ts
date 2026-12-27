import { isIP } from 'node:net';

/**
 * The caller's IP for rate limits. nginx overwrites X-Real-IP with the address Cloudflare reports.
 * Without it, only the LAST X-Forwarded-For entry was added by our own proxy: earlier entries come
 * from the caller, who could send a new one with every request.
 */
export function clientIp(req: any): string {
  const real = String(req?.headers?.['x-real-ip'] || '').trim();
  if (isIP(real)) return real;
  const last = String(req?.headers?.['x-forwarded-for'] || '').split(',').pop()!.trim();
  if (isIP(last)) return last;
  return req?.socket?.remoteAddress || 'unknown';
}
