import { Controller, Get, ParseIntPipe, Query, UseGuards, DefaultValuePipe } from '@nestjs/common';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { NotificationEngagementService, type Engagement } from './notification-engagement.js';

/** Analytics › Notifications: opens and conversations that followed them. */
@Controller('v1/admin/notifications')
@UseGuards(AdminGuard)
export class NotificationEngagementController {
  constructor(private readonly engagement: NotificationEngagementService) {}

  @Get('engagement')
  get(@Query('days', new DefaultValuePipe(30), ParseIntPipe) days: number): Promise<Engagement> {
    return this.engagement.get(days);
  }
}
