import { describe, expect, it } from 'vitest';
import { NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InvoicesController } from './invoices.controller.js';
import { MemoryEmailStore } from './email-store.memory.js';
import type { InvoiceRow } from './email-store.js';
import { signToken, verifyToken } from './link-token.js';

const invoice: InvoiceRow = {
  userId: 'u1',
  invoiceNo: 'MAYA-HINTS-1',
  orderId: 'MAYA-HINTS-1',
  items: [{ label: 'Hint pack, 20 hints', period: null, qty: 1, amount: 590 }],
  amount: 590,
  currency: 'LKR',
  paidAt: new Date('2026-12-13T05:12:00Z'),
  cardBrand: 'Visa',
  cardLast4: '4242',
  payherePaymentId: 'p1',
  periodStart: null,
  periodEnd: null,
  nextPayment: null,
};

const header = { companyName: 'Co', postalAddress: 'Addr', supportEmail: 's@x.y' };

function setup(withHeader = true) {
  const store = new MemoryEmailStore();
  store.invoices.push(invoice);
  store.recipients.set('u1', { email: 'a@b.c', name: 'T', phone: null });
  const auth = { validateAuthToken: (h: string) => (h === 'Bearer u1' ? 'u1' : h === 'Bearer u2' ? 'u2' : (() => { throw new UnauthorizedException(); })()) };
  const res = { headers: {} as Record<string, string>, body: null as Buffer | null, set(h: Record<string, string>) { Object.assign(this.headers, h); return this; }, send(b: Buffer) { this.body = b; } };
  const ctrl = new InvoicesController(store, { webOrigin: 'https://x', apiOrigin: 'https://api.x', linkSecret: 's', header: withHeader ? header : null }, auth as any);
  return { ctrl, res, store };
}

describe('InvoicesController', () => {
  it('sends the owner their invoice as a PDF download', async () => {
    const { ctrl, res } = setup();
    await ctrl.download('MAYA-HINTS-1.pdf', res as any, 'Bearer u1');
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(res.headers['Content-Disposition']).toBe('attachment; filename="Invoice-MAYA-HINTS-1.pdf"');
    expect(res.body!.subarray(0, 4).toString()).toBe('%PDF');
  });

  it("answers 404 for someone else's invoice", async () => {
    const { ctrl, res } = setup();
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, 'Bearer u2')).rejects.toBeInstanceOf(NotFoundException);
    expect(res.body).toBeNull();
  });

  it('answers 404 for an unknown invoice or a name without .pdf', async () => {
    const { ctrl, res } = setup();
    await expect(ctrl.download('NOPE.pdf', res as any, 'Bearer u1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.download('MAYA-HINTS-1', res as any, 'Bearer u1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('needs a signed-in learner', async () => {
    const { ctrl, res } = setup();
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, undefined)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('answers 503 while the invoice header is not set', async () => {
    const { ctrl, res } = setup(false);
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, 'Bearer u1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('lists only the learner’s own invoices, newest first, each with a 1-hour signed download link', async () => {
    const { ctrl, store } = setup();
    store.invoices.push({ ...invoice, invoiceNo: 'MAYA-SUB-2', orderId: 'MAYA-SUB-2', items: [{ label: 'Premium, monthly', period: '13 Dec 2026 to 12 Jan 2027', qty: 1, amount: 3600 }], amount: 3600, paidAt: new Date('2026-12-20T05:00:00Z') });
    store.invoices.push({ ...invoice, userId: 'u2', invoiceNo: 'OTHER-1', orderId: 'OTHER-1' });
    const before = Date.now();
    const list = await ctrl.list('Bearer u1');
    expect(list.map((x) => x.invoiceNo)).toEqual(['MAYA-SUB-2', 'MAYA-HINTS-1']);
    expect(list[1]).toMatchObject({ paidAt: '2026-12-13T05:12:00.000Z', amount: 590, currency: 'LKR', description: 'Hint pack, 20 hints' });
    const url = new URL(list[0].downloadUrl);
    expect(url.origin + url.pathname).toBe('https://api.x/v1/billing/invoices/MAYA-SUB-2.pdf');
    const tok = verifyToken('s', url.searchParams.get('token')!);
    expect(tok).toMatchObject({ u: 'u1', p: 'invoice', i: 'MAYA-SUB-2' });
    expect(tok!.exp! * 1000).toBeGreaterThanOrEqual(before + 3_600_000 - 1000);
    expect(tok!.exp! * 1000).toBeLessThanOrEqual(Date.now() + 3_600_000 + 1000);
  });

  it('the list needs a signed-in learner', async () => {
    const { ctrl } = setup();
    await expect(ctrl.list(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('downloads with a signed link and no sign-in (so the app can open it in a browser)', async () => {
    const { ctrl, res } = setup();
    const token = signToken('s', { u: 'u1', p: 'invoice', i: 'MAYA-HINTS-1', exp: Math.floor(Date.now() / 1000) + 60 });
    await ctrl.download('MAYA-HINTS-1.pdf', res as any, undefined, token);
    expect(res.body!.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('refuses an expired, forged or other-invoice link', async () => {
    const { ctrl, res } = setup();
    const exp = Math.floor(Date.now() / 1000);
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, undefined, signToken('s', { u: 'u1', p: 'invoice', i: 'MAYA-HINTS-1', exp: exp - 1 }))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, undefined, signToken('x', { u: 'u1', p: 'invoice', i: 'MAYA-HINTS-1', exp: exp + 60 }))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, undefined, signToken('s', { u: 'u1', p: 'invoice', i: 'OTHER-1', exp: exp + 60 }))).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.download('MAYA-HINTS-1.pdf', res as any, undefined, signToken('s', { u: 'u1', p: 'unsub', c: 'progress' }))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.body).toBeNull();
  });
});
