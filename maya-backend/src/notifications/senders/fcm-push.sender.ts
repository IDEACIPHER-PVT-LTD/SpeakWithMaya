import { Logger } from '@nestjs/common';
import type { Messaging, MulticastMessage } from 'firebase-admin/messaging';
import type { DeviceResult, PushMessage, PushSender } from './push-sender.js';

/** FCM allows up to 500 tokens per multicast call (docs/facts.md). */
const MAX_TOKENS_PER_CALL = 500;

/** Error codes that mean the token itself is invalid (docs/facts.md, "Dead tokens"). */
const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

export function isDeadTokenCode(code: string | undefined): boolean {
  return !!code && DEAD_TOKEN_CODES.has(code);
}

/** Sends through Firebase Cloud Messaging: one API for web, Android and iOS. */
export class FcmPushSender implements PushSender {
  private readonly logger = new Logger('FcmPushSender');

  constructor(
    private readonly messaging: Pick<Messaging, 'sendEachForMulticast'>,
    /** Web origin for click links, e.g. https://app.speakwithmaya.com */
    private readonly webOrigin: string,
  ) {}

  async send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    const results: DeviceResult[] = [];
    for (let i = 0; i < tokens.length; i += MAX_TOKENS_PER_CALL) {
      results.push(...(await this.sendChunk(tokens.slice(i, i + MAX_TOKENS_PER_CALL), msg)));
    }
    return results;
  }

  /** Fallback web click URL (our service worker handles clicks from data.link); `push=<logId>` reports the open. */
  private webLink(msg: PushMessage): string {
    const url = `${this.webOrigin}${msg.link}`;
    const logId = msg.data?.logId;
    if (!logId) return url;
    return `${url}${url.includes('?') ? '&' : '?'}push=${encodeURIComponent(logId)}`;
  }

  private async sendChunk(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    const message: MulticastMessage = {
      tokens,
      notification: { title: msg.title, body: msg.body },
      data: { link: msg.link, ...(msg.data ?? {}) },
      webpush: { fcmOptions: { link: this.webLink(msg) } },
    };
    // Expiry and replace-by-tag per platform (docs/facts.md, "Push expiry and replace").
    const { ttlSeconds, tag } = msg;
    if (ttlSeconds != null || tag) {
      message.android = {
        ...(ttlSeconds != null ? { ttl: ttlSeconds * 1000 } : {}),
        ...(tag ? { notification: { tag } } : {}),
      };
      message.webpush = {
        ...message.webpush,
        ...(ttlSeconds != null ? { headers: { TTL: String(ttlSeconds) } } : {}),
        ...(tag ? { notification: { tag } } : {}),
      };
      message.apns = {
        headers: {
          ...(ttlSeconds != null ? { 'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSeconds) } : {}),
          ...(tag ? { 'apns-collapse-id': tag } : {}),
        },
      };
    }
    try {
      // The token overload is marked @deprecated in favour of FIDs. That is deliberate: FIDs need every
      // client to opt in via register() (after which getToken fails). Tokens still work and are the
      // default. Moving to FIDs is a later phase (docs/facts.md, "Tokens deprecated").
      const res = await this.messaging.sendEachForMulticast(message);
      return res.responses.map((r, i) => ({
        token: tokens[i],
        ok: r.success,
        dead: !r.success && isDeadTokenCode(r.error?.code),
      }));
    } catch (err: any) {
      this.logger.warn(`FCM multicast failed for ${tokens.length} device(s): ${err?.code ?? err?.message ?? 'unknown'}`);
      return tokens.map((token) => ({ token, ok: false, dead: false }));
    }
  }
}
