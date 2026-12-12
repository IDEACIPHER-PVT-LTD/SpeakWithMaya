import { randomUUID } from 'node:crypto';
import type { LogEntry } from './notification-policy.js';
import type { NewLogRow, NotificationStore, Platform, PrefsRow } from './notification-store.js';
import type { PracticeSession } from './practice.js';

interface MemoryLogRow extends NewLogRow {
  id: string;
  openedAt: Date | null;
  clickedAt: Date | null;
}

/** In-memory NotificationStore for tests. */
export class MemoryNotificationStore implements NotificationStore {
  devices = new Map<string, { userId: string; platform: Platform; appVersion?: string }>();
  prefs = new Map<string, PrefsRow>();
  log: MemoryLogRow[] = [];
  practice = new Map<string, Date>();
  sessions = new Map<string, PracticeSession[]>();
  goals = new Map<string, number>();
  killSwitch = false;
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
  async recentLog(userId: string, since: Date): Promise<LogEntry[]> {
    return this.log
      .filter((l) => l.userId === userId && l.sentAt >= since)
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
    this.log.push({ ...row, id, openedAt: null, clickedAt: null });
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
  async markLog(userId: string, logId: string, field: 'opened' | 'clicked', at: Date): Promise<void> {
    const row = this.log.find((l) => l.id === logId && l.userId === userId);
    if (!row) return;
    if (field === 'opened' && !row.openedAt) row.openedAt = at;
    if (field === 'clicked' && !row.clickedAt) row.clickedAt = at;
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
}
