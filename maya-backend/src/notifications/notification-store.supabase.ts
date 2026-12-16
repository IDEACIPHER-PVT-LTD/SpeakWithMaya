import { Logger } from '@nestjs/common';
import { DEFAULT_LANGUAGE_MODE, LANGUAGE_MODES, type LanguageMode } from './notification-language.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Category, LogEntry } from './notification-policy.js';
import type {
  DeferredRow,
  LogMark,
  NewLogRow,
  NotificationStore,
  OfferRow,
  Platform,
  PrefsRow,
  XpRows,
  LearnerProfileFacts,
  SubscriptionFactsRow,
} from './notification-store.js';
import { OFFER_VIEWED_TYPE } from './notification-store.js';
import type { PracticeSession } from './practice.js';

const PAGE = 1000; // PostgREST's default row limit
const ID_CHUNK = 200; // keeps in() lists well inside URL limits

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function toPrefsRow(data: any): PrefsRow {
  return {
    reminders: !!data.reminders,
    progress: !!data.progress,
    offers: !!data.offers,
    reminderHour: data.reminder_hour ?? null,
    offersConsentAt: data.offers_consent_at ?? null,
    offersConsentSource: data.offers_consent_source ?? null,
  };
}
const PREFS_COLUMNS = 'reminders, progress, offers, reminder_hour, offers_consent_at, offers_consent_source';

/** NotificationStore on the tables from migrations 034 and 036 (service-role client). */
export class SupabaseNotificationStore implements NotificationStore {
  private readonly logger = new Logger('SupabaseNotificationStore');

  constructor(private readonly db: SupabaseClient) {}

  private check(op: string, error: { message: string } | null): void {
    if (error) throw new Error(`notifications store ${op} failed: ${error.message}`);
  }

  async upsertDevice(userId: string, platform: Platform, token: string, now: Date, appVersion?: string): Promise<void> {
    const row = {
      user_id: userId,
      platform,
      token,
      last_seen_at: now.toISOString(),
      // Only when sent (migration 037), so an app that sends none keeps the stored value.
      ...(appVersion ? { app_version: appVersion } : {}),
    };
    const { error } = await this.db.from('notification_devices').upsert(row, { onConflict: 'token' });
    this.check('upsertDevice', error);
  }

  async deleteDevice(userId: string, token: string): Promise<void> {
    const { error } = await this.db.from('notification_devices').delete().eq('user_id', userId).eq('token', token);
    this.check('deleteDevice', error);
  }

  async deleteTokens(tokens: string[]): Promise<void> {
    if (!tokens.length) return;
    const { error } = await this.db.from('notification_devices').delete().in('token', tokens);
    this.check('deleteTokens', error);
  }

  async listTokens(userId: string): Promise<string[]> {
    const { data, error } = await this.db.from('notification_devices').select('token').eq('user_id', userId);
    this.check('listTokens', error);
    return (data ?? []).map((r: any) => r.token as string);
  }

  async getPrefs(userId: string): Promise<PrefsRow | null> {
    const { data, error } = await this.db
      .from('notification_preferences')
      .select(PREFS_COLUMNS)
      .eq('user_id', userId)
      .maybeSingle();
    this.check('getPrefs', error);
    return data ? toPrefsRow(data) : null;
  }

  async savePrefs(userId: string, p: PrefsRow, now: Date): Promise<void> {
    const { error } = await this.db.from('notification_preferences').upsert(
      {
        user_id: userId,
        reminders: p.reminders,
        progress: p.progress,
        offers: p.offers,
        reminder_hour: p.reminderHour,
        offers_consent_at: p.offersConsentAt,
        offers_consent_source: p.offersConsentSource,
        updated_at: now.toISOString(),
      },
      { onConflict: 'user_id' },
    );
    this.check('savePrefs', error);
  }

  async getKillSwitch(): Promise<boolean> {
    const { data, error } = await this.db.from('notification_settings').select('kill_switch').eq('id', 'global').maybeSingle();
    if (error) {
      // Fail safe: if we cannot read the switch, treat it as ON so nothing non-transactional goes out.
      this.logger.warn(`Could not read notification kill switch: ${error.message}. Treating as ON.`);
      return true;
    }
    return !!data?.kill_switch;
  }

  async setKillSwitch(on: boolean, by: string, now: Date): Promise<void> {
    const { error } = await this.db
      .from('notification_settings')
      .upsert({ id: 'global', kill_switch: on, updated_by: by, updated_at: now.toISOString() }, { onConflict: 'id' });
    this.check('setKillSwitch', error);
  }

