import { Body, Controller, Get, Headers, HttpCode, Inject, Logger, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { EMAIL_STORE, type EmailStore } from './email-store.js';
import { EMAIL_SETTINGS, emailHash, type EmailSettings } from './email.service.js';
import { ALL_CATEGORIES, badLinkPage, confirmedPage, resubscribedPage, unsubscribeAskPage, unsubscribedPage, type Page } from './email-pages.js';
import { verifyToken, type LinkPayload } from './link-token.js';
import { verifySvix, type SvixHeaders } from './svix-verify.js';

export const EMAIL_CLOCK = Symbol('EMAIL_CLOCK');



/** Bare address from `a@b` or `Name <a@b>`, lowercased. */
function address(to: unknown): string | null {
  if (typeof to !== 'string') return null;
  const m = /<([^>]+)>/.exec(to);
  const a = (m ? m[1] : to).trim().toLowerCase();
  return a.includes('@') ? a : null;
}

/** Confirm and unsubscribe links from emails, and Resend's bounce and complaint webhook. No login: the signed link is the proof. */
@Controller('v1/email')
export class EmailController {
  private readonly logger = new Logger(EmailController.name);

  constructor(
    @Inject(EMAIL_STORE) private readonly store: EmailStore,
    @Inject(EMAIL_SETTINGS) private readonly settings: EmailSettings,
    @Inject(EMAIL_CLOCK) private readonly clock: () => Date = () => new Date(),
  ) {}

  @Get('confirm')
  async confirm(@Query('token') token: string, @Res() res: Response): Promise<void> {
    const p = this.read(token, 'confirm');
    const ok = !!p?.h && (await this.store.confirmEmail(p.u, p.h));
    this.send(res, ok ? confirmedPage(this.site) : badLinkPage(this.site, 'confirm'));
  }

  @Get('unsubscribe')
  async unsubscribePage(@Query('token') token: string, @Res() res: Response): Promise<void> {
    const p = this.read(token, 'unsub');
    this.send(res, p?.c ? unsubscribeAskPage(this.site, token, p.c) : badLinkPage(this.site, 'unsubscribe'));
  }

  /**
   * The page's buttons and mail apps' one-click unsubscribe (RFC 8058, body `List-Unsubscribe=One-Click`)
   * post here. `also=1` stops the other category too; `action=resubscribe` undoes it.
   */
  @Post('unsubscribe')
  @HttpCode(200)
  async unsubscribe(@Query('token') token: string, @Body() body: Record<string, unknown> | undefined, @Res() res: Response): Promise<void> {
    const p = this.read(token, 'unsub');
    if (!p?.c) return this.send(res, badLinkPage(this.site, 'unsubscribe'));
    if (body?.action === 'resubscribe') {
      const asked = String(body.categories ?? '').split(',');
      const cats = ALL_CATEGORIES.filter((c) => asked.includes(c));
      const list = cats.length ? cats : [p.c];
      for (const c of list) await this.store.resubscribe(p.u, c);
      this.logger.log(`Resubscribed ${p.u} to ${list.join(', ')} email`);
      return this.send(res, resubscribedPage(this.site, list));
    }
    const list = body?.also === '1' ? ALL_CATEGORIES : [p.c];
    for (const c of list) await this.store.unsubscribe(p.u, c);
    this.logger.log(`Unsubscribed ${p.u} from ${list.join(', ')} email`);
    this.send(res, unsubscribedPage(this.site, token, list));
  }

  @Post('resend-webhook')
  @HttpCode(200)
  async resendWebhook(@Req() req: Request & { rawBody?: Buffer }, @Headers() headers: SvixHeaders): Promise<{ ok: true }> {
    const secret = this.settings.webhookSecret;
    if (!secret) throw new ServiceUnavailableException('Email webhook is not set up');
    if (!req.rawBody || !verifySvix(secret, headers, req.rawBody, this.clock())) throw new UnauthorizedException('Bad signature');
    const event = (req.body ?? {}) as { type?: string; data?: { to?: unknown; bounce?: { type?: string; subType?: string } } };
    const to = (Array.isArray(event.data?.to) ? event.data!.to : [event.data?.to]).map(address).filter((a): a is string => !!a);

    if (event.type === 'email.bounced') {
      const b = event.data?.bounce;
      if (b?.type === 'Permanent' || b?.subType === 'Suppressed') {
        for (const a of to) {
          const n = await this.store.markBounced(a);
          this.logger.warn(`Email bounced for good: ${emailHash(a)} (${b.type}/${b.subType}), ${n} profile(s) marked`);
        }
      }
    } else if (event.type === 'email.complained') {
      for (const a of to) {
        for (const userId of await this.store.usersWithEmail(a)) {
          await this.store.unsubscribe(userId, 'progress');
          await this.store.unsubscribe(userId, 'reminders');
        }
        this.logger.warn(`Spam complaint from ${emailHash(a)}: marketing email stopped`);
      }
    }
    return { ok: true };
  }

  private read(token: string | undefined, purpose: LinkPayload['p']): LinkPayload | null {
    const p = token ? verifyToken(this.settings.linkSecret, token, this.clock()) : null;
    return p && p.p === purpose ? p : null;
  }

  private get site() {
    return { webOrigin: this.settings.webOrigin };
  }

  private send(res: Response, page: Page): void {
    const img = this.settings.webOrigin.replace(/\/+$/, '');
    res
      .status(page.status)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
        'Content-Security-Policy': `default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      })
      .send(page.html);
  }

}
