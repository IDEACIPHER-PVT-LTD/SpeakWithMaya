import { call } from '@/services/notifications/notifications-api';
import { parseInvoices, type InvoiceItem } from './invoices';

/** GET /v1/billing/invoices: the learner's invoices, newest first. */
export async function listInvoices(): Promise<InvoiceItem[]> {
  const res = await call('GET', '/v1/billing/invoices');
  return parseInvoices(await res.json());
}
