import { randomUUID } from 'node:crypto';
import { DEFAULT_LANGUAGE_MODE, type LanguageMode } from './notification-language.js';
import type { LogEntry } from './notification-policy.js';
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

interface MemoryLogRow extends NewLogRow {
  id: string;
  openedAt: Date | null;
  clickedAt: Date | null;
  dismissedAt: Date | null;
}

/** In-memory NotificationStore for tests. */
export class MemoryNotificationStore implements NotificationStore {
  devices = new Map<string, { userId: string; platform: Platform; appVersion?: string }>();
  prefs = new Map<string, PrefsRow>();
  log: MemoryLogRow[] = [];
  practice = new Map<string, Date>();
  sessions = new Map<string, PracticeSession[]>();
  goals = new Map<string, number>();
  phones = new Map<string, string>();
  languageMode: LanguageMode = DEFAULT_LANGUAGE_MODE;
  tiers = new Map<string, string>();
  killSwitch = false;
  profiles = new Map<string, LearnerProfileFacts>();
  subscriptions = new Map<string, SubscriptionFactsRow>();
  xp: XpRows = { progressRows: [], sessionRows: [], xpEventRows: [] };
  private dedupe = new Set<string>();

  async upsertDevice(userId: string, platform: Platform, token: string, _now?: Date, appVersion?: string): Promise<void> {
    const appV = appVersion ?? this.devices.get(token)?.appVersion;
    this.devices.set(token, { userId, platform, ...(appV ? { appVersion: appV } : {}) });
  }
  async deleteDevice(userId: string, token: string): Promise<void> {
    if (this.devices.get(token)?.userId === userId) this.devices.delete(token);
  }
  async deleteTokens(tokens: string[]): Promise<void> {
    tokens.forEach((t) => this.devices.delete(t));
  }
  async listTokens(userId: string): Promise<string[]> {
    return [...this.devices].filter(([, d]) => d.userId === userId).map(([t]) => t);
  }
  async getPrefs(userId: string): Promise<PrefsRow | null> {
    return this.prefs.get(userId) ?? null;
  }
  async savePrefs(userId: string, prefs: PrefsRow): Promise<void> {
    this.prefs.set(userId, { ...prefs });
  }
  async getKillSwitch(): Promise<boolean> {
    return this.killSwitch;
  }
  async setKillSwitch(on: boolean): Promise<void> {
    this.killSwitch = on;
  }
  async getLanguageMode(): Promise<LanguageMode> {
    return this.languageMode;
  }
  async setLanguageMode(mode: LanguageMode): Promise<void> {
    this.languageMode = mode;
  }
  async recentLog(userId: string, since: Date): Promise<LogEntry[]> {
    return this.log
      .filter((l) => l.userId === userId && (l.channel ?? 'push') === 'push' && l.sentAt >= since)
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
      .map((l) => ({ type: l.type, category: l.category, status: l.status, sentAt: l.sentAt, openedAt: l.openedAt }));
  }
  async insertLog(row: NewLogRow): Promise<string | null> {
    if (row.dedupeKey) {
      const key = `${row.userId}|${row.type}|${row.dedupeKey}`;
      if (this.dedupe.has(key)) return null;
      this.dedupe.add(key);
    }
    const id = randomUUID();
    this.log.push({ ...row, id, openedAt: null, clickedAt: null, dismissedAt: null });
    return id;
  }
  async finishLog(logId: string, status: string, deviceCount: number, releaseKey = false): Promise<void> {
    const row = this.log.find((l) => l.id === logId);
    if (!row) return;
    Object.assign(row, { status, deviceCount });
    if (releaseKey && row.dedupeKey) {
      this.dedupe.delete(`${row.userId}|${row.type}|${row.dedupeKey}`);
      row.dedupeKey = null;
    }
  }
  async markLog(userId: string, logId: string, field: LogMark, at: Date): Promise<void> {
    const row = this.log.find((l) => l.id === logId && l.userId === userId);
    if (!row) return;
    if (field === 'opened' && !row.openedAt) row.openedAt = at;
    if (field === 'clicked' && !row.clickedAt) row.clickedAt = at;
    if (field === 'dismissed' && !row.dismissedAt) row.dismissedAt = at;
  }
  async recentOffers(userId: string, type: string, limit: number): Promise<OfferRow[]> {
    return this.log
      .filter((l) => l.userId === userId && l.channel === 'in_app' && l.type === type)
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
      .slice(0, limit)
      .map((l) => ({ sentAt: l.sentAt, clickedAt: l.clickedAt, dismissedAt: l.dismissedAt }));
  }
  async planTier(userId: string): Promise<string | null> {
    return this.tiers.get(userId) ?? null;
  }
  async phoneNumbers(userIds: string[]): Promise<Map<string, string>> {
    return new Map(userIds.filter((u) => this.phones.has(u)).map((u) => [u, this.phones.get(u)!]));
  }
  async dueDeferred(now: Date, limit: number): Promise<DeferredRow[]> {
    return this.log
      .filter((l) => l.status === 'deferred' && l.sendAfter && l.sendAfter <= now)
      .sort((a, b) => a.sendAfter!.getTime() - b.sendAfter!.getTime())
      .slice(0, limit)
      .map((l) => ({
        id: l.id,
        userId: l.userId,
        type: l.type,
        category: l.category,
        dedupeKey: l.dedupeKey ?? null,
        expiresAt: l.expiresAt ?? null,
        payload: l.payload!,
      }));
  }
  async claimDeferred(id: string, now: Date): Promise<boolean> {
    const row = this.log.find((l) => l.id === id && l.status === 'deferred');
    if (!row) return false;
    row.status = 'sending';
    row.sentAt = now;
    return true;
  }
  async lastPracticeAt(userId: string): Promise<Date | null> {
    const times = [this.practice.get(userId), ...(this.sessions.get(userId) ?? []).map((s) => s.startTime)].filter(
      (t): t is Date => !!t,
    );
    return times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null;
  }
  async releaseStaleSending(before: Date): Promise<number> {
    const stale = this.log.filter((l) => l.status === 'sending' && l.sentAt < before);
    for (const row of stale) await this.finishLog(row.id, 'failed', 0, true);
    return stale.length;
  }
  async listPushUserIds(): Promise<string[]> {
    return [...new Set([...this.devices.values()].map((d) => d.userId))];
  }
  async activeUserIds(since: Date): Promise<string[]> {
    return [...this.sessions].filter(([, list]) => list.some((s) => s.startTime >= since && s.durationSeconds >= 60)).map(([u]) => u);
  }
  async xpRows(userIds: string[], since: Date): Promise<XpRows> {
    const mine = (r: { user_id?: string }) => !!r.user_id && userIds.includes(r.user_id);
    const recent = (r: { created_at?: string | null }) => !!r.created_at && new Date(r.created_at) >= since;
    return {
      progressRows: this.xp.progressRows.filter(mine),
      sessionRows: this.xp.sessionRows.filter((r) => mine(r) && recent(r)),
      xpEventRows: this.xp.xpEventRows.filter((r) => mine(r) && recent(r)),
    };
  }
  async getPrefsMany(userIds: string[]): Promise<Map<string, PrefsRow>> {
    return new Map(userIds.filter((u) => this.prefs.has(u)).map((u) => [u, { ...this.prefs.get(u)! }]));
  }
  async practiceSessions(userIds: string[], since: Date): Promise<Map<string, PracticeSession[]>> {
    const out = new Map<string, PracticeSession[]>();
    for (const u of userIds) {
      const list = (this.sessions.get(u) ?? []).filter((s) => s.startTime >= since && s.durationSeconds >= 60);
      if (list.length) out.set(u, list);
    }
    return out;
  }
  async dailyGoals(userIds: string[]): Promise<Map<string, number>> {
    return new Map(userIds.filter((u) => this.goals.has(u)).map((u) => [u, this.goals.get(u)!]));
  }
  async learnerFacts(userIds: string[]): Promise<Map<string, LearnerProfileFacts>> {
    return new Map(userIds.filter((u) => this.profiles.has(u)).map((u) => [u, this.profiles.get(u)!]));
  }
  async subscriptionFacts(userIds: string[]): Promise<Map<string, SubscriptionFactsRow>> {
    return new Map(userIds.filter((u) => this.subscriptions.has(u)).map((u) => [u, this.subscriptions.get(u)!]));
  }
  async offerViews(userIds: string[], since: Date): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    for (const r of this.log) {
      if (r.type !== OFFER_VIEWED_TYPE || !userIds.includes(r.userId) || r.sentAt < since) continue;
      const prev = out.get(r.userId);
      if (!prev || r.sentAt > prev) out.set(r.userId, r.sentAt);
    }
    return out;
  }
}
