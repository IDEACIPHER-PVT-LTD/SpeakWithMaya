import { useSyncExternalStore } from 'react';
import { billingApi, type MyPlan, type PlanAnnouncementKind } from '@/services/payment/billing-api';
import type { MyComplaint } from '@/services/auth/auth-service';
import { checkPremiumOffer } from '@/services/notifications/notifications-api';
import { createQueuedOffer } from './queued-offer';

/**
 * Which plan popup is open, plus the learner's plan summary from GET /v1/billing/me.
 * Any screen can open the Premium popup (it replaced the /upgrade page) or the hint packs popup.
 * The popups themselves are rendered once, by <PlanPopupsHost/> in the root layout.
 */
export type PlanSheet =
  | {
      kind: 'premium';
      source?: string;
      reason?: 'daily_limit' | 'hint_limit' | 'roadmap_locked' | 'feature';
      /** Set for the after-call offer: the server's log row, for reporting dismiss and click. */
      offerLogId?: string;
    }
  | { kind: 'hints'; source?: string; reason?: 'hint_limit' }
  | { kind: 'announcement'; announcement: PlanAnnouncementKind; fromPlanLabel?: string }
  | { kind: 'purchaseSuccess'; purchase: PurchasedItem }
  /** PayHere said success, the server has not confirmed yet. `slow`: still not confirmed after the in-page checks. */
  | { kind: 'paymentPending'; purchase: PurchasedItem; slow?: boolean }
  /** The team resolved one of the learner's complaints with a reply (shown once). */
  | { kind: 'complaintReply'; complaint: MyComplaint };

/** What a confirmed payment bought, for the success popup. */
export type PurchasedItem =
  | { kind: 'premium' }
  /** `added` is left out when the count is not known (a late confirmation). */
  | { kind: 'hints'; added?: number; packName?: string };

interface PremiumState {
  myPlan: MyPlan | null;
  loading: boolean;
  sheet: PlanSheet | null;
  /** Dev-only popup preview (?previewPopup=...): uses sample data, never charges. */
  preview: boolean;
}

let state: PremiumState = { myPlan: null, loading: false, sheet: null, preview: false };
const listeners = new Set<() => void>();

function set(patch: Partial<PremiumState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

let inFlight: Promise<MyPlan | null> | null = null;

/**
 * Premium popup to show on the call-complete screen (set when a call ends because minutes ran
 * out). Forgotten after 10 minutes, so it can't pop up on a later call's screen.
 */
const queuedAfterCall = createQueuedOffer<'daily_limit'>(10 * 60_000);

export const PremiumStore = {
  getState: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Reloads the plan summary (after a purchase, on app start). Errors keep the last value. */
  refresh(): Promise<MyPlan | null> {
    if (inFlight) return inFlight;
    set({ loading: true });
    inFlight = billingApi
      .getMyPlan()
      .then((myPlan) => {
        set({ myPlan, loading: false });
        return myPlan;
      })
      .catch(() => {
        set({ loading: false });
        return state.myPlan;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },

  setPreviewPlan(myPlan: MyPlan) {
    set({ myPlan, preview: true });
  },

  open(sheet: PlanSheet) {
    set({ sheet });
  },

  close() {
    set({ sheet: null });
  },

  /** The call ended for this reason; offer Premium once the complete screen has settled. */
  queueAfterCall(reason: 'daily_limit') {
    queuedAfterCall.set(reason);
  },

  /**
   * Opens the queued Premium popup, once, if the server agrees (it pauses the offer after repeated
   * dismissals). Does nothing if none is queued, the check fails, or another popup is open.
   */
  async openQueuedAfterCall(source: string): Promise<void> {
    const reason = queuedAfterCall.take();
    if (!reason) return;
    let offer: { show: boolean; logId?: string };
    try {
      offer = await checkPremiumOffer();
    } catch {
      return;
    }
    if (offer.show && !state.sheet) {
      set({ sheet: { kind: 'premium', source, reason, ...(offer.logId ? { offerLogId: offer.logId } : {}) } });
    }
  },

  clear() {
    queuedAfterCall.clear();
    set({ myPlan: null, sheet: null, preview: false });
  },
};

/** Opens the Premium popup (replaces router.push('/upgrade')). */
export function openPremiumSheet(source?: string, reason?: Extract<PlanSheet, { kind: 'premium' }>['reason']) {
  PremiumStore.open({ kind: 'premium', source, reason });
}

/** Opens the hint packs popup. */
export function openHintPacksSheet(source?: string, reason?: 'hint_limit') {
  PremiumStore.open({ kind: 'hints', source, reason });
}

/**
 * Shows what a confirmed payment unlocked. Reloads the plan summary first, so the popup shows
 * the learner's new minutes, hints and next payment.
 */
export async function openPurchaseSuccess(purchase: PurchasedItem, opts?: { skipRefresh?: boolean }) {
  if (!opts?.skipRefresh) await PremiumStore.refresh();
  PremiumStore.open({ kind: 'purchaseSuccess', purchase });
}

/** Shows the "Confirming your payment" popup (replaces whatever plan popup is open). */
export function openPaymentPending(purchase: PurchasedItem) {
  PremiumStore.open({ kind: 'paymentPending', purchase });
}

export function usePremiumState(): PremiumState {
  return useSyncExternalStore(PremiumStore.subscribe, PremiumStore.getState, PremiumStore.getState);
}
