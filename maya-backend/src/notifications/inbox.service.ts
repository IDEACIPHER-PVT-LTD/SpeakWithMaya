import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventsService } from '../realtime/events.service.js';
import { INBOX_KEEP_MS, INBOX_STORE, type InboxAction, type InboxItem, type InboxStore, type NewInboxItem, type Surface } from './inbox-store.js';

export const INBOX_CLOCK = Symbol('INBOX_CLOCK');

export interface InboxItemDto {
  id: string;
  type: string;
  surface: Surface;
  priority: number;
  title: string;
  body: string;
  cta: string | null;
  action: InboxAction | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
  expiresAt: string | null;
  read: boolean;
  /** Closed with ✕: gone from Home, still in the bell. */
  dismissed: boolean;
}

export interface InboxView {
  items: InboxItemDto[];
  unread: number;
}

export function toInboxDto(i: InboxItem): InboxItemDto {
  return {
    id: i.id,
    type: i.type,
    surface: i.surface,
    priority: i.priority,
    title: i.title,
    body: i.body,
    cta: i.cta,
    action: i.action,
    payload: i.payload,
    createdAt: i.createdAt.toISOString(),
    expiresAt: i.expiresAt?.toISOString() ?? null,
    read: !!i.readAt,
    dismissed: !!i.dismissedAt,
  };
}

/**
 * The learner's in-app messages. Every change is also sent to the learner's open sockets
 * ('notification.new' / 'notification.changed'), so all tabs and devices stay in step.
 */
@Injectable()
export class InboxService {
  constructor(
    @Inject(INBOX_STORE) private readonly store: InboxStore,
    private readonly events: EventsService,
    @Optional() @Inject(INBOX_CLOCK) private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Null when the learner already has this message (same dedupe key). */
  async add(item: NewInboxItem): Promise<InboxItemDto | null> {
    const stored = await this.store.insert(item);
    if (!stored) return null;
    const dto = toInboxDto(stored);
    this.events.notifyUser(item.userId, 'notification.new', { item: dto });
    return dto;
  }

  async list(userId: string): Promise<InboxView> {
    const items = (await this.store.list(userId, this.clock())).map(toInboxDto);
    return { items, unread: items.filter((i) => !i.read).length };
  }

  async read(userId: string, id: string): Promise<void> {
    if (await this.store.markRead(userId, id, this.clock())) this.changed(userId, [id], { read: true });
  }

  async readAll(userId: string): Promise<void> {
    this.changed(userId, await this.store.markAllRead(userId, this.clock()), { read: true });
  }

  async dismiss(userId: string, id: string): Promise<'ok' | 'not_found' | 'urgent'> {
    const result = await this.store.dismiss(userId, id, this.clock());
    if (result === 'ok') this.changed(userId, [id], { dismissed: true });
    return result;
  }

  async readByLog(userId: string, logId: string): Promise<void> {
    const id = await this.store.markReadByLog(userId, logId, this.clock());
    if (id) this.changed(userId, [id], { read: true });
  }

  async resolve(userId: string, groupKey: string): Promise<void> {
    this.changed(userId, await this.store.resolve(userId, groupKey, this.clock()), { resolved: true });
  }

  /** Deletes items created more than 30 days before `now`. */
  purge(now: Date): Promise<number> {
    return this.store.purge(new Date(now.getTime() - INBOX_KEEP_MS));
  }

  private changed(userId: string, ids: string[], change: Record<string, boolean>): void {
    if (ids.length) this.events.notifyUser(userId, 'notification.changed', { ids, ...change });
  }
}