  async getLanguageMode(): Promise<LanguageMode> {
    const { data, error } = await this.db.from('notification_settings').select('language_mode').eq('id', 'global').maybeSingle();
    if (error) {
      // Before migration 043, or a read error: the launch default.
      this.logger.warn(`Could not read notification language: ${error.message}. Using Sinhala.`);
      return DEFAULT_LANGUAGE_MODE;
    }
    const mode = (data as { language_mode?: string } | null)?.language_mode;
    return (LANGUAGE_MODES as string[]).includes(mode ?? '') ? (mode as LanguageMode) : DEFAULT_LANGUAGE_MODE;
  }

  async setLanguageMode(mode: LanguageMode, by: string, now: Date): Promise<void> {
    const { error } = await this.db
      .from('notification_settings')
      .upsert({ id: 'global', language_mode: mode, updated_by: by, updated_at: now.toISOString() }, { onConflict: 'id' });
    this.check('setLanguageMode', error);
  }

  async recentLog(userId: string, since: Date): Promise<LogEntry[]> {
    const { data, error } = await this.db
      .from('notification_log')
      .select('type, category, status, sent_at, opened_at')
      .eq('user_id', userId)
      .eq('channel', 'push')
      .gte('sent_at', since.toISOString())
      // Skips are logged for reporting but never count for caps; leaving them out keeps real
      // sends inside the row limit.
      .not('status', 'like', 'skipped:%')
      .order('sent_at', { ascending: false })
      .limit(200);
    this.check('recentLog', error);
    return (data ?? []).map((r: any) => ({
      type: r.type,
      category: r.category as Category,
      status: r.status,
      sentAt: new Date(r.sent_at),
      openedAt: r.opened_at ? new Date(r.opened_at) : null,
    }));
  }

  async insertLog(row: NewLogRow): Promise<string | null> {
    const { data, error } = await this.db
      .from('notification_log')
      .insert({
        user_id: row.userId,
        type: row.type,
        category: row.category,
        channel: row.channel ?? 'push',
        status: row.status,
        device_count: row.deviceCount,
        holdout: row.holdout,
        sent_at: row.sentAt.toISOString(),
        // Only when set, so sends without a key keep working on a database without migration 036.
        ...(row.dedupeKey ? { dedupe_key: row.dedupeKey } : {}),
        // Same for migration 038's columns: only held rows send them.
        ...(row.sendAfter ? { send_after: row.sendAfter.toISOString() } : {}),
        ...(row.expiresAt ? { expires_at: row.expiresAt.toISOString() } : {}),
        ...(row.payload ? { payload: row.payload } : {}),
      })
      .select('id')
      .single();
    // 23505 = unique violation on notification_log_dedupe_idx: this send was already claimed.
    if ((error as { code?: string } | null)?.code === '23505') return null;
    this.check('insertLog', error);
    return (data as any).id as string;
  }

  async finishLog(logId: string, status: string, deviceCount: number, releaseKey = false): Promise<void> {
    const patch = { status, device_count: deviceCount, ...(releaseKey ? { dedupe_key: null } : {}) };
    const { error } = await this.db.from('notification_log').update(patch).eq('id', logId);
    this.check('finishLog', error);
  }

  async markLog(userId: string, logId: string, field: LogMark, at: Date): Promise<void> {
    const column = field === 'opened' ? 'opened_at' : field === 'clicked' ? 'clicked_at' : 'dismissed_at';
    const { error } = await this.db
      .from('notification_log')
      .update({ [column]: at.toISOString() })
      .eq('id', logId)
      .eq('user_id', userId)
      .is(column, null);
    this.check('markLog', error);
  }

  async lastPracticeAt(userId: string): Promise<Date | null> {
    const { data, error } = await this.db
      .from('sessions')
      .select('start_time')
      .eq('user_id', userId)
      .order('start_time', { ascending: false })
      .limit(1)
      .maybeSingle();
    this.check('lastPracticeAt', error);
    return data?.start_time ? new Date(data.start_time) : null;
  }

  async releaseStaleSending(before: Date): Promise<number> {
    const { data, error } = await this.db
      .from('notification_log')
      .update({ status: 'failed', dedupe_key: null })
      .eq('status', 'sending')
      .lt('sent_at', before.toISOString())
      .select('id');
    this.check('releaseStaleSending', error);
    return (data ?? []).length;
  }

