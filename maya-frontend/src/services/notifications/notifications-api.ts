import Constants from 'expo-constants';
import { OnboardingStore } from '../store/onboarding-store';
import { getBackendBaseUrl } from '@/utils/backend-url';

export type DevicePlatform = 'web' | 'android' | 'ios';

/** GET/PUT /v1/notifications/preferences */
export interface NotificationPreferences {
  reminders: boolean;
  progress: boolean;
  offers: boolean;
  /** ISO time the learner agreed to offers, or null. */
  offersConsentAt: string | null;
  /** null until the learner picks a time (the app then shows 6 PM). */
  reminderHour: number | null;
}

export type PreferencesSource = 'settings' | 'soft_ask';

function authHeaders(): Record<string, string> | null {
  const token = OnboardingStore.getState().accessToken;
  if (!token) return null;
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

/** Authenticated request to the backend; throws when signed out or on a non-2xx answer. */
export async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const headers = authHeaders();
  if (!headers) throw new Error('Not signed in');
  const res = await fetch(`${getBackendBaseUrl()}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path} failed (${res.status})`);
  return res;
}

/** The app version from app.json (e.g. "1.0.3"), saved with the device. */
function appVersion(): string | undefined {
  const v = Constants.expoConfig?.version;
  return v && /^[0-9A-Za-z.+-]{1,32}$/.test(v) ? v : undefined;
}

export async function registerDevice(token: string, platform: DevicePlatform): Promise<void> {
  await call('POST', '/v1/notifications/devices', { token, platform, appVersion: appVersion() });
}

export async function unregisterDevice(token: string): Promise<void> {
  await call('DELETE', '/v1/notifications/devices', { token });
}

export async function getPreferences(): Promise<NotificationPreferences> {
  const res = await call('GET', '/v1/notifications/preferences');
  return (await res.json()) as NotificationPreferences;
}

export async function updatePreferences(
  patch: Partial<Omit<NotificationPreferences, 'offersConsentAt'>>,
  source: PreferencesSource = 'settings',
): Promise<NotificationPreferences> {
  const res = await call('PUT', '/v1/notifications/preferences', { ...patch, source });
  return (await res.json()) as NotificationPreferences;
}

/**
 * Asks whether to show the after-call Premium offer now (Starter only; paused for 14 days after
 * 3 dismissals). Any failure means no offer.
 */
export async function checkPremiumOffer(): Promise<{ show: boolean; logId?: string }> {
  try {
    const res = await call('POST', '/v1/notifications/in-app/premium-offer');
    const body = (await res.json()) as { show?: unknown; logId?: unknown };
    if (body.show !== true) return { show: false };
    return typeof body.logId === 'string' ? { show: true, logId: body.logId } : { show: true };
  } catch (err) {
    if (__DEV__) console.warn('[Offer] check failed', err);
    return { show: false };
  }
}

/** Tells the backend the learner saw the intro offer (for the follow-up 3 days later). Never throws. */
export async function reportOfferViewed(): Promise<void> {
  try {
    await call('POST', '/v1/notifications/offer-viewed');
  } catch (err) {
    if (__DEV__) console.warn('[Offer] view report failed', err);
  }
}

/** Reports a tap on a push, or a click/dismiss of an in-app message. Never throws: tracking must not break navigation. */
export async function reportNotificationEvent(logId: string, event: 'opened' | 'clicked' | 'dismissed'): Promise<void> {
  try {
    await call('POST', '/v1/notifications/events', { logId, event });
    if (__DEV__) console.log(`[Push] reported ${event} for ${logId}`);
  } catch (err) {
    if (__DEV__) console.warn('[Push] event report failed', err);
  }
}

/** GET/PUT /v1/notifications/email-preferences: which emails come (true = on). Billing email always comes. */
export interface EmailPreferences {
  weeklyReport: boolean;
  reminders: boolean;
  /** Messages the Maya team sends from admin with "Also send by email". */
  newsAndOffers: boolean;
}

export async function getEmailPreferences(): Promise<EmailPreferences> {
  const res = await call('GET', '/v1/notifications/email-preferences');
  return (await res.json()) as EmailPreferences;
}

export async function updateEmailPreferences(patch: Partial<EmailPreferences>): Promise<EmailPreferences> {
  const res = await call('PUT', '/v1/notifications/email-preferences', patch);
  return (await res.json()) as EmailPreferences;
}
