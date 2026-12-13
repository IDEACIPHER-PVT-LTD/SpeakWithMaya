import { Controller, Get, Headers, Inject, NotFoundException, Param, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { EMAIL_STORE, type EmailStore } from './email-store.js';
import { EMAIL_SETTINGS, type EmailSettings } from './email.service.js';
import { renderInvoicePdf } from './invoice-pdf.js';

/** A learner downloads one of their own invoices again. The PDF is drawn from the invoice row. */
@Controller('v1/billing/invoices')
export class InvoicesController {
  constructor(
    @Inject(EMAIL_STORE) private readonly store: EmailStore,
    @Inject(EMAIL_SETTINGS) private readonly settings: EmailSettings,
    private readonly authService: AuthService,
  ) {}

  @Get(':file')
  async download(@Param('file') file: string, @Res() res: Response, @Headers('authorization') authHeader?: string): Promise<void> {
    if (!authHeader) throw new UnauthorizedException('Missing Authorization header');
    const userId = this.authService.validateAuthToken(authHeader);
    const m = /^([A-Za-z0-9-]{1,120})\.pdf$/.exec(file);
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
      })
      .send(pdf);
  }
}
