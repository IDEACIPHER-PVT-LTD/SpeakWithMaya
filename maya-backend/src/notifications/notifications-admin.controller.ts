import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { AdminSendsService, type SendHistoryItem } from './admin-sends.service.js';
import type { Audience } from './notification-admin-store.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { NotificationsService } from './notifications.service.js';
import { NOTIFICATIONS_VALIDATION } from './notifications.controller.js';
import { AdminAudienceDto, AdminAudiencePreviewDto, AdminCustomSendDto, TextKeyParam, UpdateNotificationTextDto } from './dto/admin-notifications.dto.js';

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
  ) {}

  @Get('overview')
  async overview(): Promise<{ killSwitch: boolean }> {
    return { killSwitch: await this.notifications.killSwitchOn() };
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
    return this.sends.send({ title: dto.title.trim(), body: dto.body.trim(), link: dto.link || null, kind: dto.kind, audience }, BY);
  }

  @Get('custom')
  async history(): Promise<SendHistoryItem[]> {
    return this.sends.history();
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
