import { describe, expect, it } from 'vitest';
import { formatLkr, renderInvoicePdf } from './invoice-pdf.js';
import type { InvoiceRow } from './email-store.js';

const inv: InvoiceRow = {
  userId: 'u1',
  invoiceNo: 'MAYA-SUB-AUTO-48213',
  orderId: 'MAYA-SUB-AUTO-48213',
  items: [{ label: 'Premium, monthly', period: '13 Dec 2026 to 12 Jan 2027', qty: 1, amount: 1990 }],
  amount: 1990,
  currency: 'LKR',
  paidAt: new Date('2026-12-13T05:12:00Z'),
  cardBrand: 'Visa',
  cardLast4: '4242',
  payherePaymentId: '320027',
  periodStart: '2026-12-13',
  periodEnd: '2027-01-12',
  nextPayment: '2027-01-13',
};

const header = { companyName: 'Idea Cipher (Pvt) Ltd', postalAddress: '12 Galle Road, Colombo 03', supportEmail: 'help@example.com' };

/** pdfkit writes text as hex glyph strings; decode every <...> run so plain-text checks work. */
function textOf(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const hex = [...raw.matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('');
  return raw + '\n' + hex;
}

describe('formatLkr', () => {
  it('uses two decimals and thousands separators', () => {
    expect(formatLkr(1990)).toBe('LKR 1,990.00');
    expect(formatLkr(590.5)).toBe('LKR 590.50');
  });
});

describe('renderInvoicePdf', () => {
  it('draws an A4 PDF with the invoice details', async () => {
    const pdf = await renderInvoicePdf(inv, header, { name: 'Tharindu', email: 'learner@example.com', phone: '+94771234567' }, { compress: false });
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    const text = textOf(pdf);
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    for (const s of [
      'Invoice',
      'MAYA-SUB-AUTO-48213',
      '13 Dec 2026',
      'Paid',
      'Idea Cipher (Pvt) Ltd',
      '12 Galle Road, Colombo 03',
      'help@example.com',
      'Tharindu',
      'learner@example.com',
      'Visa ending 4242',
      '320027',
      'Premium, monthly',
      '13 Dec 2026 to 12 Jan 2027',
      'LKR 1,990.00',
      'needs no signature',
    ]) {
      expect(text, s).toContain(s);
    }
    expect(text).not.toContain('VAT');
    expect(text).toMatch(/\/Type \/Pages\s*\/Count 1\b/);
  });

  it('copes with a learner who has no name, email or card on file', async () => {
    const pdf = await renderInvoicePdf(
      { ...inv, cardBrand: null, cardLast4: null, payherePaymentId: null, items: [{ label: 'Hint pack, 20 hints', period: null, qty: 1, amount: 590 }], amount: 590 },
      header,
      { name: null, email: null, phone: null },
      { compress: false },
    );
    const text = textOf(pdf);
    expect(text).toContain('Hint pack, 20 hints');
    expect(text).toContain('Maya learner');
    expect(text).toContain('Card payment');
  });
});
