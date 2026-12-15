import { Injectable, Logger, Optional } from '@nestjs/common';
import { NotificationTriggers } from '../notifications/notification-triggers.js';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { PayHereService } from './payhere.service.js';
import { hasActivePaidSubscription, trialEndStatus } from './paid-status.js';
import {
  formatPaymentFailureReason,
  computeNextRetryAt,
  MAX_SUBSCRIPTION_RETRIES,
} from './payment-failure.util.js';
import {
  PREMIUM_TIER,
  PREMIUM_PERIOD_DAYS,
  addDaysIso,
  renewalChargeFor,
} from '../billing/plan-rules.js';

export interface ReconciliationReport {
  timestamp: string;
  totalPastDueChecked: number;
  pastDueReinstated: number;
  pastDueDowngraded: number;
  quotasReset: number;
  renewalsAttempted?: number;
  renewalsSucceeded?: number;
  renewalsFailed?: number;
  pendingOrdersSwept?: number;
  pendingOrdersRecovered?: number;
  errors: string[];
}

@Injectable()
export class SubscriptionReconciliationService {
  private readonly logger = new Logger(SubscriptionReconciliationService.name);
  private readonly supabase: SupabaseClient;

  constructor(
    private readonly config: ConfigService,
    private readonly payhereService: PayHereService,
    @Optional() private readonly triggers?: NotificationTriggers,
  ) {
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
  }

  /**
   * Daily Reconciliation Cron:
   * Executes every day at midnight (00:00:00 UTC).
   * 1. Reconciles PAST_DUE and pending subscriptions with PayHere API.
   * 2. Downgrades subscribers whose payment retries failed past grace period (> 7 days).
   * 3. Performs proactive monthly quota cycle refreshes for idle users.
   */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async handleDailyReconciliation(): Promise<void> {
    this.logger.log('Starting daily PayHere subscription reconciliation cron...');
    try {
      const report = await this.reconcileSubscriptions();
      this.logger.log(
        `Subscription reconciliation completed: checked=${report.totalPastDueChecked}, reinstated=${report.pastDueReinstated}, downgraded=${report.pastDueDowngraded}, quotasReset=${report.quotasReset}`,
      );
    } catch (err: any) {
      this.logger.error(`Daily subscription reconciliation failed: ${err.message}`, err.stack);
    }
  }

