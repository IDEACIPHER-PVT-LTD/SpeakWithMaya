import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Put,
  UnauthorizedException,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { PayHereService } from './payhere.service.js';
import { AuthService } from '../auth/auth.service.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import { CreateHintPackageDto, UpdateHintPackageDto, UpdatePremiumConfigDto } from './dto/billing.dto.js';

/**
 * Learner plan summary + announcement, and admin editing of the Premium price and hint packs.
 */
@Controller('v1')
export class BillingController {
  constructor(
    private readonly payHereService: PayHereService,
    private readonly authService: AuthService,
  ) {}

  private userFrom(authHeader?: string): string {
    if (!authHeader) throw new UnauthorizedException('Missing Authorization header');
    return this.authService.validateAuthToken(authHeader);
  }

  /** The learner's plan, hints, next charge, Premium price, hint packs and announcement. */
  @Get('billing/me')
  async getMyPlan(@Headers('authorization') authHeader?: string) {
    return this.payHereService.getMyPlan(this.userFrom(authHeader));
  }

  /** The learner closed the one-time plan announcement. */
  @Post('billing/announcement-seen')
  async announcementSeen(@Headers('authorization') authHeader?: string) {
    return this.payHereService.markPlanAnnouncementSeen(this.userFrom(authHeader));
  }

  // ── Admin ────────────────────────────────────────────────────────────────────────────────

  @Get('admin/billing/catalog')
  @UseGuards(AdminGuard)
  async getCatalog() {
    const catalog = this.payHereService.getCatalog();
    catalog.invalidate();
    const [premium, hintPacks, audit] = await Promise.all([
      catalog.getPremiumConfig(),
      catalog.getAllHintPackages(),
      catalog.getAuditLog(30),
    ]);
    return { premium, hintPacks, audit };
  }

  @Put('admin/billing/premium')
  @UseGuards(AdminGuard)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async updatePremium(@Body() dto: UpdatePremiumConfigDto) {
    const premium = await this.payHereService.getCatalog().updatePremiumConfig(dto, 'admin');
    return { success: true, premium };
  }

  @Post('admin/billing/hint-packages')
  @UseGuards(AdminGuard)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async createHintPackage(@Body() dto: CreateHintPackageDto) {
    const pack = await this.payHereService.getCatalog().createHintPackage(
      {
        id: dto.id,
        name: dto.name,
        hints: dto.hints,
        priceLkr: dto.priceLkr,
        active: dto.active ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
      'admin',
    );
    return { success: true, pack };
  }

  @Put('admin/billing/hint-packages/:id')
  @UseGuards(AdminGuard)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async updateHintPackage(@Param('id') id: string, @Body() dto: UpdateHintPackageDto) {
    const pack = await this.payHereService.getCatalog().updateHintPackage(id, dto, 'admin');
    return { success: true, pack };
  }

  @Delete('admin/billing/hint-packages/:id')
  @UseGuards(AdminGuard)
  async deleteHintPackage(@Param('id') id: string) {
    return this.payHereService.getCatalog().deleteHintPackage(id, 'admin');
  }
}
