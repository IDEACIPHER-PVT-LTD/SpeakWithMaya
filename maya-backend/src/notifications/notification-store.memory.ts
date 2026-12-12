import { randomUUID } from 'node:crypto';
import type { LogEntry } from './notification-policy.js';
import type { NewLogRow, NotificationStore, Platform, PrefsRow } from './notification-store.js';

interface MemoryLogRow extends NewLogRow {
  id: string;
  openedAt: Date | null;
  clickedAt: Date | null;
}

/** In-memory NotificationStore for tests. */
export class MemoryNotificationStore implements NotificationStore {
  devices = new Map<string, { userId: string; platform: Platform }>();
  prefs = new Map<string, PrefsRow>();
  log: MemoryLogRow[] = [];
  practice = new Map<string, Date>();
  killSwitch = false;
  private dedupe = new Set<string>();

  async upsertDevice(userId: string, platform: Platform, token: string): Promise<void> {
    this.devices.set(token, { userId, platform });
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
  async finishLog(logId: string, status: string, deviceCount: number): Promise<void> {
    const row = this.log.find((l) => l.id === logId);
    if (row) Object.assign(row, { status, deviceCount });
  }
  async markLog(userId: string, logId: string, field: 'opened' | 'clicked', at: Date): Promise<void> {
    const row = this.log.find((l) => l.id === logId && l.userId === userId);
    if (!row) return;
    if (field === 'opened' && !row.openedAt) row.openedAt = at;
    if (field === 'clicked' && !row.clickedAt) row.clickedAt = at;
  }
  async lastPracticeAt(userId: string): Promise<Date | null> {
    return this.practice.get(userId) ?? null;
  }
}
