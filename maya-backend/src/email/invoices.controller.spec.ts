import { describe, expect, it } from 'vitest';
import { NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InvoicesController } from './invoices.controller.js';
import { MemoryEmailStore } from './email-store.memory.js';
import type { InvoiceRow } from './email-store.js';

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
  return { ctrl, res };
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
});
