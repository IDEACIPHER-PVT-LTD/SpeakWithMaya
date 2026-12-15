import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CUSTOM_TYPE,
  customKey,
  type AdminSendRow,
  type NotificationAdminStore,
  type PlanFilter,
  type RecurringRow,
  type SendStats,
  type SendTarget,
  type TargetStatus,
} from './notification-admin-store.js';
import type { TextOverride } from './notification-texts.js';

const PAGE = 1000; // PostgREST's default row limit
/** Send ids per stats query (keeps the URL short). */
const STATS_CHUNK = 50;
/** Learner ids per update (keeps the URL short). */
const ID_CHUNK = 100;
const TARGETS = 'notification_admin_send_targets';

const chunks = <T,>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

function toSend(r: any): AdminSendRow {
  return {
    id: r.id,
    si: text(r.title ?? null, r.body ?? null),
    en: text(r.en_title ?? null, r.en_body ?? null),
    link: r.link ?? null,
    kind: r.kind,
    audience: r.audience,
    learners: r.learners ?? 0,
    createdAt: new Date(r.created_at),
    recurringId: r.recurring_id ?? null,
    email: !!r.email,
  };
}

const RECURRING = 'notification_admin_recurring';

function toRecurring(r: any): RecurringRow {
  return {
    id: r.id,
    name: r.name,
    si: { title: r.si_title, body: r.si_body },
    en: { title: r.en_title, body: r.en_body },
    link: r.link ?? null,
    kind: r.kind,
    audience: r.audience,
    frequency: r.frequency,
    hour: r.hour,
    weekday: r.weekday ?? null,
    monthDay: r.month_day ?? null,
    email: !!r.email,
    enabled: !!r.enabled,
    lastRunOn: r.last_run_on ?? null,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

function recurringColumns(row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, by: string, now: Date) {
  return {
    name: row.name,
    si_title: row.si.title,
    si_body: row.si.body,
    en_title: row.en.title,
    en_body: row.en.body,
    link: row.link,
    kind: row.kind,
    audience: row.audience,
    frequency: row.frequency,
    hour: row.hour,
    weekday: row.weekday,
    month_day: row.monthDay,
    email: !!row.email,
    enabled: row.enabled,
    updated_at: now.toISOString(),
    updated_by: by,
  };
}
const text = (title: string | null, body: string | null) => (title !== null && body !== null ? { title, body } : null);

// title/body hold the Sinhala text (migration 042); en_title/en_body the English (migration 043).
const SEND_COLUMNS = 'id, title, body, en_title, en_body, link, kind, audience, learners, created_at, recurring_id, email';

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

  async insertSend(row: Omit<AdminSendRow, 'id'>, by: string, userIds: string[]): Promise<string> {
    const { data, error } = await this.db
      .from('notification_admin_sends')
      .insert({
        title: row.si?.title ?? null,
        body: row.si?.body ?? null,
        en_title: row.en?.title ?? null,
        en_body: row.en?.body ?? null,
        recurring_id: row.recurringId ?? null,
        email: !!row.email,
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
    const id = (data as { id: string }).id;
    try {
      for (const part of chunks([...new Set(userIds)], PAGE)) {
        const { error: e } = await this.db.from(TARGETS).insert(part.map((user_id) => ({ send_id: id, user_id })));
        this.check('insertSend targets', e);
      }
    } catch (e) {
      // Never leave a send that only reaches part of its learners: remove it (its queue rows go with it).
      await this.db.from('notification_admin_sends').delete().eq('id', id);
      throw e;
    }
    return id;
  }

  async sendsByIds(ids: string[]): Promise<AdminSendRow[]> {
    if (!ids.length) return [];
    const { data, error } = await this.db.from('notification_admin_sends').select(SEND_COLUMNS).in('id', ids);
    this.check('sendsByIds', error);
    return ((data as any[]) ?? []).map(toSend);
  }

  async claimTargets(now: Date, limit: number): Promise<SendTarget[]> {
    const { data, error } = await this.db.from(TARGETS).select('send_id, user_id').eq('status', 'pending').order('created_at').limit(limit);
    this.check('claimTargets', error);
    const bySend = new Map<string, string[]>();
    for (const r of (data as any[]) ?? []) bySend.set(r.send_id, [...(bySend.get(r.send_id) ?? []), r.user_id]);
    const won: SendTarget[] = [];
    for (const [sendId, users] of bySend) {
      // The status check is part of the update, so a row another server claimed first isn't returned here.
      const { data: got, error: e } = await this.db
        .from(TARGETS)
        .update({ status: 'sending', claimed_at: now.toISOString() })
        .eq('send_id', sendId)
        .eq('status', 'pending')
        .in('user_id', users)
        .select('send_id, user_id');
      this.check('claimTargets update', e);
      won.push(...((got as any[]) ?? []).map((r) => ({ sendId: r.send_id, userId: r.user_id })));
    }
    return won;
  }

  async finishTargets(sendId: string, userIds: string[], status: Exclude<TargetStatus, 'sending'>): Promise<void> {
    for (const part of chunks(userIds, ID_CHUNK)) {
      const { error } = await this.db.from(TARGETS).update({ status, claimed_at: null }).eq('send_id', sendId).in('user_id', part);
      this.check('finishTargets', error);
    }
  }

  async releaseStaleTargets(before: Date): Promise<number> {
    const { data, error } = await this.db
      .from(TARGETS)
      .update({ status: 'pending', claimed_at: null })
      .eq('status', 'sending')
      .lt('claimed_at', before.toISOString())
      .select('send_id');
    this.check('releaseStaleTargets', error);
    return ((data as unknown[]) ?? []).length;
  }

  async listSends(limit: number): Promise<AdminSendRow[]> {
    const { data, error } = await this.db.from('notification_admin_sends').select(SEND_COLUMNS).order('created_at', { ascending: false }).limit(limit);
    this.check('listSends', error);
    return ((data as any[]) ?? []).map(toSend);
  }

  async deleteSend(id: string): Promise<boolean> {
    const { error: targetErr } = await this.db.from(TARGETS).delete().eq('send_id', id);
    this.check('deleteSend targets', targetErr);
    const { data, error } = await this.db.from('notification_admin_sends').delete().eq('id', id).select('id');
    this.check('deleteSend', error);
    return ((data as unknown[]) ?? []).length > 0;
  }

  async sendStats(ids: string[]): Promise<Map<string, SendStats>> {
    const out = new Map<string, SendStats>(ids.map((i) => [i, { pushed: 0, opened: 0, waiting: 0, failed: 0, expired: 0 }]));
    // Queue numbers: counted, not fetched, so a send to many learners stays one small query each.
    const count = async (sendId: string, statuses: TargetStatus[]) => {
      const { count: n, error } = await this.db.from(TARGETS).select('send_id', { count: 'exact', head: true }).eq('send_id', sendId).in('status', statuses);
      this.check('sendStats count', error);
      return n ?? 0;
    };
    await Promise.all(
      ids.map(async (id) => {
        const [waiting, failed, expired] = await Promise.all([count(id, ['pending', 'sending']), count(id, ['failed']), count(id, ['expired'])]);
        Object.assign(out.get(id)!, { waiting, failed, expired });
      }),
    );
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

  async listRecurring(): Promise<RecurringRow[]> {
    const { data, error } = await this.db.from(RECURRING).select('*').order('created_at');
    this.check('listRecurring', error);
    return ((data as any[]) ?? []).map(toRecurring);
  }

  async insertRecurring(row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, by: string, now: Date): Promise<string> {
    const { data, error } = await this.db
      .from(RECURRING)
      .insert({ ...recurringColumns(row, by, now), created_at: now.toISOString() })
      .select('id')
      .single();
    this.check('insertRecurring', error);
    return (data as { id: string }).id;
  }

  async updateRecurring(id: string, row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, by: string, now: Date): Promise<boolean> {
    const { data, error } = await this.db.from(RECURRING).update(recurringColumns(row, by, now)).eq('id', id).select('id');
    this.check('updateRecurring', error);
    return ((data as unknown[]) ?? []).length > 0;
  }

  async deleteRecurring(id: string): Promise<boolean> {
    const { data, error } = await this.db.from(RECURRING).delete().eq('id', id).select('id');
    this.check('deleteRecurring', error);
    return ((data as unknown[]) ?? []).length > 0;
  }

  /** One UPDATE that only matches if the day isn't taken yet, so two servers can't both run it. */
  async claimRecurringRun(id: string, date: string): Promise<boolean> {
    const { data, error } = await this.db
      .from(RECURRING)
      .update({ last_run_on: date })
      .eq('id', id)
      .or(`last_run_on.is.null,last_run_on.neq.${date}`)
      .select('id');
    this.check('claimRecurringRun', error);
    return ((data as unknown[]) ?? []).length > 0;
  }
}
