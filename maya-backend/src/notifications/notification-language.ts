import type { Lang } from './messages.js';

/**
 * Which language learners get their notifications in (push and in-app), set in Admin ›
 * Notifications: Sinhala for everyone, English for everyone, or by country (Sri Lankan phone
 * numbers get Sinhala, everyone else English). Emails are not affected.
 */
export type LanguageMode = 'si' | 'en' | 'country';

export const LANGUAGE_MODES: LanguageMode[] = ['si', 'en', 'country'];

/** Sinhala is the launch default. */
export const DEFAULT_LANGUAGE_MODE: LanguageMode = 'si';

/** +94…, 94… or a local 0… number (10 digits). */
export function isSriLankanPhone(phone: string | null | undefined): boolean {
  const p = (phone ?? '').replace(/[^0-9+]/g, '');
  return /^(\+?94\d{9}|0\d{9})$/.test(p);
}

export function languageFor(mode: LanguageMode, phone: string | null | undefined): Lang {
  if (mode !== 'country') return mode;
  return isSriLankanPhone(phone) ? 'si' : 'en';
}
