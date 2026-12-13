import type { AdminSendRow, NotificationAdminStore, PlanFilter, SendStats } from './notification-admin-store.js';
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
  stats = new Map<string, SendStats>();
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

  async insertSend(row: Omit<AdminSendRow, 'id'>): Promise<string> {
    const id = `send-${this.nextId++}`;
    this.sends.unshift({ ...row, id });
    return id;
  }

  async listSends(limit: number): Promise<AdminSendRow[]> {
    return this.sends.slice(0, limit);
  }

  async sendStats(ids: string[]): Promise<Map<string, SendStats>> {
    return new Map(ids.filter((i) => this.stats.has(i)).map((i) => [i, this.stats.get(i)!]));
  }
}
