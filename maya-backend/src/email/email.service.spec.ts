import { describe, expect, it } from 'vitest';
import { EmailService, emailHash, type EmailSettings } from './email.service.js';
import { MemoryEmailStore } from './email-store.memory.js';
import type { InvoiceRow } from './email-store.js';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.js';
import { verifyToken } from './link-token.js';

const t0 = new Date('2026-12-13T10:00:00Z');
const header = { companyName: 'Idea Cipher (Pvt) Ltd', postalAddress: '12 Galle Road, Colombo 03', supportEmail: 'help@example.com' };
const settings: EmailSettings = { webOrigin: 'https://app.example.com', apiOrigin: 'https://api.example.com', linkSecret: 'test-secret', header };

const invoice: InvoiceRow = {
  userId: 'u1',
  invoiceNo: 'MAYA-SUB-1',
  orderId: 'MAYA-SUB-1',
  items: [{ label: 'Premium, monthly', period: null, qty: 1, amount: 1990 }],
  amount: 1990,
  currency: 'LKR',
  paidAt: t0,
  cardBrand: 'Visa',
  cardLast4: '4242',
  payherePaymentId: 'p1',
  periodStart: null,
  periodEnd: null,
  nextPayment: null,
};

/** Answers each send with the next scripted result (the last one repeats). */
class ScriptedSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  constructor(private readonly results: SendResult[] = [{ ok: true, id: 'em_1' }]) {}
  async send(msg: EmailMessage): Promise<SendResult> {
    this.sent.push(msg);
    return this.results[Math.min(this.sent.length - 1, this.results.length - 1)];
  }
}

function setup(results?: SendResult[], s: EmailSettings = settings, plans?: unknown) {
  const store = new MemoryEmailStore(() => t0);
  store.recipients.set('u1', { email: 'learner@example.com', name: 'Tharindu', phone: '+94771234567' });
  const sender = new ScriptedSender(results);
  const svc = new EmailService(store, sender, s, plans as any);
  return { store, sender, svc };
}

