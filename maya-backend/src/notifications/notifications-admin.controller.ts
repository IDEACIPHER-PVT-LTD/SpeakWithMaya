import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { AdminSendsService, type SendHistoryItem } from './admin-sends.service.js';
import type { Audience } from './notification-admin-store.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { NotificationsService } from './notifications.service.js';
import { NOTIFICATIONS_VALIDATION } from './notifications.controller.js';
import {
  AdminAudienceDto,
  AdminAudiencePreviewDto,
  AdminCustomSendDto,
  RecurringIdParam,
  RecurringMessageDto,
  SetLanguageModeDto,
  TextKeyParam,
  UpdateNotificationTextDto,
} from './dto/admin-notifications.dto.js';
import { RecurringMessagesService, type RecurringInput } from './recurring-messages.service.js';
import type { RecurringRow } from './notification-admin-store.js';
import type { LanguageMode } from './notification-language.js';

const BY = 'admin';

/** Admin › Notifications: edit the automatic messages, send custom ones, see what was sent. */
@Controller('v1/admin/notifications')
@UseGuards(AdminGuard)
@UsePipes(new ValidationPipe(NOTIFICATIONS_VALIDATION))
export class NotificationsAdminController {
  constructor(
    private readonly texts: NotificationTextsService,
    private readonly sends: AdminSendsService,
    private readonly notifications: NotificationsService,
    private readonly authService: AuthService,
    private readonly recurring: RecurringMessagesService,
  ) { }

  @Get('overview')
  async overview(): Promise<{ killSwitch: boolean; languageMode: LanguageMode }> {
    const [killSwitch, languageMode] = await Promise.all([this.notifications.killSwitchOn(), this.notifications.languageMode()]);
    return { killSwitch, languageMode };
  }

  /** Which language learners get messages in: Sinhala, English, or by country. */
  @Put('language')
  async setLanguage(@Body() dto: SetLanguageModeDto): Promise<{ languageMode: LanguageMode }> {
    await this.notifications.setLanguageMode(dto.mode, BY);
    return { languageMode: dto.mode };
  }

  /** Every automatic message: its code text, placeholders and the admin's version (if any). */
  @Get('texts')
  async listTexts() {
    return this.texts.list();
  }

  @Put('texts/:key')
  async saveText(@Param() p: TextKeyParam, @Body() dto: UpdateNotificationTextDto) {
    return { override: await this.texts.save(p.key, { enabled: dto.enabled, si: dto.si ?? null, en: dto.en ?? null }, BY) };
  }

  /** Back to the text in the code, turned on. */
  @Delete('texts/:key')
  @HttpCode(204)
  async resetText(@Param() p: TextKeyParam): Promise<void> {
    await this.texts.reset(p.key);
  }

  /** How many learners a custom message would reach. */
  @Post('custom/preview')
  @HttpCode(200)
  async preview(@Body() dto: AdminAudiencePreviewDto): Promise<{ learners: number }> {
    return { learners: (await this.sends.audienceIds(await this.audience(dto.audience))).length };
  }

  @Post('custom')
  @HttpCode(200)
  async send(@Body() dto: AdminCustomSendDto): Promise<{ id: string; learners: number }> {
    const audience = await this.audience(dto.audience);
    // One text, as typed: everyone gets it whatever the language setting.
    return this.sends.send({ si: { title: dto.title.trim(), body: dto.body.trim() }, en: null, link: dto.link || null, kind: dto.kind, email: dto.email === true, isTest: dto.isTest === true, audience }, BY);
  }

  /** The admin's own automatic messages, oldest first. */
  @Get('recurring')
  listRecurring(): Promise<RecurringRow[]> {
    return this.recurring.list();
  }

  @Post('recurring')
  @HttpCode(200)
  async createRecurring(@Body() dto: RecurringMessageDto): Promise<{ id: string }> {
    return this.recurring.create(await this.recurringInput(dto), BY);
  }

  @Put('recurring/:id')
  async updateRecurring(@Param() p: RecurringIdParam, @Body() dto: RecurringMessageDto): Promise<{ ok: true }> {
    await this.recurring.update(p.id, await this.recurringInput(dto), BY);
    return { ok: true };
  }

  @Delete('recurring/:id')
  @HttpCode(204)
  async deleteRecurring(@Param() p: RecurringIdParam): Promise<void> {
    await this.recurring.remove(p.id);
  }

  private async recurringInput(dto: RecurringMessageDto): Promise<RecurringInput> {
    if (dto.audience.kind === 'user') throw new BadRequestException('An automatic message can’t go to one learner. Send that one as a message instead.');
    const audience = (await this.audience(dto.audience)) as RecurringInput['audience'];
    const trim = (t: { title: string; body: string }) => ({ title: t.title.trim(), body: t.body.trim() });
    return {
      name: dto.name.trim(),
      si: trim(dto.si),
      en: trim(dto.en),
      link: dto.link || null,
      kind: dto.kind,
      audience,
      frequency: dto.frequency,
      hour: dto.hour,
      weekday: dto.weekday ?? null,
      monthDay: dto.monthDay ?? null,
      email: dto.email === true,
      enabled: dto.enabled,
    };
  }

  @Get('custom')
  async history(): Promise<SendHistoryItem[]> {
    return this.sends.history();
  }

  @Delete('custom/:id')
  @HttpCode(204)
  async deleteCustom(@Param() p: RecurringIdParam): Promise<void> {
    const deleted = await this.sends.deleteSend(p.id);
    if (!deleted) throw new NotFoundException('Sent message not found.');
  }

  private async audience(a: AdminAudienceDto): Promise<Audience> {
    const plan = a.plan ?? 'all';
    if (a.kind === 'user') {
      const userId = await this.sends.learnerByPhone(this.authService.normalizePhoneNumber(a.phone ?? ''));
      if (!userId) throw new NotFoundException('No learner has that phone number.');
      return { kind: 'user', userId };
    }
    if (a.kind === 'all') return { kind: 'all', plan };
    return { kind: a.kind, days: a.days!, plan };
  }
}

