import { Platform } from 'react-native';
import { OnboardingStore } from '../store/onboarding-store';
import {
  PayHereCheckoutParams,
  SubscriptionRecord,
  AdminSubscriptionsResponse,
  AdminSubscriptionsList,
} from './payhere-types';
import { getBackendBaseUrl } from '@/utils/backend-url';
import { toUserMessage } from '@/utils/user-error';

class PaymentApiService {
  private baseUrl = getBackendBaseUrl();

  private getAuthHeaders(): Record<string, string> {
    const token = OnboardingStore.getState().accessToken;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  /**
   * Request server-signed checkout parameters for a subscription plan or top-up.
   */
  async getCheckoutParams(
    /** 'premium', 'premium-intro', a hint pack id (e.g. 'hints-20') or 'card-update'. */
    planTier: string,
    billingCycle: 'monthly' | '3-months' | 'yearly' = 'monthly',
    returnUrl?: string,
    cancelUrl?: string
  ): Promise<PayHereCheckoutParams> {
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const currentPath = typeof window !== 'undefined' ? window.location.pathname : '';

    const effectiveReturnUrl =
      returnUrl || (currentOrigin ? `${currentOrigin}${currentPath}?payment=success` : undefined);
    const effectiveCancelUrl =
      cancelUrl || (currentOrigin ? `${currentOrigin}${currentPath}?payment=cancelled` : undefined);

    const res = await fetch(`${this.baseUrl}/v1/payments/payhere/checkout-params`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({
        planTier,
        billingCycle,
        returnUrl: effectiveReturnUrl,
        cancelUrl: effectiveCancelUrl,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to initialize payment checkout');
    }

    return data.params;
  }

  /**
   * Generates server-signed PayHere Preapproval parameters for card update (zero charge).
   */
  async getCardUpdateParams(): Promise<PayHereCheckoutParams> {
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const returnUrl = currentOrigin ? `${currentOrigin}/(tabs)/account?card_update=success` : undefined;
    const cancelUrl = currentOrigin ? `${currentOrigin}/(tabs)/account?card_update=cancelled` : undefined;
    return this.getCheckoutParams('card-update' as any, 'monthly', returnUrl, cancelUrl);
  }

  /**
   * Fetches user's current subscription from database.
   */
  async getMySubscription(): Promise<SubscriptionRecord | null> {
    const res = await fetch(`${this.baseUrl}/v1/subscriptions/my`, {
      method: 'GET',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to fetch subscription');
    }

    return data.subscription || null;
  }

  /**
   * Automated 1-Click Charging using pre-approved saved card.
   * Auto-deducts without requiring card entry or gateway popups.
   */
  async chargeSavedCard(payload: {
    /** A hint pack id. */
    packageId?: string;
    planTier?: 'premium' | 'premium-intro';
  }): Promise<{
    success: boolean;
    verified?: boolean;
    firstVerifiedForAnalytics?: boolean;
    transaction?: {
      transactionId: string;
      eventId: string;
      planName: string;
      billingPeriod: string;
      value: number;
      currency: 'LKR';
      orderType: string;
      isCardUpdate: boolean;
      /** Hint packs only: how many hints the order adds. */
      hints?: number;
    };
    message: string;
    orderId?: string;
    newBalance?: number;
    hintsAdded?: number;
    addonHintsBalance?: number | null;
    planTier?: string;
    scheduledPlanTier?: string;
    cardMasked?: string;
  }> {
    const res = await fetch(`${this.baseUrl}/v1/payments/payhere/charge-saved-card`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Auto-charge failed');
    }

    return data;
  }

  /**
   * User self-service retry for a past-due subscription charge on saved card.
   * Pro/Premium users may pass planTier='basic' to switch down to Basic and settle.
   */
  async retryMySubscription(planTier?: 'basic'): Promise<{ success: boolean; msg: string }> {
    const res = await fetch(`${this.baseUrl}/v1/subscriptions/retry`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify(planTier ? { planTier } : {}),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Automatic card charge failed. Please update your card.');
    }

    return data;
  }
  async cancelSubscription(subscriptionId?: string, reason?: string): Promise<{ success: boolean; msg: string }> {
    const res = await fetch(`${this.baseUrl}/v1/subscriptions/cancel`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({ subscriptionId, reason }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to cancel subscription');
    }

    return data;
  }

  /**
   * User self-service cancellation of active mobile airtime carrier billing (Dialog / Mobitel).
   */
  async cancelTelcoSubscription(): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${this.baseUrl}/v1/auth/telco/unsubscribe`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to cancel mobile carrier subscription');
    }

    return data;
  }

  /**
   * Reactivate mobile airtime carrier billing subscription.
   */
  async reactivateTelcoSubscription(): Promise<{ success: boolean; message: string; requiresPin?: boolean; referenceNo?: string }> {
    const res = await fetch(`${this.baseUrl}/v1/auth/telco/reactivate`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to reactivate mobile subscription');
    }

    return data;
  }

  /**
   * Verifies OTP PIN for reactivating daily mobile subscription.
   */
  async verifyReactivateTelcoPin(code: string): Promise<{ success: boolean; message: string }> {
    const res = await fetch(`${this.baseUrl}/v1/auth/telco/reactivate-verify`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({ code }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to verify verification code.');
    }

    return data;
  }

  /**
   * Admin: List all subscribers and overall revenue stats.
   */
  async getAdminSubscriptions(include?: AdminSubscriptionsList[]): Promise<AdminSubscriptionsResponse> {
    // `include` limits which lists are returned (stats + counts always come back)
    const qs = include && include.length > 0 ? `?include=${include.join(',')}` : '';
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions${qs}`, {
      method: 'GET',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to fetch admin subscribers');
    }

    return data;
  }

  /**
   * Admin: Update daily Telco subscription rate (e.g. LKR 12/day).
   */
  /**
   * Admin: stats + tab counts + ONE server-paged list (default 10 rows per page).
   */
  async getAdminSubscriptionsPage(opts: {
    list: 'subscriptions' | 'telco' | 'renewals' | 'topups';
    page: number;
    pageSize: number;
    search?: string;
    status?: string;
    tier?: string;
  }): Promise<AdminSubscriptionsResponse & {
    items: any[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
  }> {
    const qs = new URLSearchParams({ list: opts.list, page: String(opts.page), pageSize: String(opts.pageSize) });
    if (opts.search) qs.set('search', opts.search);
    if (opts.status && opts.status !== 'ALL') qs.set('status', opts.status);
    if (opts.tier && opts.tier !== 'ALL') qs.set('tier', opts.tier);
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions?${qs.toString()}`, {
      method: 'GET',
      headers: this.getAuthHeaders(),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to fetch admin subscribers');
    }
    return data;
  }

  async updateTelcoDailyRate(dailyPriceLkr: number): Promise<{
    success: boolean;
    telcoDailyPriceLkr: number;
    telcoRateHistory: Array<{ rateLkr: number; effectiveFrom: string }>;
    message: string;
  }> {
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions/telco-rate`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify({ dailyPriceLkr }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to update Telco daily rate');
    }

    return data;
  }

  /**
   * Admin: List orders with filters (subscription renewals, talk-time top-ups, initial subscriptions).
   */
  async getAdminOrders(type: string = 'ALL', limit: number = 100): Promise<any[]> {
    const query = new URLSearchParams({ type, limit: String(limit) });
    const res = await fetch(`${this.baseUrl}/v1/admin/orders?${query.toString()}`, {
      method: 'GET',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to fetch admin orders');
    }

    return data.orders || [];
  }

  /**
   * Admin: View payment history for a subscription.
   */
  async getSubscriptionPayments(subscriptionId: string): Promise<any[]> {
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions/${subscriptionId}/payments`, {
      method: 'GET',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to fetch payments');
    }

    return data.payments || [];
  }

  /**
   * Admin: Retry failed subscription charge.
   */
  async retrySubscription(subscriptionId: string): Promise<{ success: boolean; msg: string }> {
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions/${subscriptionId}/retry`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to retry charge');
    }

    return data;
  }

  /**
   * Admin: Cancel user subscription.
   */
  async adminCancelSubscription(subscriptionId: string): Promise<{ success: boolean; msg: string }> {
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions/${subscriptionId}/cancel`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to cancel subscription');
    }

    return data;
  }

  /**
   * Admin: Trigger on-demand reconciliation of past-due subscriptions and quotas.
   */
  async reconcileSubscriptions(): Promise<{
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
  }> {
    const res = await fetch(`${this.baseUrl}/v1/admin/subscriptions/reconcile`, {
      method: 'POST',
      headers: this.getAuthHeaders(),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to trigger reconciliation');
    }

    return data;
  }

  /**
   * Resilient Payment Verification:
   * Direct verification against PayHere Gateway via backend recovery engine.
   * Ensures instant plan activation even after server restart or missed webhook.
   */
  async verifyOrder(orderId: string): Promise<{
    success: boolean;
    verified?: boolean;
    firstVerifiedForAnalytics?: boolean;
    status: string;
    message: string;
    order?: any;
    transaction?: {
      transactionId: string;
      eventId: string;
      planName: string;
      billingPeriod: string;
      value: number;
      currency: 'LKR';
      orderType: string;
      isCardUpdate: boolean;
      /** Hint packs only: how many hints the order adds. */
      hints?: number;
    };
  }> {
    try {
      const rawOrder = (orderId || '').toString().trim();
      const cleanOrderId = (rawOrder.includes(',') ? rawOrder.split(',')[0] : rawOrder)
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '');

      if (!cleanOrderId) {
        return {
          success: false,
          verified: false,
          status: 'INVALID_ORDER_ID',
          message: 'Invalid order identifier provided.',
        };
      }

      const res = await fetch(`${this.baseUrl}/v1/payments/payhere/verify-order/${encodeURIComponent(cleanOrderId)}`, {
        method: 'POST',
        headers: this.getAuthHeaders(),
      });

      const data = await res.json();
      return data;
    } catch (err: any) {
      return {
        success: false,
        verified: false,
        status: 'NETWORK_ERROR',
        message: toUserMessage(err, 'Network error verifying order'),
      };
    }
  }

  /**
   * Polls server-side order verification up to `maxAttempts` when PayHere webhook/retrieval
   * is momentarily still `PENDING_AT_GATEWAY` right after browser redirect or popup completion.
   */
  /**
   * Admin: reconcile any learner's order with PayHere (the learner endpoint only reaches the
   * caller's own orders). The admin fetch interceptor adds x-admin-token.
   */
  async adminVerifyOrder(orderId: string): Promise<{ success: boolean; status?: string; message?: string }> {
    const cleanOrderId = (orderId || '').toString().split(',')[0].trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const res = await fetch(`${this.baseUrl}/v1/admin/orders/${encodeURIComponent(cleanOrderId)}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'Failed to verify order with gateway.');
    return data;
  }

  async verifyOrderWithRetry(
    orderId: string,
    maxAttempts: number = 4,
    delayMs: number = 1400
  ) {
    let lastResult = await this.verifyOrder(orderId);
    for (let attempt = 1; attempt < maxAttempts; attempt++) {
      if (
        lastResult.verified ||
        lastResult.status === 'ALREADY_COMPLETED' ||
        lastResult.status === 'RECONCILED_SUCCESS' ||
        lastResult.status === 'PAYMENT_FAILED' ||
        lastResult.status === 'NOT_FOUND'
      ) {
        return lastResult;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      lastResult = await this.verifyOrder(orderId);
    }
    return lastResult;
  }
}

export const paymentApi = new PaymentApiService();
