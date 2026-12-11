import { readPage } from '../common/pagination.js';
import {
  Controller,
  Optional,
  Post,
  Get,
  Body,
  Param,
  Headers,
  Req,
  Logger,
  UsePipes,
  UseGuards,
  ValidationPipe,
  UnauthorizedException,
  HttpCode,
  HttpStatus,
  BadRequestException,
  Query,
} from '@nestjs/common';
import { PayHereService } from './payhere.service.js';
import { SubscriptionReconciliationService } from './subscription-reconciliation.service.js';
import { AuthService } from '../auth/auth.service.js';
import { AdminGuard } from '../auth/guards/admin.guard.js';
import {
  GenerateCheckoutParamsDto,
  CancelSubscriptionDto,
  RetrySubscriptionDto,
  RetryMySubscriptionDto,
  ChargeSavedCardDto,
} from './dto/payhere.dto.js';
import type { PayHereWebhookPayload } from './payhere.types.js';
import { EventsService } from '../realtime/events.service.js';

@Controller('v1')
export class PayHereController {
  private readonly logger = new Logger(PayHereController.name);

  constructor(
    private readonly payHereService: PayHereService,
    private readonly reconciliationService: SubscriptionReconciliationService,
    private readonly authService: AuthService,
    @Optional() private readonly events?: EventsService,
  ) {}

