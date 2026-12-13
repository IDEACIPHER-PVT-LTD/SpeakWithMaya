import { describe, expect, it } from 'vitest';
import { colomboDayLabel, invoiceRow, parseInvoices, type InvoiceItem } from './invoices';

const good: InvoiceItem = {
  invoiceNo: 'MAYA-SUB-2',
  paidAt: '2026-12-20T05:00:00.000Z',
  amount: 3600,
  currency: 'LKR',
  description: 'Premium, monthly',
  downloadUrl: 'https://api.speakwithmaya.com/v1/billing/invoices/MAYA-SUB-2.pdf?token=t',
};

describe('parseInvoices', () => {
  it('keeps well-formed invoices', () => {
    expect(parseInvoices([good])).toEqual([good]);
  });

  it('drops malformed entries and non-https links, and treats a non-array as empty', () => {
    expect(parseInvoices([good, { ...good, amount: 'x' }, { ...good, downloadUrl: 'javascript:alert(1)' }, null, 7])).toEqual([good]);
    expect(parseInvoices({ items: [good] })).toEqual([]);
  });

  it('allows http links only for a local backend', () => {
    const local = { ...good, downloadUrl: 'http://localhost:3000/v1/billing/invoices/A.pdf?token=t' };
    expect(parseInvoices([local])).toEqual([local]);
    expect(parseInvoices([{ ...good, downloadUrl: 'http://evil.example/x.pdf' }])).toEqual([]);
  });
});

describe('colomboDayLabel', () => {
  it('uses the Sri Lanka date', () => {
    expect(colomboDayLabel('2026-12-20T05:00:00.000Z')).toBe('20 Dec 2026');
    expect(colomboDayLabel('2026-12-31T19:00:00.000Z')).toBe('1 Jan 2027');
  });
});

describe('invoiceRow', () => {
  it('shows what was paid for, the day and the amount', () => {
    expect(invoiceRow(good)).toEqual({ title: 'Premium, monthly', meta: '20 Dec 2026 · MAYA-SUB-2', amount: 'LKR 3,600' });
  });

  it('falls back to a plain title when the description is empty', () => {
    expect(invoiceRow({ ...good, description: '' }).title).toBe('Payment');
  });
});
