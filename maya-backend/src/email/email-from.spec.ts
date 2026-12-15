import { describe, expect, it } from 'vitest';
import { DEFAULT_FROM, FROM_FOR_KIND, fromAddresses } from './email-from.js';

describe('which address each email comes from', () => {
  it('sends account, billing, app-notification, news and offer email from their own addresses', () => {
    expect(FROM_FOR_KIND).toEqual({
      welcome: 'account',
      premium_welcome: 'billing',
      receipt: 'billing',
      payment_failed: 'billing',
      intro_ending: 'billing',
      cancelled: 'billing',
      weekly_report: 'notifications',
      week_away: 'notifications',
      something_new: 'notifications',
      admin_news: 'newsletter',
      admin_offer: 'marketing',
    });
  });

  it('uses the six speakwithmaya.com addresses by default', () => {
    expect(DEFAULT_FROM).toEqual({
      account: 'Maya <noreply@speakwithmaya.com>',
      billing: 'Maya <billing@speakwithmaya.com>',
      newsletter: 'Maya <newsletter@speakwithmaya.com>',
      verification: 'Maya <verification@speakwithmaya.com>',
      notifications: 'Maya <notification@speakwithmaya.com>',
      marketing: 'Maya <marketing@speakwithmaya.com>',
    });
  });

  it('takes another name and domain, and a whole address for any one of them', () => {
    const f = fromAddresses({ name: 'Speak with Maya', domain: 'mail.example.com', overrides: { billing: 'Billing <pay@example.com>', marketing: '  ' } });
    expect(f.account).toBe('Speak with Maya <noreply@mail.example.com>');
    expect(f.billing).toBe('Billing <pay@example.com>');
    expect(f.marketing).toBe('Speak with Maya <marketing@mail.example.com>');
  });
});
