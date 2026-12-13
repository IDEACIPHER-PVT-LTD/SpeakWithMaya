import { createHash } from 'node:crypto';
import { EMAIL_CLOCK, EmailController } from './email.controller.js';
import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { join } from 'node:path';
import { EMAIL_SENDER, type EmailSender } from './email-sender.js';
import { EMAIL_STORE } from './email-store.js';
import { SupabaseEmailStore } from './email-store.supabase.js';
import { EMAIL_SETTINGS, EmailService, type EmailSettings } from './email.service.js';
import { FakeEmailSender } from './fake-email.sender.js';
import { ResendEmailSender } from './resend-email.sender.js';
import { RECEIPT_SWEEP_SETTINGS, ReceiptSweep, type ReceiptSweepSettings } from './receipt-sweep.js';

const DEFAULT_API_ORIGIN = 'https://api.speakwithmaya.com';
const DEFAULT_WEB_ORIGIN = 'https://app.speakwithmaya.com';

/** Real email only with EMAIL_SENDER=resend plus RESEND_API_KEY and EMAIL_FROM; everything else gets the fake sender. */
export function createEmailSender(config: ConfigService): EmailSender {
  const logger = new Logger('EmailModule');
  // Previews hold learners' addresses and invoices, so they are written only when asked for.
  const previewDir = config.get<string>('EMAIL_PREVIEW') === 'on' ? join(process.cwd(), '.tmp', 'emails') : null;
  if (config.get<string>('EMAIL_SENDER') !== 'resend') {
    logger.log('Email sender: fake (set EMAIL_SENDER=resend, RESEND_API_KEY and EMAIL_FROM to send real email)');
    return new FakeEmailSender(previewDir);
  }
  const apiKey = config.get<string>('RESEND_API_KEY');
  const from = config.get<string>('EMAIL_FROM');
  if (!apiKey || !from) {
    logger.error('EMAIL_SENDER=resend but RESEND_API_KEY or EMAIL_FROM is missing. Using the fake sender.');
    return new FakeEmailSender(previewDir);
  }
  logger.log('Email sender: Resend');
  return new ResendEmailSender(apiKey, from);
}

export function createEmailSettings(config: ConfigService): EmailSettings {
  const companyName = config.get<string>('INVOICE_COMPANY_NAME')?.trim();
  const postalAddress = config
    .get<string>('INVOICE_POSTAL_ADDRESS')
    ?.split(/\\n|\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
  const supportEmail = config.get<string>('SUPPORT_EMAIL')?.trim();
  return {
    webOrigin: (config.get<string>('NOTIFICATIONS_WEB_ORIGIN') || DEFAULT_WEB_ORIGIN).replace(/\/+$/, ''),
    header: companyName && postalAddress && supportEmail ? { companyName, postalAddress, supportEmail } : null,
    workerEnabled: config.get<string>('EMAIL_WORKER') !== 'off',
    apiOrigin: (config.get<string>('PUBLIC_API_URL') || DEFAULT_API_ORIGIN).replace(/\/+$/, ''),
    linkSecret: linkSecretFrom(config),
    webhookSecret: config.get<string>('RESEND_WEBHOOK_SECRET')?.trim() || null,
  };
}

/** EMAIL_LINK_SECRET, or one derived from the Supabase key so links work without another setting. */
function linkSecretFrom(config: ConfigService): string {
  const own = config.get<string>('EMAIL_LINK_SECRET')?.trim();
  if (own) return own;
  const base = config.get<string>('SUPABASE_SECRET_KEY') || config.get<string>('SUPABASE_SERVICE_ROLE_KEY') || 'placeholder-key';
  return createHash('sha256').update(`maya-email-links:${base}`).digest('hex');
}

/** The receipt sweep only runs once RECEIPTS_SINCE (an ISO time) is set, so a deploy never mails old payments. */
export function createReceiptSweepSettings(config: ConfigService): ReceiptSweepSettings {
  const raw = config.get<string>('RECEIPTS_SINCE');
  const t = raw ? Date.parse(raw) : NaN;
  return { since: Number.isFinite(t) ? new Date(t) : null, enabled: config.get<string>('EMAIL_WORKER') !== 'off' };
}

@Module({
  controllers: [EmailController],
  providers: [
    { provide: EMAIL_CLOCK, useValue: () => new Date() },
    EmailService,
    ReceiptSweep,
    { provide: RECEIPT_SWEEP_SETTINGS, inject: [ConfigService], useFactory: createReceiptSweepSettings },
    { provide: EMAIL_SENDER, inject: [ConfigService], useFactory: createEmailSender },
    { provide: EMAIL_SETTINGS, inject: [ConfigService], useFactory: createEmailSettings },
    {
      provide: EMAIL_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new SupabaseEmailStore(
          createClient(
            config.get<string>('SUPABASE_URL') || 'https://placeholder.supabase.co',
            config.get<string>('SUPABASE_SECRET_KEY') || config.get<string>('SUPABASE_SERVICE_ROLE_KEY') || 'placeholder-key',
          ),
        ),
    },
  ],
  exports: [EmailService, EMAIL_STORE, EMAIL_SETTINGS],
})
export class EmailModule {}
