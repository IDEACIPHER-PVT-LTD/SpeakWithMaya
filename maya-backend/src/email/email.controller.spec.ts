import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EmailController } from './email.controller.js';
import { MemoryEmailStore } from './email-store.memory.js';
import type { EmailSettings } from './email.service.js';
import { emailHash } from './email.service.js';
import { signToken } from './link-token.js';
import { verifySvix } from './svix-verify.js';

const t0 = new Date('2026-12-13T10:00:00Z');
const key = Buffer.from('webhook-test-key-0123456789abcdef');
const webhookSecret = `whsec_${key.toString('base64')}`;
const settings: EmailSettings = { webOrigin: 'https://app.x', apiOrigin: 'https://api.x', linkSecret: 'ls', header: null, webhookSecret };

function fakeRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: '' as string,
    status(c: number) {
      this.statusCode = c;
      return this;
    },
    set(h: Record<string, string>) {
      Object.assign(this.headers, h);
      return this;
    },
    send(b: string) {
      this.body = b;
      return this;
    },
  };
}

function setup(s: EmailSettings = settings) {
  const store = new MemoryEmailStore(() => t0);
  store.recipients.set('u1', { email: 'learner@example.com', name: 'Tharindu', phone: null, confirmedAt: null, bouncedAt: null });
  store.recipients.set('u2', { email: 'other@example.com', name: null, phone: null, confirmedAt: null, bouncedAt: null });
  const ctrl = new EmailController(store, s, () => t0);
  return { store, ctrl };
}

function sign(body: string, id = 'msg_1', ts = Math.floor(t0.getTime() / 1000)) {
  const sig = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': String(ts), 'svix-signature': `v1,${sig}` };
}

describe('verifySvix', () => {
  const body = Buffer.from('{"type":"email.bounced"}');
  it('accepts a matching signature among several', () => {
    const h = sign(body.toString());
    expect(verifySvix(webhookSecret, { ...h, 'svix-signature': `v1,bm90LWl0 ${h['svix-signature']}` }, body, t0)).toBe(true);
  });
  it('rejects a changed body, a wrong secret and a missing header', () => {
    const h = sign(body.toString());
    expect(verifySvix(webhookSecret, h, Buffer.from('{"type":"email.delivered"}'), t0)).toBe(false);
    expect(verifySvix(`whsec_${Buffer.from('other').toString('base64')}`, h, body, t0)).toBe(false);
    expect(verifySvix(webhookSecret, { ...h, 'svix-id': undefined }, body, t0)).toBe(false);
  });
  it('rejects a timestamp more than 5 minutes away', () => {
    const old = sign(body.toString(), 'msg_1', Math.floor(t0.getTime() / 1000) - 301);
    expect(verifySvix(webhookSecret, old, body, t0)).toBe(false);
  });
});

describe('GET /v1/email/confirm', () => {
  it('confirms the address the link was sent to', async () => {
    const { store, ctrl } = setup();
    const token = signToken('ls', { u: 'u1', p: 'confirm', h: emailHash('learner@example.com'), exp: t0.getTime() / 1000 + 60 });
    const res = fakeRes();
    await ctrl.confirm(token, res as any);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Your email is confirmed');
    expect(res.headers['Content-Type']).toBe('text/html; charset=utf-8');
    expect(res.headers['Referrer-Policy']).toBe('no-referrer');
    expect((await store.recipient('u1')).confirmedAt).toEqual(t0);
  });

  it('refuses an expired link, a forged link and a link for an old address', async () => {
    const { store, ctrl } = setup();
    const expired = signToken('ls', { u: 'u1', p: 'confirm', h: emailHash('learner@example.com'), exp: t0.getTime() / 1000 - 1 });
    const forged = signToken('other', { u: 'u1', p: 'confirm', h: emailHash('learner@example.com') });
    const oldAddress = signToken('ls', { u: 'u1', p: 'confirm', h: emailHash('before@example.com') });
    const unsub = signToken('ls', { u: 'u1', p: 'unsub', c: 'progress' });
    for (const token of [expired, forged, oldAddress, unsub, '']) {
      const res = fakeRes();
      await ctrl.confirm(token, res as any);
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('This link has expired or isn’t valid');
    }
    expect((await store.recipient('u1')).confirmedAt).toBeNull();
  });
});

