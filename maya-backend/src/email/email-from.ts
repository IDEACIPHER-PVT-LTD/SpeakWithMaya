import type { EmailKind } from './email-store.js';

/** The addresses Maya sends email from, one per purpose (user decision, 2026-12-14). */
export type FromAddress = 'account' | 'billing' | 'newsletter' | 'verification' | 'notifications' | 'marketing';

const LOCAL_PART: Record<FromAddress, string> = {
  account: 'noreply', // sign-up and account email
  billing: 'billing', // payments and invoices
  newsletter: 'newsletter', // newsletters (none yet)
  verification: 'verification', // codes and verification (none sent by the backend yet)
  notifications: 'notification', // app notifications by email
  marketing: 'marketing', // promotional campaigns (none yet)
};

export const FROM_ADDRESSES = Object.keys(LOCAL_PART) as FromAddress[];

/** Which address each email goes out from. */
export const FROM_FOR_KIND: Record<EmailKind, FromAddress> = {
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
};

export const DEFAULT_FROM_NAME = 'Maya';
export const DEFAULT_FROM_DOMAIN = 'speakwithmaya.com';

/** "Name <local@domain>" for each address; an override replaces one address whole. */
export function fromAddresses(opts: { name?: string; domain?: string; overrides?: Partial<Record<FromAddress, string | undefined>> } = {}): Record<FromAddress, string> {
  const name = opts.name?.trim() || DEFAULT_FROM_NAME;
  const domain = opts.domain?.trim() || DEFAULT_FROM_DOMAIN;
  return Object.fromEntries(
    FROM_ADDRESSES.map((a) => [a, opts.overrides?.[a]?.trim() || `${name} <${LOCAL_PART[a]}@${domain}>`]),
  ) as Record<FromAddress, string>;
}

export const DEFAULT_FROM = fromAddresses();
