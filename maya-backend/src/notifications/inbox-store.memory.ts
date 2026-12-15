import { INBOX_KEEP_MS, type InboxItem, type InboxStore, type NewInboxItem } from './inbox-store.js';

type Row = InboxItem & { userId: string };

/** In-memory InboxStore for tests. */
export class MemoryInboxStore implements InboxStore {
  readonly rows: Row[] = [];
  private nextId = 1;
  private keys = new Set<string>();

  async insert(item: NewInboxItem): Promise<InboxItem | null> {
    if (item.dedupeKey) {
      const key = `${item.userId}|${item.dedupeKey}`;
      if (this.keys.has(key)) return null;
      this.keys.add(key);
    }
    const { dedupeKey: _key, ...rest } = item;
    const row: Row = { ...rest, id: `inbox-${this.nextId++}`, readAt: null, dismissedAt: null, resolvedAt: null };
    this.rows.push(row);
    return strip(row);
  }

  async list(userId: string, now: Date): Promise<InboxItem[]> {
    const since = now.getTime() - INBOX_KEEP_MS;
    return this.rows
      .filter(
        (r) =>
          r.userId === userId &&
          !r.resolvedAt &&
          r.createdAt.getTime() >= since &&
          (!r.expiresAt || r.expiresAt.getTime() > now.getTime()),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(strip);
  }

  async markRead(userId: string, id: string, at: Date): Promise<boolean> {
    const row = this.rows.find((r) => r.id === id && r.userId === userId);
    if (!row || row.readAt) return false;
    row.readAt = at;
    return true;
  }

  async markAllRead(userId: string, at: Date): Promise<string[]> {
    const changed = this.rows.filter((r) => r.userId === userId && !r.readAt);
    for (const r of changed) r.readAt = at;
    return changed.map((r) => r.id);
  }

  async dismiss(userId: string, id: string, at: Date): Promise<'ok' | 'not_found' | 'urgent'> {
    const row = this.rows.find((r) => r.id === id && r.userId === userId);
    if (!row) return 'not_found';
    if (row.surface === 'urgent') return 'urgent';
    row.dismissedAt ??= at;
    return 'ok';
  }

  async markReadByLog(userId: string, logId: string, at: Date): Promise<string | null> {
    const row = this.rows.find((r) => r.userId === userId && r.logId === logId && !r.readAt);
    if (!row) return null;
    row.readAt = at;
    return row.id;
  }

  async resolve(userId: string, groupKey: string, at: Date): Promise<string[]> {
    const changed = this.rows.filter((r) => r.userId === userId && r.groupKey === groupKey && !r.resolvedAt);
    for (const r of changed) r.resolvedAt = at;
    return changed.map((r) => r.id);
  }

  async purge(before: Date): Promise<number> {
    const keep = this.rows.filter((r) => r.createdAt.getTime() >= before.getTime());
    const removed = this.rows.length - keep.length;
    this.rows.splice(0, this.rows.length, ...keep);
    return removed;
  }
}

function strip(row: Row): InboxItem {
  const { userId: _userId, ...rest } = row;
  return { ...rest };
}