describe('/v1/email/unsubscribe', () => {
  const token = signToken('ls', { u: 'u1', p: 'unsub', c: 'progress' });
  const action = `/v1/email/unsubscribe?token=${encodeURIComponent(token)}`;

  it('GET asks first: what stops, an also-stop-reminders box, and changes nothing', async () => {
    const { store, ctrl } = setup();
    const res = fakeRes();
    await ctrl.unsubscribePage(token, res as any);
    expect(res.statusCode).toBe(200);
    for (const s of ['Stop weekly reports?', 'your progress email every Sunday', `<form method="post" action="${action}"`, 'name="also" value="1"', 'Also stop reminder emails and news and offer emails', '>Unsubscribe<', 'Keep getting them', 'src="https://app.x/email/waving.png"']) {
      expect(res.body, s).toContain(s);
    }
    expect(res.headers['Content-Security-Policy']).toContain("default-src 'none'");
    expect(await store.isUnsubscribed('u1', 'progress')).toBe(false);
  });

  it('POST unsubscribes from that category only, and offers to subscribe again', async () => {
    const { store, ctrl } = setup();
    const res = fakeRes();
    await ctrl.unsubscribe(token, {}, res as any);
    expect(res.statusCode).toBe(200);
    for (const s of ['You’re unsubscribed', 'You won’t get weekly reports any more.', 'name="action" value="resubscribe"', 'name="categories" value="progress"', 'Subscribe again', 'Open Maya']) {
      expect(res.body, s).toContain(s);
    }
    expect(await store.isUnsubscribed('u1', 'progress')).toBe(true);
    expect(await store.isUnsubscribed('u1', 'reminders')).toBe(false);
  });

  it('POST with the box ticked stops all three; one-click from a mail app stops only the link’s category', async () => {
    const { store, ctrl } = setup();
    const res = fakeRes();
    await ctrl.unsubscribe(token, { also: '1' }, res as any);
    expect(res.body).toContain('You won’t get weekly reports, reminder emails or news and offer emails any more.');
    expect(await store.isUnsubscribed('u1', 'reminders')).toBe(true);
    expect(await store.isUnsubscribed('u1', 'news')).toBe(true);

    const other = setup();
    await other.ctrl.unsubscribe(signToken('ls', { u: 'u1', p: 'unsub', c: 'reminders' }), { 'List-Unsubscribe': 'One-Click' }, fakeRes() as any);
    expect(await other.store.isUnsubscribed('u1', 'reminders')).toBe(true);
    expect(await other.store.isUnsubscribed('u1', 'progress')).toBe(false);
  });

  it('Subscribe again undoes it', async () => {
    const { store, ctrl } = setup();
    await ctrl.unsubscribe(token, { also: '1' }, fakeRes() as any);
    const res = fakeRes();
    await ctrl.unsubscribe(token, { action: 'resubscribe', categories: 'progress,reminders,bogus' }, res as any);
    expect(res.body).toContain('You’re subscribed again');
    expect(await store.isUnsubscribed('u1', 'progress')).toBe(false);
    expect(await store.isUnsubscribed('u1', 'reminders')).toBe(false);
  });

  it('refuses a bad link on GET and POST with the link-not-valid page', async () => {
    const { store, ctrl } = setup();
    for (const t of [signToken('other', { u: 'u1', p: 'unsub', c: 'progress' }), signToken('ls', { u: 'u1', p: 'confirm' }), 'junk']) {
      const g = fakeRes();
      await ctrl.unsubscribePage(t, g as any);
      const p = fakeRes();
      await ctrl.unsubscribe(t, {}, p as any);
      expect([g.statusCode, p.statusCode]).toEqual([400, 400]);
      expect(p.body).toContain('This link isn’t valid');
    }
    expect(await store.isUnsubscribed('u1', 'progress')).toBe(false);
  });
});

describe('POST /v1/email/resend-webhook', () => {
  async function post(ctrl: EmailController, event: unknown, headers?: Record<string, string | undefined>) {
    const raw = JSON.stringify(event);
    return ctrl.resendWebhook({ rawBody: Buffer.from(raw), body: event } as any, headers ?? sign(raw));
  }

  it('marks a hard bounce (Permanent) and a suppressed address', async () => {
    const { store, ctrl } = setup();
    expect(await post(ctrl, { type: 'email.bounced', data: { to: ['Learner@Example.com'], bounce: { type: 'Permanent', subType: 'General' } } })).toEqual({ ok: true });
    expect((await store.recipient('u1')).bouncedAt).toEqual(t0);
    await post(ctrl, { type: 'email.bounced', data: { to: ['Someone <other@example.com>'], bounce: { type: 'Undetermined', subType: 'Suppressed' } } });
    expect((await store.recipient('u2')).bouncedAt).toEqual(t0);
  });

  it('ignores a soft bounce and other events', async () => {
    const { store, ctrl } = setup();
    await post(ctrl, { type: 'email.bounced', data: { to: ['learner@example.com'], bounce: { type: 'Transient', subType: 'MailboxFull' } } });
    await post(ctrl, { type: 'email.delivered', data: { to: ['learner@example.com'] } });
    expect((await store.recipient('u1')).bouncedAt).toBeNull();
  });

  it('a spam complaint unsubscribes that address from every kind of marketing email', async () => {
    const { store, ctrl } = setup();
    await post(ctrl, { type: 'email.complained', data: { to: ['learner@example.com'] } });
    expect(await store.isUnsubscribed('u1', 'progress')).toBe(true);
    expect(await store.isUnsubscribed('u1', 'reminders')).toBe(true);
    expect(await store.isUnsubscribed('u1', 'news')).toBe(true);
    expect(await store.isUnsubscribed('u2', 'progress')).toBe(false);
  });

  it('rejects a bad signature with 401 and changes nothing', async () => {
    const { store, ctrl } = setup();
    const event = { type: 'email.complained', data: { to: ['learner@example.com'] } };
    await expect(post(ctrl, event, sign('{"other":1}'))).rejects.toMatchObject({ status: 401 });
    await expect(ctrl.resendWebhook({ body: event } as any, sign(JSON.stringify(event)))).rejects.toMatchObject({ status: 401 });
    expect(await store.isUnsubscribed('u1', 'progress')).toBe(false);
  });

  it('answers 503 until RESEND_WEBHOOK_SECRET is set', async () => {
    const { ctrl } = setup({ ...settings, webhookSecret: null });
    await expect(post(ctrl, { type: 'email.delivered', data: {} })).rejects.toMatchObject({ status: 503 });
  });
});
