import { getBackendBaseUrl } from '@/hooks/useLiveCall';
import { AdminAuthStore } from '@/services/store/admin-auth-store';
import type { AdminTextItem, AudienceInput, LanguageMode, SendHistoryItem, Text, TextOverride } from './notifications-admin';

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
  overview: () => call<{ killSwitch: boolean; languageMode: LanguageMode }>('/overview'),
  setLanguage: (mode: LanguageMode) => call<{ languageMode: LanguageMode }>('/language', { method: 'PUT', body: { mode } }),
  setKillSwitch: (on: boolean) => call<{ killSwitch: boolean }>('/kill-switch', { method: 'PUT', body: { on } }),
  texts: () => call<AdminTextItem[]>('/texts'),
  saveText: (key: string, edit: { enabled: boolean; si: Text | null; en: Text | null }) =>
    call<{ override: TextOverride | null }>(`/texts/${encodeURIComponent(key)}`, { method: 'PUT', body: edit }),
  resetText: (key: string) => call<void>(`/texts/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  preview: (audience: AudienceInput) => call<{ learners: number }>('/custom/preview', { method: 'POST', body: { audience } }),
  send: (m: { si: Text | null; en: Text | null; link?: string; kind: 'news' | 'offer'; audience: AudienceInput }) =>
    call<{ id: string; learners: number }>('/custom', { method: 'POST', body: m }),
  history: () => call<SendHistoryItem[]>('/custom'),
  maintenance: (n: { title: string; body: string; startsAt: string; endsAt: string }) => call<{ learners: number }>('/maintenance', { method: 'POST', body: n }),
  announce: (a: { title: string; body: string }) => call<{ learners: number }>('/announce', { method: 'POST', body: a }),
};
