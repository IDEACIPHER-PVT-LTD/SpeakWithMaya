import { describe, expect, it, vi } from 'vitest';
import { FcmPushSender, isDeadTokenCode } from './fcm-push.sender.js';

describe('isDeadTokenCode', () => {
  it('treats unregistered and invalid tokens as dead', () => {
    expect(isDeadTokenCode('messaging/registration-token-not-registered')).toBe(true);
    expect(isDeadTokenCode('messaging/invalid-registration-token')).toBe(true);
  });

  it('does not treat a payload error or an outage as a dead token', () => {
    expect(isDeadTokenCode('messaging/invalid-argument')).toBe(false);
    expect(isDeadTokenCode('messaging/server-unavailable')).toBe(false);
    expect(isDeadTokenCode(undefined)).toBe(false);
  });
});

describe('FcmPushSender.send', () => {
  it('carries expiry and a replace tag on every platform', async () => {
    const sendEachForMulticast = vi.fn().mockResolvedValue({ responses: [{ success: true }] });
    const sender = new FcmPushSender({ sendEachForMulticast } as any, 'https://app.speakwithmaya.com');
    await sender.send(['t1'], { title: 'a', body: 'b', link: '/dashboard', ttlSeconds: 600, tag: 'maya-daily_reminder' });
    const m = sendEachForMulticast.mock.calls[0][0];
    expect(m.android).toMatchObject({ ttl: 600_000, notification: { tag: 'maya-daily_reminder' } });
    expect(m.webpush).toMatchObject({
      headers: { TTL: '600' },
      notification: { tag: 'maya-daily_reminder' },
      fcmOptions: { link: 'https://app.speakwithmaya.com/dashboard' },
    });
    expect(m.apns?.headers?.['apns-collapse-id']).toBe('maya-daily_reminder');
    const exp = Number(m.apns?.headers?.['apns-expiration']);
    expect(exp).toBeGreaterThan(Date.now() / 1000);
    expect(exp).toBeLessThanOrEqual(Math.ceil(Date.now() / 1000) + 600);
  });

  it('leaves the message unchanged without ttl or tag', async () => {
    const sendEachForMulticast = vi.fn().mockResolvedValue({ responses: [{ success: true }] });
    const sender = new FcmPushSender({ sendEachForMulticast } as any, 'https://app.speakwithmaya.com');
    await sender.send(['t1'], { title: 'a', body: 'b', link: '/dashboard' });
    const m = sendEachForMulticast.mock.calls[0][0];
    expect(m.android).toBeUndefined();
    expect(m.apns).toBeUndefined();
    expect(m.webpush).toEqual({ fcmOptions: { link: 'https://app.speakwithmaya.com/dashboard' } });
  });

  it('adds the log id to a web link that already has a query, and leaves it off when there is none', async () => {
    const sendEachForMulticast = vi.fn().mockResolvedValue({ responses: [{ success: true }] });
    const sender = new FcmPushSender({ sendEachForMulticast } as any, 'https://app.speakwithmaya.com');
    await sender.send(['a'], { title: 'T', body: 'B', link: '/plans?tab=premium', data: { logId: 'L 2' } });
    await sender.send(['a'], { title: 'T', body: 'B', link: '/dashboard' });
    expect(sendEachForMulticast.mock.calls[0][0].webpush.fcmOptions.link).toBe(
      'https://app.speakwithmaya.com/plans?tab=premium&push=L%202',
    );
    expect(sendEachForMulticast.mock.calls[1][0].webpush.fcmOptions.link).toBe('https://app.speakwithmaya.com/dashboard');
  });


  it('maps each response to its token and builds the web link from the app path', async () => {
    const sendEachForMulticast = vi.fn().mockResolvedValue({
      successCount: 1,
      failureCount: 2,
      responses: [
        { success: true, messageId: 'm1' },
        { success: false, error: { code: 'messaging/registration-token-not-registered' } },
        { success: false, error: { code: 'messaging/internal-error' } },
      ],
    });
    const sender = new FcmPushSender({ sendEachForMulticast } as any, 'https://app.speakwithmaya.com');
    const out = await sender.send(['a', 'b', 'c'], { title: 'T', body: 'B', link: '/dashboard', data: { logId: 'L1' } });

    expect(out).toEqual([
      { token: 'a', ok: true, dead: false },
      { token: 'b', ok: false, dead: true },
      { token: 'c', ok: false, dead: false },
    ]);
    const msg = sendEachForMulticast.mock.calls[0][0];
    expect(msg.tokens).toEqual(['a', 'b', 'c']);
    expect(msg.notification).toEqual({ title: 'T', body: 'B' });
    expect(msg.data).toEqual({ link: '/dashboard', logId: 'L1' });
    expect(msg.webpush.fcmOptions.link).toBe('https://app.speakwithmaya.com/dashboard?push=L1');
  });

  it('splits more than 500 tokens into several calls', async () => {
    const sendEachForMulticast = vi.fn(async (m: any) => ({
      successCount: m.tokens.length,
      failureCount: 0,
      responses: m.tokens.map(() => ({ success: true })),
    }));
    const sender = new FcmPushSender({ sendEachForMulticast } as any, 'https://app.speakwithmaya.com');
    const tokens = Array.from({ length: 501 }, (_, i) => `t${i}`);
    const out = await sender.send(tokens, { title: 'T', body: 'B', link: '/' });
    expect(sendEachForMulticast).toHaveBeenCalledTimes(2);
    expect(out).toHaveLength(501);
  });

  it('marks every token failed (not dead) when the whole call throws', async () => {
    const sendEachForMulticast = vi.fn().mockRejectedValue(new Error('network'));
    const sender = new FcmPushSender({ sendEachForMulticast } as any, 'https://app.speakwithmaya.com');
    expect(await sender.send(['a'], { title: 'T', body: 'B', link: '/' })).toEqual([{ token: 'a', ok: false, dead: false }]);
  });
});
