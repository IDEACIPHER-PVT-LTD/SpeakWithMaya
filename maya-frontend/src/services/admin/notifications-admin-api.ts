import { getBackendBaseUrl } from '@/hooks/useLiveCall';
import { AdminAuthStore } from '@/services/store/admin-auth-store';
import type { Engagement, EngagementPeriod } from './notification-engagement';
import type { AdminTextItem, AudienceInput, Frequency, LanguageMode, RecurringMessage, SendHistoryItem, Text, TextOverride } from './notifications-admin';

export interface RecurringBody {
  name: string;
  si: Text;
  en: Text;
  link?: string;
  kind: 'news' | 'offer';
  audience: Exclude<AudienceInput, { kind: 'user' }>;
  frequency: Frequency;
  hour: number;
  weekday: number | null;
  monthDay: number | null;
  email: boolean;
  enabled: boolean;
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${getBackendBaseUrl()}/v1/admin/notifications${path}`, {
    method: init.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': AdminAuthStore.getToken() || '' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { message?: unknown })?.message;
    throw new Error(Array.isArray(msg) ? msg.join(', ') : typeof msg === 'string' ? msg : `Request failed (${res.status})`);
  }
  return data as T;
}

export const notificationsAdminApi = {
  engagement: (days: EngagementPeriod) => call<Engagement>(`/engagement?days=${days}`),
  overview: () => call<{ killSwitch: boolean; languageMode: LanguageMode }>('/overview'),
  setLanguage: (mode: LanguageMode) => call<{ languageMode: LanguageMode }>('/language', { method: 'PUT', body: { mode } }),
  setKillSwitch: (on: boolean) => call<{ killSwitch: boolean }>('/kill-switch', { method: 'PUT', body: { on } }),
  texts: () => call<AdminTextItem[]>('/texts'),
  saveText: (key: string, edit: { enabled: boolean; si: Text | null; en: Text | null }) =>
    call<{ override: TextOverride | null }>(`/texts/${encodeURIComponent(key)}`, { method: 'PUT', body: edit }),
  resetText: (key: string) => call<void>(`/texts/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  preview: (audience: AudienceInput) => call<{ learners: number }>('/custom/preview', { method: 'POST', body: { audience } }),
  send: (m: { title: string; body: string; link?: string; kind: 'news' | 'offer'; email: boolean; isTest?: boolean; audience: AudienceInput }) =>
    call<{ id: string; learners: number }>('/custom', { method: 'POST', body: m }),
  history: () => call<SendHistoryItem[]>('/custom'),
  deleteSent: (id: string) => call<void>(`/custom/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** The heads-up before planned downtime (sent from Admin › Maintenance & SMS). */
  maintenance: (n: { title: string; body: string; startsAt: string; endsAt: string }) => call<{ learners: number }>('/maintenance', { method: 'POST', body: n }),
  recurring: () => call<RecurringMessage[]>('/recurring'),
  createRecurring: (r: RecurringBody) => call<{ id: string }>('/recurring', { method: 'POST', body: r }),
  updateRecurring: (id: string, r: RecurringBody) => call<{ ok: true }>(`/recurring/${encodeURIComponent(id)}`, { method: 'PUT', body: r }),
  deleteRecurring: (id: string) => call<void>(`/recurring/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
