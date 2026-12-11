import { paymentApi } from './payment-api';
import { OnboardingStore } from '../store/onboarding-store';
import { openPurchaseSuccess, PremiumStore } from '../store/premium-store';
import { notifyStatsChanged } from '../stats-events';
import { mayaAlert } from '@/components/ui/alert-modal';
import { trackVerifiedPurchase } from '@/utils/analytics';

/**
 * Late purchase confirmation (web).
 *
 * After PayHere reports success, the purchase flow checks the order for a few seconds. When
 * PayHere's server notification is slower than that, the order is still pending and the
 * `purchase` event would never be sent. This keeps checking the order in the background (and
 * again on the next app load) and sends the event once the server confirms the payment.
 *
 * Success only: a late failure or a missing order is dropped without any event.
 * No duplicates: the server returns firstVerifiedForAnalytics once per order, and
 * trackVerifiedPurchase also skips a transaction id it has already sent.
 */

const STORAGE_KEY = 'maya_pending_purchase_orders_v1';
/** A saved order older than this is dropped (PayHere confirms within minutes). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Waits between checks: about 3 minutes in all. After that the order stays saved for the next app load. */
export const RETRY_DELAYS_MS = [5_000, 10_000, 15_000, 30_000, 30_000, 30_000, 60_000];

/** Server statuses after which checking again cannot lead to a success. */
const FINAL_STATUSES = new Set(['PAYMENT_FAILED', 'NOT_FOUND', 'INVALID_ORDER_ID']);

interface PendingOrder {
  orderId: string;
  userId: string | null;
  savedAt: number;
}

const watching = new Set<string>();

export interface VerifiedTransaction {
  transactionId: string;
  eventId?: string;
  planName: string;
  billingPeriod?: string;
  value: number;
  /** Hint packs only: how many hints the order adds. */
  hints?: number;
}

/** Sends the `purchase` event for an order the server has verified. */
export function trackVerified(tx: VerifiedTransaction): void {
  trackVerifiedPurchase({
    transaction_id: tx.transactionId,
    event_id: tx.eventId,
    plan_name: tx.planName,
    billing_period: tx.billingPeriod || '',
    value: tx.value,
    currency: 'LKR',
  });
}

function hasStorage(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function currentUserId(): string | null {
  return OnboardingStore.getState().user?.id ?? null;
}

function readPending(): PendingOrder[] {
  if (!hasStorage()) return [];
  try {
    const list = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((p) => p && typeof p.orderId === 'string') : [];
  } catch {
    return [];
  }
}

function writePending(list: PendingOrder[]): void {
  if (!hasStorage()) return;
  try {
    if (list.length) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage full or blocked: the in-page check still runs
  }
}

function remember(orderId: string): void {
  const list = readPending().filter((p) => p.orderId !== orderId);
  list.push({ orderId, userId: currentUserId(), savedAt: Date.now() });
  writePending(list);
}

function forget(orderId: string): void {
  writePending(readPending().filter((p) => p.orderId !== orderId));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function pendingPopupOpen(): boolean {
  return PremiumStore.getState().sheet?.kind === 'paymentPending';
}

async function onConfirmed(tx: VerifiedTransaction, firstConfirmation: boolean): Promise<void> {
  // Show the success popup unless the user has already seen it for this order
  if (firstConfirmation || pendingPopupOpen()) {
    // Same success popup as an on-time payment
    const isHints = /^hint/i.test(tx.planName || '');
    await openPurchaseSuccess(isHints ? { kind: 'hints', added: tx.hints } : { kind: 'premium' });
  } else {
    // Another check already told the user about this order: only refresh the plan
    await PremiumStore.refresh();
  }
  notifyStatsChanged();
}

async function watch(orderId: string): Promise<void> {
  try {
    for (const delay of RETRY_DELAYS_MS) {
      await sleep(delay);
      const res = await paymentApi.verifyOrder(orderId);
      if (res.verified && res.transaction) {
        forget(orderId);
        const first = res.firstVerifiedForAnalytics !== false;
        if (first) trackVerified(res.transaction);
        await onConfirmed(res.transaction, first);
        return;
      }
      // Completed but not a purchase (a card update), or a final failure: stop, no event
      if (res.success || FINAL_STATUSES.has(res.status)) {
        forget(orderId);
        if (pendingPopupOpen()) {
          PremiumStore.close();
          if (res.status === 'PAYMENT_FAILED') {
            await mayaAlert.error(res.message || 'Your payment could not be completed.', 'Payment Failed');
          }
        }
        return;
      }
    }
    // Still pending: keep it saved so the next app load checks again, and say it is slow
    const sheet = PremiumStore.getState().sheet;
    if (sheet?.kind === 'paymentPending') PremiumStore.open({ ...sheet, slow: true });
  } finally {
    watching.delete(orderId);
  }
}

/**
 * Call when PayHere reported success but the server has not confirmed the order yet.
 * Saves the order and checks it in the background until it is confirmed or fails.
 */
export function watchPendingPurchase(orderId: string | undefined | null): void {
  const id = (orderId || '').split(',')[0].trim();
  if (!id || !hasStorage()) return;
  remember(id);
  if (watching.has(id)) return;
  watching.add(id);
  void watch(id);
}

/**
 * Call once the user is signed in (app load): checks again any order that was still pending
 * when the page closed. Orders saved by another account on this browser are left alone.
 */
export function resumePendingPurchases(): void {
  if (!hasStorage()) return;
  const now = Date.now();
  const list = readPending();
  const fresh = list.filter((p) => now - p.savedAt < MAX_AGE_MS);
  if (fresh.length !== list.length) writePending(fresh);

  const userId = currentUserId();
  for (const p of fresh) {
    if (p.userId && userId && p.userId !== userId) continue;
    if (watching.has(p.orderId)) continue;
    watching.add(p.orderId);
    void watch(p.orderId);
  }
}