  /**
   * Campaign Pro Pass expiry (hourly):
   * A Pro Pass trial is stored as plan_tier='pro', plan_status='trialing', minutes_reset_at = trial end.
   * When it ends without an upgrade, the learner goes back to Starter (5 daily minutes + any add-on minutes),
   * matching what AuthService does on profile load. Without this, the daily quota reset treated the trial
   * as a monthly paid plan and left the learner on "Pro" with 5 minutes for 30 days.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async handleExpiredTrials(): Promise<number> {
    try {
      return await this.expireEndedTrials();
    } catch (err: any) {
      this.logger.error(`Trial expiry sweep failed: ${err.message}`, err.stack);
      return 0;
    }
  }

  private async expireEndedTrials(): Promise<number> {
    const now = new Date();
    const { data: ended, error } = await this.supabase
      .from('profiles')
      .select('id, add_on_minutes_balance, telco_subscriber_id, plan_status')
      .eq('plan_status', 'trialing')
      .lte('minutes_reset_at', now.toISOString())
      .limit(500);

    if (error) {
      this.logger.error(`Failed to fetch ended trials: ${error.message}`);
      return 0;
    }
    if (!ended || ended.length === 0) return 0;

    let expired = 0;
    for (const p of ended) {
      if (await hasActivePaidSubscription(this.supabase, p.id)) {
        // Bought Pro while the pass was running: keep them on their paid plan
        await this.supabase
          .from('profiles')
          .update({ plan_status: 'active', active_promo_code: null, updated_at: now.toISOString() })
          .eq('id', p.id)
          .eq('plan_status', 'trialing');
        this.logger.log(`[TrialExpiry] skipped paying user ${p.id} (active PayHere subscription)`);
        continue;
      }
      const { error: updErr } = await this.supabase
        .from('profiles')
        .update({
          plan_tier: 'starter',
          plan_status: trialEndStatus(p), // telco subscribers stay 'active' on their telco Starter
          billing_cycle: 'daily',
          monthly_minutes_allowance: 5,
          minutes_balance: 5 + (p.add_on_minutes_balance || 0),
          minutes_reset_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
          updated_at: now.toISOString(),
        })
        .eq('id', p.id)
        .eq('plan_status', 'trialing'); // skip if they upgraded meanwhile
      if (updErr) {
        this.logger.warn(`Failed to expire trial for ${p.id}: ${updErr.message}`);
      } else {
        expired++;
      }
    }
    this.logger.log(`[TrialExpiry] Moved ${expired} learner(s) from ended Pro Pass back to Starter`);
    return expired;
  }

  /**
   * Pending Orders Recovery Sweeper:
   * Executes every 10 minutes.
   * 1. Marks abandoned pending orders older than 60 minutes as 'expired' so they are not polled indefinitely.
   * 2. Sweeps recent pending orders created between 5 minutes and 60 minutes ago against PayHere Retrieval API.
   */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async handlePendingOrdersReconciliation(): Promise<{ swept: number; recovered: number }> {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const sixtyMinutesAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    // Auto-expire stale abandoned pending checkouts older than 60 minutes
    try {
      await this.supabase
        .from('orders')
        .update({ status: 'expired' })
        .eq('status', 'pending')
        .lt('created_at', sixtyMinutesAgo);
    } catch {}

    const { data: pendingOrders, error } = await this.supabase
      .from('orders')
      .select('*')
      .eq('status', 'pending')
      .lte('created_at', fiveMinutesAgo)
      .gte('created_at', sixtyMinutesAgo)
      .limit(20);

    if (error) {
      this.logger.error(`[PayHereCronSweep] Error querying pending orders: ${error.message}`);
      return { swept: 0, recovered: 0 };
    }

    if (!pendingOrders || pendingOrders.length === 0) {
      return { swept: 0, recovered: 0 };
    }

    this.logger.log(`[PayHereCronSweep] 🧹 Found ${pendingOrders.length} pending order(s) to verify with gateway.`);
    let recovered = 0;

    for (const order of pendingOrders) {
      try {
        const orderIdentifier = order.gateway_payment_id || order.id;
        const result = await this.payhereService.reconcilePendingOrder(orderIdentifier);
        if (result.success && result.status === 'RECONCILED_SUCCESS') {
          recovered++;
        }
        this.logger.log(`[PayHereCronSweep] Order ${orderIdentifier} result: ${result.status} (${result.message})`);
      } catch (orderErr: any) {
        this.logger.error(`[PayHereCronSweep] Failed to sweep order ${order.id}: ${orderErr.message}`);
      }
    }

    return { swept: pendingOrders.length, recovered };
  }

