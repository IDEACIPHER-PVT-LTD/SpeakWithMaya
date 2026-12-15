/** One row of GET /v1/billing/invoices. */
export interface InvoiceItem {
  invoiceNo: string;
  /** ISO time. */
  paidAt: string;
  amount: number;
  currency: 'LKR';
  /** What was paid for, e.g. "Premium, monthly". */
  description: string;
  /** Opens the PDF for an hour without sign-in. */
  downloadUrl: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const COLOMBO_OFFSET_MS = 330 * 60_000;

/** Only our API's own links are opened: https, or http on a local backend during development. */
function safeDownloadUrl(u: unknown): u is string {
  if (typeof u !== 'string') return false;
  try {
    const url = new URL(u);
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname);
  } catch {
    return false;
  }
}

/** Keeps only well-formed rows from the server answer. */
export function parseInvoices(body: unknown): InvoiceItem[] {
  if (!Array.isArray(body)) return [];
  return body.filter((x): x is InvoiceItem => {
    if (!x || typeof x !== 'object') return false;
    const r = x as Record<string, unknown>;
    return (
      typeof r.invoiceNo === 'string' &&
      typeof r.paidAt === 'string' &&
      !Number.isNaN(Date.parse(r.paidAt)) &&
      typeof r.amount === 'number' &&
      Number.isFinite(r.amount) &&
      r.currency === 'LKR' &&
      typeof r.description === 'string' &&
      safeDownloadUrl(r.downloadUrl)
    );
  });
}

/** "20 Dec 2026", on the Sri Lanka calendar (no daylight saving there). */
export function colomboDayLabel(iso: string): string {
  const d = new Date(Date.parse(iso) + COLOMBO_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The text one invoice row shows. */
export function invoiceRow(inv: InvoiceItem): { title: string; meta: string; amount: string } {
  return {
    title: inv.description.trim() || 'Payment',
    meta: `${colomboDayLabel(inv.paidAt)} · ${inv.invoiceNo}`,
    amount: `LKR ${Math.round(inv.amount).toLocaleString('en-US')}`,
  };
}
