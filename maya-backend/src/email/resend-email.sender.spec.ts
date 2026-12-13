import { describe, expect, it } from 'vitest';
import { ResendEmailSender } from './resend-email.sender.js';
import type { EmailMessage } from './email-sender.js';

type Call = { url: string; init: RequestInit };

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const msg: EmailMessage = {
  to: 'learner@example.com',
  subject: 'Payment received',
  html: '<p>Hi</p>',
  text: 'Hi',
  idempotencyKey: 'receipt/MAYA-SUB-1',
  attachments: [{ filename: 'Invoice-MAYA-SUB-1.pdf', content: Buffer.from('%PDF-1.3') }],
};

describe('ResendEmailSender', () => {
  it('posts the message to the Resend API with the key, a User-Agent and the idempotency key', async () => {
    const { fn, calls } = fakeFetch(200, { id: 'em_1' });
    await new ResendEmailSender('k', 'Maya <hello@mail.example.com>', fn).send(msg);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer k');
    expect(h['User-Agent']).toMatch(/\S/);
    expect(h['Idempotency-Key']).toBe('receipt/MAYA-SUB-1');
    expect(h['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Maya <hello@mail.example.com>',
      to: ['learner@example.com'],
      subject: 'Payment received',
      html: '<p>Hi</p>',
      text: 'Hi',
      attachments: [{ filename: 'Invoice-MAYA-SUB-1.pdf', content: Buffer.from('%PDF-1.3').toString('base64') }],
    });
  });

  it('passes custom headers through', async () => {
    const { fn, calls } = fakeFetch(200, { id: 'em_1' });
    await new ResendEmailSender('k', 'f', fn).send({ ...msg, attachments: undefined, headers: { 'X-Entity-Ref-ID': 'r' } });
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.headers).toEqual({ 'X-Entity-Ref-ID': 'r' });
    expect(body.attachments).toBeUndefined();
  });

  it('returns the email id on 200', async () => {
    const { fn } = fakeFetch(200, { id: 'em_1' });
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toEqual({ ok: true, id: 'em_1' });
  });

  it('waits until tomorrow on the daily quota', async () => {
    const { fn } = fakeFetch(429, { name: 'daily_quota_exceeded', message: 'quota' });
    const r = await new ResendEmailSender('k', 'f', fn).send(msg);
    expect(r).toMatchObject({ ok: false, retry: 'tomorrow', notSent: true });
  });

  it('waits until tomorrow on the monthly quota', async () => {
    const { fn } = fakeFetch(429, { name: 'monthly_quota_exceeded', message: 'quota' });
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toMatchObject({ ok: false, retry: 'tomorrow' });
  });

  it('retries later on the rate limit, using retry-after', async () => {
    const { fn } = fakeFetch(429, { name: 'rate_limit_exceeded', message: 'slow down' }, { 'retry-after': '3' });
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toEqual({
      ok: false,
      retry: 'later',
      retryAfterSeconds: 3,
      notSent: true,
      error: '429 rate_limit_exceeded: slow down',
    });
  });

  it('retries later when the same key is still in flight', async () => {
    const { fn } = fakeFetch(409, { name: 'concurrent_idempotent_requests', message: 'busy' });
    const r = await new ResendEmailSender('k', 'f', fn).send(msg);
    expect(r).toMatchObject({ ok: false, retry: 'later' });
    expect(r).not.toHaveProperty('notSent');
  });

  it.each([500, 503])('retries later on %i', async (status) => {
    const { fn } = fakeFetch(status, { name: 'application_error', message: 'oops' });
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toMatchObject({ ok: false, retry: 'later' });
  });

  it.each([400, 401, 403, 409, 422])('never retries on %i', async (status) => {
    const { fn } = fakeFetch(status, { name: 'validation_error', message: 'bad' });
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toMatchObject({ ok: false, retry: 'never' });
  });

  it('retries later when the network fails', async () => {
    const fn = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toMatchObject({ ok: false, retry: 'later', error: 'ECONNRESET' });
  });

  it('copes with a non-JSON error body', async () => {
    const fn = (async () => new Response('Bad Gateway', { status: 502 })) as unknown as typeof fetch;
    expect(await new ResendEmailSender('k', 'f', fn).send(msg)).toMatchObject({ ok: false, retry: 'later' });
  });
});
