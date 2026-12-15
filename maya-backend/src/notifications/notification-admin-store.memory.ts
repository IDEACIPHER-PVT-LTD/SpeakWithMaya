import type { AdminSendRow, NotificationAdminStore, PlanFilter, RecurringRow, SendStats, SendTarget, TargetStatus } from './notification-admin-store.js';
import type { TextOverride } from './notification-texts.js';

export interface MemoryLearner {
  id: string;
  plan: string;
  phone: string | null;
  signedUpAt: Date;
}

/** In-memory NotificationAdminStore for tests. */
export class MemoryNotificationAdminStore implements NotificationAdminStore {
  readonly texts = new Map<string, TextOverride>();
  readonly sends: AdminSendRow[] = [];
  learners: MemoryLearner[] = [];
  /** Pushed and opened numbers a test sets (the Supabase store reads them from notification_log). */
  stats = new Map<string, Pick<SendStats, 'pushed' | 'opened'>>();
  readonly targets: (SendTarget & { status: TargetStatus; claimedAt: Date | null })[] = [];
  readonly recurring: RecurringRow[] = [];
  private nextId = 1;

  async listTextOverrides(): Promise<TextOverride[]> {
    return [...this.texts.values()];
  }

  async saveTextOverride(o: TextOverride, _by: string, now: Date): Promise<void> {
    this.texts.set(o.key, { ...o, updatedAt: now.toISOString() });
  }

  async deleteTextOverride(key: string): Promise<void> {
    this.texts.delete(key);
  }

  async learnerIds(f: { plan: PlanFilter; signedUpBefore?: Date }): Promise<string[]> {
    return this.learners
      .filter((l) => f.plan === 'all' || (f.plan === 'starter' ? l.plan === 'starter' : l.plan !== 'starter'))
      .filter((l) => !f.signedUpBefore || l.signedUpAt < f.signedUpBefore)
      .map((l) => l.id);
  }

  async userIdByPhone(phone: string): Promise<string | null> {
    return this.learners.find((l) => l.phone === phone)?.id ?? null;
  }

  async insertSend(row: Omit<AdminSendRow, 'id'>, _by: string, userIds: string[]): Promise<string> {
    const id = `send-${this.nextId++}`;
    this.sends.unshift({ ...row, id });
    for (const userId of new Set(userIds)) this.targets.push({ sendId: id, userId, status: 'pending', claimedAt: null });
    return id;
  }

  async sendsByIds(ids: string[]): Promise<AdminSendRow[]> {
    return this.sends.filter((s) => ids.includes(s.id));
  }

  // No await before the claim, so two callers can't take the same learner (as the SQL update can't).
  async claimTargets(now: Date, limit: number): Promise<SendTarget[]> {
    const picked = this.targets.filter((t) => t.status === 'pending').slice(0, limit);
    for (const t of picked) {
      t.status = 'sending';
      t.claimedAt = now;
    }
    return picked.map(({ sendId, userId }) => ({ sendId, userId }));
  }

  async finishTargets(sendId: string, userIds: string[], status: Exclude<TargetStatus, 'sending'>): Promise<void> {
    for (const t of this.targets) {
      if (t.sendId === sendId && userIds.includes(t.userId)) {
        t.status = status;
        t.claimedAt = null;
      }
    }
  }

  async releaseStaleTargets(before: Date): Promise<number> {
    const stale = this.targets.filter((t) => t.status === 'sending' && t.claimedAt && t.claimedAt < before);
    for (const t of stale) {
      t.status = 'pending';
      t.claimedAt = null;
    }
    return stale.length;
  }

  async listSends(limit: number): Promise<AdminSendRow[]> {
    return this.sends.slice(0, limit);
  }

  async deleteSend(id: string): Promise<boolean> {
    const i = this.sends.findIndex((s) => s.id === id);
    if (i < 0) return false;
    this.sends.splice(i, 1);
    for (let j = this.targets.length - 1; j >= 0; j--) {
      if (this.targets[j].sendId === id) this.targets.splice(j, 1);
    }
    this.stats.delete(id);
    return true;
  }

  async sendStats(ids: string[]): Promise<Map<string, SendStats>> {
    const count = (id: string, st: TargetStatus[]) => this.targets.filter((t) => t.sendId === id && st.includes(t.status)).length;
    return new Map(
      ids.map((id) => [
        id,
        {
          pushed: this.stats.get(id)?.pushed ?? 0,
          opened: this.stats.get(id)?.opened ?? 0,
          waiting: count(id, ['pending', 'sending']),
          failed: count(id, ['failed']),
          expired: count(id, ['expired']),
        },
      ]),
    );
  }

  async listRecurring(): Promise<RecurringRow[]> {
    return this.recurring.map((r) => ({ ...r }));
  }

  async insertRecurring(row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, _by: string, now: Date): Promise<string> {
    const id = `rec-${this.nextId++}`;
    this.recurring.push({ ...row, id, lastRunOn: null, createdAt: now, updatedAt: now });
    return id;
  }

  async updateRecurring(id: string, row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, _by: string, now: Date): Promise<boolean> {
    const i = this.recurring.findIndex((r) => r.id === id);
    if (i < 0) return false;
    this.recurring[i] = { ...this.recurring[i], ...row, updatedAt: now };
    return true;
  }

  async deleteRecurring(id: string): Promise<boolean> {
    const i = this.recurring.findIndex((r) => r.id === id);
    if (i < 0) return false;
    this.recurring.splice(i, 1);
    return true;
  }

  // No await before the change, so two callers can't both claim the same day (as the SQL update can't).
  async claimRecurringRun(id: string, date: string): Promise<boolean> {
    const r = this.recurring.find((x) => x.id === id);
    if (!r || r.lastRunOn === date) return false;
    r.lastRunOn = date;
    return true;
  }
}