describe('EmailService', () => {
  it('sends a payment-failed email and marks it sent', async () => {
    const { store, sender, svc } = setup();
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'payment_failed/s1:2026-12');
    expect(await svc.flush(t0)).toEqual({ sent: 1, retried: 0, failed: 0, skipped: 0 });
    expect(sender.sent[0]).toMatchObject({ to: 'learner@example.com', idempotencyKey: 'payment_failed/s1:2026-12' });
    expect(sender.sent[0].subject).toBe("Your Premium payment didn't go through");
    expect(sender.sent[0].html).toContain('LKR 1,990.00');
    expect(store.outbox[0]).toMatchObject({ status: 'sent', providerId: 'em_1' });
  });

  it('sends each email from its own address: billing, account and app notifications', async () => {
    const { store, sender, svc } = setup();
    await store.insertInvoice(invoice);
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'k1');
    await svc.enqueue('u1', 'welcome', {}, 'k2');
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'MAYA-SUB-1' }, 'k3');
    await svc.flush(t0);
    const from = Object.fromEntries(store.outbox.map((r) => [r.kind, sender.sent.find((m) => m.idempotencyKey === r.idemKey)?.from]));
    expect(from).toEqual({
      payment_failed: 'Maya <billing@speakwithmaya.com>',
      welcome: 'Maya <noreply@speakwithmaya.com>',
      receipt: 'Maya <billing@speakwithmaya.com>',
    });
  });

  it('attaches the PDF invoice to a receipt', async () => {
    const { store, sender, svc } = setup();
    await store.insertInvoice(invoice);
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'MAYA-SUB-1' }, 'receipt/MAYA-SUB-1');
    await svc.flush(t0);
    const att = sender.sent[0].attachments!;
    expect(att).toHaveLength(1);
    expect(att[0].filename).toBe('Invoice-MAYA-SUB-1.pdf');
    expect(att[0].content.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('never sends the same row twice', async () => {
    const { sender, svc } = setup();
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'cancelled/s1');
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'cancelled/s1');
    await svc.flush(t0);
    await svc.flush(new Date(t0.getTime() + 3_600_000));
    expect(sender.sent).toHaveLength(1);
  });

  it('skips a learner with no email address', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', { email: null, name: 'T', phone: null });
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1 });
    expect(sender.sent).toHaveLength(0);
    expect(store.outbox[0]).toMatchObject({ status: 'skipped', lastError: 'no email address' });
  });

  it('skips an address that is not an email', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', { email: 'not-an-email', name: 'T', phone: null });
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1 });
  });

  it('holds receipts while the invoice header is not set, but still sends other billing email', async () => {
    const { store, sender, svc } = setup(undefined, { ...settings, header: null });
    await store.insertInvoice(invoice);
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'MAYA-SUB-1' }, 'receipt/MAYA-SUB-1');
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'pf');
    expect(await svc.flush(t0)).toEqual({ sent: 1, retried: 1, failed: 0, skipped: 0 });
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['pf']);
    const held = store.outbox[0];
    expect(held).toMatchObject({ status: 'queued', attempts: 0, lastError: 'invoice header not set' });
    expect(held.nextAttemptAt.getTime()).toBe(t0.getTime() + 15 * 60_000);
  });

  it('fails a receipt whose invoice row is missing', async () => {
    const { store, svc } = setup();
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'NOPE' }, 'receipt/NOPE');
    expect(await svc.flush(t0)).toMatchObject({ failed: 1 });
    expect(store.outbox[0]).toMatchObject({ status: 'failed', lastError: 'invoice NOPE not found' });
  });

  it('backs off on a provider error and keeps the same key', async () => {
    const { store, sender, svc } = setup([{ ok: false, retry: 'later', error: '503 service_unavailable' }, { ok: true, id: 'em_2' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ retried: 1 });
    const row = store.outbox[0];
    expect(row).toMatchObject({ status: 'queued', attempts: 1, keyVersion: 0 });
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 5 * 60_000);
    await svc.flush(new Date(t0.getTime() + 5 * 60_000));
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['k', 'k']);
    expect(row.status).toBe('sent');
  });

  it('doubles the wait each time (7th try waits 5 h 20 min)', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'later', error: '500' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    const row = store.outbox[0];
    row.attempts = 6;
    await svc.flush(t0);
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 5 * 64 * 60_000);
  });

  it('honours retry-after and takes a new key after a rate limit', async () => {
    const { store, sender, svc } = setup([{ ok: false, retry: 'later', retryAfterSeconds: 3, notSent: true, error: '429' }, { ok: true, id: 'em_2' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    await svc.flush(t0);
    const row = store.outbox[0];
    expect(row).toMatchObject({ keyVersion: 1, attempts: 1 });
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 3000);
    await svc.flush(new Date(t0.getTime() + 3000));
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['k', 'k#v1']);
  });

  it('waits for the next UTC midnight when the quota is used up', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'tomorrow', notSent: true, error: '429 daily_quota_exceeded' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    await svc.flush(t0);
    expect(store.outbox[0].nextAttemptAt.toISOString()).toBe('2026-12-14T00:00:00.000Z');
  });

  it('gives up at once on a request that can never work', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'never', error: '403 validation_error: domain not verified' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ failed: 1 });
    expect(store.outbox[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('gives up after 8 tries', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'later', error: '500' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    store.outbox[0].attempts = 7;
    expect(await svc.flush(t0)).toMatchObject({ failed: 1 });
    expect(store.outbox[0]).toMatchObject({ status: 'failed', attempts: 8 });
  });

  it('enqueue never throws', async () => {
    const { store, svc } = setup();
    store.enqueue = async () => {
      throw new Error('db down');
    };
    await expect(svc.enqueue('u1', 'cancelled', {}, 'k')).resolves.toBeUndefined();
  });

  it('a second flush while one is running does nothing', async () => {
    const { svc } = setup();
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    const [a, b] = await Promise.all([svc.flush(t0), svc.flush(t0)]);
    expect(a.sent + b.sent).toBe(1);
  });

  it('hashes addresses for logs', () => {
    expect(emailHash('Learner@Example.com')).toBe(emailHash('learner@example.com'));
    expect(emailHash('learner@example.com')).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe('EmailService address rules', () => {
  const confirmed = { email: 'learner@example.com', name: 'Tharindu', phone: null, confirmedAt: t0, bouncedAt: null };
  const weekly = { days: 4, minutes: 23, xp: 120 };

  it('outside Sri Lanka, sends the welcome email with a 30-day confirm link', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', { email: 'learner@example.com', name: 'Tharindu', phone: null, confirmedAt: null, bouncedAt: null });
    await svc.enqueue('u1', 'welcome', {}, 'welcome/u1/x');
    expect(await svc.flush(t0)).toMatchObject({ sent: 1 });
    const m = /href="https:\/\/api\.example\.com\/v1\/email\/confirm\?token=([^"]+)"/.exec(sender.sent[0].html);
    expect(m).not.toBeNull();
    const tok = verifyToken('test-secret', decodeURIComponent(m![1]), t0);
    expect(tok).toMatchObject({ u: 'u1', p: 'confirm', h: emailHash('learner@example.com') });
    expect(tok!.exp! * 1000).toBe(t0.getTime() + 30 * 86_400_000);
    expect(sender.sent[0].headers?.['List-Unsubscribe']).toBeUndefined();
  });

  it('outside Sri Lanka, skips marketing email to an unconfirmed address', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', { email: 'learner@example.com', name: 'Tharindu', phone: '+447700900123', confirmedAt: null, bouncedAt: null });
    await svc.enqueue('u1', 'weekly_report', weekly, 'w');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1 });
    expect(sender.sent).toHaveLength(0);
    expect(store.outbox[0]).toMatchObject({ status: 'skipped', lastError: 'not confirmed' });
  });

  it('sends marketing email to a confirmed address with one-click unsubscribe headers', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.enqueue('u1', 'weekly_report', weekly, 'w');
    expect(await svc.flush(t0)).toMatchObject({ sent: 1 });
    const h = sender.sent[0].headers!;
    expect(h['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const m = /^<https:\/\/api\.example\.com\/v1\/email\/unsubscribe\?token=([^>]+)>$/.exec(h['List-Unsubscribe']);
    expect(m).not.toBeNull();
    expect(verifyToken('test-secret', decodeURIComponent(m![1]), t0)).toEqual({ u: 'u1', p: 'unsub', c: 'progress' });
    expect(sender.sent[0].html).toContain(`href="https://api.example.com/v1/email/unsubscribe?token=${m![1]}"`);
  });

  it('sends your news message as typed, from newsletter@, with a button to its link and a news-and-offers unsubscribe', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.enqueue('u1', 'admin_news', { title: 'New lessons <3', body: 'Try the job interview set.\nIt is short.', link: '/roadmap' }, 'admin/s1/u1');
    expect(await svc.flush(t0)).toMatchObject({ sent: 1 });
    const m = sender.sent[0];
    expect(m.from).toBe('Maya <newsletter@speakwithmaya.com>');
    expect(m.subject).toBe('New lessons <3');
    expect(m.html).toContain('New lessons &lt;3');
    expect(m.html).toContain('Try the job interview set.');
    expect(m.html).toContain('href="https://app.example.com/roadmap"');
    expect(m.text).toContain('It is short.');
    const t = /token=([^>]+)>$/.exec(m.headers!['List-Unsubscribe'])!;
    expect(verifyToken('test-secret', decodeURIComponent(t[1]), t0)).toMatchObject({ c: 'news' });
  });

  it('sends an offer from marketing@, and none to a learner who stopped news and offers', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.enqueue('u1', 'admin_offer', { title: '20% off', body: 'This week only.', link: null }, 'admin/s2/u1');
    await svc.flush(t0);
    expect(sender.sent[0].from).toBe('Maya <marketing@speakwithmaya.com>');
    expect(sender.sent[0].html).toContain('href="https://app.example.com/dashboard"');
    await store.unsubscribe('u1', 'news');
    await svc.enqueue('u1', 'admin_offer', { title: '20% off', body: 'Again.', link: null }, 'admin/s3/u1');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1 });
  });

  it('counts the emails of one admin message by what happened to them', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', confirmed);
    store.recipients.set('u2', { email: null, name: null, phone: '+94770000000' });
    await svc.enqueue('u1', 'admin_news', { title: 'A', body: 'B', link: null }, 'admin/s1/u1');
    await svc.enqueue('u2', 'admin_news', { title: 'A', body: 'B', link: null }, 'admin/s1/u2');
    await svc.enqueue('u1', 'admin_news', { title: 'A', body: 'B', link: null }, 'admin/s9/u1');
    expect(await svc.outboxStats('admin/s1/')).toEqual({ queued: 2, sent: 0, skipped: 0, failed: 0 });
    await svc.flush(t0);
    expect(await svc.outboxStats('admin/s1/')).toEqual({ queued: 0, sent: 1, skipped: 1, failed: 0 });
  });

  it('a week away unsubscribes from reminders', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.enqueue('u1', 'week_away', { streak: 3 }, 'a');
    await svc.flush(t0);
    const m = /token=([^>]+)>$/.exec(sender.sent[0].headers!['List-Unsubscribe'])!;
    expect(verifyToken('test-secret', decodeURIComponent(m[1]), t0)).toMatchObject({ c: 'reminders' });
  });

  it('sends nothing at all to a bounced address, billing included', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', { ...confirmed, bouncedAt: t0 });
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'pf');
    await svc.enqueue('u1', 'welcome', {}, 'wel');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 2 });
    expect(sender.sent).toHaveLength(0);
    expect(store.outbox[0].lastError).toBe('bounced');
  });

  it('skips a category the learner unsubscribed from', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', confirmed);
    await store.unsubscribe('u1', 'progress');
    await svc.enqueue('u1', 'weekly_report', weekly, 'w');
    await svc.enqueue('u1', 'week_away', { streak: 0 }, 'a');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1, sent: 1 });
    expect(store.outbox[0].lastError).toBe('unsubscribed');
  });

  it('allows at most 2 marketing emails in 7 days', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.enqueue('u1', 'weekly_report', weekly, 'w1');
    await svc.enqueue('u1', 'week_away', { streak: 0 }, 'a1');
    await svc.flush(t0);
    await svc.enqueue('u1', 'something_new', {}, 's1');
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'pf');
    expect(await svc.flush(new Date(t0.getTime() + 86_400_000))).toMatchObject({ skipped: 1, sent: 1 });
    expect(store.outbox.find((r) => r.idemKey === 's1')).toMatchObject({ status: 'skipped', lastError: 'marketing cap' });
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['w1', 'a1', 'pf']);
  });

  it('holds marketing email during quiet hours until 08:00 Colombo, without counting a try', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.enqueue('u1', 'week_away', { streak: 0 }, 'a');
    const late = new Date('2026-12-13T21:30:00+05:30');
    expect(await svc.flush(late)).toMatchObject({ retried: 1 });
    expect(sender.sent).toHaveLength(0);
    expect(store.outbox[0]).toMatchObject({ attempts: 0, lastError: 'quiet hours' });
    expect(store.outbox[0].nextAttemptAt.toISOString()).toBe(new Date('2026-12-14T08:00:00+05:30').toISOString());
    const early = new Date('2026-12-14T07:10:00+05:30');
    store.outbox[0].nextAttemptAt = early;
    await svc.flush(early);
    expect(store.outbox[0].nextAttemptAt.toISOString()).toBe(new Date('2026-12-14T08:00:00+05:30').toISOString());
  });

  it('billing email is not held by quiet hours', async () => {
    const { sender, svc } = setup();
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'pf');
    await svc.flush(new Date('2026-12-13T23:00:00+05:30'));
    expect(sender.sent).toHaveLength(1);
  });

  it('addressChanged resets the address state and queues the welcome email once per address', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.addressChanged('u1', 'Learner@Example.com');
    await svc.addressChanged('u1', 'learner@example.com');
    expect((await store.recipient('u1')).confirmedAt).toBeNull();
    expect(store.outbox.map((r) => [r.kind, r.idemKey])).toEqual([['welcome', `welcome/u1/${emailHash('learner@example.com')}`]]);
  });

  it('during onboarding addressChanged resets the address but holds the welcome email back', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.addressChanged('u1', 'learner@example.com', { sendWelcome: false });
    expect((await store.recipient('u1')).confirmedAt).toBeNull();
    expect(store.outbox).toEqual([]);
  });

  it('onboardingFinished queues the welcome email once, sharing the key with addressChanged', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', confirmed);
    await svc.onboardingFinished('u1', 'Learner@Example.com ');
    await svc.onboardingFinished('u1', 'learner@example.com');
    await svc.addressChanged('u1', 'learner@example.com');
    await svc.onboardingFinished('u1', 'not-an-address');
    expect(store.outbox.map((r) => [r.kind, r.idemKey])).toEqual([['welcome', `welcome/u1/${emailHash('learner@example.com')}`]]);
    // Finishing onboarding does not undo a confirmed address
    expect(store.recipients.get('u1')).toBe(confirmed);
  });
});