  /**
   * Endpoint for client to request server-signed PayHere checkout parameters.
   */
  @Post('payments/payhere/checkout-params')
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async getCheckoutParams(
    @Body() dto: GenerateCheckoutParamsDto,
    @Headers('authorization') authHeader?: string
  ) {
    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }
    const userId = this.authService.validateAuthToken(authHeader);
    const params = await this.payHereService.generateCheckoutParams(userId, dto);
    return { success: true, params };
  }

  /**
   * Automated Charging: 1-click automatic deduction using pre-approved saved card.
   * Charges card programmatically on demand without opening PayHere checkout UI.
   */
  @Post('payments/payhere/charge-saved-card')
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async chargeSavedCard(
    @Body() dto: ChargeSavedCardDto,
    @Req() req: any,
    @Headers('authorization') authHeader?: string
  ) {
    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }
    const userId = this.authService.validateAuthToken(authHeader);
    const clientIp =
      req?.headers?.['x-forwarded-for'] ||
      req?.socket?.remoteAddress ||
      'unknown';
    const userAgent = req?.headers?.['user-agent'] || 'unknown';
    const result = await this.payHereService.chargeSavedCard(userId, dto, {
      clientIp: String(clientIp),
      userAgent: String(userAgent),
    });
    return result;
  }

  /**
   * Server callback from PayHere Payment Gateway (notify_url).
   * PayHere sends POST with application/x-www-form-urlencoded body.
   */
  @Post('payments/payhere/notify')
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Body() payload: PayHereWebhookPayload,
    @Headers() headers: Record<string, string>,
    @Req() req: any
  ) {
    const remoteIp = headers['x-forwarded-for'] || req?.socket?.remoteAddress || 'unknown';
    const contentType = headers['content-type'] || 'unknown';
    const userAgent = headers['user-agent'] || 'unknown';

    this.logger.log(`[PayHereController] 📥 HTTP POST /v1/payments/payhere/notify received`);
    this.logger.log(`[PayHereController] Source: IP=${remoteIp}, Content-Type="${contentType}", User-Agent="${userAgent}"`);
    this.logger.log(`[PayHereController] Payload keys received: [${Object.keys(payload || {}).join(', ')}]`);

    await this.payHereService.handlePaymentNotification(payload);
    // The payer's open app (payment page / dashboard) updates at once: replaces waiting/polling.
    // custom_1 carries the user id; the hint holds no payment data, the app re-fetches.
    const payerId = typeof payload?.custom_1 === 'string' ? payload.custom_1 : null;
    if (payerId && /^[0-9a-f-]{36}$/i.test(payerId)) {
      this.events?.notifyUser(payerId, 'payment.updated', { orderId: String(payload.order_id || '') });
      this.events?.notifyUser(payerId, 'stats.changed');
    }
    return 'OK';
  }

  /**
   * User Self-Service: Get currently active subscription details.
   */
  @Get('subscriptions/my')
  async getMySubscription(@Headers('authorization') authHeader?: string) {
    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }
    const userId = this.authService.validateAuthToken(authHeader);
    const subscription = await this.payHereService.getUserActiveSubscription(userId);
    return { success: true, subscription };
  }

  /**
   * User Self-Service: Cancel active recurring subscription.
   */
  @Post('subscriptions/cancel')
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  async cancelMySubscription(
    @Body() dto: CancelSubscriptionDto,
    @Headers('authorization') authHeader?: string
  ) {
    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }
    const userId = this.authService.validateAuthToken(authHeader);
    let subId = dto.subscriptionId;

    if (!subId) {
      const activeSub = await this.payHereService.getUserActiveSubscription(userId);
      if (!activeSub || !activeSub.payhere_subscription_id) {
        throw new BadRequestException('No active subscription found to cancel.');
      }
      subId = activeSub.payhere_subscription_id;
    }

    if (!subId) {
      throw new BadRequestException('Subscription ID could not be identified.');
    }

    return this.payHereService.cancelSubscription(subId, userId);
  }

  /**
   * User Self-Service: Retry a failed/past-due subscription charge on saved card
   * (optionally switching from Pro/Premium down to Basic).
   */
  @Post('subscriptions/retry')
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
  async retryMySubscription(
    @Body() dto: RetryMySubscriptionDto,
    @Headers('authorization') authHeader?: string,
  ) {
    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }
    const userId = this.authService.validateAuthToken(authHeader);
    return this.payHereService.retryMySubscription(userId, dto?.planTier);
  }

  /**
   * Admin: List all subscribers with overview metrics (MRR, active, churned).
   */
  @Get('admin/subscriptions')
  @UseGuards(AdminGuard)
  async getAdminSubscriptions(
    @Query('include') include?: string,
    @Query('list') list?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('tier') tier?: string,
  ) {
    // ?list=subscriptions|telco|renewals|topups returns stats + ONE server-paged list
    // (default 10 rows). Without `list` the legacy full response is returned.
    if (list) {
      return this.payHereService.getAdminSubscriptionsPage({
        list,
        req: readPage(page, pageSize),
        search,
        status,
        tier,
      });
    }
    return this.payHereService.getAdminSubscriptions(include);
  }

  /**
   * Admin: List orders with filters (subscription renewals, talk-time top-ups, initial subscriptions).
   */
  @Get('admin/orders')
  @UseGuards(AdminGuard)
  async getAdminOrders(
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    const orders = await this.payHereService.getAdminOrders(type, limit ? parseInt(limit, 10) : 100);
    return { success: true, orders };
  }

  /**
   * Admin: View payment history / installments for a subscription.
   */
  @Get('admin/subscriptions/:id/payments')
  @UseGuards(AdminGuard)
  async getSubscriptionPayments(@Param('id') subscriptionId: string) {
    const payments = await this.payHereService.getSubscriptionPayments(subscriptionId);
    return { success: true, payments };
  }

  /**
   * Admin: Retry failed subscription charge.
   */
  @Post('admin/subscriptions/:id/retry')
  @UseGuards(AdminGuard)
  async retrySubscription(@Param('id') subscriptionId: string) {
    try {
      return await this.payHereService.retrySubscription(subscriptionId);
    } finally {
      this.payHereService.invalidateAdminSubscriptionsCache();
    }
  }

  /**
   * Admin: Cancel user subscription.
   */
  @Post('admin/subscriptions/:id/cancel')
  @UseGuards(AdminGuard)
  async cancelAdminSubscription(@Param('id') subscriptionId: string) {
    try {
      return await this.payHereService.cancelSubscription(subscriptionId);
    } finally {
      this.payHereService.invalidateAdminSubscriptionsCache();
    }
  }

  /**
   * Admin / Automation: Run on-demand reconciliation of subscriptions and quotas.
   */
  @Post('admin/subscriptions/reconcile')
  @UseGuards(AdminGuard)
  async triggerReconciliation() {
    try {
      return await this.reconciliationService.reconcileSubscriptions();
    } finally {
      this.payHereService.invalidateAdminSubscriptionsCache();
    }
  }

  /**
   * Admin: Update daily Telco subscription rate (e.g. LKR 12/day).
   * Preserves historical revenue for past days while applying the new rate going forward.
   */
  @Post('admin/subscriptions/telco-rate')
  @UseGuards(AdminGuard)
  async updateTelcoDailyRate(@Body() body: { dailyPriceLkr: number }) {
    try {
      return await this.payHereService.updateTelcoDailyPrice(Number(body?.dailyPriceLkr));
    } finally {
      this.payHereService.invalidateAdminSubscriptionsCache();
    }
  }

  /**
   * Resilient Verification & Recovery:
   * Client calls this endpoint upon return from PayHere checkout to ensure payment is activated
   * immediately, even if server was restarted or webhook was delayed.
   */
  @Post('payments/payhere/verify-order/:orderId')
  async verifyOrder(
    @Param('orderId') orderId: string,
    @Headers('authorization') authHeader?: string,
  ) {
    // Signed-in learners only, and only for their own orders (admins use admin/orders/:id/verify)
    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }
    const userId = this.authService.validateAuthToken(authHeader);
    const cleanOrderId = (orderId || '').toString().split(',')[0].trim().replace(/[^a-zA-Z0-9_-]/g, '');
    // The raw order row (gateway payload, card details) stays on the server
    const { order: _order, ...result } = await this.payHereService.reconcilePendingOrder(cleanOrderId, { userId });
    return result;
  }

  /**
   * Admin: Verify and sync a specific order with PayHere Gateway.
   */
  @Post('admin/orders/:id/verify')
  @UseGuards(AdminGuard)
  async adminVerifyOrder(@Param('id') orderId: string) {
    const cleanOrderId = (orderId || '').toString().split(',')[0].trim().replace(/[^a-zA-Z0-9_-]/g, '');
    try {
      return await this.payHereService.reconcilePendingOrder(cleanOrderId);
    } finally {
      this.payHereService.invalidateAdminSubscriptionsCache();
    }
  }
}
