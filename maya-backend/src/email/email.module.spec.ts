import { describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { createEmailSender, createEmailSettings, createReceiptSweepSettings } from './email.module.js';
import { FakeEmailSender } from './fake-email.sender.js';
import { ResendEmailSender } from './resend-email.sender.js';

const cfg = (env: Record<string, string>) => new ConfigService(env);

describe('createEmailSender', () => {
  it('uses the fake sender unless EMAIL_SENDER=resend', () => {
    expect(createEmailSender(cfg({ RESEND_API_KEY: 'k', EMAIL_FROM: 'Maya <a@b.c>' }))).toBeInstanceOf(FakeEmailSender);
  });

  it('uses Resend when switched on with a key (the from addresses come with the settings)', () => {
    expect(createEmailSender(cfg({ EMAIL_SENDER: 'resend', RESEND_API_KEY: 'k' }))).toBeInstanceOf(ResendEmailSender);
  });

  it('falls back to the fake sender when Resend is switched on without a key', () => {
    expect(createEmailSender(cfg({ EMAIL_SENDER: 'resend' }))).toBeInstanceOf(FakeEmailSender);
  });
});

describe('email previews on disk', () => {
  it('are off unless EMAIL_PREVIEW=on, so learner emails never pile up on a server', () => {
    expect((createEmailSender(cfg({})) as FakeEmailSender).previewDir).toBeNull();
    expect((createEmailSender(cfg({ NODE_ENV: 'development' })) as FakeEmailSender).previewDir).toBeNull();
    expect((createEmailSender(cfg({ EMAIL_PREVIEW: 'on' })) as FakeEmailSender).previewDir).toMatch(/\.tmp[\\/]emails$/);
  });
});

describe('createEmailSettings', () => {
  it('needs all three invoice header settings', () => {
    expect(createEmailSettings(cfg({ INVOICE_COMPANY_NAME: 'Co', INVOICE_POSTAL_ADDRESS: 'Addr' })).header).toBeNull();
    expect(createEmailSettings(cfg({ INVOICE_COMPANY_NAME: 'Co', INVOICE_POSTAL_ADDRESS: 'Addr', SUPPORT_EMAIL: 's@x.y' })).header).toEqual({
      companyName: 'Co',
      postalAddress: 'Addr',
      supportEmail: 's@x.y',
    });
  });

  it('turns a \\n in the postal address into a comma', () => {
    expect(createEmailSettings(cfg({ INVOICE_COMPANY_NAME: 'Co', INVOICE_POSTAL_ADDRESS: '12 Galle Rd\\nColombo 03', SUPPORT_EMAIL: 's@x.y' })).header?.postalAddress).toBe(
      '12 Galle Rd, Colombo 03',
    );
  });

  it('uses the web origin setting, and turns the worker off with EMAIL_WORKER=off', () => {
    expect(createEmailSettings(cfg({})).webOrigin).toBe('https://app.speakwithmaya.com');
    expect(createEmailSettings(cfg({ NOTIFICATIONS_WEB_ORIGIN: 'https://x.y/' })).webOrigin).toBe('https://x.y');
    expect(createEmailSettings(cfg({})).workerEnabled).toBe(true);
    expect(createEmailSettings(cfg({ EMAIL_WORKER: 'off' })).workerEnabled).toBe(false);
  });
});

describe('email link settings', () => {
  it('uses PUBLIC_API_URL for links, defaulting to the production API', () => {
    expect(createEmailSettings(cfg({})).apiOrigin).toBe('https://api.speakwithmaya.com');
    expect(createEmailSettings(cfg({ PUBLIC_API_URL: 'https://api.x.y/' })).apiOrigin).toBe('https://api.x.y');
  });

  it('sends from the speakwithmaya.com addresses unless the name, domain or one address is set', () => {
    expect(createEmailSettings(cfg({})).from?.billing).toBe('Maya <billing@speakwithmaya.com>');
    const f = createEmailSettings(cfg({ EMAIL_FROM_NAME: 'Speak with Maya', EMAIL_FROM_DOMAIN: 'mail.example.com', EMAIL_FROM_MARKETING: 'Offers <offers@example.com>' })).from;
    expect(f?.notifications).toBe('Speak with Maya <notification@mail.example.com>');
    expect(f?.marketing).toBe('Offers <offers@example.com>');
  });

  it('reads the Resend webhook secret, null when unset', () => {
    expect(createEmailSettings(cfg({})).webhookSecret).toBeNull();
    expect(createEmailSettings(cfg({ RESEND_WEBHOOK_SECRET: ' whsec_abc ' })).webhookSecret).toBe('whsec_abc');
  });

  it('signs links with EMAIL_LINK_SECRET, else a secret derived from the Supabase key', () => {
    expect(createEmailSettings(cfg({ EMAIL_LINK_SECRET: 'abc' })).linkSecret).toBe('abc');
    const derived = createEmailSettings(cfg({ SUPABASE_SECRET_KEY: 'k1' })).linkSecret;
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toContain('k1');
    expect(createEmailSettings(cfg({ SUPABASE_SECRET_KEY: 'k2' })).linkSecret).not.toBe(derived);
  });
});

describe('createReceiptSweepSettings', () => {
  it('is off without a valid RECEIPTS_SINCE', () => {
    expect(createReceiptSweepSettings(cfg({})).since).toBeNull();
    expect(createReceiptSweepSettings(cfg({ RECEIPTS_SINCE: 'soon' })).since).toBeNull();
  });

  it('reads RECEIPTS_SINCE and follows EMAIL_WORKER', () => {
    expect(createReceiptSweepSettings(cfg({ RECEIPTS_SINCE: '2026-12-20T00:00:00+05:30' }))).toEqual({ since: new Date('2026-12-19T18:30:00Z'), enabled: true });
    expect(createReceiptSweepSettings(cfg({ EMAIL_WORKER: 'off' })).enabled).toBe(false);
  });
});
