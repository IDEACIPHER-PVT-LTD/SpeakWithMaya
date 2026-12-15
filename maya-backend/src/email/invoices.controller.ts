import { Controller, Get, Headers, Inject, NotFoundException, Param, Query, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { EMAIL_STORE, type EmailStore } from './email-store.js';
import { EMAIL_SETTINGS, type EmailSettings } from './email.service.js';
import { renderInvoicePdf } from './invoice-pdf.js';
import { signToken, verifyToken } from './link-token.js';

const LIST_LIMIT = 50;
const LINK_SECONDS = 3600;

export interface InvoiceListItem {
  invoiceNo: string;
  paidAt: string;
  amount: number;
  currency: 'LKR';
  description: string;
  /** Opens the PDF without sign-in for an hour (the app opens it in the browser). */
  downloadUrl: string;
}

/**
 * A learner's invoices: the list (Account › Invoices) and the PDF, drawn from the invoice row.
 * The PDF opens with sign-in, or with the signed 1-hour link from the list.
 */
@Controller('v1/billing/invoices')
export class InvoicesController {
  constructor(
    @Inject(EMAIL_STORE) private readonly store: EmailStore,
    @Inject(EMAIL_SETTINGS) private readonly settings: EmailSettings,
    private readonly authService: AuthService,
  ) {}

  @Get()
  async list(@Headers('authorization') authHeader?: string): Promise<InvoiceListItem[]> {
    if (!authHeader) throw new UnauthorizedException('Missing Authorization header');
    const userId = this.authService.validateAuthToken(authHeader);
    const exp = Math.floor(Date.now() / 1000) + LINK_SECONDS;
    const rows = await this.store.invoicesFor(userId, LIST_LIMIT);
    return rows.map((inv) => {
      const token = signToken(this.settings.linkSecret, { u: userId, p: 'invoice', i: inv.invoiceNo, exp });
      return {
        invoiceNo: inv.invoiceNo,
        paidAt: inv.paidAt.toISOString(),
        amount: inv.amount,
        currency: inv.currency,
        description: inv.items.map((i) => i.label).join(', '),
        downloadUrl: `${this.settings.apiOrigin}/v1/billing/invoices/${encodeURIComponent(inv.invoiceNo)}.pdf?token=${encodeURIComponent(token)}`,
      };
    });
  }

  @Get(':file')
  async download(
    @Param('file') file: string,
    @Res() res: Response,
    @Headers('authorization') authHeader?: string,
    @Query('token') token?: string,
  ): Promise<void> {
    const m = /^([A-Za-z0-9-]{1,120})\.pdf$/.exec(file);
    let userId: string;
    if (token) {
      const p = verifyToken(this.settings.linkSecret, token);
      if (!p || p.p !== 'invoice' || !p.exp) throw new UnauthorizedException('This download link has expired. Open Invoices again.');
      if (!m || p.i !== m[1]) throw new NotFoundException('Invoice not found');
      userId = p.u;
    } else {
      if (!authHeader) throw new UnauthorizedException('Missing Authorization header');
      userId = this.authService.validateAuthToken(authHeader);
    }
    const invoice = m ? await this.store.invoice(m[1]) : null;
    // Someone else's invoice looks the same as a missing one.
    if (!invoice || invoice.userId !== userId) throw new NotFoundException('Invoice not found');
    if (!this.settings.header) throw new ServiceUnavailableException('Invoices are not available yet');
    const pdf = await renderInvoicePdf(invoice, this.settings.header, await this.store.recipient(userId));
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="Invoice-${invoice.invoiceNo}.pdf"`,
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
      })
      .send(pdf);
  }
}
