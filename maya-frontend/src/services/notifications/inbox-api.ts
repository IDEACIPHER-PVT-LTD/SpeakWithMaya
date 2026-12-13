import { call } from './notifications-api';
import type { InboxView } from './inbox-model';

/** GET /v1/notifications/inbox: the last 30 days, not expired or resolved, newest first. */
export async function fetchInbox(): Promise<InboxView> {
  const res = await call('GET', '/v1/notifications/inbox');
  return (await res.json()) as InboxView;
}

export async function markInboxRead(id: string): Promise<void> {
  await call('POST', `/v1/notifications/inbox/${encodeURIComponent(id)}/read`);
}

export async function markAllInboxRead(): Promise<void> {
  await call('POST', '/v1/notifications/inbox/read-all');
}

/** Refused (400) for urgent messages. */
export async function dismissInboxItem(id: string): Promise<void> {
  await call('POST', `/v1/notifications/inbox/${encodeURIComponent(id)}/dismiss`);
}
