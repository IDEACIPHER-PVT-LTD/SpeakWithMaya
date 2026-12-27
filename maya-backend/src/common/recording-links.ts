import { createHmac, timingSafeEqual } from 'node:crypto';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { tokenSecret } from './token-signature.js';

/**
 * Audio players cannot send a login header, so recording links carry a signature that expires.
 * Links are signed as they leave the API, to someone already allowed to see the session.
 */
const HALF_DAY_SEC = 12 * 60 * 60;
/** 24 to 36 hours ahead. Fixed per half day, so a refreshed list keeps the same link and playback. */
const linkExpiry = (nowMs: number) => (Math.floor(nowMs / 1000 / HALF_DAY_SEC) + 3) * HALF_DAY_SEC;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Our recording-audio endpoint, or a stored recording file (the app turns those into endpoint links on iOS). */
const RECORDING_URL = new RegExp(
  `^https?://[^\\s]+/(${UUID})/(?:recording-audio(?:\\?|$)|full_conversation\\.|(?:user|model)_recording\\.|turns/)`,
  'i',
);

function signature(sessionId: string, exp: number): string {
  return createHmac('sha256', tokenSecret()).update(`recording:${sessionId.toLowerCase()}:${exp}`).digest('base64url');
}

export function isValidRecordingLink(sessionId: string, exp: unknown, sig: unknown, nowMs = Date.now()): boolean {
  const expires = Number(exp);
  if (!Number.isInteger(expires) || expires * 1000 < nowMs || typeof sig !== 'string') return false;
  const want = Buffer.from(signature(sessionId, expires));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The URL with a fresh signature if it points at a session recording; any other string unchanged. */
export function signRecordingUrl(url: string, nowMs = Date.now()): string {
  const match = RECORDING_URL.exec(url);
  if (!match) return url;
  const exp = linkExpiry(nowMs);
  const [base, query = ''] = url.split('?');
  const params = query.split('&').filter((p) => p && !/^(exp|sig)=/.test(p));
  return `${base}?${[...params, `exp=${exp}`, `sig=${signature(match[1], exp)}`].join('&')}`;
}

function signAll(value: any): any {
  if (typeof value === 'string') return value.startsWith('http') ? signRecordingUrl(value) : value;
  if (Array.isArray(value)) return value.map(signAll);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, signAll(v)]));
  }
  return value;
}

/** Signs every recording link in a JSON response. */
@Injectable()
export class SignRecordingLinksInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(map(signAll));
  }
}
