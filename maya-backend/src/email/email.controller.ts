import { Controller, Get, Headers, HttpCode, Inject, Logger, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { EMAIL_STORE, type EmailCategory, type EmailStore } from './email-store.js';
import { EMAIL_SETTINGS, emailHash, type EmailSettings } from './email.service.js';
import { verifyToken, type LinkPayload } from './link-token.js';
import { verifySvix, type SvixHeaders } from './svix-verify.js';

export const EMAIL_CLOCK = Symbol('EMAIL_CLOCK');

// Draft copy (English; Sinhala to follow with the rest of the email copy).
const CATEGORY_LABEL: Record<EmailCategory, string> = { progress: 'weekly reports', reminders: 'reminders' };
const BAD_LINK = 'This link has expired or isn’t valid';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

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
    if (!ok) return this.page(res, 400, BAD_LINK, 'Open the latest email from Maya, or change your email in the app to get a new link.');
    this.page(res, 200, 'Your email is confirmed', 'Maya can now send you your weekly report and the occasional reminder.', true);
  }

  @Get('unsubscribe')
  async unsubscribePage(@Query('token') token: string, @Res() res: Response): Promise<void> {
    const p = this.read(token, 'unsub');
    if (!p?.c) return this.page(res, 400, BAD_LINK, 'You can turn emails off in the app under Settings.');
    const form = `<form method="post" action="/v1/email/unsubscribe?token=${encodeURIComponent(token)}"><button type="submit">Unsubscribe</button></form>`;
    this.page(res, 200, `Stop ${CATEGORY_LABEL[p.c]} by email?`, 'You’ll still get receipts and other emails about your account.', false, form);
  }

  /** The page's button and mail apps' one-click unsubscribe (RFC 8058) both post here. */
  @Post('unsubscribe')
  @HttpCode(200)
  async unsubscribe(@Query('token') token: string, @Res() res: Response): Promise<void> {
    const p = this.read(token, 'unsub');
    if (!p?.c) return this.page(res, 400, BAD_LINK, 'You can turn emails off in the app under Settings.');
    await this.store.unsubscribe(p.u, p.c);
    this.logger.log(`Unsubscribed ${p.u} from ${p.c} email`);
    this.page(res, 200, `You’re unsubscribed from ${CATEGORY_LABEL[p.c]}`, 'You’ll still get receipts and other emails about your account.', true);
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

  private page(res: Response, status: number, title: string, body: string, openApp = false, extra = ''): void {
    const app = openApp ? `<p><a class="btn" href="${esc(this.settings.webOrigin)}">Open Maya</a></p>` : '';
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Maya</title>
<style>body{margin:0;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#f4f6fb;color:#1d2433}main{max-width:440px;margin:12vh auto;padding:32px 28px;background:#fff;border-radius:16px}h1{font-size:22px;margin:0 0 12px}p{font-size:16px;line-height:1.5;margin:0 0 16px}button,.btn{display:inline-block;background:#4f46e5;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:16px;text-decoration:none;cursor:pointer}button:focus-visible,.btn:focus-visible{outline:3px solid #1d2433;outline-offset:2px}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(body)}</p>${extra}${app}</main></body></html>`;
    res
      .status(status)
      .set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' })
      .send(html);
  }
}
