import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AdminSendsService } from './admin-sends.service.js';
import { NOTIFICATION_ADMIN_STORE, type NotificationAdminStore, type RecurringRow } from './notification-admin-store.js';
import { NOTIFICATIONS_CLOCK } from './notifications.service.js';
import { FIRST_HOUR, LAST_HOUR, LAST_MONTH_DAY, colomboClock, isDue, periodKey } from './recurring-schedule.js';

export type RecurringInput = Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>;

const BY_SCHEDULE = 'schedule';

/**
 * The admin's own automatic messages (Admin › Notifications): Sinhala and English text sent daily,
 * weekly or monthly at a set hour. Each run becomes an ordinary custom send, so it goes through
 * the same queue (batches, restarts, pause, 7-day expiry), follows the language setting per
 * learner and shows in the send history.
 */
@Injectable()
export class RecurringMessagesService {
  private readonly logger = new Logger(RecurringMessagesService.name);

  constructor(
    @Inject(NOTIFICATION_ADMIN_STORE) private readonly admin: NotificationAdminStore,
    private readonly sends: AdminSendsService,
    @Optional() @Inject(NOTIFICATIONS_CLOCK) private readonly clock: () => Date = () => new Date(),
  ) {}

  list(): Promise<RecurringRow[]> {
    return this.admin.listRecurring();
  }

  async create(input: RecurringInput, by: string): Promise<{ id: string }> {
    return { id: await this.admin.insertRecurring(checked(input), by, this.clock()) };
  }

  async update(id: string, input: RecurringInput, by: string): Promise<void> {
    if (!(await this.admin.updateRecurring(id, checked(input), by, this.clock()))) throw new NotFoundException('No such automatic message.');
  }

  async remove(id: string): Promise<void> {
    if (!(await this.admin.deleteRecurring(id))) throw new NotFoundException('No such automatic message.');
  }

  @Cron('0 */5 * * * *')
  async tick(): Promise<void> {
    try {
      const n = await this.runDue();
      if (n) this.logger.log(`Automatic messages: ${n} sent`);
    } catch (e) {
      this.logger.error(`Automatic messages failed: ${(e as Error).message}`);
    }
  }

  /** Sends every message due now; returns how many were queued. Safe on several servers at once. */
  async runDue(): Promise<number> {
    const now = this.clock();
    const c = colomboClock(now);
    let queued = 0;
    for (const r of await this.admin.listRecurring()) {
      if (!r.enabled || !isDue(r, c, r.lastRunOn)) continue;
      if (!(await this.admin.claimRecurringRun(r.id, periodKey(c)))) continue;
      const users = [...new Set(await this.sends.audienceIds(r.audience))];
      if (!users.length) continue;
      await this.admin.insertSend(
        { si: r.si, en: r.en, link: r.link, kind: r.kind, audience: r.audience, learners: users.length, createdAt: now, recurringId: r.id, email: !!r.email },
        BY_SCHEDULE,
        users,
      );
      queued++;
    }
    return queued;
  }
}

/** The input with its schedule checked; fields other frequencies use are cleared. */
function checked(i: RecurringInput): RecurringInput {
  if (!Number.isInteger(i.hour) || i.hour < FIRST_HOUR || i.hour > LAST_HOUR) throw new BadRequestException('Pick a time from 8 AM to 8 PM.');
  const weekly = i.frequency === 'weekly';
  const monthly = i.frequency === 'monthly';
  if (weekly && !(Number.isInteger(i.weekday) && i.weekday! >= 0 && i.weekday! <= 6)) throw new BadRequestException('Pick the day of the week.');
  if (monthly && !(Number.isInteger(i.monthDay) && i.monthDay! >= 1 && i.monthDay! <= LAST_MONTH_DAY)) throw new BadRequestException('Pick a day of the month from 1 to 28.');
  return { ...i, weekday: weekly ? i.weekday : null, monthDay: monthly ? i.monthDay : null };
}