  async listPushUserIds(): Promise<string[]> {
    const ids = new Set<string>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.db
        .from('notification_devices')
        .select('user_id')
        .order('user_id')
        .range(from, from + PAGE - 1);
      this.check('listPushUserIds', error);
      (data ?? []).forEach((r: any) => ids.add(r.user_id as string));
      if ((data ?? []).length < PAGE) break;
    }
    return [...ids];
  }

  async activeUserIds(since: Date): Promise<string[]> {
    const ids = new Set<string>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.db
        .from('sessions')
        .select('user_id')
        .gte('start_time', since.toISOString())
        .gte('duration_seconds', 60)
        .order('id')
        .range(from, from + PAGE - 1);
      this.check('activeUserIds', error);
      (data ?? []).forEach((r: any) => r.user_id && ids.add(r.user_id as string));
      if ((data ?? []).length < PAGE) break;
    }
    return [...ids];
  }

  async xpRows(userIds: string[], since: Date): Promise<XpRows> {
    const out: XpRows = { progressRows: [], sessionRows: [], xpEventRows: [] };
    const all = async (op: string, query: (from: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
      const rows: any[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await query(from);
        this.check(op, error);
        rows.push(...((data as any[]) ?? []));
        if (((data as any[]) ?? []).length < PAGE) break;
      }
      return rows;
    };
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const [progress, sessions, events] = await Promise.all([
        all('xpRows', (from) =>
          this.db
            .from('user_roadmap_progress')
            .select('id, user_id, roadmap_level_id, level_number, status, is_passed, xp_earned, completed_at, created_at')
            .in('user_id', ids)
            .order('id')
            .range(from, from + PAGE - 1),
        ),
        all('xpRows', (from) =>
          this.db
            .from('sessions')
            .select('user_id, duration_seconds, created_at, roadmap_level_id')
            .in('user_id', ids)
            .gte('created_at', since.toISOString())
            .order('id')
            .range(from, from + PAGE - 1),
        ),
        all('xpRows', (from) =>
          this.db
            .from('xp_events')
            .select('user_id, amount, created_at')
            .in('user_id', ids)
            .gte('created_at', since.toISOString())
            .order('id')
            .range(from, from + PAGE - 1),
        ),
      ]);
      out.progressRows.push(...progress);
      out.sessionRows.push(...sessions);
      out.xpEventRows.push(...events);
    }
    return out;
  }

  async getPrefsMany(userIds: string[]): Promise<Map<string, PrefsRow>> {
    const out = new Map<string, PrefsRow>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const { data, error } = await this.db
        .from('notification_preferences')
        .select(`user_id, ${PREFS_COLUMNS}`)
        .in('user_id', ids);
      this.check('getPrefsMany', error);
      (data ?? []).forEach((r: any) => out.set(r.user_id, toPrefsRow(r)));
    }
    return out;
  }

  async practiceSessions(userIds: string[], since: Date): Promise<Map<string, PracticeSession[]>> {
    const out = new Map<string, PracticeSession[]>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await this.db
          .from('sessions')
          .select('user_id, start_time, duration_seconds')
          .in('user_id', ids)
          .gte('start_time', since.toISOString())
          .gte('duration_seconds', 60)
          .order('start_time')
          .order('id') // tie-breaker: offset paging needs a unique order
          .range(from, from + PAGE - 1);
        this.check('practiceSessions', error);
        for (const r of (data ?? []) as any[]) {
          const list = out.get(r.user_id) ?? [];
          list.push({ startTime: new Date(r.start_time), durationSeconds: Number(r.duration_seconds) });
          out.set(r.user_id, list);
        }
        if ((data ?? []).length < PAGE) break;
      }
    }
    return out;
  }

  async dailyGoals(userIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const { data, error } = await this.db.from('profiles').select('id, daily_goal_minutes').in('id', ids);
      this.check('dailyGoals', error);
      for (const r of (data ?? []) as any[]) {
        if (typeof r.daily_goal_minutes === 'number') out.set(r.id, r.daily_goal_minutes);
      }
    }
    return out;
  }

  async learnerFacts(userIds: string[]): Promise<Map<string, LearnerProfileFacts>> {
    const out = new Map<string, LearnerProfileFacts>();
    const date = (v: unknown) => (typeof v === 'string' && v ? new Date(v) : null);
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const { data, error } = await this.db.from('profiles').select('id, created_at, plan_tier, plan_status, minutes_reset_at, monthly_minutes_allowance, minutes_used_this_month').in('id', ids);
      this.check('learnerFacts', error);
      for (const r of (data ?? []) as any[]) {
        out.set(r.id, {
          signupAt: date(r.created_at),
          tier: r.plan_tier ?? null,
          planStatus: r.plan_status ?? null,
          periodEnd: date(r.minutes_reset_at),
          allowanceMinutes: typeof r.monthly_minutes_allowance === 'number' ? r.monthly_minutes_allowance : null,
          usedMinutes: typeof r.minutes_used_this_month === 'number' ? r.minutes_used_this_month : null,
        });
      }
    }
    return out;
  }

  async subscriptionFacts(userIds: string[]): Promise<Map<string, SubscriptionFactsRow>> {
    const out = new Map<string, SubscriptionFactsRow>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const { data, error } = await this.db
        .from('subscriptions')
        .select('user_id, status, intro_cycles_remaining, installments_paid, next_billing_date, created_at')
        .in('user_id', ids)
        .order('created_at', { ascending: false });
      this.check('subscriptionFacts', error);
      for (const r of (data ?? []) as any[]) {
        if (out.has(r.user_id)) continue; // newest first
        out.set(r.user_id, {
          status: String(r.status ?? ''),
          introCyclesRemaining: Number(r.intro_cycles_remaining) || 0,
          installmentsPaid: Number(r.installments_paid) || 0,
          nextBillingDate: r.next_billing_date ?? null,
        });
      }
    }
    return out;
  }

  async offerViews(userIds: string[], since: Date): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const { data, error } = await this.db
        .from('notification_log')
        .select('user_id, sent_at')
        .eq('type', OFFER_VIEWED_TYPE)
        .in('user_id', ids)
        .gte('sent_at', since.toISOString())
        .order('sent_at', { ascending: false });
      this.check('offerViews', error);
      for (const r of (data ?? []) as any[]) if (!out.has(r.user_id)) out.set(r.user_id, new Date(r.sent_at));
    }
    return out;
  }

  async phoneNumbers(userIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const ids of chunks(userIds, ID_CHUNK)) {
      const { data, error } = await this.db.from('profiles').select('id, phone_number').in('id', ids);
      this.check('phoneNumbers', error);
      for (const r of (data ?? []) as any[]) {
        if (typeof r.phone_number === 'string' && r.phone_number) out.set(r.id, r.phone_number);
      }
    }
    return out;
  }

  async dueDeferred(now: Date, limit: number): Promise<DeferredRow[]> {
    const { data, error } = await this.db
      .from('notification_log')
      .select('id, user_id, type, category, dedupe_key, expires_at, payload')
      .eq('status', 'deferred')
      .lte('send_after', now.toISOString())
      .order('send_after', { ascending: true })
      .limit(limit);
    this.check('dueDeferred', error);
    return ((data ?? []) as any[]).map((r) => ({
      id: r.id,
      userId: r.user_id,
      type: r.type,
      category: r.category as Category,
      dedupeKey: r.dedupe_key ?? null,
      expiresAt: r.expires_at ? new Date(r.expires_at) : null,
      payload: r.payload,
    }));
  }

  async claimDeferred(id: string, now: Date): Promise<boolean> {
    // sent_at moves to now so releaseStaleSending treats it as a fresh send, and caps count it today.
    const { data, error } = await this.db
      .from('notification_log')
      .update({ status: 'sending', sent_at: now.toISOString() })
      .eq('id', id)
      .eq('status', 'deferred')
      .select('id');
    this.check('claimDeferred', error);
    return (data ?? []).length === 1;
  }

  async recentOffers(userId: string, type: string, limit: number): Promise<OfferRow[]> {
    const { data, error } = await this.db
      .from('notification_log')
      .select('sent_at, clicked_at, dismissed_at')
      .eq('user_id', userId)
      .eq('channel', 'in_app')
      .eq('type', type)
      .order('sent_at', { ascending: false })
      .limit(limit);
    this.check('recentOffers', error);
    return ((data ?? []) as any[]).map((r) => ({
      sentAt: new Date(r.sent_at),
      clickedAt: r.clicked_at ? new Date(r.clicked_at) : null,
      dismissedAt: r.dismissed_at ? new Date(r.dismissed_at) : null,
    }));
  }

  async planTier(userId: string): Promise<string | null> {
    const { data, error } = await this.db.from('profiles').select('plan_tier').eq('id', userId).maybeSingle();
    this.check('planTier', error);
    return (data as any)?.plan_tier ?? null;
  }
}
