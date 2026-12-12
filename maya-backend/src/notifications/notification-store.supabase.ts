import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Category, LogEntry } from './notification-policy.js';
import type { NewLogRow, NotificationStore, Platform, PrefsRow } from './notification-store.js';

/** NotificationStore on the tables from migrations 034 and 036 (service-role client). */
export class SupabaseNotificationStore implements NotificationStore {
  private readonly logger = new Logger('SupabaseNotificationStore');

  constructor(private readonly db: SupabaseClient) {}

  private check(op: string, error: { message: string } | null): void {
    if (error) throw new Error(`notifications store ${op} failed: ${error.message}`);
  }

  async upsertDevice(userId: string, platform: Platform, token: string, now: Date): Promise<void> {
    const { error } = await this.db
      .from('notification_devices')
      .upsert({ user_id: userId, platform, token, last_seen_at: now.toISOString() }, { onConflict: 'token' });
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
      .select('reminders, progress, offers, reminder_hour, offers_consent_at, offers_consent_source')
      .eq('user_id', userId)
      .maybeSingle();
    this.check('getPrefs', error);
    if (!data) return null;
    return {
      reminders: !!data.reminders,
      progress: !!data.progress,
      offers: !!data.offers,
      reminderHour: data.reminder_hour ?? null,
      offersConsentAt: data.offers_consent_at ?? null,
      offersConsentSource: data.offers_consent_source ?? null,
    };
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

  async recentLog(userId: string, since: Date): Promise<LogEntry[]> {
    const { data, error } = await this.db
      .from('notification_log')
      .select('type, category, status, sent_at, opened_at')
      .eq('user_id', userId)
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
        channel: 'push',
        status: row.status,
        device_count: row.deviceCount,
        holdout: row.holdout,
        sent_at: row.sentAt.toISOString(),
        dedupe_key: row.dedupeKey ?? null,
      })
      .select('id')
      .single();
    // 23505 = unique violation on notification_log_dedupe_idx: this send was already claimed.
    if ((error as { code?: string } | null)?.code === '23505') return null;
    this.check('insertLog', error);
    return (data as any).id as string;
  }

  async finishLog(logId: string, status: string, deviceCount: number): Promise<void> {
    const { error } = await this.db.from('notification_log').update({ status, device_count: deviceCount }).eq('id', logId);
    this.check('finishLog', error);
  }

  async markLog(userId: string, logId: string, field: 'opened' | 'clicked', at: Date): Promise<void> {
    const column = field === 'opened' ? 'opened_at' : 'clicked_at';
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
}