describe('EmailService for Sri Lankan learners (+94): no confirmation', () => {
  const plans = { getPremiumConfig: async () => ({ name: 'Premium', priceLkr: 3600, introPriceLkr: 2880, introMonths: 3, hintsPerPeriod: 50 }) };

  it('welcome shows the Starter plan, 20% off Premium and Get Premium, with no confirm link', async () => {
    const { sender, svc } = setup(undefined, settings, plans);
    await svc.enqueue('u1', 'welcome', {}, 'w');
    await svc.flush(t0);
    const m = sender.sent[0];
    expect(m.subject).toBe("Welcome to Maya 👋 Here's 20% off Premium");
    for (const s of ['5 minutes of talking with Maya every day', '2 hints in every call', 'Level 1 of the roadmap', 'Voice captions', 'LKR 2,880 a month for your first 3 months, then LKR 3,600.', 'Get Premium']) {
      expect(m.html, s).toContain(s);
    }
    expect(m.html).not.toContain('confirm');
  });

  it('no offer once the intro offer is used, or when the plan prices cannot be read', async () => {
    const used = setup(undefined, settings, plans);
    used.store.welcomeFactsByUser.set('u1', { paid: false, introOfferAvailable: false });
    await used.svc.enqueue('u1', 'welcome', {}, 'w');
    await used.svc.flush(t0);
    expect(used.sender.sent[0].html).toContain('Get Premium');
    expect(used.sender.sent[0].html).not.toContain('% off');

    const noPlans = setup();
    await noPlans.svc.enqueue('u1', 'welcome', {}, 'w');
    await noPlans.svc.flush(t0);
    expect(noPlans.sender.sent[0].html).not.toContain('% off');
  });

  it('a Premium learner who changes their email gets a plain welcome', async () => {
    const { store, sender, svc } = setup(undefined, settings, plans);
    store.welcomeFactsByUser.set('u1', { paid: true, introOfferAvailable: false });
    await svc.enqueue('u1', 'welcome', {}, 'w');
    await svc.flush(t0);
    expect(sender.sent[0].subject).toBe('Welcome to Maya 👋');
    expect(sender.sent[0].html).not.toContain('Starter');
  });

  it('marketing email goes to an unconfirmed Sri Lankan address', async () => {
    const { sender, svc } = setup();
    await svc.enqueue('u1', 'weekly_report', { days: 2, minutes: 10, xp: 0 }, 'wr');
    expect(await svc.flush(t0)).toMatchObject({ sent: 1 });
    expect(sender.sent[0].headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });
});
