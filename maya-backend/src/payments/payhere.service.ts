import { paginateArray, type PageRequest } from '../common/pagination.js';
import { NotificationTriggers } from '../notifications/notification-triggers.js';
import { colomboDate } from '../notifications/practice.js';
import {
  Injectable,
  Logger,
  BadRequestException,
  InternalServerErrorException,
  Optional,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import crypto from 'node:crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { TelcoSubscriptionService } from '../auth/sms/telco-subscription.service.js';
import {
  PayHereCheckoutParams,
  PayHereWebhookPayload,
  PayHereOAuthTokenResponse,
  PayHereSubscriptionItem,
  PayHereSubscriptionPaymentItem,
} from './payhere.types.js';
import { GenerateCheckoutParamsDto, ChargeSavedCardDto } from './dto/payhere.dto.js';
import {
  formatPaymentFailureReason,
  computeNextRetryAt,
} from './payment-failure.util.js';
import { PlanCatalogService } from '../billing/plan-catalog.service.js';
import {
  PREMIUM_TIER,
  PREMIUM_PERIOD_DAYS,
  addDaysIso,
  firstChargeFor,
  renewalChargeFor,
  isPremiumPlanId,
  isLegacyPlanId,
  isLegacyMinutePackId,
  isPaidTier,
  hasUnlimitedMinutes,
  hasPremiumEntitlements,
  STARTER_HINTS_PER_CALL,
  type PremiumConfig,
} from '../billing/plan-rules.js';
import { INTRO_OFFER, hasUsedOffer, readOfferMarkerSecret } from '../billing/offer-markers.js';
import { pickPlanAnnouncement, oldPlanLabel } from '../billing/announcement.js';
import { EmailService } from '../email/email.service.js';


/** A PayHere token with fewer seconds left than this is waited out (see getOAuthAccessToken). */
const PAYHERE_MIN_TOKEN_LIFETIME_S = 30;

@Injectable()
export class PayHereService {
  private readonly logger = new Logger(PayHereService.name);
  private readonly supabase: SupabaseClient;

  private readonly merchantId: string;
  private readonly merchantSecret: string;
  private readonly appId: string;
  private readonly appSecret: string;
  private readonly isSandbox: boolean;
  private readonly notifyUrl: string;

  private readonly catalog: PlanCatalogService;
  private cachedToken: { token: string; expiresAt: number } | null = null;
  private retryMetaColsMissing = false;

  /**
   * Safely persists retry_count / last_retry_at / next_retry_at / last_failure_reason
   * on subscriptions, gracefully skipping if migration 031 has not been applied yet.
   */
  async updateSubscriptionRetryMeta(
    subId: string,
    patch: {
      retry_count?: number;
      last_retry_at?: string | null;
      next_retry_at?: string | null;
      last_failure_reason?: string | null;
    },
  ): Promise<void> {
    if (this.retryMetaColsMissing) return;
    const { error } = await this.supabase
      .from('subscriptions')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', subId);
    if (error && (error.code === 'PGRST204' || error.code === '42703' || /column .* does not exist/i.test(error.message || ''))) {
      this.retryMetaColsMissing = true;
    }
  }

  /**
   * Resolves the latest user-facing failure reason from subscriptions.last_failure_reason
   * or the most recent failed subscription_renewal order.
   */
  async getLatestFailureReason(userId: string, sub?: any): Promise<string | null> {
    if (sub?.last_failure_reason) return sub.last_failure_reason;
    const { data: failedOrder } = await this.supabase
      .from('orders')
      .select('raw_payload')
      .eq('user_id', userId)
      .eq('order_type', 'subscription_renewal')
      .eq('status', 'failed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!failedOrder?.raw_payload) return null;
    const raw = failedOrder.raw_payload as any;
    return raw.friendlyReason || formatPaymentFailureReason(raw.rawError || raw.msg, raw);
  }

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly telcoService?: TelcoSubscriptionService,
    @Optional() catalog?: PlanCatalogService,
    /** Payment messages (payment failed, welcome to Premium); fire-and-forget. */
    @Optional() private readonly triggers?: NotificationTriggers,
    /** Billing email (payment failed, cancelled); receipts come from the receipt sweep. */
    @Optional() private readonly email?: EmailService,
  ) {
    this.catalog = catalog ?? new PlanCatalogService(config);
    const supabaseUrl =
      this.config.get<string>('SUPABASE_URL') ||
      process.env.SUPABASE_URL ||
      'https://placeholder.supabase.co';
    const supabaseKey =
      this.config.get<string>('SUPABASE_SECRET_KEY') ||
      this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY') ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      'placeholder-key';
    this.supabase = createClient(supabaseUrl, supabaseKey);

    this.merchantId = this.config.get<string>('PAYHERE_MERCHANT_ID') || '1226477';
    this.merchantSecret = this.config.get<string>('PAYHERE_MERCHANT_SECRET') || '';
    this.appId = this.config.get<string>('PAYHERE_APP_ID') || '';
    this.appSecret = this.config.get<string>('PAYHERE_APP_SECRET') || '';
    this.isSandbox =
      (this.config.get<string>('PAYHERE_MODE') || 'sandbox').toLowerCase() === 'sandbox';
    this.notifyUrl =
      this.config.get<string>('PAYHERE_NOTIFY_URL') ||
      'http://localhost:3000/v1/payments/payhere/notify';
  }

  private getBaseUrl(): string {
    return this.isSandbox
      ? 'https://sandbox.payhere.lk'
      : 'https://www.payhere.lk';
  }

  /**
   * Automatically cancels existing mobile carrier billing (IdeaMart / mSpace)
   * when a user on Starter/Telco upgrades to a paid plan (Pro/Premium) via PayHere.
   */
  private async autoUnsubscribeTelcoIfActive(userId: string, newPlanTier: string): Promise<void> {
    if (!userId || newPlanTier === 'starter') return;

    try {
      const { data: profile, error } = await this.supabase
        .from('profiles')
        .select('id, phone_number, telco_subscriber_id, telco_provider, created_at')
        .eq('id', userId)
        .maybeSingle();

      if (error || (!profile?.telco_subscriber_id && !profile?.telco_provider)) {
        return;
      }

      const provider = (profile.telco_provider || 'ideamart') as 'ideamart' | 'mspace';
      const subscriberId = profile.telco_subscriber_id;
      const nowIso = new Date().toISOString();

      this.logger.log(
        `[TelcoAutoUnsub] User ${userId} upgraded to ${newPlanTier}. Automatically canceling existing ${provider.toUpperCase()} carrier subscription...`,
      );

      // Load active telco configuration
      let telcoConfig: any = {};
      try {
        const { data: settings } = await this.supabase
          .from('roadmap_levels')
          .select('canonical_content')
          .eq('id', 'sys_app_settings')
          .maybeSingle();
        if (settings?.canonical_content) {
          telcoConfig = JSON.parse(settings.canonical_content);
        }
      } catch (err: any) {
        this.logger.warn(`[TelcoAutoUnsub] Could not load sys_app_settings: ${err?.message}`);
      }

      // Dispatch unsubscribe request to IdeaMart or mSpace API
      if (this.telcoService && subscriberId) {
        await this.telcoService.unsubscribe(provider, subscriberId, telcoConfig);
        this.logger.log(
          `[TelcoAutoUnsub] ✅ Successfully unsubscribed ${provider.toUpperCase()} carrier subscription for user ${userId}.`,
        );
      }

      // Clear active telco_subscriber_id on profile so mobile billing is detached, while keeping telco_provider
      await this.supabase
        .from('profiles')
        .update({
          telco_subscriber_id: null,
          telco_reference_no: null,
          updated_at: nowIso,
        })
        .eq('id', userId);
    } catch (unsubErr: any) {
      this.logger.warn(
        `[TelcoAutoUnsub] ⚠️ Warning auto-unsubscribing telco for user ${userId}: ${unsubErr?.message}`,
      );
    }
  }

  // ── Plan helpers (prices come from PlanCatalogService) ─────────────────────────────────

  /** Current Premium price, intro offer and hint allowance. */
  async getPremiumConfig(): Promise<PremiumConfig> {
    return this.catalog.getPremiumConfig();
  }

  /**
   * True when the learner may still get the intro price: never used the intro offer and never
   * paid for a plan before (old subscribers already had their first months).
   */
  async isIntroOfferAvailable(userId: string): Promise<boolean> {
    const { data: profile } = await this.supabase
      .from('profiles')
      .select('phone_number, intro_offer_used_at, migrated_from_plan')
      .eq('id', userId)
      .maybeSingle();
    if (profile?.intro_offer_used_at || profile?.migrated_from_plan) return false;
    // Used with this number on an account that was since deleted (billing/offer-markers.ts)
    if (await hasUsedOffer(this.supabase, readOfferMarkerSecret(this.config), profile?.phone_number || '', INTRO_OFFER)) {
      return false;
    }
    const { data: paidSubs } = await this.supabase
      .from('subscriptions')
      .select('id')
      .eq('user_id', userId)
      .gt('installments_paid', 0)
      .limit(1);
    return !(Array.isArray(paidSubs) && paidSubs.length > 0);
  }

  /**
   * Turns a requested plan / pack id into what is sold and its price.
   * Old app builds may still send basic / pro / 3-months-pro: they buy Premium at full price.
   * Extra-minute packs are no longer sold.
   */
  async resolveCheckoutItem(
    userId: string,
    requestedId: string,
  ): Promise<{
    planId: string;
    name: string;
    tier: string;
    amount: number;
    isPreapproval: boolean;
    isHintPack: boolean;
    isIntro: boolean;
    introCyclesRemaining: number;
    hints: number;
  }> {
    if (requestedId === 'card-update') {
      return {
        planId: 'card-update',
        name: 'Update Payment Card',
        tier: 'card-update',
        amount: 1.0,
        isPreapproval: true,
        isHintPack: false,
        isIntro: false,
        introCyclesRemaining: 0,
        hints: 0,
      };
    }
    if (isLegacyMinutePackId(requestedId)) {
      throw new BadRequestException('Extra minutes are no longer sold. Premium includes unlimited minutes.');
    }
    if (isPremiumPlanId(requestedId) || isLegacyPlanId(requestedId)) {
      const cfg = await this.catalog.getPremiumConfig();
      const introAvailable = requestedId === 'premium-intro' ? await this.isIntroOfferAvailable(userId) : false;
      const charge = firstChargeFor(requestedId === 'premium-intro' ? 'premium-intro' : 'premium', cfg, !introAvailable);
      return {
        planId: charge.isIntro ? 'premium-intro' : 'premium',
        name: charge.isIntro ? `Maya AI ${cfg.name} Monthly (Intro Offer)` : `Maya AI ${cfg.name} Monthly`,
        tier: PREMIUM_TIER,
        amount: charge.amountLkr,
        isPreapproval: true,
        isHintPack: false,
        isIntro: charge.isIntro,
        introCyclesRemaining: charge.introCyclesRemaining,
        hints: cfg.hintsPerPeriod,
      };
    }
    const pack = await this.catalog.findActiveHintPackage(requestedId);
    if (!pack) {
      throw new BadRequestException(`Invalid plan or hint pack: ${requestedId}`);
    }
    return {
      planId: pack.id,
      name: `Maya AI Hint Pack (+${pack.hints} Hints)`,
      tier: 'hints',
      amount: pack.priceLkr,
      isPreapproval: false,
      isHintPack: true,
      isIntro: false,
      introCyclesRemaining: 0,
      hints: pack.hints,
    };
  }

  /**
   * Gives the learner a Premium period ending on `nextBillingDate` (YYYY-MM-DD): unlimited minutes
   * and, when `resetHints`, a fresh monthly hint allowance. Bought hints are kept.
   * Falls back to the pre-032 columns if migration 032 is missing, so a payment is never lost.
   */
  async applyPremiumPeriod(
    userId: string,
    nextBillingDate: string,
    opts: { resetHints: boolean; markIntroUsed?: boolean },
  ): Promise<void> {
    const cfg = await this.catalog.getPremiumConfig();
    const { data: prof } = await this.supabase
      .from('profiles')
      .select('add_on_minutes_balance, plan_tier, plan_status')
      .eq('id', userId)
      .maybeSingle();
    // A renewal or a settled late payment, not a move onto Premium (no welcome card then).
    const wasPremium = prof?.plan_tier === PREMIUM_TIER && ['active', 'past_due'].includes(String(prof?.plan_status));
    const nowIso = new Date().toISOString();
    const base = {
      plan_tier: PREMIUM_TIER,
      plan_status: 'active',
      active_promo_code: null, // bought plan, not a Pro Pass trial
      billing_cycle: 'monthly',
      // Premium minutes are unlimited (see hasUnlimitedMinutes). The balance only keeps old add-on
      // minutes so they are not lost if the learner later goes back to Starter.
      monthly_minutes_allowance: 0,
      minutes_balance: prof?.add_on_minutes_balance || 0,
      minutes_reset_at: new Date(nextBillingDate).toISOString(),
      updated_at: nowIso,
    };
    const extra: Record<string, unknown> = {};
    if (opts.resetHints) extra.hints_balance = cfg.hintsPerPeriod;
    if (opts.markIntroUsed) extra.intro_offer_used_at = nowIso;

    const { error } = await this.supabase.from('profiles').update({ ...base, ...extra }).eq('id', userId);
    if (error && /column|PGRST204|42703/i.test(`${error.code} ${error.message}`)) {
      this.logger.warn(`[Premium] Migration 032 missing; activating without hint columns: ${error.message}`);
      await this.supabase.from('profiles').update(base).eq('id', userId);
    } else if (error) {
      this.logger.error(`[Premium] Could not apply Premium period for ${userId}: ${error.message}`);
      return;
    }
    void this.triggers?.premiumPaid(userId, wasPremium);
  }

  /** The payment failed message and email; `episode` keeps retries of the same charge to one of each. */
  notifyPaymentFailed(userId: string, episode: string, amountLkr?: number): void {
    void this.triggers?.paymentFailed(userId, episode);
    if (!this.email) return;
    const email = this.email;
    void (async () => {
      const amount = amountLkr && amountLkr > 0 ? amountLkr : (await this.getPremiumConfig()).priceLkr;
      await email.enqueue(userId, 'payment_failed', { amount, triedOn: colomboDate(new Date()) }, `payment_failed/${episode}`);
    })().catch((err) => this.logger.warn(`[Email] payment failed email not queued: ${err?.message ?? err}`));
  }

  /** The cancelled email, once per subscription. Premium lasts until the day before the next billing date. */
  notifyCancelled(userId: string, subscriptionId: string, nextBillingDate: string | null): void {
    if (!this.email || !nextBillingDate) return;
    const next = Date.parse(`${nextBillingDate.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(next)) return;
    const endsOn = new Date(next - 86_400_000).toISOString().slice(0, 10);
    void this.email.enqueue(userId, 'cancelled', { endsOn }, `cancelled/${subscriptionId}`);
  }

  /** Adds bought hints to the learner (atomic). Returns the new bought-hints balance. */
  async creditHintPack(userId: string, hints: number): Promise<number | null> {
    const { data, error } = await this.supabase.rpc('add_addon_hints', { p_user_id: userId, p_hints: hints });
    if (!error) return typeof data === 'number' ? data : Number(data);
    this.logger.warn(`[Hints] add_addon_hints RPC failed (${error.message}); using read-then-write`);
    const { data: prof } = await this.supabase
      .from('profiles')
      .select('addon_hints_balance')
      .eq('id', userId)
      .maybeSingle();
    const next = (prof?.addon_hints_balance || 0) + hints;
    const { error: updErr } = await this.supabase
      .from('profiles')
      .update({ addon_hints_balance: next, updated_at: new Date().toISOString() })
      .eq('id', userId);
    if (updErr) {
      this.logger.error(`[Hints] Could not credit ${hints} hints to ${userId}: ${updErr.message}`);
      return null;
    }
    return next;
  }

  /** The plan catalog (prices, hint packs). Exposed for the admin and billing controllers. */
  getCatalog(): PlanCatalogService {
    return this.catalog;
  }

  /**
   * Everything the app needs to show the learner's plan: Premium price and intro offer, hint
   * balances, the next charge, hint packs on sale, and which one-time announcement to show.
   */
  async getMyPlan(userId: string) {
    const [cfg, packs, cutoff] = await Promise.all([
      this.catalog.getPremiumConfig(),
      this.catalog.getActiveHintPackages(),
      this.catalog.getAnnouncementCutoff(),
    ]);
    const { data: profile } = await this.supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
    const { data: sub } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const tier = String(profile?.plan_tier || 'starter').toLowerCase();
    const status = String(profile?.plan_status || 'active').toLowerCase();
    const isPremium = hasPremiumEntitlements(profile);
    const isTrial = status === 'trialing' && tier !== 'starter';
    const introOfferAvailable = isPremium ? false : await this.isIntroOfferAvailable(userId);

    const subActive = sub && (sub.status === 'ACTIVE' || sub.status === 'PAST_DUE') && sub.plan_tier !== 'starter';
    const next = subActive ? renewalChargeFor(sub, cfg) : null;
    const announcementKind = pickPlanAnnouncement(profile, cutoff);

    return {
      plan: {
        tier: isPremium || isPaidTier(tier) ? PREMIUM_TIER : tier,
        status,
        isPremium,
        isTrial,
        unlimitedMinutes: hasUnlimitedMinutes(profile),
        minutesBalance: profile?.minutes_balance ?? 0,
        periodEndsAt: profile?.minutes_reset_at || null,
      },
      hints: {
        monthly: Number(profile?.hints_balance || 0),
        bought: Number(profile?.addon_hints_balance || 0),
        total: Number(profile?.hints_balance || 0) + Number(profile?.addon_hints_balance || 0),
        perMonth: cfg.hintsPerPeriod,
        starterPerCall: STARTER_HINTS_PER_CALL,
      },
      premium: {
        name: cfg.name,
        priceLkr: cfg.priceLkr,
        introPriceLkr: cfg.introPriceLkr,
        introMonths: cfg.introMonths,
        hintsPerMonth: cfg.hintsPerPeriod,
      },
      introOfferAvailable,
      nextCharge: subActive
        ? {
            amountLkr: next!.amountLkr,
            isIntro: next!.isIntro,
            introChargesLeft: Math.max(0, Number(sub.intro_cycles_remaining || 0)),
            date: sub.next_billing_date || null,
            status: sub.status,
            cardMasked: sub.card_masked || null,
          }
        : null,
      hintPacks: packs.map((p) => ({ id: p.id, name: p.name, hints: p.hints, priceLkr: p.priceLkr })),
      announcement: announcementKind
        ? {
            kind: announcementKind,
            fromPlan: profile?.migrated_from_plan || null,
            fromPlanLabel: oldPlanLabel(profile?.migrated_from_plan),
          }
        : null,
    };
  }

  /** The learner closed the plan announcement: never show it again. */
  async markPlanAnnouncementSeen(userId: string): Promise<{ success: boolean }> {
    const { error } = await this.supabase
      .from('profiles')
      .update({ plan_announcement_seen_at: new Date().toISOString() })
      .eq('id', userId);
    if (error) this.logger.warn(`[Billing] Could not save announcement seen for ${userId}: ${error.message}`);
    return { success: !error };
  }

  /** Reads the checkout details stored on a pending order (amount, intro months). */
  private async getPendingCheckout(orderId: string): Promise<{
    planId?: string;
    amountLkr?: number;
    isIntro?: boolean;
    introCyclesRemaining?: number;
    hints?: number;
    hintPackageId?: string | null;
  } | null> {
    const { data } = await this.supabase
      .from('orders')
      .select('amount_lkr, hint_package_id, raw_payload')
      .eq('gateway_payment_id', orderId)
      .maybeSingle();
    if (!data) return null;
    const c = (data.raw_payload as any)?.checkout || {};
    return {
      planId: c.planId,
      amountLkr: Number(c.amountLkr ?? data.amount_lkr) || undefined,
      isIntro: Boolean(c.isIntro),
      introCyclesRemaining: Number(c.introCyclesRemaining || 0),
      hints: Number(c.hints || 0),
      hintPackageId: data.hint_package_id || null,
    };
  }

  /**
   * Generates server-signed checkout parameters for the frontend client.
   * Merchant secret is protected on backend; client receives pre-computed hash.
   */
  async generateCheckoutParams(
    userId: string,
    dto: GenerateCheckoutParamsDto
  ): Promise<PayHereCheckoutParams> {
    const plan = await this.resolveCheckoutItem(userId, dto.planTier);
    // Fetch user profile from Supabase
    const { data: profile } = await this.supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    const isPreapproval = Boolean(plan.isPreapproval);
    const isCardUpdate = dto.planTier === 'card-update';

    const orderId = isCardUpdate
      ? `MAYA-CARD-UPDATE-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`
      : isPreapproval
      ? `MAYA-PREAUTH-${plan.planId.toUpperCase()}-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`
      : `MAYA-HINTS-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const currency = 'LKR';

    // MD5 Signature per PayHere specification (Preapproval API):
    // If 'amount' is provided in payload, use that amount in hash.
    // If 'amount' is omitted (zero-charge card update/tokenization), PayHere requires using '10.00' for LKR in hash.
    const formattedAmount = plan.amount.toFixed(2);
    const hashAmount = isCardUpdate ? '10.00' : formattedAmount;

    const hashedSecret = crypto
      .createHash('md5')
      .update(this.merchantSecret)
      .digest('hex')
      .toUpperCase();

    const hashString = `${this.merchantId}${orderId}${hashAmount}${currency}${hashedSecret}`;
    const hash = crypto
      .createHash('md5')
      .update(hashString)
      .digest('hex')
      .toUpperCase();

    // Record pending order transaction. The webhook reads the amount and intro months back from
    // this row, so the price a learner saw at checkout is the price they are charged.
    const { error: pendingErr } = await this.supabase.from('orders').insert({
      user_id: userId,
      order_type: plan.isHintPack ? 'hint_topup' : isCardUpdate ? 'subscription_renewal' : 'subscription_new',
      plan_tier: plan.tier,
      amount_lkr: isCardUpdate ? 0 : plan.amount,
      minutes_credited: 0,
      hint_package_id: plan.isHintPack ? plan.planId : null,
      hints_credited: 0,
      payment_gateway: 'payhere',
      gateway_payment_id: orderId,
      status: 'pending',
      raw_payload: {
        checkout: {
          planId: plan.planId,
          requestedPlanId: dto.planTier,
          amountLkr: plan.amount,
          isIntro: plan.isIntro,
          introCyclesRemaining: plan.introCyclesRemaining,
          hints: plan.hints,
        },
      },
    });
    if (pendingErr) {
      this.logger.error(`[PayHereCheckout] Could not record pending order ${orderId}: ${pendingErr.message}`);
      throw new InternalServerErrorException('Could not start checkout. Please try again.');
    }

    const userFullName = (profile?.display_name || 'Learner').trim();
    const nameParts = userFullName.split(' ');
    const firstName = nameParts[0] || 'Learner';
    const lastName = nameParts.slice(1).join(' ') || 'User';

    const preapprovalUrl = this.isSandbox
      ? 'https://sandbox.payhere.lk/pay/preapprove'
      : 'https://www.payhere.lk/pay/preapprove';

    return {
      sandbox: this.isSandbox,
      action_url: isPreapproval ? preapprovalUrl : undefined,
      merchant_id: this.merchantId,
      return_url: dto.returnUrl || '',
      cancel_url: dto.cancelUrl || '',
      notify_url: this.notifyUrl,
      order_id: orderId,
      items: isCardUpdate
        ? 'Update Payment Card (Zero Charge Verification)'
        : plan.name,
      currency,
      ...(isCardUpdate ? {} : { amount: formattedAmount }),
      ...(isPreapproval ? { preapprove: true } : {}),
      hash,
      first_name: firstName,
      last_name: lastName,
      email: profile?.email || `${userId.slice(0, 8)}@speakwithmaya.com`,
      phone: profile?.phone_number || '+94770000000',
      address: 'Sri Lanka',
      city: 'Colombo',
      country: 'Sri Lanka',
      custom_1: userId,
      custom_2: plan.planId,
    };
  }

  /**
   * Helper to describe PayHere status codes in human-readable terms for logs.
   */
  private describeStatusCode(code: string | number): string {
    const c = String(code);
    switch (c) {
      case '2':
        return 'SUCCESS (Payment or authorization completed)';
      case '0':
        return 'PENDING (Payment is being processed by gateway)';
      case '-1':
        return 'CANCELED (Payment or checkout was canceled)';
      case '-2':
        return 'FAILED (Card declined, insufficient funds, or error)';
      case '-3':
        return 'CHARGEDBACK (Payment charged back by cardholder)';
      default:
        return `UNKNOWN (${c})`;
    }
  }

  /**
   * Processes server-to-server webhook notification callback from PayHere (notify_url).
   */
  async handlePaymentNotification(payload: PayHereWebhookPayload): Promise<{ received: boolean; status?: string; error?: string }> {
    this.logger.log(`================================================================`);
    this.logger.log(`[PayHereWebhook] 💳 INCOMING WEBHOOK NOTIFICATION RECEIVED`);
    this.logger.log(`----------------------------------------------------------------`);
    this.logger.log(`[PayHereWebhook] • Order ID:           ${payload.order_id}`);
    this.logger.log(`[PayHereWebhook] • Payment ID:         ${payload.payment_id}`);
    this.logger.log(`[PayHereWebhook] • Subscription ID:    ${payload.subscription_id || 'N/A'}`);
    this.logger.log(`[PayHereWebhook] • Merchant ID:        ${payload.merchant_id}`);
    this.logger.log(`[PayHereWebhook] • Amount & Currency:  ${payload.payhere_currency} ${payload.payhere_amount}`);
    this.logger.log(`[PayHereWebhook] • Status Code:        ${payload.status_code} [${this.describeStatusCode(payload.status_code)}]`);
    this.logger.log(`[PayHereWebhook] • Status Message:     ${payload.status_message || 'N/A'}`);
    this.logger.log(`[PayHereWebhook] • Message Type:       ${payload.message_type || 'N/A (Standard Single Payment)'}`);
    this.logger.log(`[PayHereWebhook] • Payment Method:     ${payload.method || 'N/A'}`);
    this.logger.log(`[PayHereWebhook] • Recurrence:         ${payload.item_recurrence || 'N/A'}`);
    this.logger.log(`[PayHereWebhook] • Next Billing Date:  ${payload.item_rec_date_next || 'N/A'}`);
    this.logger.log(`[PayHereWebhook] • Custom 1 (User ID): ${payload.custom_1 || 'N/A'}`);
    this.logger.log(`[PayHereWebhook] • Custom 2 (Tier):    ${payload.custom_2 || 'N/A'}`);
    this.logger.log(`----------------------------------------------------------------`);

    // 1. Verify md5sig
    const hashedSecret = crypto
      .createHash('md5')
      .update(this.merchantSecret)
      .digest('hex')
      .toUpperCase();

    const checkString = `${payload.merchant_id}${payload.order_id}${payload.payhere_amount}${payload.payhere_currency}${payload.status_code}${hashedSecret}`;
    const localMd5sig = crypto
      .createHash('md5')
      .update(checkString)
      .digest('hex')
      .toUpperCase();

    const isMatch = localMd5sig === (payload.md5sig || '').toUpperCase();
    this.logger.log(`[PayHereWebhook] 🔐 Signature verification:`);
    this.logger.log(`[PayHereWebhook]    Verification Status:  ${isMatch ? '✅ MATCH - Authenticity Verified' : '❌ MISMATCH - Verification FAILED'}`);

    if (!isMatch) {
      this.logger.error(
        `[PayHereWebhook] 🚨 Checksum mismatch! Check string was: ${payload.merchant_id}${payload.order_id}${payload.payhere_amount}${payload.payhere_currency}${payload.status_code}[HASHED_SECRET]`
      );
      throw new BadRequestException('Invalid checksum signature');
    }

    const statusCode = parseInt(payload.status_code, 10);
    const messageType = payload.message_type;

    // Resolve user ID
    this.logger.log(`[PayHereWebhook] 👤 Resolving user account for order ${payload.order_id}...`);
    // The signature covers the order id but not custom_1, so the stored order decides whose payment
    // this is. custom_1 is only used for payments with no stored order (subscription renewals).
    const { data: order, error: orderLookupErr } = await this.supabase
      .from('orders')
      .select('user_id')
      .eq('gateway_payment_id', payload.order_id)
      .limit(1)
      .maybeSingle();
    if (orderLookupErr) {
      this.logger.warn(`[PayHereWebhook] Orders lookup error: ${orderLookupErr.message}`);
    }
    if (order?.user_id && payload.custom_1 && order.user_id !== payload.custom_1) {
      this.logger.error(`[PayHereWebhook] custom_1 does not match the stored order ${payload.order_id}; using the order`);
    }
    const userId: string | undefined = order?.user_id || payload.custom_1;

    if (!userId) {
      this.logger.warn(`[PayHereWebhook] ⚠️ Could not resolve user_id for order ${payload.order_id}. Acknowledging webhook to avoid PayHere retries.`);
      return { received: true, error: 'User could not be resolved' };
    }
    this.logger.log(`[PayHereWebhook] ✅ User resolved: ${userId}`);

    const planTierKey = payload.custom_2 || PREMIUM_TIER;
    const isHintPackOrder = Boolean(payload.order_id?.startsWith('MAYA-HINTS'));
    // Old extra-minute orders started before the switch to hint packs are still credited.
    const isTopup = !isHintPackOrder && (isLegacyMinutePackId(planTierKey) || Boolean(payload.order_id?.startsWith('MAYA-TOPUP')));
    const isCardUpdate = payload.custom_2 === 'card-update' || payload.order_id?.startsWith('MAYA-CARD-UPDATE');
    const isPreauthActivation = payload.order_id?.startsWith('MAYA-PREAUTH');

    // Case 1: Card Update (Zero Charge - Preserves existing billing cycle & minutes)
    if (isCardUpdate) {
      this.logger.log(`[PayHereWebhook] 💳 Processing Card Update Preapproval for user ${userId}, order=${payload.order_id}`);
      if (statusCode === 2) {
        const newCustomerToken = payload.customer_token || (payload as any).card_token;
        this.logger.log(`[PayHereWebhook] ✅ Card verified for user ${userId}. Masked: ${payload.card_no}, Token: ${newCustomerToken ? 'Present' : 'Missing'}`);

        const { data: existingSub } = await this.supabase
          .from('subscriptions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (existingSub) {
          const wasPastDue = existingSub.status === 'PAST_DUE';
          const { error: subUpdateErr } = await this.supabase
            .from('subscriptions')
            .update({
              card_masked: payload.card_no || existingSub.card_masked,
              card_holder_name: payload.card_holder_name || existingSub.card_holder_name,
              card_expiry: payload.card_expiry || existingSub.card_expiry,
              payment_method: payload.method || existingSub.payment_method,
              customer_token: newCustomerToken || existingSub.customer_token,
              last_payment_id: payload.payment_id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existingSub.id);

          if (subUpdateErr) {
            this.logger.error(`[PayHereWebhook] Error updating subscription with new card: ${subUpdateErr.message}`);
          } else {
            this.logger.log(`[PayHereWebhook] 💾 Updated subscription ${existingSub.id} with new card: ${payload.card_no}`);
          }

          // If the subscription was PAST_DUE, immediately attempt to settle the overdue renewal on the new card
          if (wasPastDue && (newCustomerToken || existingSub.customer_token)) {
            try {
              await this.retrySubscription(existingSub.id);
              this.logger.log(`[PayHereWebhook] ✅ Auto-settled PAST_DUE subscription ${existingSub.id} after card update.`);
            } catch (settleErr: any) {
              this.logger.warn(`[PayHereWebhook] Auto-settle after card update failed for ${existingSub.id}: ${settleErr?.message}`);
            }
          }
        } else {
          // A card saved without any plan: keep the token for later 1-click buys, but do not
          // create an ACTIVE paid subscription (the learner has not bought one).
          await this.supabase.from('subscriptions').insert({
            user_id: userId,
            plan_tier: 'starter',
            billing_cycle: '1 Month',
            amount_lkr: 0,
            status: 'CANCELLED',
            card_masked: payload.card_no,
            card_holder_name: payload.card_holder_name,
            card_expiry: payload.card_expiry,
            payment_method: payload.method,
            customer_token: newCustomerToken,
            last_payment_id: payload.payment_id,
          });
        }

        // Update Order record
        await this.supabase
          .from('orders')
          .update({
            status: 'completed',
            payhere_payment_id: payload.payment_id,
            md5sig: payload.md5sig,
            raw_payload: payload,
          })
          .eq('gateway_payment_id', payload.order_id);

        return { received: true, status: 'CARD_UPDATE_COMPLETED' };
      } else {
        this.logger.warn(`[PayHereWebhook] Card update preapproval failed: status=${statusCode}`);
        return { received: true, status: 'CARD_UPDATE_FAILED' };
      }
    }

    // Case 2: Preapproval Plan Activation (Authorizes card, charges Month 1 immediately, activates plan)
    if (isPreauthActivation) {
      this.logger.log(`[PayHereWebhook] 🚀 Processing Preapproval Plan Activation for user ${userId}, order=${payload.order_id}`);
      if (statusCode === 2) {
        // Idempotency: Verify order is not already marked completed (guards against Sandbox webhook retries)
        const { data: existingOrder } = await this.supabase
          .from('orders')
          .select('status')
          .eq('gateway_payment_id', payload.order_id)
          .maybeSingle();

        if (existingOrder && existingOrder.status === 'completed') {
          this.logger.log(`[PayHereWebhook] ⏩ Preauth order ${payload.order_id} already marked completed. Skipping duplicate processing to prevent double charges.`);
          return { received: true, status: 'ALREADY_COMPLETED' };
        }

        const customerToken = payload.customer_token || (payload as any).card_token;
        const planTier = PREMIUM_TIER;
        // The price shown at checkout is stored on the pending order. Fall back to the current
        // full price only for orders created before this change.
        const pending = await this.getPendingCheckout(payload.order_id);
        const premiumCfg = await this.catalog.getPremiumConfig();
        const amount = pending?.amountLkr || premiumCfg.priceLkr;
        const isIntroPurchase = Boolean(pending?.isIntro);
        const introCyclesRemaining = isIntroPurchase ? Math.max(0, pending?.introCyclesRemaining || 0) : 0;
        const allowance = 0; // unlimited minutes
        const cycleDays = PREMIUM_PERIOD_DAYS;

        // Determine if PayHere captured Month 1 upfront in preapproval or if we charge via token
        const receivedAmount = parseFloat(payload.payhere_amount || '0');
        const alreadyChargedInPreapproval = receivedAmount >= amount;

        let chargeSuccess = false;
        let chargePaymentId = payload.payment_id;
        let firstChargeOrderId = payload.order_id;
        let chargeRawData: any = payload;
        let chargeErrorMessage = '';

        if (alreadyChargedInPreapproval) {
          this.logger.log(
            `[PayHereWebhook] 💳 Month 1 payment captured upfront by PayHere Preapproval (${receivedAmount} LKR). No secondary charge needed.`
          );
          chargeSuccess = true;
        } else {
          // Token preapproved without upfront capture; charge Month 1 via Charging API
          firstChargeOrderId = `MAYA-SUB-FIRST-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
          this.logger.log(`[PayHereWebhook] Executing Month 1 charge for user ${userId}: amount=${amount} LKR, tier=${planTier}...`);

          const chargeResult = await this.executeTokenCharge({
            userId,
            customerToken,
            amount,
            itemName: `Maya AI ${planTier.toUpperCase()} Plan (Month 1)`,
            orderId: firstChargeOrderId,
            custom1: userId,
            custom2: planTier,
          });

          chargeSuccess = chargeResult.success;
          chargePaymentId = chargeResult.data?.data?.payment_id || payload.payment_id;
          chargeRawData = chargeResult.data || payload;
          chargeErrorMessage = chargeResult.error || '';
        }

        const nextBillingDate = new Date(Date.now() + cycleDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

        if (chargeSuccess) {
          // Check for existing subscription for this user
          const { data: existingSub } = await this.supabase
            .from('subscriptions')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          const tokenToPersist = customerToken || (existingSub ? existingSub.customer_token : null);

          let subId: string;
          if (existingSub) {
            subId = existingSub.id;
            await this.supabase
              .from('subscriptions')
              .update({
                customer_token: tokenToPersist,
                plan_tier: planTier,
                billing_cycle: '1 Month',
                amount_lkr: amount,
                intro_cycles_remaining: introCyclesRemaining,
                status: 'ACTIVE',
                next_billing_date: nextBillingDate,
                installments_paid: 1, // Fresh subscription / tier change always starts at installment 1
                card_holder_name: payload.card_holder_name || existingSub.card_holder_name,
                card_masked: payload.card_no || existingSub.card_masked,
                card_expiry: payload.card_expiry || existingSub.card_expiry,
                payment_method: payload.method || existingSub.payment_method,
                last_payment_id: chargePaymentId,
                updated_at: new Date().toISOString(),
              })
              .eq('id', subId);
          } else {
            const { data: newSub } = await this.supabase
              .from('subscriptions')
              .insert({
                user_id: userId,
                customer_token: tokenToPersist,
                plan_tier: planTier,
                billing_cycle: '1 Month',
                amount_lkr: amount,
                intro_cycles_remaining: introCyclesRemaining,
                status: 'ACTIVE',
                next_billing_date: nextBillingDate,
                installments_paid: 1,
                card_holder_name: payload.card_holder_name,
                card_masked: payload.card_no,
                card_expiry: payload.card_expiry,
                payment_method: payload.method,
                last_payment_id: chargePaymentId,
              })
              .select()
              .single();
            subId = newSub?.id;
          }

          // Unlimited minutes + a fresh monthly hint allowance
          await this.applyPremiumPeriod(userId, nextBillingDate, {
            resetHints: true,
            markIntroUsed: isIntroPurchase,
          });

          // Automatically cancel any active mobile carrier billing (IdeaMart / mSpace)
          await this.autoUnsubscribeTelcoIfActive(userId, planTier);

          // Update Preauth Order
          await this.supabase
            .from('orders')
            .update({
              status: 'completed',
              payhere_payment_id: payload.payment_id,
              md5sig: payload.md5sig,
              raw_payload: payload,
            })
            .eq('gateway_payment_id', payload.order_id);

          // If charged separately via token, insert the completed order record
          if (!alreadyChargedInPreapproval) {
            await this.supabase.from('orders').insert({
              user_id: userId,
              subscription_id: subId,
              order_type: 'subscription_new',
              plan_tier: planTier,
              amount_lkr: amount,
              minutes_credited: allowance,
              payment_gateway: 'payhere_token',
              gateway_payment_id: firstChargeOrderId,
              status: 'completed',
              raw_payload: chargeRawData,
            });
          }

          this.logger.log(`[PayHereWebhook] 🎉 Preapproval & Month 1 activation completed successfully for user ${userId}! Tier: ${planTier}`);
          return { received: true, status: 'ACTIVATION_COMPLETED' };
        } else {
          this.logger.error(`[PayHereWebhook] First charge failed for user ${userId}`);

          // Save token anyway as PAST_DUE
          await this.supabase.from('subscriptions').insert({
            user_id: userId,
            customer_token: customerToken,
            plan_tier: planTier,
            billing_cycle: '1 Month',
            amount_lkr: amount,
            intro_cycles_remaining: introCyclesRemaining,
            status: 'PAST_DUE',
            next_billing_date: nextBillingDate,
            installments_paid: 0,
            card_holder_name: payload.card_holder_name,
            card_masked: payload.card_no,
            card_expiry: payload.card_expiry,
            payment_method: payload.method,
            last_payment_id: payload.payment_id,
          });

          await this.supabase
            .from('orders')
            .update({
              status: 'failed',
              payhere_payment_id: payload.payment_id,
              md5sig: payload.md5sig,
              raw_payload: {
                ...payload,
                chargeError: chargeErrorMessage,
              },
            })
            .eq('gateway_payment_id', payload.order_id);

          return { received: true, status: 'FIRST_CHARGE_FAILED', error: chargeErrorMessage };
        }
      } else {
        this.logger.warn(`[PayHereWebhook] Preapproval failed: status=${statusCode}`);
        if (statusCode === -2 || statusCode === -1 || statusCode === -3) {
          await this.supabase
            .from('orders')
            .update({
              status: 'failed',
              payhere_payment_id: payload.payment_id,
              md5sig: payload.md5sig,
              raw_payload: payload,
            })
            .eq('gateway_payment_id', payload.order_id);
        }
        return { received: true, status: 'PREAPPROVAL_FAILED' };
      }
    }

    if (isHintPackOrder) {
      this.logger.log(`[PayHereWebhook] 💡 Processing Hint Pack payment: order=${payload.order_id}, pack=${planTierKey}`);
      const { data: existingOrder } = await this.supabase
        .from('orders')
        .select('status, amount_lkr, hint_package_id, raw_payload')
        .eq('gateway_payment_id', payload.order_id)
        .maybeSingle();

      if (statusCode === 2) {
        if (existingOrder?.status === 'completed') {
          return { received: true, status: 'ALREADY_COMPLETED' };
        }
        if (!existingOrder) {
          this.logger.warn(`[PayHereWebhook] Hint pack order ${payload.order_id} not found; not crediting.`);
          return { received: true, error: 'Order not found' };
        }
        // Credit what was sold at checkout, and only if the paid amount covers it.
        const checkout = (existingOrder.raw_payload as any)?.checkout || {};
        const hints = Number(checkout.hints || 0);
        const expectedAmount = Number(existingOrder.amount_lkr || 0);
        const paid = parseFloat(payload.payhere_amount || '0');
        if (!hints || paid + 0.001 < expectedAmount) {
          this.logger.error(
            `[PayHereWebhook] Hint pack order ${payload.order_id}: paid ${paid}, expected ${expectedAmount}, hints ${hints}. Not crediting.`,
          );
          await this.supabase
            .from('orders')
            .update({ status: 'failed', payhere_payment_id: payload.payment_id, md5sig: payload.md5sig, raw_payload: { ...payload, checkout, error: 'amount_mismatch' } })
            .eq('gateway_payment_id', payload.order_id);
          return { received: true, status: 'HINTS_AMOUNT_MISMATCH' };
        }

        // Mark completed first (only if still pending) so a webhook retry cannot credit twice.
        const { data: claimed } = await this.supabase
          .from('orders')
          .update({
            status: 'completed',
            hints_credited: hints,
            payhere_payment_id: payload.payment_id,
            md5sig: payload.md5sig,
            raw_payload: { ...payload, checkout },
          })
          .eq('gateway_payment_id', payload.order_id)
          .neq('status', 'completed')
          .select('id');
        if (!claimed || claimed.length === 0) {
          return { received: true, status: 'ALREADY_COMPLETED' };
        }
        const newAddon = await this.creditHintPack(userId, hints);
        this.logger.log(`[PayHereWebhook] 💡 Credited +${hints} hints to user ${userId} (bought hints now ${newAddon})`);
        return { received: true, status: 'HINTS_COMPLETED' };
      }

      if (statusCode === -2 || statusCode === -1 || statusCode === -3) {
        await this.supabase
          .from('orders')
          .update({ status: 'failed', payhere_payment_id: payload.payment_id, md5sig: payload.md5sig, raw_payload: payload })
          .eq('gateway_payment_id', payload.order_id);
      }
      return { received: true, status: 'HINTS_FAILED' };
    }

    if (isTopup) {
      this.logger.log(`[PayHereWebhook] ⚡ Processing Extra Talk Time Top-up payment: order=${payload.order_id}, tier=${planTierKey}`);
      if (statusCode === 2) {
        // Idempotency: Check if this top-up order was already completed and credited
        const { data: existingOrder } = await this.supabase
          .from('orders')
          .select('status')
          .eq('gateway_payment_id', payload.order_id)
          .maybeSingle();

        if (existingOrder && existingOrder.status === 'completed') {
          this.logger.log(`[PayHereWebhook] ⏩ Order ${payload.order_id} already completed. Skipping duplicate crediting.`);
          return { received: true, status: 'ALREADY_COMPLETED' };
        }

        const topupAllowance = planTierKey === '300-min' ? 300 : planTierKey === '120-min' ? 120 : 30;

        // Fetch current user balance and add-on balance
        const { data: userProfile } = await this.supabase
          .from('profiles')
          .select('minutes_balance, add_on_minutes_balance')
          .eq('id', userId)
          .maybeSingle();

        const currentBalance = userProfile?.minutes_balance ?? 0;
        const currentAddOn = userProfile?.add_on_minutes_balance ?? 0;
        const newBalance = currentBalance + topupAllowance;
        const newAddOn = currentAddOn + topupAllowance;

        const { error: profileErr } = await this.supabase
          .from('profiles')
          .update({
            minutes_balance: newBalance,
            add_on_minutes_balance: newAddOn,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId);

        if (profileErr) {
          this.logger.error(`[PayHereWebhook] ❌ Error crediting top-up minutes to profile: ${profileErr.message}`);
        } else {
          this.logger.log(`[PayHereWebhook] ⏱️ Credited +${topupAllowance}m to user ${userId} (new balance: ${newBalance}m, add-on total: ${newAddOn}m)`);
        }

        // Update Order
        await this.supabase
          .from('orders')
          .update({
            status: 'completed',
            payhere_payment_id: payload.payment_id,
            md5sig: payload.md5sig,
            raw_payload: payload,
          })
          .eq('gateway_payment_id', payload.order_id);

        return { received: true, status: 'TOPUP_COMPLETED' };
      } else {
        this.logger.warn(`[PayHereWebhook] Topup payment failed or cancelled with status=${statusCode}`);
        if (statusCode === -2 || statusCode === -1 || statusCode === -3) {
          await this.supabase
            .from('orders')
            .update({
              status: 'failed',
              payhere_payment_id: payload.payment_id,
              md5sig: payload.md5sig,
              raw_payload: payload,
            })
            .eq('gateway_payment_id', payload.order_id);
        }
        return { received: true, status: 'TOPUP_FAILED' };
      }
    }

    // Legacy PayHere-managed recurring subscriptions (created before saved-card billing).
    // Every paid plan is Premium now: unlimited minutes + monthly hints.
    const planTier = PREMIUM_TIER;
    const minutesAllowance = 0;

    this.logger.log(`[PayHereWebhook] 📦 Legacy recurring subscription message -> tier=${planTier}`);

    // 2. Handle Success Events
    if (statusCode === 2) {
      if (messageType === 'AUTHORIZATION_SUCCESS' || !messageType) {
        const parsedNext = payload.item_rec_date_next
          ? new Date(payload.item_rec_date_next).getTime()
          : 0;
        const nextBillingDate =
          payload.item_rec_date_next && parsedNext > Date.now()
            ? payload.item_rec_date_next
            : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

        // Check for existing subscription for this user to prevent duplicate rows
        const { data: existingSub } = await this.supabase
          .from('subscriptions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        const tokenToSave = payload.customer_token || (existingSub ? existingSub.customer_token : null);

        let subId: string | undefined = undefined;
        if (existingSub) {
          subId = existingSub.id;
          const { error: subUpdateErr } = await this.supabase
            .from('subscriptions')
            .update({
              payhere_subscription_id: payload.subscription_id || existingSub.payhere_subscription_id,
              customer_token: tokenToSave,
              plan_tier: planTier,
              billing_cycle: payload.item_recurrence || '1 Month',
              amount_lkr: parseFloat(payload.payhere_amount),
              status: 'ACTIVE',
              next_billing_date: nextBillingDate,
              installments_paid: 1,
              card_holder_name: payload.card_holder_name || existingSub.card_holder_name,
              card_masked: payload.card_no || existingSub.card_masked,
              card_expiry: payload.card_expiry || existingSub.card_expiry,
              payment_method: payload.method || existingSub.payment_method,
              last_payment_id: payload.payment_id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', subId);

          if (subUpdateErr) {
            this.logger.error(`[PayHereWebhook] ❌ Error updating subscription record: ${subUpdateErr.message}`);
          } else {
            this.logger.log(`[PayHereWebhook] 💾 Updated subscription row in public.subscriptions: id=${subId}, status=ACTIVE`);
          }
        } else {
          const { data: newSub, error: subInsertErr } = await this.supabase
            .from('subscriptions')
            .insert({
              user_id: userId,
              payhere_subscription_id: payload.subscription_id,
              customer_token: tokenToSave,
              plan_tier: planTier,
              billing_cycle: payload.item_recurrence || '1 Month',
              amount_lkr: parseFloat(payload.payhere_amount),
              status: 'ACTIVE',
              next_billing_date: nextBillingDate,
              installments_paid: 1,
              card_holder_name: payload.card_holder_name,
              card_masked: payload.card_no,
              card_expiry: payload.card_expiry,
              payment_method: payload.method,
              last_payment_id: payload.payment_id,
            })
            .select()
            .single();

          if (subInsertErr) {
            this.logger.error(`[PayHereWebhook] ❌ Error inserting subscription record: ${subInsertErr.message}`);
          } else {
            subId = newSub?.id;
            this.logger.log(`[PayHereWebhook] 💾 Created subscription row in public.subscriptions: id=${subId}, status=ACTIVE`);
          }
        }

        await this.applyPremiumPeriod(userId, nextBillingDate, { resetHints: true });
        this.logger.log(`[PayHereWebhook] 👤 User ${userId} is Premium until ${nextBillingDate}`);

        // Automatically cancel any active mobile carrier billing (IdeaMart / mSpace)
        await this.autoUnsubscribeTelcoIfActive(userId, planTier);

        // Update Order
        const { error: orderErr } = await this.supabase
          .from('orders')
          .update({
            status: 'completed',
            subscription_id: subId,
            payhere_payment_id: payload.payment_id,
            payhere_subscription_id: payload.subscription_id,
            md5sig: payload.md5sig,
            raw_payload: payload,
          })
          .eq('gateway_payment_id', payload.order_id);

        if (orderErr) {
          this.logger.warn(`[PayHereWebhook] Note on orders update: ${orderErr.message}`);
        } else {
          this.logger.log(`[PayHereWebhook] 📝 Updated order ${payload.order_id} to completed`);
        }

        this.logger.log(`[PayHereWebhook] 🎉 Initial subscription lifecycle completed successfully for user ${userId}!`);
        this.logger.log(`================================================================`);
      } else if (messageType === 'RECURRING_INSTALLMENT_SUCCESS') {
        this.logger.log(`[PayHereWebhook] 🔄 Processing RECURRING INSTALLMENT RENEWAL for subscription ${payload.subscription_id}...`);
        const { data: sub, error: subFetchErr } = await this.supabase
          .from('subscriptions')
          .select('*')
          .eq('payhere_subscription_id', payload.subscription_id)
          .maybeSingle();

        if (subFetchErr) {
          this.logger.warn(`[PayHereWebhook] Subscription query error: ${subFetchErr.message}`);
        }

        const newInstallments = (sub?.installments_paid || 0) + 1;
        const parsedNextRenewal = payload.item_rec_date_next
          ? new Date(payload.item_rec_date_next).getTime()
          : 0;
        const nextBillingDate =
          payload.item_rec_date_next && parsedNextRenewal > Date.now()
            ? payload.item_rec_date_next
            : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

        if (sub) {
          const { error: subUpdateErr } = await this.supabase
            .from('subscriptions')
            .update({
              status: 'ACTIVE',
              installments_paid: newInstallments,
              next_billing_date: nextBillingDate,
              last_payment_id: payload.payment_id,
              updated_at: new Date().toISOString(),
            })
            .eq('id', sub.id);

          if (subUpdateErr) {
            this.logger.error(`[PayHereWebhook] ❌ Error updating subscription: ${subUpdateErr.message}`);
          } else {
            this.logger.log(`[PayHereWebhook] 💾 Updated subscription: installments_paid=${newInstallments}, next_billing=${nextBillingDate}`);
          }
        }

        await this.applyPremiumPeriod(userId, nextBillingDate, { resetHints: true });
        this.logger.log(`[PayHereWebhook] ⏱️ Renewed Premium (hints refreshed) for user ${userId}`);

        // Record renewal order
        const { error: renewalOrderErr } = await this.supabase.from('orders').insert({
          user_id: userId,
          subscription_id: sub?.id,
          order_type: 'subscription_renewal',
          plan_tier: planTier,
          amount_lkr: parseFloat(payload.payhere_amount),
          minutes_credited: minutesAllowance,
          payment_gateway: 'payhere',
          payhere_payment_id: payload.payment_id,
          payhere_subscription_id: payload.subscription_id,
          md5sig: payload.md5sig,
          raw_payload: payload,
          status: 'completed',
        });

        if (renewalOrderErr) {
          this.logger.warn(`[PayHereWebhook] Note on renewal order insertion: ${renewalOrderErr.message}`);
        } else {
          this.logger.log(`[PayHereWebhook] 📝 Created renewal order entry in orders table`);
        }

        this.logger.log(`[PayHereWebhook] 🎉 Recurring installment renewal completed successfully for user ${userId}!`);
        this.logger.log(`================================================================`);
      }
    } else if (statusCode === -2) {
      if (messageType === 'RECURRING_STOPPED') {
        this.logger.warn(`[PayHereWebhook] 🛑 Subscription TERMINATED / STOPPED by PayHere: subscription_id=${payload.subscription_id}, user=${userId}`);
        await this.supabase
          .from('subscriptions')
          .update({
            status: 'CANCELLED',
            cancelled_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('payhere_subscription_id', payload.subscription_id);

        await this.supabase
          .from('profiles')
          .update({ plan_status: 'canceled', updated_at: new Date().toISOString() })
          .eq('id', userId);

        this.logger.log(`[PayHereWebhook] 💾 Marked subscription CANCELLED in DB for user ${userId}`);
      } else {
        this.logger.warn(`[PayHereWebhook] ⚠️ Installment payment FAILED: subscription_id=${payload.subscription_id}, user=${userId}. PayHere will retry daily up to 7 days.`);
        await this.supabase
          .from('subscriptions')
          .update({ status: 'PAST_DUE', updated_at: new Date().toISOString() })
          .eq('payhere_subscription_id', payload.subscription_id);

        await this.supabase
          .from('profiles')
          .update({ plan_status: 'past_due', updated_at: new Date().toISOString() })
          .eq('id', userId);
        this.notifyPaymentFailed(userId, `${payload.subscription_id}:${colomboDate(new Date()).slice(0, 7)}`, Number(payload.payhere_amount) || undefined);

        this.logger.log(`[PayHereWebhook] 💾 Marked subscription PAST_DUE in DB for user ${userId}`);
      }
      this.logger.log(`================================================================`);
    } else if (statusCode === -1) {
      this.logger.warn(`[PayHereWebhook] ❌ Transaction CANCELED by user or gateway for order ${payload.order_id}`);
      this.logger.log(`================================================================`);
    } else if (statusCode === 0) {
      this.logger.log(`[PayHereWebhook] ⏳ Payment status is PENDING for order ${payload.order_id}`);
      this.logger.log(`================================================================`);
    } else if (statusCode === -3) {
      this.logger.warn(`[PayHereWebhook] 🚨 Payment CHARGEDBACK for order ${payload.order_id}`);
      this.logger.log(`================================================================`);
    }

    return { received: true, status: 'processed' };
  }

  /**
   * Retrieves OAuth2 Access Token for Subscription Manager API.
   */
  private async getOAuthAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.token;
    }

    if (!this.appId || !this.appSecret) {
      this.logger.warn('PAYHERE_APP_ID or PAYHERE_APP_SECRET is not configured.');
      throw new BadRequestException('PayHere Subscription Manager API credentials missing.');
    }

    const authCode = Buffer.from(`${this.appId}:${this.appSecret}`).toString('base64');
    const tokenUrl = `${this.getBaseUrl()}/merchant/v1/oauth/token`;

    try {
      let data = await this.requestOAuthToken(tokenUrl, authCode);
      // PayHere's OAuth server returns the SAME token on every request until it expires, with only
      // the remaining seconds in expires_in. Asked in a token's last seconds, we got one that expired
      // mid-request (HTTP 401 invalid_token "Access token expired"). Wait it out and take a fresh one.
      if (data.expires_in < PAYHERE_MIN_TOKEN_LIFETIME_S) {
        this.logger.log(`[PayHereOAuth] Token has only ${data.expires_in}s left; waiting for a fresh one`);
        await new Promise((r) => setTimeout(r, (Math.max(0, data.expires_in) + 1) * 1000));
        data = await this.requestOAuthToken(tokenUrl, authCode);
      }
      // Expire 30s before official expiration
      const expiresAt = Date.now() + (data.expires_in - 30) * 1000;
      this.cachedToken = { token: data.access_token, expiresAt };
      return data.access_token;
    } catch (err: any) {
      this.logger.error(`Failed to retrieve PayHere OAuth token: ${err.message}`);
      throw new InternalServerErrorException('PayHere authentication error');
    }
  }

  /** Drop the cached token (after PayHere rejects it) so the next call fetches a new one. */
  private invalidateOAuthToken(): void {
    this.cachedToken = null;
  }

  private async requestOAuthToken(tokenUrl: string, authCode: string): Promise<PayHereOAuthTokenResponse> {
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authCode}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    if (!response.ok) {
      const errorText = await response.text();
      if (response.status === 403 && /cloudflare/i.test(errorText)) {
        // Not a credentials problem: PayHere's Cloudflare firewall refused this server's IP
        // (seen for the server's IPv6 address). Log it plainly instead of the whole HTML page.
        const ray = /Ray ID:\s*<strong[^>]*>([^<]+)</i.exec(errorText)?.[1];
        throw new Error(
          `Blocked by PayHere's Cloudflare firewall (HTTP 403${ray ? `, Ray ID ${ray}` : ''}). ` +
            `This server's IP is not allowed; check outbound IPv4/IPv6 (OUTBOUND_DNS_ORDER) or ask PayHere to allow-list it.`,
        );
      }
      throw new Error(`OAuth error HTTP ${response.status}: ${errorText.slice(0, 300)}`);
    }

    return (await response.json()) as PayHereOAuthTokenResponse;
  }

  /**
   * Fetches all subscriptions from PayHere Subscription Manager API.
   */
  async getAllPayHereSubscriptions(): Promise<PayHereSubscriptionItem[]> {
    const token = await this.getOAuthAccessToken();
    const url = `${this.getBaseUrl()}/merchant/v1/subscription`;

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });

    if (!res.ok) {
      throw new InternalServerErrorException(`PayHere API error: ${res.statusText}`);
    }

    const result = await res.json();
    return result.data || [];
  }

  /**
   * Fetches payment history for a specific subscription directly from database orders (with fallback to PayHere API).
   * Also supports Telco daily carrier billing history when subscriptionId starts with "telco-".
   */
  async getSubscriptionPayments(
    subscriptionId: string
  ): Promise<any[]> {
    // Handle Telco daily subscription payment history
    if (subscriptionId.startsWith('telco-')) {
      const telcoUserId = subscriptionId.replace(/^telco-/, '');
      const adminData = await this.getAdminSubscriptions();
      const telcoSub = (adminData.telcoSubscriptions || []).find(
        (t: any) => t.user_id === telcoUserId || t.id === subscriptionId,
      );
      if (!telcoSub) return [];

      const historyItems: any[] = [];
      const startMs = new Date(telcoSub.subscribed_at).getTime();
      const endMs = telcoSub.ended_at ? new Date(telcoSub.ended_at).getTime() : Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      const totalDays = Math.max(1, Math.min(60, telcoSub.active_days || 1));
      const rateHistory: Array<{ rateLkr: number; effectiveFrom: string }> =
        adminData.stats?.telcoRateHistory || [{ rateLkr: telcoSub.daily_rate_lkr || 12, effectiveFrom: '2026-01-01T00:00:00.000Z' }];

      const getRateAt = (ts: number) => {
        let rate = telcoSub.daily_rate_lkr || 12;
        for (const r of rateHistory) {
          const eff = new Date(r.effectiveFrom).getTime();
          if (!isNaN(eff) && ts >= eff && typeof r.rateLkr === 'number' && r.rateLkr > 0) {
            rate = r.rateLkr;
          }
        }
        return rate;
      };

      // If user upgraded or cancelled, add the plan change / termination event at the top
      if (telcoSub.status === 'UPGRADED' && telcoSub.ended_at) {
        historyItems.push({
          payment_id: `PLAN-CHANGE-${telcoUserId.slice(0, 6).toUpperCase()}`,
          order_id: `TELCO->${(telcoSub.upgraded_to_tier || 'PRO').toUpperCase()}`,
          order_type: 'plan_change',
          plan_tier: telcoSub.upgraded_to_tier || 'pro',
          amount: 0,
          currency: 'LKR',
          date: telcoSub.ended_at,
          status: 'PLAN_UPGRADED',
          payment_method: `${telcoSub.operator_name} → Switched to ${(telcoSub.upgraded_to_tier || 'PRO').toUpperCase()} Card Plan (Telco Billing Stopped)`,
        });
      } else if (telcoSub.status === 'CANCELLED' && telcoSub.ended_at) {
        historyItems.push({
          payment_id: `TELCO-STOP-${telcoUserId.slice(0, 6).toUpperCase()}`,
          order_id: `UNSUB-${telcoUserId.slice(0, 6).toUpperCase()}`,
          order_type: 'telco_unsubscribe',
          plan_tier: 'starter',
          amount: 0,
          currency: 'LKR',
          date: telcoSub.ended_at,
          status: 'UNSUBSCRIBED',
          payment_method: `${telcoSub.operator_name} Carrier Billing Stopped`,
        });
      }

      for (let d = totalDays - 1; d >= 0; d--) {
        const dayTs = Math.min(endMs, startMs + d * dayMs);
        const dayIso = new Date(dayTs).toISOString();
        const dayRate = getRateAt(dayTs);
        historyItems.push({
          payment_id: `TELCO-DAY-${d + 1}`,
          order_id: `${telcoSub.telco_provider?.toUpperCase() || 'TELCO'}-D${d + 1}`,
          order_type: 'telco_daily',
          plan_tier: 'starter',
          minutes_credited: 5,
          amount: dayRate,
          currency: 'LKR',
          date: dayIso,
          status: 'RECEIVED',
          payment_method: `${telcoSub.operator_name} Airtime`,
        });
      }

      return historyItems;
    }

    // 1. Try resolving subscription record from database
    const isSubUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(subscriptionId);
    let subQuery = this.supabase.from('subscriptions').select('*');
    if (isSubUuid) {
      subQuery = subQuery.or(`id.eq.${subscriptionId},payhere_subscription_id.eq.${subscriptionId},user_id.eq.${subscriptionId}`);
    } else {
      subQuery = subQuery.eq('payhere_subscription_id', subscriptionId);
    }
    const { data: sub } = await subQuery.maybeSingle();

    const targetUserId = sub?.user_id || subscriptionId;
    const targetSubId = sub?.id;

    // 2. Fetch all orders (subscription renewals, initial charges, and talk time top-ups)
    let orderQuery = this.supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });

    if (targetSubId && targetUserId) {
      orderQuery = orderQuery.or(`user_id.eq.${targetUserId},subscription_id.eq.${targetSubId},payhere_subscription_id.eq.${subscriptionId}`);
    } else if (targetUserId) {
      orderQuery = orderQuery.or(`user_id.eq.${targetUserId},payhere_subscription_id.eq.${subscriptionId}`);
    } else {
      orderQuery = orderQuery.eq('payhere_subscription_id', subscriptionId);
    }

    const { data: orders } = await orderQuery;

    if (orders && orders.length > 0) {
      return orders.map((o) => ({
        payment_id: o.payhere_payment_id || o.gateway_payment_id,
        order_id: o.gateway_payment_id,
        order_type: o.order_type,
        plan_tier: o.plan_tier,
        package_id: o.add_on_package_id,
        minutes_credited: o.minutes_credited,
        amount: o.amount_lkr,
        currency: 'LKR',
        date: o.created_at,
        status: o.status === 'completed' ? 'RECEIVED' : o.status === 'failed' ? 'FAILED' : 'PENDING',
        payment_method: o.raw_payload?.method || (o.payment_gateway === 'payhere_token' ? 'SAVED_CARD' : 'PAYHERE'),
        card_no: o.raw_payload?.card_no || sub?.card_masked || null,
        card_holder_name: o.raw_payload?.card_holder_name || sub?.card_holder_name || null,
      }));
    }

    // 3. Fallback: If no orders in database and payhere_subscription_id exists, query PayHere API
    if (sub?.payhere_subscription_id || !subscriptionId.includes('-')) {
      try {
        const token = await this.getOAuthAccessToken();
        const url = `${this.getBaseUrl()}/merchant/v1/subscription/${sub?.payhere_subscription_id || subscriptionId}/payments`;
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        if (res.ok) {
          const result = await res.json();
          return result.data || [];
        }
      } catch {}
    }

    return [];
  }

  /**
   * User Self-Service: Retry a past-due subscription charge on the saved card.
   * Pro/Premium users may optionally switch down to Basic when settling; Basic users cannot downgrade.
   */
  async retryMySubscription(
    userId: string,
    targetPlanTier?: string,
  ): Promise<{ success: boolean; msg: string }> {
    if (targetPlanTier === 'starter') {
      throw new BadRequestException('Downgrading to the free Starter plan is not available.');
    }

    const { data: sub, error } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !sub) {
      throw new BadRequestException('No subscription found for your account.');
    }

    const isSwitchingToBasic = targetPlanTier === 'basic';
    if (isSwitchingToBasic && sub.plan_tier === 'basic') {
      throw new BadRequestException('You are already on the Basic plan. Please pay now or change your card.');
    }

    return this.retrySubscription(sub.id, isSwitchingToBasic ? { targetPlanTier: 'basic' } : undefined);
  }

  /**
   * Retries a failed subscription charge via pre-approved card token (or fallback PayHere API).
   */
  async retrySubscription(
    subscriptionId: string,
    options?: { targetPlanTier?: 'basic' },
  ): Promise<{ success: boolean; msg: string }> {
    // 1. Look up subscription record from database
    const { data: sub, error } = await this.supabase
      .from('subscriptions')
      .select('*')
      .or(`id.eq.${subscriptionId},payhere_subscription_id.eq.${subscriptionId},user_id.eq.${subscriptionId}`)
      .maybeSingle();

    if (error || !sub) {
      throw new BadRequestException('Subscription not found');
    }

    // There is only one paid plan now; the old "switch to Basic" option is accepted and ignored.
    void options;

    // 2. If subscription has preapproved token, charge via PayHere Automated Charging API
    if (sub.customer_token && String(sub.customer_token).trim().length > 0) {
      const planTier = PREMIUM_TIER;
      const renewal = renewalChargeFor(sub, await this.catalog.getPremiumConfig());
      const amount = renewal.amountLkr;
      const cycleDays = PREMIUM_PERIOD_DAYS;
      const allowance = 0;
      const retryOrderId = `MAYA-RENEW-RETRY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

      this.logger.log(`[PayHereRetry] ⚡ Executing token charge retry for user ${sub.user_id}, plan=${planTier}, amount=${amount} LKR...`);

      const chargeResult = await this.executeTokenCharge({
        userId: sub.user_id,
        customerToken: sub.customer_token,
        amount,
        itemName: `Maya AI ${planTier.toUpperCase()} Plan Renewal Retry`,
        orderId: retryOrderId,
        custom1: sub.user_id,
        custom2: planTier,
      });

      if (chargeResult.success) {
        const nextBillingDateStr = addDaysIso(new Date(), cycleDays);

        await this.supabase
          .from('subscriptions')
          .update({
            status: 'ACTIVE',
            plan_tier: planTier,
            billing_cycle: '1 Month',
            amount_lkr: amount,
            intro_cycles_remaining: renewal.introCyclesRemainingAfter,
            next_billing_date: nextBillingDateStr,
            installments_paid: (sub.installments_paid || 1) + 1,
            last_payment_id: chargeResult.data?.data?.payment_id || retryOrderId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', sub.id);

        await this.updateSubscriptionRetryMeta(sub.id, {
          retry_count: 0,
          last_retry_at: new Date().toISOString(),
          next_retry_at: null,
          last_failure_reason: null,
        });

        await this.applyPremiumPeriod(sub.user_id, nextBillingDateStr, { resetHints: true });

        await this.supabase.from('orders').insert({
          user_id: sub.user_id,
          subscription_id: sub.id,
          order_type: 'subscription_renewal',
          plan_tier: planTier,
          amount_lkr: amount,
          minutes_credited: allowance,
          payment_gateway: 'payhere_token',
          gateway_payment_id: retryOrderId,
          status: 'completed',
          raw_payload: chargeResult.data,
        });

        return {
          success: true,
          msg: 'Saved card successfully charged! Your Premium plan is active again.',
        };
      } else {
        const friendlyReason = formatPaymentFailureReason(chargeResult.error, chargeResult.data);
        const now = new Date();
        const nextRetryCount = (sub.retry_count || 0) + 1;
        const nextRetryAt = computeNextRetryAt(nextRetryCount, now);

        await this.updateSubscriptionRetryMeta(sub.id, {
          retry_count: nextRetryCount,
          last_retry_at: now.toISOString(),
          next_retry_at: nextRetryAt,
          last_failure_reason: friendlyReason,
        });
        this.notifyPaymentFailed(sub.user_id, `${sub.id}:${sub.next_billing_date ?? ''}`, Number(sub.amount_lkr) || undefined);

        await this.supabase.from('orders').insert({
          user_id: sub.user_id,
          subscription_id: sub.id,
          order_type: 'subscription_renewal',
          plan_tier: planTier,
          amount_lkr: amount,
          minutes_credited: 0,
          payment_gateway: 'payhere_token',
          gateway_payment_id: retryOrderId,
          status: 'failed',
          raw_payload: {
            ...(chargeResult.data || {}),
            rawError: chargeResult.error,
            friendlyReason,
            retryAttempt: nextRetryCount,
          },
        });

        throw new BadRequestException(friendlyReason);
      }
    }

    // 3. Fallback: Legacy PayHere Subscription API
    if (sub.payhere_subscription_id) {
      const token = await this.getOAuthAccessToken();
      const url = `${this.getBaseUrl()}/merchant/v1/subscription/retry`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ subscription_id: sub.payhere_subscription_id }),
      });

      const result = await res.json();
      if (result.status !== 1) {
        throw new BadRequestException(result.msg || 'Subscription retry failed');
      }

      return { success: true, msg: result.msg || 'Payment charged successfully' };
    }

    throw new BadRequestException('No pre-approved card token or PayHere subscription ID found on file.');
  }

  /** A learner cancelling their own subscription. Ids that are not theirs are refused. */
  async cancelOwnSubscription(userId: string, subscriptionId?: string): Promise<{ success: boolean; msg: string }> {
    if (subscriptionId?.startsWith('telco-')) {
      if (subscriptionId !== `telco-${userId}`) throw new NotFoundException('Subscription not found.');
      return this.cancelSubscription(subscriptionId);
    }
    const { data, error } = await this.supabase
      .from('subscriptions')
      .select('id, payhere_subscription_id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new BadRequestException('Could not load your subscription. Please try again.');
    const own = (data || []) as Array<{ id: string; payhere_subscription_id: string | null }>;
    const sub = subscriptionId
      ? own.find((s) => s.id === subscriptionId || s.payhere_subscription_id === subscriptionId)
      : own[0];
    if (!sub) throw new NotFoundException('No active subscription found to cancel.');
    return this.cancelSubscription(sub.id, userId);
  }

  /**
   * Cancels a subscription in local database and PayHere API (if applicable).
   * Does not check who owns it: admin use, or through cancelOwnSubscription.
   */
  async cancelSubscription(
    subscriptionId: string,
    userId?: string
  ): Promise<{ success: boolean; msg: string }> {
    // Support cancelling a Telco carrier subscription from Admin Subscriptions
    if (subscriptionId.startsWith('telco-')) {
      const telcoUserId = subscriptionId.replace(/^telco-/, '');
      const { data: profile } = await this.supabase
        .from('profiles')
        .select('id, phone_number, telco_subscriber_id, telco_provider, created_at')
        .eq('id', telcoUserId)
        .maybeSingle();

      if (!profile) {
        throw new BadRequestException('Telco subscriber profile not found.');
      }

      let telcoConfig: any = {};
      try {
        const { data: settings } = await this.supabase
          .from('roadmap_levels')
          .select('canonical_content')
          .eq('id', 'sys_app_settings')
          .maybeSingle();
        if (settings?.canonical_content) {
          telcoConfig = JSON.parse(settings.canonical_content);
        }
      } catch {}

      if (this.telcoService && profile.telco_subscriber_id && profile.telco_provider) {
        try {
          await this.telcoService.unsubscribe(
            profile.telco_provider as any,
            profile.telco_subscriber_id,
            telcoConfig,
          );
        } catch (err: any) {
          this.logger.warn(`Admin telco unsubscribe gateway warning: ${err?.message}`);
        }
      }

      const nowIso = new Date().toISOString();
      await this.supabase
        .from('profiles')
        .update({
          plan_status: 'canceled',
          updated_at: nowIso,
        })
        .eq('id', telcoUserId);

      return { success: true, msg: 'Telco carrier subscription stopped and marked cancelled.' };
    }

    if (!/^[\w-]+$/.test(subscriptionId)) throw new BadRequestException('Invalid subscription id.');
    const { data: sub } = await this.supabase
      .from('subscriptions')
      .select('*')
      .or(`id.eq.${subscriptionId},payhere_subscription_id.eq.${subscriptionId},user_id.eq.${subscriptionId}`)
      .maybeSingle();

    if (sub?.payhere_subscription_id) {
      try {
        const token = await this.getOAuthAccessToken();
        const url = `${this.getBaseUrl()}/merchant/v1/subscription/cancel`;
        await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ subscription_id: sub.payhere_subscription_id }),
        });
      } catch (err: any) {
        this.logger.warn(`PayHere cancel API warning: ${err.message}`);
      }
    }

    if (sub?.id) {
      await this.supabase
        .from('subscriptions')
        .update({
          status: 'CANCELLED',
          cancelled_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', sub.id);
    }

    const resolvedUserId = userId || sub?.user_id;
    if (resolvedUserId) {
      await this.supabase
        .from('profiles')
        .update({
          plan_status: 'canceled',
          updated_at: new Date().toISOString(),
        })
        .eq('id', resolvedUserId);
      if (sub?.id && sub.status !== 'CANCELLED') this.notifyCancelled(resolvedUserId, sub.id, sub.next_billing_date ?? null);
    }

    return { success: true, msg: 'Subscription successfully cancelled' };
  }

  /**
   * Retrieves user's active subscription from local database.
   */
  async getUserActiveSubscription(userId: string) {
    const { data, error } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      this.logger.error(`Error querying user subscription: ${error.message}`);
    }

    if (!data) return null;

    const hasCustomerToken = Boolean(data.customer_token && String(data.customer_token).trim().length > 0);
    const isSubActive = data.status === 'ACTIVE' || data.status === 'PAST_DUE';
    const lastFailureReason =
      data.status === 'PAST_DUE' ? await this.getLatestFailureReason(userId, data) : null;

    return {
      ...data,
      has_saved_card: Boolean(data.card_masked),
      can_auto_charge: hasCustomerToken && isSubActive,
      customer_token: isSubActive ? data.customer_token || null : null,
      last_failure_reason: lastFailureReason,
    };
  }

  /**
   * Executes a direct programmatic charge against PayHere Charging API using a preapproved customer token.
   */
  async executeTokenCharge(params: {
    userId: string;
    customerToken: string;
    amount: number;
    itemName: string;
    orderId: string;
    custom1?: string;
    custom2?: string;
  }): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.appId || !this.appSecret) {
      return { success: false, error: 'PayHere Automated Charging credentials missing' };
    }

    try {
      const accessToken = await this.getOAuthAccessToken();
      const chargeUrl = `${this.getBaseUrl()}/merchant/v1/payment/charge`;
      this.logger.log(`[PayHereChargingApi] Charging order ${params.orderId}, amount=${params.amount} LKR...`);

      const res = await fetch(chargeUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'PAYMENT',
          order_id: params.orderId,
          items: params.itemName,
          currency: 'LKR',
          amount: params.amount,
          customer_token: params.customerToken,
          custom_1: params.custom1 || params.userId,
          custom_2: params.custom2 || '',
          notify_url: this.notifyUrl,
        }),
      });

      const data = await res.json();
      this.logger.log(`[PayHereChargingApi] Gateway response for ${params.orderId}: ${JSON.stringify(data)}`);

      if (data && data.status === 1) {
        return { success: true, data };
      } else {
        return { success: false, error: data?.msg || 'Charge rejected by payment gateway', data };
      }
    } catch (err: any) {
      this.logger.error(`[PayHereChargingApi] Connection error: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Automated Charging: Programmatically charges a customer's pre-approved saved card on demand.
   * Can be used for extra talk-time packages (+30 min, +120 min, +300 min) or plan upgrades without re-entering card.
   */
  async chargeSavedCard(
    userId: string,
    dto: ChargeSavedCardDto,
    auditMeta?: { clientIp?: string; userAgent?: string },
  ) {
    this.logger.log(`[PayHereAutoCharge] ⚡ Request to charge saved card for user ${userId}: ${JSON.stringify(dto)}`);

    // 1. Fetch user's active or recent subscription record
    const { data: sub, error: subErr } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (subErr) {
      this.logger.error(`[PayHereAutoCharge] Error looking up user subscription: ${subErr.message}`);
    }

    if (!sub || !sub.customer_token || !String(sub.customer_token).trim() || sub.status === 'CANCELLED') {
      throw new BadRequestException(
        'No active pre-approved card token found on file for 1-click charging. Please complete payment via standard PayHere checkout.'
      );
    }

    const cardMasked = sub.card_masked || '···· Card';
    const customerToken = String(sub.customer_token).trim();

    // 2. Resolve what is bought and its price (from the plan catalog)
    const requestedId = dto.packageId || dto.planTier;
    if (!requestedId) {
      throw new BadRequestException('Either packageId or planTier must be specified.');
    }
    const item = await this.resolveCheckoutItem(userId, requestedId);
    if (item.planId === 'card-update') {
      throw new BadRequestException('Invalid plan tier: card-update');
    }
    const isHintPack = item.isHintPack;

    if (!isHintPack) {
      // Never charge twice for a Premium period that is already paid.
      const { data: currentProfile } = await this.supabase
        .from('profiles')
        .select('plan_tier, plan_status')
        .eq('id', userId)
        .maybeSingle();
      const hasFutureBillingDate =
        sub.next_billing_date && new Date(sub.next_billing_date).getTime() > Date.now();
      if (
        sub.status === 'ACTIVE' &&
        hasFutureBillingDate &&
        currentProfile?.plan_status === 'active' &&
        currentProfile?.plan_tier &&
        currentProfile.plan_tier !== 'starter'
      ) {
        throw new BadRequestException(
          `You already have Premium. Your next payment is on ${sub.next_billing_date}.`,
        );
      }
    }

    const amount = item.amount;
    const itemName = item.name;
    const orderId = isHintPack
      ? `MAYA-HINTS-AUTO-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`
      : `MAYA-SUB-AUTO-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const authorizationAudit = {
      consentTimestamp: new Date().toISOString(),
      clientIp: auditMeta?.clientIp || 'unknown',
      userAgent: auditMeta?.userAgent || 'unknown',
      authorizedAmountLkr: amount,
      requestedItem: itemName,
      planTier: item.planId,
      billingCycle: isHintPack ? 'one_time' : '1 Month',
      introOffer: item.isIntro,
      cardMasked,
      merchant: 'IDEACIPHER PVT LTD',
    };

    // 3. Trigger PayHere Automated Charging API via centralized executor
    const chargeResult = await this.executeTokenCharge({
      userId,
      customerToken,
      amount,
      itemName,
      orderId,
      custom1: userId,
      custom2: item.planId,
    });

    if (!chargeResult.success) {
      const errorMsg = chargeResult.error || 'Card charge declined by payment gateway';
      this.logger.error(`[PayHereAutoCharge] Charge failed for order ${orderId}: ${errorMsg}`);

      await this.supabase.from('orders').insert({
        user_id: userId,
        order_type: isHintPack ? 'hint_topup' : 'subscription_upgrade',
        plan_tier: isHintPack ? 'hints' : PREMIUM_TIER,
        amount_lkr: amount,
        minutes_credited: 0,
        hint_package_id: isHintPack ? item.planId : null,
        hints_credited: 0,
        payment_gateway: 'payhere_token',
        gateway_payment_id: orderId,
        status: 'failed',
        raw_payload: {
          gatewayResponse: chargeResult.data,
          authorizationAudit,
        },
      });

      throw new BadRequestException(`Payment failed: ${errorMsg}`);
    }

    // 4. Update Database: credit hints or activate Premium
    let newHintBalance: number | null = null;
    if (isHintPack) {
      newHintBalance = await this.creditHintPack(userId, item.hints);
      this.logger.log(`[PayHereAutoCharge] 💡 Credited +${item.hints} hints to user ${userId}.`);
    } else {
      const nextBillingDate = addDaysIso(new Date(), PREMIUM_PERIOD_DAYS);
      await this.supabase
        .from('subscriptions')
        .update({
          plan_tier: PREMIUM_TIER,
          billing_cycle: '1 Month',
          amount_lkr: amount,
          intro_cycles_remaining: item.introCyclesRemaining,
          status: 'ACTIVE',
          next_billing_date: nextBillingDate,
          installments_paid: 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sub.id);
      await this.applyPremiumPeriod(userId, nextBillingDate, { resetHints: true, markIntroUsed: item.isIntro });

      // Automatically cancel any active mobile carrier billing (IdeaMart / mSpace)
      await this.autoUnsubscribeTelcoIfActive(userId, PREMIUM_TIER);
      this.logger.log(`[PayHereAutoCharge] 👑 User ${userId} is now Premium (LKR ${amount}, intro=${item.isIntro}).`);
    }

    // 5. Record order entry with complete dispute-proof customer authorization audit payload
    const transaction = this.buildAnalyticsTransaction({
      gateway_payment_id: orderId,
      plan_tier: item.planId,
      order_type: isHintPack ? 'hint_topup' : 'subscription_upgrade',
      amount_lkr: amount,
      minutes_credited: 0,
    });

    const { error: orderErr } = await this.supabase.from('orders').insert({
      user_id: userId,
      subscription_id: sub.id,
      order_type: isHintPack ? 'hint_topup' : 'subscription_upgrade',
      plan_tier: isHintPack ? 'hints' : PREMIUM_TIER,
      amount_lkr: amount,
      minutes_credited: 0,
      hint_package_id: isHintPack ? item.planId : null,
      hints_credited: isHintPack ? item.hints : 0,
      payment_gateway: 'payhere_token',
      gateway_payment_id: orderId,
      payhere_payment_id: chargeResult.data?.data?.payment_id || orderId,
      status: 'completed',
      raw_payload: {
        gatewayResponse: chargeResult.data,
        authorizationAudit,
        analytics_purchase_emitted: true,
        analytics_emitted_at: new Date().toISOString(),
      },
    });
    if (orderErr) {
      this.logger.error(`[PayHereAutoCharge] Charged but could not record order ${orderId}: ${orderErr.message}`);
    }

    return {
      success: true,
      verified: true,
      firstVerifiedForAnalytics: true,
      transaction,
      message: isHintPack
        ? `Successfully charged Rs. ${amount.toLocaleString()} to your card (${cardMasked}). +${item.hints} hints added!`
        : `Welcome to Premium! Rs. ${amount.toLocaleString()} charged to your card (${cardMasked}).`,
      orderId,
      hintsAdded: isHintPack ? item.hints : 0,
      addonHintsBalance: newHintBalance,
      planTier: isHintPack ? sub.plan_tier : PREMIUM_TIER,
      cardMasked,
    };
  }

  /**
   * Detects Sri Lankan mobile carrier name from phone number and telco provider.
   */
  private getTelcoOperatorLabel(phone: string, provider?: string | null): string {
    const digits = (phone || '').replace(/\D/g, '');
    const prefix = digits.startsWith('94') ? digits.slice(2, 4) : digits.startsWith('0') ? digits.slice(1, 3) : digits.slice(0, 2);
    if (prefix === '70' || prefix === '71' || provider === 'mspace') {
      return 'Mobitel (mSpace)';
    }
    if (prefix === '78' || prefix === '72') {
      return 'Hutch (IdeaMart)';
    }
    if (prefix === '75') {
      return 'Airtel (IdeaMart)';
    }
    return 'Dialog (IdeaMart)';
  }

  /**
   * Calculates exact billed days and total LKR revenue for a Telco subscription between
   * `subscribedAt` and `endedAt || now`, respecting historical daily rate changes in `rateHistory`.
   */
  private calculateTelcoRevenue(
    subscribedAtIso: string,
    endedAtIso: string | null,
    defaultDailyRateLkr: number,
    rateHistory: Array<{ rateLkr: number; effectiveFrom: string }>,
  ): { activeDays: number; totalRevenueLkr: number; currentAppliedRateLkr: number } {
    const dayMs = 24 * 60 * 60 * 1000;
    const startMs = new Date(subscribedAtIso || Date.now()).getTime();
    const rawEndMs = endedAtIso ? new Date(endedAtIso).getTime() : Date.now();
    const endMs = Math.max(startMs, rawEndMs);

    const activeDays = Math.max(1, Math.floor((endMs - startMs) / dayMs) + 1);
    const sortedRates = Array.isArray(rateHistory) && rateHistory.length > 0
      ? [...rateHistory]
          .filter((r) => typeof r.rateLkr === 'number' && r.rateLkr > 0)
          .sort((a, b) => new Date(a.effectiveFrom).getTime() - new Date(b.effectiveFrom).getTime())
      : [{ rateLkr: defaultDailyRateLkr, effectiveFrom: '2026-01-01T00:00:00.000Z' }];

    const getRateForTimestamp = (ts: number): number => {
      let activeRate = sortedRates[0]?.rateLkr || defaultDailyRateLkr;
      for (const entry of sortedRates) {
        const effMs = new Date(entry.effectiveFrom).getTime();
        if (!isNaN(effMs) && ts >= effMs) {
          activeRate = entry.rateLkr;
        }
      }
      return activeRate;
    };

    let totalRevenueLkr = 0;
    // Cap day-by-day iteration at 730 days (2 years) for fast O(1) execution
    const cappedDays = Math.min(activeDays, 730);
    for (let d = 0; d < cappedDays; d++) {
      const dayTs = startMs + d * dayMs;
      totalRevenueLkr += getRateForTimestamp(dayTs);
    }
    if (activeDays > cappedDays) {
      totalRevenueLkr += (activeDays - cappedDays) * getRateForTimestamp(endMs);
    }

    return {
      activeDays,
      totalRevenueLkr: Number(totalRevenueLkr.toFixed(2)),
      currentAppliedRateLkr: getRateForTimestamp(endMs),
    };
  }

  /**
   * Admin: Updates the daily Telco subscription rate (e.g. LKR 12/day) in sys_app_settings
   * and appends to telcoRateHistory so historical revenue is preserved while future days use the new rate.
   */
  async updateTelcoDailyPrice(dailyPriceLkr: number): Promise<{
    success: boolean;
    telcoDailyPriceLkr: number;
    telcoRateHistory: Array<{ rateLkr: number; effectiveFrom: string }>;
    message: string;
  }> {
    const cleanRate = Number(dailyPriceLkr);
    if (!Number.isFinite(cleanRate) || cleanRate <= 0 || cleanRate > 5000) {
      throw new BadRequestException('Please provide a valid daily price in LKR (e.g. 12).');
    }

    let currentConfig: Record<string, any> = {};
    try {
      const { data } = await this.supabase
        .from('roadmap_levels')
        .select('canonical_content')
        .eq('id', 'sys_app_settings')
        .maybeSingle();
      if (data?.canonical_content) {
        currentConfig = JSON.parse(data.canonical_content);
      }
    } catch {}

    const prevRate = Number(currentConfig.telcoDailyPriceLkr) || 12;
    const rateHistory: Array<{ rateLkr: number; effectiveFrom: string }> = Array.isArray(currentConfig.telcoRateHistory)
      ? [...currentConfig.telcoRateHistory]
      : [{ rateLkr: prevRate, effectiveFrom: '2026-01-01T00:00:00.000Z' }];

    if (cleanRate !== prevRate) {
      rateHistory.push({
        rateLkr: cleanRate,
        effectiveFrom: new Date().toISOString(),
      });
    }

    const updatedConfig = {
      ...currentConfig,
      telcoDailyPriceLkr: cleanRate,
      telcoRateHistory: rateHistory,
      ideamartPricingNotice: `Dialog / Mobitel / Hutch: LKR ${cleanRate} + tax /day. Airtime billing.`,
      ideamartTermsDisclaimer: `By subscribing, LKR ${cleanRate} + taxes per day will be deducted from your Dialog, Mobitel, or Hutch mobile balance.`,
    };

    const { error } = await this.supabase.from('roadmap_levels').upsert({
      id: 'sys_app_settings',
      level_number: 9999,
      title: 'APP_SYSTEM_SETTINGS',
      is_published: false,
      canonical_content: JSON.stringify(updatedConfig),
      updated_at: new Date().toISOString(),
    });

    if (error) {
      throw new InternalServerErrorException(`Failed to save Telco daily rate: ${error.message}`);
    }

    this.logger.log(`[TelcoPricing] Updated Telco daily subscription rate to LKR ${cleanRate}/day.`);
    return {
      success: true,
      telcoDailyPriceLkr: cleanRate,
      telcoRateHistory: rateHistory,
      message: `Telco daily subscription rate updated to LKR ${cleanRate}/day. Past days retain their historical rate and active subscribers now accrue LKR ${cleanRate}/day.`,
    };
  }

  /**
   * Admin: Queries all subscribers from database with profile metadata and calculates overview metrics,
   * including recurring renewal metrics, talk-time top-up telemetry, and Telco carrier-billed subscribers & revenue.
   */
  /**
   * Admin subscriptions dataset (stats + all four lists), built at most once per 60 s and
   * shared by every page request, instead of 5 whole-table queries per click.
   * Cleared after any admin subscription action.
   */
  private adminSubsCache: { at: number; promise: Promise<any> } | null = null;
  private static readonly ADMIN_SUBS_TTL_MS = 60_000;

  invalidateAdminSubscriptionsCache() {
    this.adminSubsCache = null;
  }

  private getAdminSubscriptionsDataset(): Promise<any> {
    const now = Date.now();
    if (this.adminSubsCache && now - this.adminSubsCache.at < PayHereService.ADMIN_SUBS_TTL_MS) {
      return this.adminSubsCache.promise;
    }
    const promise = this.getAdminSubscriptions();
    this.adminSubsCache = { at: now, promise };
    promise.catch(() => {
      if (this.adminSubsCache?.promise === promise) this.adminSubsCache = null;
    });
    return promise;
  }

  /**
   * Admin subscriptions, paged on the server: returns stats, tab counts and ONE list
   * (subscriptions | telco | renewals | topups) filtered and sliced to the requested page.
   */
  async getAdminSubscriptionsPage(opts: {
    list: string;
    req: PageRequest;
    search?: string;
    status?: string;
    tier?: string;
  }) {
    const ds = await this.getAdminSubscriptionsDataset();
    const q = String(opts.search || '').toLowerCase().trim();
    const has = (...vals: any[]) => !q || vals.some((v) => String(v || '').toLowerCase().includes(q));
    const status = opts.status && opts.status !== 'ALL' ? opts.status : null;
    const tier = opts.tier && opts.tier !== 'ALL' ? opts.tier : null;
    const orders: any[] = ds.orders || [];

    let list: 'subscriptions' | 'telco' | 'renewals' | 'topups' = 'subscriptions';
    let items: any[];
    if (opts.list === 'telco') {
      list = 'telco';
      items = (ds.telcoSubscriptions || []).filter(
        (t: any) =>
          (!status || t.status === status) &&
          has(t.profile?.display_name, t.profile?.phone_number, t.operator_name, t.subscriber_id_masked),
      );
    } else if (opts.list === 'renewals') {
      list = 'renewals';
      items = orders.filter(
        (o) =>
          o.order_type === 'subscription_renewal' &&
          has(o.profile?.display_name, o.profile?.phone_number, o.gateway_payment_id),
      );
    } else if (opts.list === 'topups') {
      list = 'topups';
      // Old extra-minute packs and the hint packs that replaced them
      items = orders.filter(
        (o) =>
          (o.order_type === 'add_on_topup' || o.order_type === 'hint_topup') &&
          has(o.profile?.display_name, o.profile?.phone_number, o.add_on_package_id || o.hint_package_id),
      );
    } else {
      items = (ds.subscriptions || []).filter(
        (s: any) =>
          (!status || s.status === status) &&
          (!tier || s.plan_tier === tier) &&
          has(s.profile?.display_name, s.profile?.phone_number, s.card_masked),
      );
    }
    const paged = paginateArray(items, opts.req);
    return {
      stats: ds.stats,
      counts: ds.counts,
      list,
      items: paged.items,
      pagination: paged.pagination,
    };
  }

  /**
   * PostgREST caps every response at 1000 rows (max-rows), so an unpaged select silently
   * drops the rest. Reads a query 1000 rows at a time until it is exhausted. The query must
   * have a stable order (end it with a unique column such as id).
   */
  private async fetchAllRows(build: () => any): Promise<{ data: any[]; error: any }> {
    const PAGE = 1000;
    const rows: any[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await build().range(from, from + PAGE - 1);
      if (error) return { data: rows, error };
      rows.push(...(data || []));
      if (!data || data.length < PAGE) return { data: rows, error: null };
    }
  }

  async getAdminSubscriptions(includeParam?: string) {
    const include = includeParam
      ? new Set(
          includeParam
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter((s) => s === 'subscriptions' || s === 'telco' || s === 'orders'),
        )
      : null;
    const [
      { data: subs, error: subErr },
      { data: orders },
      { data: profiles },
      { data: telcoVerifs },
      { data: appSettingsRow },
    ] = await Promise.all([
      this.fetchAllRows(() =>
        this.supabase
          .from('subscriptions')
          .select(`
          *,
          profile:profiles(id, display_name, phone_number, minutes_balance, level)
        `)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      this.fetchAllRows(() =>
        this.supabase
          .from('orders')
          .select(`
          *,
          profile:profiles(id, display_name, phone_number, level)
        `)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      // Only the columns used to build the telco subscriber list (select('*') also pulled
      // the large onboarding_flow JSON for every user on each admin page load)
      this.fetchAllRows(() =>
        this.supabase
          .from('profiles')
          .select('id, created_at, updated_at, display_name, phone_number, level, plan_tier, plan_status, billing_cycle, minutes_balance, monthly_minutes_allowance, minutes_reset_at, telco_subscriber_id, telco_provider')
          .order('created_at', { ascending: false })
          .order('id', { ascending: true }),
      ),
      this.fetchAllRows(() =>
        this.supabase
          .from('phone_verifications')
          .select('phone_number, otp_hash, is_verified, created_at, verified_at')
          .eq('is_verified', true)
          .like('otp_hash', 'TELCO:%')
          .order('created_at', { ascending: true })
          .order('id', { ascending: true }),
      ),
      this.supabase
        .from('roadmap_levels')
        .select('canonical_content')
        .eq('id', 'sys_app_settings')
        .maybeSingle(),
    ]);

    if (subErr) {
      this.logger.error(`Admin subscriptions query failed: ${subErr.message}`);
      throw new InternalServerErrorException('Database query failed');
    }

    let appConfig: Record<string, any> = {};
    if (appSettingsRow?.canonical_content) {
      try {
        appConfig = JSON.parse(appSettingsRow.canonical_content);
      } catch {}
    }

    // Resolve configured Telco daily price (default LKR 12/day)
    let telcoDailyPriceLkr = Number(appConfig.telcoDailyPriceLkr);
    if (!Number.isFinite(telcoDailyPriceLkr) || telcoDailyPriceLkr <= 0) {
      const noticeMatch = String(appConfig.ideamartPricingNotice || '').match(/LKR\s*(\d+(?:\.\d+)?)/i);
      const parsedNoticeRate = noticeMatch ? Number(noticeMatch[1]) : 0;
      telcoDailyPriceLkr = parsedNoticeRate > 0 && parsedNoticeRate !== 5 ? parsedNoticeRate : 12;
    }

    const telcoRateHistory: Array<{ rateLkr: number; effectiveFrom: string }> =
      Array.isArray(appConfig.telcoRateHistory) && appConfig.telcoRateHistory.length > 0
        ? appConfig.telcoRateHistory
        : [{ rateLkr: telcoDailyPriceLkr, effectiveFrom: '2026-01-01T00:00:00.000Z' }];

    const testPhoneDigitsSet = new Set<string>(
      (Array.isArray(appConfig.testAccounts) ? appConfig.testAccounts : [])
        .map((t: any) => String(t?.phoneNumber || '').replace(/\D/g, ''))
        .filter(Boolean),
    );

    const items = subs || [];
    const allOrders = orders || [];
    const allProfiles = profiles || [];

    // Index card subscriptions by user_id
    const cardSubByUser = new Map<string, any>();
    for (const s of items) {
      if (!cardSubByUser.has(s.user_id) || s.status === 'ACTIVE') {
        cardSubByUser.set(s.user_id, s);
      }
    }

    // Index verified TELCO OTP records by normalized digits
    const telcoVerifByDigits = new Map<string, { provider: 'ideamart' | 'mspace'; verifiedAt: string; referenceNo: string }>();
    for (const v of telcoVerifs || []) {
      const digits = String(v.phone_number || '').replace(/\D/g, '');
      if (!digits) continue;
      const parts = String(v.otp_hash || '').split(':');
      const prov = (parts[1] === 'mspace' ? 'mspace' : 'ideamart') as 'ideamart' | 'mspace';
      const refNo = parts.slice(2).join(':');
      if (!telcoVerifByDigits.has(digits)) {
        telcoVerifByDigits.set(digits, {
          provider: prov,
          verifiedAt: v.verified_at || v.created_at,
          referenceNo: refNo,
        });
      }
    }

    const isTelcoGatewayActive = appConfig.smsGateway === 'ideamart' || appConfig.smsGateway === 'mspace';
    const tomorrowDateStr = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    // Build Telco Subscriptions list with accurate plan-change & cancellation lifecycle handling
    const telcoSubscriptions: any[] = [];
    for (const prof of allProfiles) {
      const digits = String(prof.phone_number || '').replace(/\D/g, '');
      if (testPhoneDigitsSet.has(digits) || (prof.monthly_minutes_allowance || 0) >= 9000) {
        continue; // Skip admin test accounts
      }

      const verif = digits ? telcoVerifByDigits.get(digits) : undefined;
      const hasExplicitTelco = Boolean(
        prof.telco_subscriber_id ||
          prof.telco_provider ||
          verif,
      );
      const isImplicitTelcoDailyStarter =
        isTelcoGatewayActive &&
        (prof.billing_cycle === 'daily' || prof.plan_tier === 'starter') &&
        !cardSubByUser.has(prof.id);

      if (!hasExplicitTelco && !isImplicitTelcoDailyStarter) {
        continue;
      }

      const prefix = digits.startsWith('94') ? digits.slice(2, 4) : digits.slice(0, 2);
      const detectedProvider: 'ideamart' | 'mspace' =
        prof.telco_provider ||
        verif?.provider ||
        (prefix === '70' || prefix === '71' ? 'mspace' : 'ideamart');

      const operatorName = this.getTelcoOperatorLabel(prof.phone_number, detectedProvider);
      const rawSubId = prof.telco_subscriber_id || verif?.referenceNo || `tel:${digits}`;
      const maskedSubId =
        rawSubId && rawSubId.length > 10 && !rawSubId.startsWith('tel:')
          ? `${rawSubId.slice(0, 6)}···${rawSubId.slice(-4)}`
          : prof.phone_number || 'Mobile Carrier';

      const subscribedAt =
        verif?.verifiedAt ||
        prof.created_at ||
        new Date().toISOString();

      const userCardSub = cardSubByUser.get(prof.id);
      const hasActiveCardSub = Boolean(
        userCardSub && (userCardSub.status === 'ACTIVE' || userCardSub.status === 'PAST_DUE'),
      );
      // A 3-day Pro Pass sets plan_tier='pro' with plan_status='trialing'. That is a trial on
      // top of the daily telco plan (telco billing continues), NOT an upgrade to a paid card plan.
      const isProTrial =
        !hasActiveCardSub && prof.plan_status === 'trialing' && Boolean(prof.plan_tier) && prof.plan_tier !== 'starter';
      const hasUpgradedToCard =
        hasActiveCardSub || (!isProTrial && Boolean(prof.plan_tier) && prof.plan_tier !== 'starter');

      const isCancelled =
        !hasUpgradedToCard &&
        (prof.plan_status === 'canceled' ||
          prof.plan_status === 'expired');

      let status: 'ACTIVE' | 'UPGRADED' | 'CANCELLED' = 'ACTIVE';
      let endedAt: string | null = null;
      let upgradedToTier: string | null = null;
      let endReason: string | null = null;

      if (hasUpgradedToCard) {
        status = 'UPGRADED';
        upgradedToTier =
          userCardSub?.plan_tier ||
          (prof.plan_tier !== 'starter' ? prof.plan_tier : 'pro');
        endedAt =
          userCardSub?.created_at ||
          prof.updated_at ||
          new Date().toISOString();
        endReason = `Switched to ${String(upgradedToTier).toUpperCase()} Card Plan (Daily Telco Stopped)`;
      } else if (isCancelled) {
        status = 'CANCELLED';
        endedAt = prof.updated_at || new Date().toISOString();
        endReason = 'Unsubscribed from carrier billing';
      }

      const { activeDays, totalRevenueLkr, currentAppliedRateLkr } = this.calculateTelcoRevenue(
        subscribedAt,
        endedAt,
        telcoDailyPriceLkr,
        telcoRateHistory,
      );

      telcoSubscriptions.push({
        id: `telco-${prof.id}`,
        user_id: prof.id,
        telco_provider: detectedProvider,
        operator_name: operatorName,
        subscriber_id_masked: maskedSubId,
        plan_tier: status === 'UPGRADED' ? (upgradedToTier || prof.plan_tier) : 'starter',
        billing_cycle: 'Daily',
        daily_rate_lkr: status === 'ACTIVE' ? telcoDailyPriceLkr : currentAppliedRateLkr,
        active_days: activeDays,
        total_revenue_lkr: totalRevenueLkr,
        monthly_equivalent_lkr: status === 'ACTIVE' ? Number((telcoDailyPriceLkr * 30).toFixed(2)) : 0,
        status,
        upgraded_to_tier: upgradedToTier,
        pro_trial: isProTrial,
        pro_trial_tier: isProTrial ? prof.plan_tier : null,
        pro_trial_ends_at: isProTrial ? prof.minutes_reset_at || null : null,
        end_reason: endReason,
        subscribed_at: subscribedAt,
        ended_at: endedAt,
        next_billing_date: status === 'ACTIVE' ? tomorrowDateStr : endedAt ? endedAt.split('T')[0] : null,
        created_at: subscribedAt,
        updated_at: prof.updated_at || subscribedAt,
        profile: {
          id: prof.id,
          display_name: prof.display_name || 'Mobile Learner',
          phone_number: prof.phone_number,
          minutes_balance: prof.minutes_balance ?? 5,
          level: prof.level || 'Intermediate',
        },
      });
    }

    const activeSubs = items.filter((s) => s.status === 'ACTIVE');
    const pastDueSubs = items.filter((s) => s.status === 'PAST_DUE');
    const cancelledSubs = items.filter((s) => s.status === 'CANCELLED');

    const cardMRR = activeSubs.reduce((acc, curr) => {
      const amount = parseFloat(curr.amount_lkr || 0);
      return curr.billing_cycle === '3 Month' ? acc + amount / 3 : acc + amount;
    }, 0);

    const activeTelcoSubs = telcoSubscriptions.filter((t) => t.status === 'ACTIVE');
    const upgradedTelcoSubs = telcoSubscriptions.filter((t) => t.status === 'UPGRADED');
    const cancelledTelcoSubs = telcoSubscriptions.filter((t) => t.status === 'CANCELLED');

    const telcoDailyRevenueLkr = Number((activeTelcoSubs.length * telcoDailyPriceLkr).toFixed(2));
    const telcoMrrLkr = Math.round(telcoDailyRevenueLkr * 30);
    const telcoTotalRevenueLkr = Number(
      telcoSubscriptions.reduce((sum, t) => sum + (t.total_revenue_lkr || 0), 0).toFixed(2),
    );
    const totalMRR = cardMRR + telcoMrrLkr;

    // Compute Talk Time Top-Up metrics
    const topUpOrders = allOrders.filter((o) => o.order_type === 'add_on_topup' && o.status === 'completed');
    const totalTopUpRevenue = topUpOrders.reduce((sum, o) => sum + parseFloat(o.amount_lkr || 0), 0);
    const totalTopUpMinutes = topUpOrders.reduce((sum, o) => sum + (o.minutes_credited || 0), 0);

    const pack30 = topUpOrders.filter((o) => o.add_on_package_id === '30-min');
    const pack120 = topUpOrders.filter((o) => o.add_on_package_id === '120-min');
    const pack300 = topUpOrders.filter((o) => o.add_on_package_id === '300-min');

    // Hint packs (replaced the minute packs), grouped by pack id
    const hintOrders = allOrders.filter((o) => o.order_type === 'hint_topup' && o.status === 'completed');
    const hintPackages: Record<string, { count: number; revenue: number; hints: number }> = {};
    for (const o of hintOrders) {
      const key = o.hint_package_id || 'unknown';
      const row = (hintPackages[key] ||= { count: 0, revenue: 0, hints: 0 });
      row.count += 1;
      row.revenue += parseFloat(o.amount_lkr || 0);
      row.hints += Number(o.hints_credited || 0);
    }

    // Compute Recurring Renewal metrics
    const renewalOrders = allOrders.filter((o) => o.order_type === 'subscription_renewal');
    const successfulRenewals = renewalOrders.filter((o) => o.status === 'completed');
    const failedRenewals = renewalOrders.filter((o) => o.status === 'failed');
    const renewalsRevenue = successfulRenewals.reduce((sum, o) => sum + parseFloat(o.amount_lkr || 0), 0);

    return {
      stats: {
        totalSubscribers: items.length + telcoSubscriptions.length,
        activeCount: activeSubs.length,
        pastDueCount: pastDueSubs.length,
        cancelledCount: cancelledSubs.length,
        mrrLkr: Math.round(totalMRR),
        cardMrrLkr: Math.round(cardMRR),
        telcoDailyPriceLkr,
        telcoSubscribersCount: telcoSubscriptions.length,
        telcoActiveCount: activeTelcoSubs.length,
        telcoUpgradedCount: upgradedTelcoSubs.length,
        telcoCancelledCount: cancelledTelcoSubs.length,
        telcoDailyRevenueLkr,
        telcoMrrLkr,
        telcoTotalRevenueLkr,
        telcoRateHistory,
        topUpRevenueLkr: totalTopUpRevenue,
        topUpMinutesSold: totalTopUpMinutes,
        topUpOrdersCount: topUpOrders.length,
        topUpPackages: {
          '30-min': {
            count: pack30.length,
            revenue: pack30.reduce((s, o) => s + parseFloat(o.amount_lkr || 0), 0),
            minutes: pack30.reduce((s, o) => s + (o.minutes_credited || 30), 0),
          },
          '120-min': {
            count: pack120.length,
            revenue: pack120.reduce((s, o) => s + parseFloat(o.amount_lkr || 0), 0),
            minutes: pack120.reduce((s, o) => s + (o.minutes_credited || 120), 0),
          },
          '300-min': {
            count: pack300.length,
            revenue: pack300.reduce((s, o) => s + parseFloat(o.amount_lkr || 0), 0),
            minutes: pack300.reduce((s, o) => s + (o.minutes_credited || 300), 0),
          },
        },
        hintRevenueLkr: hintOrders.reduce((sum, o) => sum + parseFloat(o.amount_lkr || 0), 0),
        hintsSold: hintOrders.reduce((sum, o) => sum + Number(o.hints_credited || 0), 0),
        hintOrdersCount: hintOrders.length,
        hintPackages,
        renewalsCount: renewalOrders.length,
        renewalsSucceeded: successfulRenewals.length,
        renewalsFailed: failedRenewals.length,
        renewalsRevenueLkr: renewalsRevenue,
      },
      // Tab badge counts, always present so the admin UI can show them without the lists
      counts: {
        subscriptions: items.length,
        telco: telcoSubscriptions.length,
        renewals: allOrders.filter((o: any) => o.order_type === 'subscription_renewal').length,
        topups: allOrders.filter((o: any) => o.order_type === 'add_on_topup' || o.order_type === 'hint_topup').length,
      },
      // ?include=subscriptions|telco|orders (comma-separated) returns only those lists;
      // without it every list is returned as before (backward compatible).
      subscriptions: !include || include.has('subscriptions') ? items : [],
      telcoSubscriptions: !include || include.has('telco') ? telcoSubscriptions : [],
      orders: !include || include.has('orders') ? allOrders : [],
      included: include ? [...include] : ['subscriptions', 'telco', 'orders'],
    };
  }

  /**
   * Admin: Queries orders table with optional filtering by order_type.
   */
  async getAdminOrders(orderType?: string, limit: number = 100) {
    let query = this.supabase
      .from('orders')
      .select(`
        *,
        profile:profiles(id, display_name, phone_number, level, minutes_balance)
      `)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (orderType && orderType !== 'ALL') {
      query = query.eq('order_type', orderType);
    }

    const { data: orders, error } = await query;
    if (error) {
      this.logger.error(`Failed to fetch admin orders: ${error.message}`);
      throw new InternalServerErrorException('Database query failed');
    }

    return orders || [];
  }

  /**
   * PayHere Payment Retrieval API:
   * Queries PayHere gateway directly for a given order_id using OAuth2 Bearer token.
   * Endpoint: GET {baseUrl}/merchant/v1/payment/search?order_id={orderId}
   */
  async queryPaymentByOrderId(orderId: string): Promise<any | null> {
    if (!this.appId || !this.appSecret) {
      this.logger.warn(`[PayHereRetrieval] App ID or Secret missing. Cannot query payment search.`);
      return null;
    }

    try {
      const url = `${this.getBaseUrl()}/merchant/v1/payment/search?order_id=${encodeURIComponent(orderId)}`;
      this.logger.log(`[PayHereRetrieval] 🔍 Querying PayHere Retrieval API for order: ${orderId}...`);
      const search = async () =>
        fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${await this.getOAuthAccessToken()}`,
            'Content-Type': 'application/json',
          },
        });

      let res = await search();
      if (res.status === 401) {
        // Token expired or revoked at PayHere: drop it and retry once with a fresh one
        const errText = await res.text();
        this.logger.warn(`[PayHereRetrieval] HTTP 401 (${errText.slice(0, 120)}); retrying once with a new token`);
        this.invalidateOAuthToken();
        res = await search();
      }

      if (!res.ok) {
        const errText = await res.text();
        this.logger.warn(`[PayHereRetrieval] Gateway returned HTTP ${res.status}: ${errText}`);
        return null;
      }

      const result = await res.json();
      this.logger.log(`[PayHereRetrieval] Response for ${orderId}: ${JSON.stringify(result)}`);

      if (result && result.status === 1 && Array.isArray(result.data) && result.data.length > 0) {
        return result.data[0];
      }

      return null;
    } catch (err: any) {
      this.logger.error(`[PayHereRetrieval] Error querying order ${orderId}: ${err.message}`);
      return null;
    }
  }

  /**
   * Builds normalized GA4 / Meta Pixel transaction metadata from an order row.
   */
  private buildAnalyticsTransaction(order: {
    id?: string;
    gateway_payment_id?: string;
    plan_tier?: string | null;
    order_type?: string | null;
    amount_lkr?: number | string | null;
    minutes_credited?: number | null;
    hints_credited?: number | null;
    raw_payload?: any;
  }) {
    const transactionId = String(order.gateway_payment_id || order.id || '');
    const eventId = `purchase_${transactionId}`;
    const value = Number(order.amount_lkr || 0);
    const rawTier = String(order.plan_tier || '').toLowerCase();
    const isCardUpdate =
      transactionId.startsWith('MAYA-CARD-UPDATE') ||
      rawTier === 'card-update' ||
      value === 0;
    const isTopup =
      order.order_type === 'add_on_topup' ||
      order.order_type === 'topup_minutes' ||
      transactionId.startsWith('MAYA-TOPUP') ||
      rawTier === 'topup';
    const isHintPack =
      order.order_type === 'hint_topup' ||
      transactionId.startsWith('MAYA-HINTS') ||
      rawTier === 'hints' ||
      rawTier.startsWith('hints-');
    const isQuarterly =
      rawTier === '3-months-pro' ||
      transactionId.includes('3-MONTHS-PRO') ||
      (rawTier === 'pro' && value === 8640);

    let planName = 'Premium';
    let billingPeriod = 'monthly';

    if (isHintPack) {
      planName = rawTier.startsWith('hints-') ? `Hints_${rawTier.slice(6)}` : 'Hint_Pack';
      billingPeriod = 'one_time';
    } else if (isTopup) {
      const mins =
        order.minutes_credited ||
        (value >= 2000 ? 300 : value >= 900 ? 120 : 30);
      planName = `Extra_${mins}m`;
      billingPeriod = 'one_time';
    } else if (isQuarterly) {
      planName = 'Pro';
      billingPeriod = '3_months';
    } else if (rawTier === 'premium-intro') {
      planName = 'Premium_Intro';
    } else if (rawTier === 'basic') {
      planName = 'Basic';
    } else if (rawTier === 'pro') {
      planName = 'Pro';
    }

    return {
      transactionId,
      eventId,
      planName,
      billingPeriod,
      value,
      currency: 'LKR' as const,
      orderType: String(order.order_type || 'subscription_new'),
      isCardUpdate,
      // Hint packs: how many hints the order adds (credited, or from the checkout while pending)
      ...(isHintPack
        ? { hints: Number(order.hints_credited || order.raw_payload?.checkout?.hints || 0) }
        : {}),
    };
  }

  /**
   * Automated Recovery & Resilience Engine:
   * Reconciles a pending or interrupted order by verifying directly against PayHere Gateway.
   * Handles server crash/reboot during checkout, dropped webhooks, and manual syncs.
   */
  async reconcilePendingOrder(
    orderId: string,
    /** Set for learner calls: only this user's orders are found. Admin and background jobs leave it out. */
    opts: { userId?: string } = {},
  ): Promise<{
    success: boolean;
    verified?: boolean;
    firstVerifiedForAnalytics?: boolean;
    status: string;
    message: string;
    order?: any;
    transaction?: ReturnType<PayHereService['buildAnalyticsTransaction']>;
  }> {
    const rawOrder = (orderId || '').toString().trim();
    const cleanOrderId = (rawOrder.includes(',') ? rawOrder.split(',')[0] : rawOrder)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '');

    if (!cleanOrderId) {
      this.logger.warn(`[PayHereRecovery] Invalid or empty order identifier received: "${orderId}"`);
      return {
        success: false,
        verified: false,
        status: 'INVALID_ORDER_ID',
        message: 'Invalid or missing order identifier.',
      };
    }

    this.logger.log(`[PayHereRecovery] 🔄 Reconciling order status for ${cleanOrderId}...`);

    // 1. Fetch order from local database
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanOrderId);
    let orderQuery = this.supabase.from('orders').select('*');
    if (isUuid) {
      orderQuery = orderQuery.or(`id.eq.${cleanOrderId},gateway_payment_id.eq.${cleanOrderId},payhere_payment_id.eq.${cleanOrderId}`);
    } else {
      orderQuery = orderQuery.or(`gateway_payment_id.eq.${cleanOrderId},payhere_payment_id.eq.${cleanOrderId}`);
    }
    const { data: order, error: orderErr } = await orderQuery.maybeSingle();

    if (orderErr) {
      this.logger.error(`[PayHereRecovery] Database error looking up order ${cleanOrderId}: ${orderErr.message}`);
      return { success: false, verified: false, status: 'DB_ERROR', message: orderErr.message };
    }

    // Another user's order answers exactly like a missing one, so order ids cannot be probed
    if (!order || (opts.userId && order.user_id !== opts.userId)) {
      this.logger.warn(
        order
          ? `[PayHereRecovery] Order ${cleanOrderId} requested by a user who does not own it.`
          : `[PayHereRecovery] Order ${cleanOrderId} not found in database.`,
      );
      return { success: false, verified: false, status: 'NOT_FOUND', message: 'Order record not found in system.' };
    }

    const transaction = this.buildAnalyticsTransaction(order);

    // If order is already completed (e.g. via PayHere webhook), return verified status & enforce server-side analytics deduplication
    if (order.status === 'completed') {
      const existingRaw =
        order.raw_payload && typeof order.raw_payload === 'object'
          ? order.raw_payload
          : {};
      const alreadyEmitted = Boolean(existingRaw.analytics_purchase_emitted);
      const firstVerifiedForAnalytics = !transaction.isCardUpdate && !alreadyEmitted;

      if (firstVerifiedForAnalytics) {
        await this.supabase
          .from('orders')
          .update({
            raw_payload: {
              ...existingRaw,
              analytics_purchase_emitted: true,
              analytics_emitted_at: new Date().toISOString(),
            },
          })
          .eq('id', order.id);
      }

      this.logger.log(`[PayHereRecovery] ⏩ Order ${cleanOrderId} is already completed (firstVerifiedForAnalytics=${firstVerifiedForAnalytics}).`);
      return {
        success: true,
        verified: !transaction.isCardUpdate,
        firstVerifiedForAnalytics,
        status: 'ALREADY_COMPLETED',
        message: 'Order is already completed.',
        order,
        transaction,
      };
    }

    // If order was already marked failed by webhook
    if (order.status === 'failed') {
      this.logger.warn(`[PayHereRecovery] ❌ Order ${cleanOrderId} is already marked failed in database.`);
      return {
        success: false,
        verified: false,
        firstVerifiedForAnalytics: false,
        status: 'PAYMENT_FAILED',
        message: 'Payment failed at gateway.',
        order,
        transaction,
      };
    }

    // 2. Query PayHere Retrieval API
    const payhereData = await this.queryPaymentByOrderId(order.gateway_payment_id || cleanOrderId);

    if (!payhereData) {
      this.logger.log(`[PayHereRecovery] ⏳ Order ${cleanOrderId} has no confirmed payment record at PayHere yet.`);
      return {
        success: false,
        verified: false,
        firstVerifiedForAnalytics: false,
        status: 'PENDING_AT_GATEWAY',
        message: 'Payment has not been completed or received at gateway yet.',
        order,
        transaction,
      };
    }

    const rawStatus = String(payhereData.status || '').toUpperCase();
    const isSuccess = rawStatus === 'RECEIVED' || rawStatus === 'SUCCESS';
    const isFailed = rawStatus === 'FAILED' || rawStatus === 'CANCELLED' || rawStatus === 'CANCELED';

    // 3. Handle Gateway Declines/Cancellations
    if (isFailed) {
      this.logger.warn(`[PayHereRecovery] ❌ Order ${cleanOrderId} failed at gateway with status ${rawStatus}.`);
      await this.supabase
        .from('orders')
        .update({
          status: 'failed',
          payhere_payment_id: payhereData.payment_id ? String(payhereData.payment_id) : order.payhere_payment_id,
          raw_payload: payhereData,
        })
        .eq('id', order.id);

      return {
        success: false,
        verified: false,
        firstVerifiedForAnalytics: false,
        status: 'PAYMENT_FAILED',
        message: `Payment marked as ${rawStatus} by payment gateway.`,
        order,
        transaction,
      };
    }

    if (!isSuccess) {
      return {
        success: false,
        verified: false,
        firstVerifiedForAnalytics: false,
        status: rawStatus || 'PENDING',
        message: `Gateway payment status is ${rawStatus}.`,
        order,
        transaction,
      };
    }

    // 4. Gateway confirmed payment received! Activate plan/minutes in our database
    this.logger.log(`[PayHereRecovery] 🎉 Gateway confirmed payment for order ${cleanOrderId} (Payment ID: ${payhereData.payment_id})! Executing activation...`);

    const userId = order.user_id;
    const orderGatewayId = order.gateway_payment_id || cleanOrderId;
    const isHintPack = order.order_type === 'hint_topup' || orderGatewayId.startsWith('MAYA-HINTS');
    const isTopup = !isHintPack && (order.order_type === 'add_on_topup' || orderGatewayId.startsWith('MAYA-TOPUP'));
    const isCardUpdate = orderGatewayId.startsWith('MAYA-CARD-UPDATE');
    const checkout = ((order.raw_payload as any)?.checkout || {}) as {
      hints?: number;
      isIntro?: boolean;
      introCyclesRemaining?: number;
    };
    const isPreauth = orderGatewayId.startsWith('MAYA-PREAUTH') || order.order_type === 'subscription_new';

    const customerToken = payhereData.customer_token || payhereData.card_token || null;
    const paymentIdStr = payhereData.payment_id ? String(payhereData.payment_id) : null;
    const cardMasked = payhereData.card_no || null;
    const cardHolder = payhereData.card_holder_name || null;
    const cardExpiry = payhereData.card_expiry || null;
    const paymentMethod = payhereData.method || 'VISA';

    if (isCardUpdate) {
      // Case 1: Card Update
      const { data: existingSub } = await this.supabase
        .from('subscriptions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingSub) {
        await this.supabase
          .from('subscriptions')
          .update({
            card_masked: cardMasked || existingSub.card_masked,
            card_holder_name: cardHolder || existingSub.card_holder_name,
            card_expiry: cardExpiry || existingSub.card_expiry,
            payment_method: paymentMethod || existingSub.payment_method,
            customer_token: customerToken || existingSub.customer_token,
            last_payment_id: paymentIdStr || existingSub.last_payment_id,
            status: existingSub.status === 'PAST_DUE' ? 'ACTIVE' : existingSub.status,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingSub.id);
      }

      await this.supabase
        .from('orders')
        .update({
          status: 'completed',
          payhere_payment_id: paymentIdStr,
          raw_payload: payhereData,
        })
        .eq('id', order.id);

      return {
        success: true,
        verified: false,
        firstVerifiedForAnalytics: false,
        status: 'RECONCILED_SUCCESS',
        message: 'Card details successfully updated.',
        transaction,
      };
    }

    if (isHintPack) {
      // Case 2a: Hint pack crediting. Claim the order first so a parallel webhook cannot credit twice.
      const hints = Number(checkout.hints || order.hints_credited || 0);
      const { data: claimed } = await this.supabase
        .from('orders')
        .update({
          status: 'completed',
          hints_credited: hints,
          payhere_payment_id: paymentIdStr,
          raw_payload: {
            ...(typeof payhereData === 'object' && payhereData ? payhereData : {}),
            checkout,
            analytics_purchase_emitted: true,
            analytics_emitted_at: new Date().toISOString(),
          },
        })
        .eq('id', order.id)
        .neq('status', 'completed')
        .select('id');
      if (claimed && claimed.length > 0 && hints > 0) {
        await this.creditHintPack(userId, hints);
      }
      this.logger.log(`[PayHereRecovery] 💡 Credited +${hints} hints to user ${userId} via recovery!`);
      return {
        success: true,
        verified: true,
        firstVerifiedForAnalytics: Boolean(claimed && claimed.length > 0),
        status: 'RECONCILED_SUCCESS',
        message: `Successfully added +${hints} hints.`,
        transaction,
      };
    }

    if (isTopup) {
      // Case 2: Top-up Allowance Crediting
      const allowance =
        order.minutes_credited ||
        (order.amount_lkr >= 2000 ? 300 : order.amount_lkr >= 900 ? 120 : 30);

      const { data: userProfile } = await this.supabase
        .from('profiles')
        .select('minutes_balance, add_on_minutes_balance')
        .eq('id', userId)
        .maybeSingle();

      const currentBalance = userProfile?.minutes_balance ?? 0;
      const currentAddOn = userProfile?.add_on_minutes_balance ?? 0;
      const newBalance = currentBalance + allowance;
      const newAddOn = currentAddOn + allowance;

      await this.supabase
        .from('profiles')
        .update({
          minutes_balance: newBalance,
          add_on_minutes_balance: newAddOn,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      await this.supabase
        .from('orders')
        .update({
          status: 'completed',
          payhere_payment_id: paymentIdStr,
          raw_payload: {
            ...(typeof payhereData === 'object' && payhereData ? payhereData : {}),
            analytics_purchase_emitted: true,
            analytics_emitted_at: new Date().toISOString(),
          },
        })
        .eq('id', order.id);

      this.logger.log(`[PayHereRecovery] ⏱️ Credited +${allowance}m to user ${userId} via recovery!`);
      return {
        success: true,
        verified: true,
        firstVerifiedForAnalytics: true,
        status: 'RECONCILED_SUCCESS',
        message: `Successfully credited +${allowance} minutes.`,
        transaction,
      };
    }

    // Case 3: Subscription / Preauth Plan Activation
    const planTier = PREMIUM_TIER;
    const amount = Number(order.amount_lkr) || (await this.catalog.getPremiumConfig()).priceLkr;
    const isIntroPurchase = Boolean(checkout.isIntro);
    const introCyclesRemaining = isIntroPurchase ? Math.max(0, Number(checkout.introCyclesRemaining || 0)) : 0;
    const nextBillingDate = addDaysIso(new Date(), PREMIUM_PERIOD_DAYS);

    const { data: existingSub } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const tokenToPersist = customerToken || (existingSub ? existingSub.customer_token : null);
    let subId = existingSub?.id;

    if (existingSub) {
      await this.supabase
        .from('subscriptions')
        .update({
          customer_token: tokenToPersist,
          plan_tier: planTier,
          billing_cycle: '1 Month',
          amount_lkr: amount,
          intro_cycles_remaining: introCyclesRemaining,
          status: 'ACTIVE',
          next_billing_date: nextBillingDate,
          installments_paid: 1,
          card_holder_name: cardHolder || existingSub.card_holder_name,
          card_masked: cardMasked || existingSub.card_masked,
          card_expiry: cardExpiry || existingSub.card_expiry,
          payment_method: paymentMethod || existingSub.payment_method,
          last_payment_id: paymentIdStr || existingSub.last_payment_id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', subId);
    } else {
      const { data: newSub } = await this.supabase
        .from('subscriptions')
        .insert({
          user_id: userId,
          customer_token: tokenToPersist,
          plan_tier: planTier,
          billing_cycle: '1 Month',
          amount_lkr: amount,
          intro_cycles_remaining: introCyclesRemaining,
          status: 'ACTIVE',
          next_billing_date: nextBillingDate,
          installments_paid: 1,
          card_holder_name: cardHolder,
          card_masked: cardMasked,
          card_expiry: cardExpiry,
          payment_method: paymentMethod,
          last_payment_id: paymentIdStr,
        })
        .select()
        .single();
      subId = newSub?.id;
    }

    await this.applyPremiumPeriod(userId, nextBillingDate, { resetHints: true, markIntroUsed: isIntroPurchase });

    // Automatically cancel any active mobile carrier billing (IdeaMart / mSpace)
    await this.autoUnsubscribeTelcoIfActive(userId, planTier);

    // Update Order
    await this.supabase
      .from('orders')
      .update({
        status: 'completed',
        subscription_id: subId || order.subscription_id,
        payhere_payment_id: paymentIdStr,
        raw_payload: {
          ...(typeof payhereData === 'object' && payhereData ? payhereData : {}),
          analytics_purchase_emitted: true,
          analytics_emitted_at: new Date().toISOString(),
        },
      })
      .eq('id', order.id);

    this.logger.log(`[PayHereRecovery] 🚀 Order ${cleanOrderId} successfully reconciled and activated! User: ${userId}, Tier: ${planTier}`);
    return {
      success: true,
      verified: true,
      firstVerifiedForAnalytics: true,
      status: 'RECONCILED_SUCCESS',
      message: `Plan ${planTier.toUpperCase()} successfully activated via gateway reconciliation.`,
      transaction,
    };
  }
}