  /**
   * Core reconciliation workflow (can also be invoked on-demand by Admins).
   */
  async reconcileSubscriptions(): Promise<ReconciliationReport> {
    const report: ReconciliationReport = {
      timestamp: new Date().toISOString(),
      totalPastDueChecked: 0,
      pastDueReinstated: 0,
      pastDueDowngraded: 0,
      quotasReset: 0,
      errors: [],
    };

    const now = new Date();

    // 1. Fetch all PAST_DUE subscriptions
    const { data: pastDueSubs, error: pastDueErr } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('status', 'PAST_DUE');

    if (pastDueErr) {
      this.logger.error(`Failed to fetch past_due subscriptions: ${pastDueErr.message}`);
      report.errors.push(`fetch past_due: ${pastDueErr.message}`);
    } else if (pastDueSubs) {
      report.totalPastDueChecked = pastDueSubs.length;

      for (const sub of pastDueSubs) {
        try {
          const subId = sub.payhere_subscription_id;
          const updatedAt = sub.updated_at ? new Date(sub.updated_at).getTime() : now.getTime();
          const daysPastDue = (now.getTime() - updatedAt) / (24 * 60 * 60 * 1000);

          // Check PayHere Subscription Manager API if subscription ID is present
          if (subId) {
            try {
              const payments = await this.payhereService.getSubscriptionPayments(subId);
              // Check if any recent payment succeeded (status_code 2)
              const hasRecentSuccess = payments?.some((p) => String(p.status) === '2');

              if (hasRecentSuccess) {
                // Payment was captured by PayHere retry -> Reinstate active status
                await this.supabase
                  .from('subscriptions')
                  .update({
                    status: 'ACTIVE',
                    updated_at: new Date().toISOString(),
                  })
                  .eq('id', sub.id);

                if (sub.user_id) {
                  await this.supabase
                    .from('profiles')
                    .update({
                      plan_status: 'active',
                      updated_at: new Date().toISOString(),
                    })
                    .eq('id', sub.user_id);
                }

                report.pastDueReinstated++;
                this.logger.log(`Reinstated subscription ${subId} for user ${sub.user_id}`);
                continue;
              }
            } catch (apiErr: any) {
              this.logger.warn(
                `PayHere API check for sub ${subId} returned error: ${apiErr.message}`,
              );
            }
          }

          // Keep PAST_DUE subscriptions locked until payment settles (no automatic downgrade to Starter)
          if (daysPastDue >= 7) {
            this.logger.log(
              `[PastDue] Subscription ${sub.id} (user ${sub.user_id}) remains locked in PAST_DUE after ${Math.round(daysPastDue)} days awaiting payment/card update.`,
            );
          }
        } catch (itemErr: any) {
          report.errors.push(`Sub ${sub.id}: ${itemErr.message}`);
        }
      }
    }

    // 2a. Ended campaign trials go back to Starter first, so the generic reset below never treats them as paid
    await this.expireEndedTrials();

    // 2. Proactive quota refresh for users who reached their reset date
    const { data: expiredProfiles, error: profileErr } = await this.supabase
      .from('profiles')
      .select('id, plan_tier, plan_status, billing_cycle, monthly_minutes_allowance, add_on_minutes_balance, minutes_reset_at')
      .lte('minutes_reset_at', now.toISOString())
      .neq('plan_status', 'trialing')
      .limit(200);

    if (profileErr) {
      this.logger.error(`Failed to fetch profiles due for quota reset: ${profileErr.message}`);
      report.errors.push(`fetch expired profiles: ${profileErr.message}`);
    } else if (expiredProfiles && expiredProfiles.length > 0) {
      for (const p of expiredProfiles) {
        try {
          const isStarterTier = (p.plan_tier || 'starter') === 'starter' || p.plan_status === 'canceled';
          const cycleMs = isStarterTier ? 24 * 60 * 60 * 1000 : PREMIUM_PERIOD_DAYS * 24 * 60 * 60 * 1000;
          const nextResetIso = new Date(now.getTime() + cycleMs).toISOString();
          let newBalance = 5;
          let tier = p.plan_tier;
          let status = p.plan_status;

          const isPaidActive = !isStarterTier && p.plan_status === 'active';
          const extra: Record<string, unknown> = {};

          if (isPaidActive && (await hasActivePaidSubscription(this.supabase, p.id))) {
            // Card subscribers get their new month (and hints) from the renewal charge below,
            // and only if it succeeds. Nothing to reset here.
            continue;
          }

          if (p.plan_tier !== 'starter' && p.plan_status !== 'active') {
            if (p.plan_status === 'canceled') {
              tier = 'starter';
              newBalance = 5 + (p.add_on_minutes_balance || 0);
              extra.hints_balance = 0; // monthly Premium hints end with the plan; bought hints stay
            } else if (p.plan_status === 'past_due') {
              newBalance = 0 + (p.add_on_minutes_balance || 0);
            }
          } else if (isPaidActive) {
            // Paid tier without a card subscription (set by admin, or an old PayHere-managed
            // recurring plan): unlimited minutes, monthly hints refreshed here.
            newBalance = p.add_on_minutes_balance || 0;
            extra.hints_balance = (await this.payhereService.getPremiumConfig()).hintsPerPeriod;
          } else {
            newBalance = 5 + (p.add_on_minutes_balance || 0);
          }

          const update = {
            plan_tier: tier,
            plan_status: status,
            minutes_balance: newBalance,
            minutes_reset_at: nextResetIso,
            updated_at: new Date().toISOString(),
          };
          const { error: resetErr } = await this.supabase
            .from('profiles')
            .update({ ...update, ...extra })
            .eq('id', p.id);
          if (resetErr && Object.keys(extra).length > 0) {
            // Migration 032 missing: reset without hint columns
            await this.supabase.from('profiles').update(update).eq('id', p.id);
          }
          // A cancelled Premium that just ended: the "You're on Starter now" card.
          if (tier === 'starter' && p.plan_tier !== 'starter') void this.triggers?.backOnStarter(p.id);

          report.quotasReset++;
        } catch (resetErr: any) {
          report.errors.push(`Profile ${p.id}: ${resetErr.message}`);
        }
      }
    }

    // 3. Automated Renewal Charging for ACTIVE tokenized subscriptions due today
    const renewalStats = await this.processAutomatedRenewals();
    report.renewalsAttempted = renewalStats.renewalsAttempted;
    report.renewalsSucceeded = renewalStats.renewalsSucceeded;
    report.renewalsFailed = renewalStats.renewalsFailed;

    // 3b. Scheduled retries for PAST_DUE tokenized subscriptions due for retry
    await this.processPastDueRetries();

    // 4. Sweep pending orders between 5 mins and 24 hours old with PayHere Gateway
    const sweepResult = await this.handlePendingOrdersReconciliation();
    report.pendingOrdersSwept = sweepResult.swept;
    report.pendingOrdersRecovered = sweepResult.recovered;

    return report;
  }

