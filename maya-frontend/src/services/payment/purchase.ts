import { paymentApi } from './payment-api';
import { payHereGateway } from './payhere-gateway';
import { mayaAlert } from '@/components/ui/alert-modal';
import {
  resolvePlanAnalyticsDetails,
  trackSelectPlan,
  trackBeginCheckout,
  trackVerifiedPurchase,
  trackPaymentFailed,
  trackPaymentCancelled,
} from '@/utils/analytics';
import { formatLkr } from './billing-api';

export type PurchaseOutcome = 'success' | 'cancelled' | 'failed' | 'pending';

export interface PurchaseItem {
  /** 'premium', 'premium-intro' or a hint pack id. */
  id: string;
  kind: 'premium' | 'hints';
  /** Shown in the confirm dialog, e.g. "Premium" or "Value Pack (60 hints)". */
  label: string;
  /** What is charged now. */
  amountLkr: number;
  /** e.g. "/ month" for Premium, "" for a one-time pack. */
  period?: string;
}

function trackVerified(tx: any) {
  trackVerifiedPurchase({
    transaction_id: tx.transactionId,
    event_id: tx.eventId,
    plan_name: tx.planName,
    billing_period: tx.billingPeriod,
    value: tx.value,
    currency: 'LKR',
  });
}

/**
 * Buys Premium or a hint pack: 1-click with the saved card when there is one (after a confirm),
 * otherwise the PayHere checkout. Shows its own alerts for failures. Returns what happened.
 * The server decides the real price (e.g. whether the intro offer still applies).
 */
export async function purchase(item: PurchaseItem): Promise<PurchaseOutcome> {
  const analytics = resolvePlanAnalyticsDetails({
    planId: item.id,
    planName: item.kind === 'premium' ? 'Premium' : item.label,
    amount: item.amountLkr,
    billingPeriod: item.kind === 'premium' ? 'monthly' : 'one_time',
  });
  trackSelectPlan(analytics);
  const priceText = `${formatLkr(item.amountLkr)}${item.period ? ` ${item.period}` : ''}`;

  try {
    // 1. Saved card: confirm, then charge without opening the gateway
    const sub = await paymentApi.getMySubscription().catch(() => null);
    if (sub?.can_auto_charge && sub?.customer_token) {
      const cardDisplay = sub.card_masked ? `card ending in ${sub.card_masked.slice(-4)}` : 'your saved card';
      const confirmed = await mayaAlert.confirm({
        title: item.kind === 'premium' ? 'Upgrade to Premium' : 'Buy hints',
        message: `Charge ${priceText} to ${cardDisplay} for ${item.label}?`,
        confirmText: 'Confirm & Pay',
        cancelText: 'Cancel',
        type: 'info',
      });
      if (!confirmed) return 'cancelled';
      trackBeginCheckout(analytics);
      try {
        const res = await paymentApi.chargeSavedCard(
          item.kind === 'premium' ? { planTier: item.id as 'premium' | 'premium-intro' } : { packageId: item.id },
        );
        if (res.verified && res.transaction && res.firstVerifiedForAnalytics !== false) trackVerified(res.transaction);
        return 'success';
      } catch (err: any) {
        trackPaymentFailed(analytics);
        await mayaAlert.error(err?.message || 'Payment failed. Please try again.', 'Payment Error');
        return 'failed';
      }
    }

    // 2. PayHere checkout
    const params = await paymentApi.getCheckoutParams(item.id);
    const checkoutAnalytics = { ...analytics, value: Number(params.amount) || analytics.value };
    trackBeginCheckout({ ...checkoutAnalytics, transaction_id: params.order_id });
    const result = await payHereGateway.startPayment(params);

    if (result.status === 'completed') {
      const orderId = result.orderId || params.order_id;
      const verify = await paymentApi.verifyOrderWithRetry(orderId);
      if (verify.verified && verify.transaction) {
        if (verify.firstVerifiedForAnalytics !== false) trackVerified(verify.transaction);
        return 'success';
      }
      if (verify.status === 'PAYMENT_FAILED') {
        trackPaymentFailed({ ...checkoutAnalytics, transaction_id: orderId });
        await mayaAlert.error(verify.message || 'Your payment could not be completed.', 'Payment Failed');
        return 'failed';
      }
      await mayaAlert.alert(
        'Your payment is still being confirmed. It will show on your account in a moment.',
        'Payment Processing',
        'info',
      );
      return 'pending';
    }
    if (result.status === 'dismissed') {
      trackPaymentCancelled({ ...checkoutAnalytics, transaction_id: params.order_id });
      return 'cancelled';
    }
    trackPaymentFailed({ ...checkoutAnalytics, transaction_id: params.order_id });
    await mayaAlert.error(result.error || 'Payment was not completed. Please try again.', 'Payment Error');
    return 'failed';
  } catch (err: any) {
    await mayaAlert.error(err?.message || 'Could not start the payment.', 'Checkout Error');
    return 'failed';
  }
}

/**
 * Web only: PayHere's Premium checkout leaves the app and comes back to the same page with
 * ?payment=success|cancelled&order_id=... This verifies the order and shows the result.
 * Returns 'none' when the URL has no payment result.
 */
export async function handlePaymentReturnFromUrl(): Promise<PurchaseOutcome | 'none'> {
  if (typeof window === 'undefined' || !window.location?.search) return 'none';
  const q = new URLSearchParams(window.location.search);
  const status = q.get('payment');
  const rawOrder = q.get('order_id');
  if (!status) return 'none';
  const orderId = rawOrder ? rawOrder.split(',')[0].trim() : undefined;
  // Clean the URL so a reload does not repeat this
  window.history.replaceState({}, document.title, window.location.pathname);

  if (status === 'cancelled') {
    trackPaymentCancelled(orderId ? { transaction_id: orderId } : undefined);
    return 'cancelled';
  }
  if (status !== 'success' || !orderId) return 'none';

  const verify = await paymentApi.verifyOrderWithRetry(orderId);
  if (verify.verified && verify.transaction) {
    if (verify.firstVerifiedForAnalytics !== false) trackVerified(verify.transaction);
    return 'success';
  }
  if (verify.status === 'PAYMENT_FAILED') {
    trackPaymentFailed({ transaction_id: orderId });
    await mayaAlert.error(verify.message || 'Your payment could not be completed.', 'Payment Failed');
    return 'failed';
  }
  await mayaAlert.alert(
    'Your payment is still being confirmed. It will show on your account in a moment.',
    'Payment Processing',
    'info',
  );
  return 'pending';
}
