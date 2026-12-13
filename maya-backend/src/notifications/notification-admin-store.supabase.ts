import type { SupabaseClient } from '@supabase/supabase-js';
import { CUSTOM_TYPE, customKey, type AdminSendRow, type NotificationAdminStore, type PlanFilter, type SendStats } from './notification-admin-store.js';
import type { TextOverride } from './notification-texts.js';

const PAGE = 1000; // PostgREST's default row limit
/** Send ids per stats query (keeps the URL short). */
const STATS_CHUNK = 50;

const text = (title: string | null, body: string | null) => (title !== null && body !== null ? { title, body } : null);

/** NotificationAdminStore on notification_texts and notification_admin_sends (migration 042). */
export class SupabaseNotificationAdminStore implements NotificationAdminStore {
  constructor(private readonly db: SupabaseClient) {}

  private check(op: string, error: { message: string } | null): void {
    if (error) throw new Error(`notification admin store ${op} failed: ${error.message}`);
  }

  async listTextOverrides(): Promise<TextOverride[]> {
    const { data, error } = await this.db.from('notification_texts').select('key, enabled, si_title, si_body, en_title, en_body, updated_at');
    this.check('listTextOverrides', error);
    return ((data as any[]) ?? []).map((r) => ({
      key: r.key,
      enabled: r.enabled !== false,
      si: text(r.si_title, r.si_body),
      en: text(r.en_title, r.en_body),
      updatedAt: r.updated_at ?? null,
    }));
  }

  async saveTextOverride(o: TextOverride, by: string, now: Date): Promise<void> {
    const { error } = await this.db.from('notification_texts').upsert(
      {
        key: o.key,
        enabled: o.enabled,
        si_title: o.si?.title ?? null,
        si_body: o.si?.body ?? null,
        en_title: o.en?.title ?? null,
        en_body: o.en?.body ?? null,
        updated_at: now.toISOString(),
        updated_by: by,
      },
      { onConflict: 'key' },
    );
    this.check('saveTextOverride', error);
  }

  async deleteTextOverride(key: string): Promise<void> {
    const { error } = await this.db.from('notification_texts').delete().eq('key', key);
    this.check('deleteTextOverride', error);
  }

  async learnerIds(f: { plan: PlanFilter; signedUpBefore?: Date }): Promise<string[]> {
    const out: string[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = this.db.from('profiles').select('id');
      if (f.plan === 'starter') q = q.eq('plan_tier', 'starter');
      if (f.plan === 'premium') q = q.neq('plan_tier', 'starter');
      if (f.signedUpBefore) q = q.lt('created_at', f.signedUpBefore.toISOString());
      const { data, error } = await q.order('id').range(from, from + PAGE - 1);
      this.check('learnerIds', error);
      out.push(...((data as { id: string }[]) ?? []).map((r) => r.id));
      if ((data ?? []).length < PAGE) break;
    }
    return out;
  }

  async userIdByPhone(phone: string): Promise<string | null> {
    const { data, error } = await this.db.from('profiles').select('id').eq('phone_number', phone).limit(1).maybeSingle();
    this.check('userIdByPhone', error);
    return (data as { id: string } | null)?.id ?? null;
  }

  async insertSend(row: Omit<AdminSendRow, 'id'>, by: string): Promise<string> {
    const { data, error } = await this.db
      .from('notification_admin_sends')
      .insert({
        title: row.title,
        body: row.body,
        link: row.link,
        kind: row.kind,
        audience: row.audience,
        learners: row.learners,
        created_at: row.createdAt.toISOString(),
        created_by: by,
      })
      .select('id')
      .single();
    this.check('insertSend', error);
    return (data as { id: string }).id;
  }

  async listSends(limit: number): Promise<AdminSendRow[]> {
    const { data, error } = await this.db
      .from('notification_admin_sends')
      .select('id, title, body, link, kind, audience, learners, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    this.check('listSends', error);
    return ((data as any[]) ?? []).map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      link: r.link ?? null,
      kind: r.kind,
      audience: r.audience,
      learners: r.learners ?? 0,
      createdAt: new Date(r.created_at),
    }));
  }

  async sendStats(ids: string[]): Promise<Map<string, SendStats>> {
    const out = new Map<string, SendStats>(ids.map((i) => [i, { pushed: 0, opened: 0 }]));
    const byKey = new Map(ids.map((i) => [customKey(i), i]));
    for (let i = 0; i < ids.length; i += STATS_CHUNK) {
      const keys = ids.slice(i, i + STATS_CHUNK).map(customKey);
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await this.db
          .from('notification_log')
          .select('dedupe_key, status, opened_at, clicked_at')
          .eq('type', CUSTOM_TYPE)
          .in('dedupe_key', keys)
          .order('id')
          .range(from, from + PAGE - 1);
        this.check('sendStats', error);
        for (const r of (data as any[]) ?? []) {
          const s = out.get(byKey.get(r.dedupe_key) ?? '');
          if (!s) continue;
          if (r.status === 'sent') s.pushed++;
          if (r.opened_at || r.clicked_at) s.opened++;
        }
        if ((data ?? []).length < PAGE) break;
      }
    }
    return out;
  }
}