  /**
   * Automatically charges recurring renewals for subscriptions due today using PayHere preapproved tokens.
   */
  async processAutomatedRenewals(): Promise<{ renewalsAttempted: number; renewalsSucceeded: number; renewalsFailed: number }> {
    const todayStr = new Date().toISOString().split('T')[0];
    const results = { renewalsAttempted: 0, renewalsSucceeded: 0, renewalsFailed: 0 };

    this.logger.log(`[PayHereRenewals] 🔄 Checking for subscriptions due for renewal on or before ${todayStr}...`);

    const { data: dueSubs, error: subErr } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('status', 'ACTIVE')
      .not('customer_token', 'is', null)
      .lte('next_billing_date', todayStr);

    if (subErr) {
      this.logger.error(`[PayHereRenewals] Failed to query due subscriptions: ${subErr.message}`);
      return results;
    }

    if (!dueSubs || dueSubs.length === 0) {
      this.logger.log('[PayHereRenewals] No active tokenized subscriptions due for renewal today.');
      return results;
    }

    this.logger.log(`[PayHereRenewals] Found ${dueSubs.length} subscription(s) due for renewal.`);

    for (const sub of dueSubs) {
      results.renewalsAttempted++;
      try {
        const userId = sub.user_id;
        // Every paid plan renews as Premium, monthly. Intro months left -> intro price,
        // otherwise the current Premium price (admin-editable). Old 3-month plans whose
        // prepaid period has ended land here too and now renew monthly.
        const planTier = PREMIUM_TIER;
        const customerToken = sub.customer_token;
        const renewal = renewalChargeFor(sub, await this.payhereService.getPremiumConfig());
        const amount = renewal.amountLkr;
        const cycleDays = PREMIUM_PERIOD_DAYS;
        const allowance = 0;

        const renewalOrderId = `MAYA-RENEW-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

        this.logger.log(`[PayHereRenewals] Processing renewal for user ${userId}, plan=${planTier}, amount=${amount} LKR, token=${customerToken.slice(0, 8)}...`);

        const chargeResult = await this.payhereService.executeTokenCharge({
          userId,
          customerToken,
          amount,
          itemName: `Maya AI Premium Monthly Renewal${renewal.isIntro ? ' (Intro Offer)' : ''}`,
          orderId: renewalOrderId,
          custom1: userId,
          custom2: planTier,
        });

        if (chargeResult.success) {
          const nextBillingDateStr = addDaysIso(new Date(), cycleDays);

          // Advance subscription billing date & increment installments
          await this.supabase
            .from('subscriptions')
            .update({
              plan_tier: planTier,
              billing_cycle: '1 Month',
              amount_lkr: amount,
              intro_cycles_remaining: renewal.introCyclesRemainingAfter,
              next_billing_date: nextBillingDateStr,
              installments_paid: (sub.installments_paid || 1) + 1,
              last_payment_id: chargeResult.data?.data?.payment_id || renewalOrderId,
              updated_at: new Date().toISOString(),
            })
            .eq('id', sub.id);

          // New Premium month: unlimited minutes, fresh monthly hints (bought hints kept)
          await this.payhereService.applyPremiumPeriod(userId, nextBillingDateStr, { resetHints: true });

          // Record renewal order entry with full audit payload
          await this.supabase.from('orders').insert({
            user_id: userId,
            subscription_id: sub.id,
            order_type: 'subscription_renewal',
            plan_tier: planTier,
            amount_lkr: amount,
            minutes_credited: allowance,
            payment_gateway: 'payhere_token',
            gateway_payment_id: renewalOrderId,
            payhere_payment_id: chargeResult.data?.data?.payment_id || renewalOrderId,
            status: 'completed',
            raw_payload: {
              gatewayResponse: chargeResult.data,
              authorizationAudit: {
                consentTimestamp: new Date().toISOString(),
                renewalType: 'automated_scheduled_renewal',
                authorizedAmountLkr: amount,
                planTier,
                introOffer: renewal.isIntro,
                billingCycle: '1 Month',
                cardMasked: sub.card_masked || '···· Card',
                merchant: 'IDEACIPHER PVT LTD',
              },
            },
          });

          results.renewalsSucceeded++;
          this.logger.log(`[PayHereRenewals] ✅ Renewal succeeded for user ${userId}. Next billing: ${nextBillingDateStr}`);
        } else {
          // Charge failed: mark subscription PAST_DUE and schedule first retry (+24h)
          const friendlyReason = formatPaymentFailureReason(chargeResult.error, chargeResult.data);
          const nowIso = new Date().toISOString();
          const nextRetryAt = computeNextRetryAt(0, new Date());
          this.logger.warn(`[PayHereRenewals] ❌ Renewal charge failed for user ${userId}: ${chargeResult.error} (${friendlyReason})`);

          await this.supabase
            .from('subscriptions')
            .update({
              status: 'PAST_DUE',
              updated_at: nowIso,
            })
            .eq('id', sub.id);

          await this.payhereService.updateSubscriptionRetryMeta(sub.id, {
            retry_count: 0,
            last_retry_at: nowIso,
            next_retry_at: nextRetryAt,
            last_failure_reason: friendlyReason,
          });
          this.payhereService.notifyPaymentFailed(userId, `${sub.id}:${sub.next_billing_date ?? ''}`, Number(sub.amount_lkr) || undefined);

          await this.supabase
            .from('profiles')
            .update({
              plan_status: 'past_due',
              updated_at: nowIso,
            })
            .eq('id', userId);

          await this.supabase.from('orders').insert({
            user_id: userId,
            subscription_id: sub.id,
            order_type: 'subscription_renewal',
            plan_tier: planTier,
            amount_lkr: amount,
            minutes_credited: 0,
            payment_gateway: 'payhere_token',
            gateway_payment_id: renewalOrderId,
            status: 'failed',
            raw_payload: {
              ...(chargeResult.data || {}),
              rawError: chargeResult.error,
              friendlyReason,
              retryAttempt: 0,
            },
          });

          results.renewalsFailed++;
        }
      } catch (err: any) {
        this.logger.error(`[PayHereRenewals] Error processing renewal for sub ${sub.id}: ${err.message}`);
        results.renewalsFailed++;
      }
    }

    return results;
  }

  /**
   * Production Retry Cron (every 6 hours):
   * Retries PAST_DUE tokenized subscriptions according to the backoff schedule
   * (Day 1 -> Day 2 -> Day 4 -> Day 7, max 4 automated retries).
   */
  @Cron(CronExpression.EVERY_6_HOURS)
  async handlePastDueRetries(): Promise<void> {
    try {
      await this.processPastDueRetries();
    } catch (err: any) {
      this.logger.error(`[PayHereRetries] Cron failed: ${err?.message}`, err?.stack);
    }
  }

  async processPastDueRetries(): Promise<{ attempted: number; succeeded: number; failed: number }> {
    const summary = { attempted: 0, succeeded: 0, failed: 0 };
    const now = new Date();

    const { data: pastDueSubs, error } = await this.supabase
      .from('subscriptions')
      .select('*')
      .eq('status', 'PAST_DUE')
      .not('customer_token', 'is', null)
      .limit(100);

    if (error || !pastDueSubs || pastDueSubs.length === 0) {
      return summary;
    }

    for (const sub of pastDueSubs) {
      const retryCount = typeof sub.retry_count === 'number' ? sub.retry_count : 0;
      if (retryCount >= MAX_SUBSCRIPTION_RETRIES) {
        continue;
      }

      if (sub.next_retry_at) {
        if (new Date(sub.next_retry_at).getTime() > now.getTime()) {
          continue;
        }
      } else {
        const lastAttemptMs = new Date(sub.last_retry_at || sub.updated_at || sub.created_at).getTime();
        if (now.getTime() - lastAttemptMs < 24 * 60 * 60 * 1000) {
          continue;
        }
      }

      summary.attempted++;
      try {
        await this.payhereService.retrySubscription(sub.id);
        summary.succeeded++;
        this.logger.log(`[PayHereRetries] ✅ Retry succeeded for subscription ${sub.id} (user ${sub.user_id})`);
      } catch (retryErr: any) {
        summary.failed++;
        this.logger.warn(`[PayHereRetries] ❌ Retry failed for subscription ${sub.id} (user ${sub.user_id}): ${retryErr?.message}`);
      }
    }

    return summary;
  }
}
