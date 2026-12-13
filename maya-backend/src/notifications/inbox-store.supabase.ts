import type { SupabaseClient } from '@supabase/supabase-js';
import { INBOX_KEEP_MS, type InboxItem, type InboxStore, type NewInboxItem } from './inbox-store.js';

const TABLE = 'notification_inbox';
const COLUMNS =
  'id, type, category, surface, priority, title, body, cta, action, group_key, log_id, payload, created_at, expires_at, read_at, dismissed_at, resolved_at';
/** More than 30 days of messages never comes close to this. */
const LIST_LIMIT = 200;

const date = (v: string | null | undefined): Date | null => (v ? new Date(v) : null);

function toItem(r: any): InboxItem {
  return {
    id: r.id,
    type: r.type,
    category: r.category,
    surface: r.surface,
    priority: r.priority ?? 0,
    title: r.title,
    body: r.body,
    cta: r.cta ?? null,
    action: r.action ?? null,
    groupKey: r.group_key,
    logId: r.log_id ?? null,
    payload: r.payload ?? null,
    createdAt: new Date(r.created_at),
    expiresAt: date(r.expires_at),
    readAt: date(r.read_at),
    dismissedAt: date(r.dismissed_at),
    resolvedAt: date(r.resolved_at),
  };
}

const ids = (data: unknown): string[] => ((data as { id: string }[] | null) ?? []).map((r) => r.id);

/** InboxStore on public.notification_inbox (migration 039, service-role client). */
export class SupabaseInboxStore implements InboxStore {
  constructor(private readonly db: SupabaseClient) {}

  private check(op: string, error: { message: string } | null): void {
    if (error) throw new Error(`inbox store ${op} failed: ${error.message}`);
  }

  async insert(item: NewInboxItem): Promise<InboxItem | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .insert({
        user_id: item.userId,
        type: item.type,
        category: item.category,
        surface: item.surface,
        priority: item.priority,
        title: item.title,
        body: item.body,
        cta: item.cta,
        action: item.action,
        group_key: item.groupKey,
        log_id: item.logId,
        payload: item.payload,
        created_at: item.createdAt.toISOString(),
        expires_at: item.expiresAt?.toISOString() ?? null,
        dedupe_key: item.dedupeKey ?? null,
      })
      .select(COLUMNS)
      .single();
    if ((error as { code?: string } | null)?.code === '23505') return null; // same (learner, dedupe key)
    this.check('insert', error);
    return toItem(data);
  }

  async list(userId: string, now: Date): Promise<InboxItem[]> {
    const since = new Date(now.getTime() - INBOX_KEEP_MS).toISOString();
    const { data, error } = await this.db
      .from(TABLE)
      .select(COLUMNS)
      .eq('user_id', userId)
      .is('resolved_at', null)
      .gte('created_at', since)
      .or(`expires_at.is.null,expires_at.gt.${now.toISOString()}`)
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT);
    this.check('list', error);
    return ((data as any[]) ?? []).map(toItem);
  }

  async markRead(userId: string, id: string, at: Date): Promise<boolean> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ read_at: at.toISOString() })
      .eq('user_id', userId)
      .eq('id', id)
      .is('read_at', null)
      .select('id');
    this.check('markRead', error);
    return ids(data).length > 0;
  }

  async markAllRead(userId: string, at: Date): Promise<string[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ read_at: at.toISOString() })
      .eq('user_id', userId)
      .is('read_at', null)
      .select('id');
    this.check('markAllRead', error);
    return ids(data);
  }

  async dismiss(userId: string, id: string, at: Date): Promise<'ok' | 'not_found' | 'urgent'> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ dismissed_at: at.toISOString() })
      .eq('user_id', userId)
      .eq('id', id)
      .neq('surface', 'urgent')
      .is('dismissed_at', null)
      .select('id');
    this.check('dismiss', error);
    if (ids(data).length > 0) return 'ok';
    // Nothing changed: urgent, already dismissed, or not this learner's.
    const read = await this.db.from(TABLE).select('surface, dismissed_at').eq('user_id', userId).eq('id', id).maybeSingle();
    this.check('dismiss', read.error);
    const row = read.data as { surface: string } | null;
    if (!row) return 'not_found';
    return row.surface === 'urgent' ? 'urgent' : 'ok';
  }

  async markReadByLog(userId: string, logId: string, at: Date): Promise<string | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ read_at: at.toISOString() })
      .eq('user_id', userId)
      .eq('log_id', logId)
      .is('read_at', null)
      .select('id');
    this.check('markReadByLog', error);
    return ids(data)[0] ?? null;
  }

  async resolve(userId: string, groupKey: string, at: Date): Promise<string[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ resolved_at: at.toISOString() })
      .eq('user_id', userId)
      .eq('group_key', groupKey)
      .is('resolved_at', null)
      .select('id');
    this.check('resolve', error);
    return ids(data);
  }

  async purge(before: Date): Promise<number> {
    const { count, error } = await this.db.from(TABLE).delete({ count: 'exact' }).lt('created_at', before.toISOString());
    this.check('purge', error);
    return count ?? 0;
  }
}
