import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, NotFoundException, Param, Post, Put, UnauthorizedException, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import type { ValidationPipeOptions } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { EMAIL_STORE, type EmailCategory, type EmailStore } from '../email/email-store.js';
import { NotificationsService, type PreferencesPatch } from './notifications.service.js';
import { NotificationScheduler } from './notification-scheduler.js';
import { expiryFor } from './messages.js';
import { InboxService, type InboxView } from './inbox.service.js';
import { InboxIdParam } from './dto/inbox.dto.js';
import { NotificationTriggers } from './notification-triggers.js';
import {
  AdminAnnounceDto,
  AdminMaintenanceNoticeDto,
  AdminTestPushDto,
  KillSwitchDto,
  NotificationEventDto,
  RegisterDeviceDto,
  RunSchedulerDto,
  UnregisterDeviceDto,
  UpdateEmailPreferencesDto,
  UpdatePreferencesDto,
} from './dto/notifications.dto.js';

export const NOTIFICATIONS_VALIDATION: ValidationPipeOptions = { whitelist: true, forbidNonWhitelisted: true, transform: true };


/** The learner's email switches (Account › Notifications). */
type EmailPrefs = { weeklyReport: boolean; reminders: boolean; newsAndOffers: boolean };

@Controller('v1')
@UsePipes(new ValidationPipe(NOTIFICATIONS_VALIDATION))
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly authService: AuthService,
    private readonly scheduler: NotificationScheduler,
    private readonly inboxService: InboxService,
    private readonly triggers: NotificationTriggers,
    @Inject(EMAIL_STORE) private readonly emailStore: EmailStore,
  ) {}

  private userFrom(authHeader?: string): string {
    if (!authHeader) throw new UnauthorizedException('Missing Authorization header');
    return this.authService.validateAuthToken(authHeader);
  }

  @Post('notifications/devices')
  @HttpCode(204)
  async registerDevice(@Body() dto: RegisterDeviceDto, @Headers('authorization') auth?: string): Promise<void> {
    await this.notifications.registerDevice(this.userFrom(auth), dto.platform, dto.token, dto.appVersion);
  }

  @Delete('notifications/devices')
  @HttpCode(204)
  async unregisterDevice(@Body() dto: UnregisterDeviceDto, @Headers('authorization') auth?: string): Promise<void> {
    await this.notifications.unregisterDevice(this.userFrom(auth), dto.token);
  }

  @Get('notifications/preferences')
  async getPreferences(@Headers('authorization') auth?: string) {
    return this.notifications.getPreferences(this.userFrom(auth));
  }

  @Put('notifications/preferences')
  async updatePreferences(@Body() dto: UpdatePreferencesDto, @Headers('authorization') auth?: string) {
    const userId = this.userFrom(auth);
    const patch: PreferencesPatch = {};
    if (dto.reminders !== undefined) patch.reminders = dto.reminders;
    if (dto.progress !== undefined) patch.progress = dto.progress;
    if (dto.offers !== undefined) patch.offers = dto.offers;
    if (dto.reminderHour !== undefined) patch.reminderHour = dto.reminderHour;
    return this.notifications.updatePreferences(userId, patch, dto.source ?? 'settings');
  }

  /** Which emails the learner gets: true = subscribed. The same rows the unsubscribe links write. */
  @Get('notifications/email-preferences')
  async getEmailPreferences(@Headers('authorization') auth?: string): Promise<EmailPrefs> {
    return this.emailPrefs(this.userFrom(auth));
  }

  @Put('notifications/email-preferences')
  async updateEmailPreferences(@Body() dto: UpdateEmailPreferencesDto, @Headers('authorization') auth?: string) {
    const userId = this.userFrom(auth);
    const changes: [boolean | undefined, EmailCategory][] = [[dto.weeklyReport, 'progress'], [dto.reminders, 'reminders'], [dto.newsAndOffers, 'news']];
    for (const [on, category] of changes) {
      if (on === true) await this.emailStore.resubscribe(userId, category);
      if (on === false) await this.emailStore.unsubscribe(userId, category);
    }
    return this.emailPrefs(userId);
  }

  private async emailPrefs(userId: string): Promise<EmailPrefs> {
    const [progressOff, remindersOff, newsOff] = await Promise.all(
      (['progress', 'reminders', 'news'] as const).map((c) => this.emailStore.isUnsubscribed(userId, c)),
    );
    return { weeklyReport: !progressOff, reminders: !remindersOff, newsAndOffers: !newsOff };
  }

  @Post('notifications/events')
  @HttpCode(204)
  async event(@Body() dto: NotificationEventDto, @Headers('authorization') auth?: string): Promise<void> {
    await this.notifications.markEvent(this.userFrom(auth), dto.logId, dto.event);
  }

  /** Asks whether to show the after-call Premium offer now; logs it as shown when the answer is yes. */
  @Post('notifications/in-app/premium-offer')
  @HttpCode(200)
  async premiumOffer(@Headers('authorization') auth?: string): Promise<{ show: boolean; logId?: string }> {
    return this.notifications.premiumOffer(this.userFrom(auth));
  }

  // ── Inbox (in-app messages, last 30 days) ──────────────────────────────────────────────────

  /** The learner saw the intro offer (the Premium popup with the first-time price). */
  @Post('notifications/offer-viewed')
  @HttpCode(204)
  async offerViewed(@Headers('authorization') auth?: string): Promise<void> {
    await this.triggers.offerViewed(this.userFrom(auth));
  }

  @Get('notifications/inbox')
  async inbox(@Headers('authorization') auth?: string): Promise<InboxView> {
    return this.inboxService.list(this.userFrom(auth));
  }

  @Post('notifications/inbox/read-all')
  @HttpCode(204)
  async inboxReadAll(@Headers('authorization') auth?: string): Promise<void> {
    await this.inboxService.readAll(this.userFrom(auth));
  }

  @Post('notifications/inbox/:id/read')
  @HttpCode(204)
  async inboxRead(@Param() p: InboxIdParam, @Headers('authorization') auth?: string): Promise<void> {
    await this.inboxService.read(this.userFrom(auth), p.id);
  }

  /** Urgent messages (payment failed, maintenance) cannot be dismissed: they leave when resolved. */
  @Post('notifications/inbox/:id/dismiss')
  @HttpCode(204)
  async inboxDismiss(@Param() p: InboxIdParam, @Headers('authorization') auth?: string): Promise<void> {
    const result = await this.inboxService.dismiss(this.userFrom(auth), p.id);
    if (result === 'urgent') throw new BadRequestException('This message cannot be dismissed');
    if (result === 'not_found') throw new NotFoundException('Message not found');
  }

  // ── Admin ────────────────────────────────────────────────────────────────────────────────

  /**
   * Sends a test message to one learner: a toast when they are in the app, otherwise a push.
   * Transactional, so caps and quiet hours don't block the push.
   */
  @Post('admin/notifications/test')
  @UseGuards(AdminGuard)
  async adminTestPush(@Body() dto: AdminTestPushDto) {
    return this.notifications.notify(dto.userId, {
      type: 'admin_test',
      ctx: { streak: 0, daysAway: 0 },
      push: {
        type: 'admin_test',
        category: 'transactional',
        cooldownHours: 0,
        message: { title: dto.title, body: dto.body, link: dto.link },
        expiresAt: expiryFor('admin_test', new Date()),
      },
    });
  }

  /** Tells learners active today about planned downtime (urgent item on Home, push when away). */
  @Post('admin/notifications/maintenance')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async adminMaintenanceNotice(@Body() dto: AdminMaintenanceNoticeDto): Promise<{ learners: number }> {
    if (Date.parse(dto.endsAt) <= Date.parse(dto.startsAt)) throw new BadRequestException('The end must be after the start.');
    const learners = await this.triggers.maintenanceNotice({ title: dto.title, body: dto.body, startsAt: dto.startsAt, endsAt: dto.endsAt });
    return { learners };
  }

  /** Announces new conversations to learners active in the last 14 days (For-you item, push when away). */
  @Post('admin/notifications/announce')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async adminAnnounce(@Body() dto: AdminAnnounceDto): Promise<{ learners: number }> {
    return { learners: await this.triggers.announce({ title: dto.title, body: dto.body }) };
  }

  /**
   * Runs the reminder scheduler once, now. Dry run by default: returns who would get what,
   * sends nothing. Pass {"dryRun": false} to really send (policy and dedupe still apply).
   */
  @Post('admin/notifications/run-scheduler')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async adminRunScheduler(@Body() dto: RunSchedulerDto) {
    return this.scheduler.runDue(new Date(), { dryRun: dto.dryRun ?? true });
  }

  /** Pauses (on) or resumes (off) every non-transactional notification. */
  @Put('admin/notifications/kill-switch')
  @UseGuards(AdminGuard)
  async adminKillSwitch(@Body() dto: KillSwitchDto) {
    await this.notifications.setKillSwitch(dto.on, 'admin');
    return { killSwitch: dto.on };
  }
}
