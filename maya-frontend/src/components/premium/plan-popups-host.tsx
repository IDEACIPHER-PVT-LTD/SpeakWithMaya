import React, { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useOnboardingStore } from '@/services/store/onboarding-store';
import { PremiumStore, openPurchaseSuccess, usePremiumState } from '@/services/store/premium-store';
import { billingApi, DEFAULT_PREMIUM, type MyPlan, type PlanAnnouncementKind } from '@/services/payment/billing-api';
import { notifyStatsChanged } from '@/services/stats-events';
import { PremiumSheet } from './premium-sheet';
import { handlePaymentReturnFromUrl } from '@/services/payment/purchase';
import { resumePendingPurchases } from '@/services/payment/pending-purchase-tracker';
import { HintPacksSheet } from './hint-packs-sheet';
import { PlanAnnouncementModal } from './plan-announcement-modal';
import { PurchaseSuccessModal } from './purchase-success-modal';
import { PaymentPendingModal } from './payment-pending-modal';
import { ComplaintReplyModal } from '@/components/complaints/complaint-reply-modal';
import { authService, pickUnseenComplaintReply } from '@/services/auth/auth-service';
import { reportNotificationEvent } from '@/services/notifications/notifications-api';

/** Screens where the one-time plan announcement may pop up (the main app tabs, not calls or onboarding). */
function isAnnouncementScreen(path: string): boolean {
  return /^\/(\(tabs\)\/)?(dashboard|roadmap|history|account)\b/.test(path) || path === '/';
}

/** Sample data for the dev-only popup preview (?previewPopup=...). */
function previewPlan(kind: string): MyPlan {
  const premiumUser = kind === 'plan_moved' || kind === 'premium_active';
  const announcement =
    kind === 'plan_moved' || kind === 'plan_moved_3m' || kind === 'plan_moved_pro'
      ? {
          kind: 'plan_moved' as PlanAnnouncementKind,
          fromPlan: kind === 'plan_moved_3m' ? '3-months-pro' : kind === 'plan_moved_pro' ? 'pro' : 'basic',
          fromPlanLabel: kind === 'plan_moved_3m' ? '3 Months Pro' : kind === 'plan_moved_pro' ? 'Pro' : 'Basic',
        }
      : kind === 'meet_premium'
        ? { kind: 'meet_premium' as PlanAnnouncementKind, fromPlan: null, fromPlanLabel: 'your previous plan' }
        : null;
  const isPrem = premiumUser || kind.startsWith('plan_moved');
  return {
    plan: {
      tier: isPrem ? 'premium' : 'starter',
      status: 'active',
      isPremium: isPrem,
      isTrial: false,
      unlimitedMinutes: isPrem,
      minutesBalance: isPrem ? 0 : 5,
      periodEndsAt: new Date(Date.now() + 21 * 86400000).toISOString(),
    },
    hints: { monthly: isPrem ? 42 : 0, bought: 5, total: isPrem ? 47 : 5, perMonth: 50, starterPerCall: 2 },
    premium: { ...DEFAULT_PREMIUM },
    introOfferAvailable: !isPrem,
    nextCharge: isPrem
      ? {
          amountLkr: 3600,
          isIntro: false,
          introChargesLeft: 0,
          date: new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10),
          status: 'ACTIVE',
          cardMasked: '************4242',
        }
      : null,
    hintPacks: [
      { id: 'hints-20', name: 'Starter Pack', hints: 20, priceLkr: 300 },
      { id: 'hints-60', name: 'Value Pack', hints: 60, priceLkr: 750 },
      { id: 'hints-150', name: 'Power Pack', hints: 150, priceLkr: 1500 },
    ],
    announcement,
  };
}

/** Dev builds and localhost only: popup previews never run in production. */
function previewAllowed(): boolean {
  if (typeof __DEV__ !== 'undefined' && __DEV__) return true;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return ['localhost', '127.0.0.1'].includes(window.location.hostname);
  }
  return false;
}

/**
 * Renders the Premium popup, the hint packs popup and the one-time plan announcement for the
 * whole app. Mounted once in the root layout. Loads the plan summary when the learner signs in.
 *
 * Dev preview (local only): open any app URL with ?previewPopup=<name>, where name is one of
 * premium, premium_active, premium_daily_limit, hints, hints_limit, plan_moved, plan_moved_pro,
 * plan_moved_3m, meet_premium, purchase_premium, purchase_hints, purchase_pending,
 * purchase_pending_hints, purchase_pending_slow. Uses sample data and never charges.
 * purchase_pending(_hints) shows "Confirming your payment", then the success popup a few seconds
 * later, as when PayHere's confirmation arrives late. purchase_pending_slow stays in the slow state.
 */
export function PlanPopupsHost() {
  const { myPlan, sheet, preview } = usePremiumState();
  const accessToken = useOnboardingStore().accessToken;
  const pathname = usePathname() || '';
  const announcedRef = useRef(false);
  const replyCheckedRef = useRef(false);

  // Dev preview from the URL
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !previewAllowed()) return;
    const name = new URLSearchParams(window.location.search).get('previewPopup');
    if (!name) return;
    PremiumStore.setPreviewPlan(previewPlan(name));
    if (name === 'purchase_premium') {
      PremiumStore.setPreviewPlan(previewPlan('premium_active'));
      PremiumStore.open({ kind: 'purchaseSuccess', purchase: { kind: 'premium' } });
    } else if (name === 'purchase_pending_slow') {
      PremiumStore.open({ kind: 'paymentPending', purchase: { kind: 'premium' }, slow: true });
    } else if (name === 'purchase_pending' || name === 'purchase_pending_hints') {
      const hints = name === 'purchase_pending_hints';
      if (!hints) PremiumStore.setPreviewPlan(previewPlan('premium_active'));
      PremiumStore.open({ kind: 'paymentPending', purchase: hints ? { kind: 'hints' } : { kind: 'premium' } });
      // A late confirmation does not know the hint count, so none is passed here
      setTimeout(() => {
        PremiumStore.open({ kind: 'purchaseSuccess', purchase: hints ? { kind: 'hints' } : { kind: 'premium' } });
      }, 5000);
    } else if (name === 'purchase_hints') {
      PremiumStore.open({ kind: 'purchaseSuccess', purchase: { kind: 'hints', added: 60, packName: 'Value Pack' } });
    } else if (name.startsWith('premium')) {
      PremiumStore.open({ kind: 'premium', reason: name === 'premium_daily_limit' ? 'daily_limit' : undefined });
    } else if (name.startsWith('hints')) {
      PremiumStore.open({ kind: 'hints', reason: name === 'hints_limit' ? 'hint_limit' : undefined });
    } else if (name.startsWith('plan_moved') || name === 'meet_premium') {
      const p = previewPlan(name);
      PremiumStore.open({ kind: 'announcement', announcement: p.announcement!.kind, fromPlanLabel: p.announcement!.fromPlanLabel });
    }
    announcedRef.current = true;
  }, []);

  // Web: coming back from PayHere's Premium checkout (pages with their own handler are skipped)
  useEffect(() => {
    if (Platform.OS !== 'web' || !accessToken) return;
    if (/personalized-plan|\/account|\/admin|\/upgrade/.test(pathname)) return;
    void handlePaymentReturnFromUrl().then(async (outcome) => {
      if (outcome === 'success') {
        await openPurchaseSuccess({ kind: 'premium' });
        notifyStatsChanged();
      }
    });
  }, [accessToken]);

  // Check again any payment that was still being confirmed when the page last closed
  useEffect(() => {
    if (Platform.OS !== 'web' || !accessToken) return;
    resumePendingPurchases();
  }, [accessToken]);

  // Load the plan summary once signed in; clear it on sign-out
  useEffect(() => {
    if (PremiumStore.getState().preview) return;
    if (!accessToken) {
      PremiumStore.clear();
      announcedRef.current = false;
      replyCheckedRef.current = false;
      return;
    }
    if (pathname.startsWith('/admin')) return;
    void PremiumStore.refresh();
  }, [accessToken]);

  // Show the one-time announcement on a main app screen
  useEffect(() => {
    if (preview || announcedRef.current || sheet) return;
    const a = myPlan?.announcement;
    if (!a || !isAnnouncementScreen(pathname)) return;
    announcedRef.current = true;
    const t = setTimeout(() => {
      PremiumStore.open({ kind: 'announcement', announcement: a.kind, fromPlanLabel: a.fromPlanLabel });
    }, 900);
    return () => clearTimeout(t);
  }, [myPlan?.announcement?.kind, pathname, preview, sheet]);

  // After any plan announcement: show a complaint reply the learner hasn't seen yet (once per sign-in)
  useEffect(() => {
    if (preview || !accessToken || replyCheckedRef.current || sheet) return;
    if (!isAnnouncementScreen(pathname)) return;
    if (myPlan?.announcement && !announcedRef.current) return; // the plan announcement goes first
    let cancelled = false;
    const t = setTimeout(async () => {
      replyCheckedRef.current = true;
      const reply = pickUnseenComplaintReply(await authService.getMyComplaints());
      if (cancelled) {
        replyCheckedRef.current = false; // screen changed mid-check: try again on the next main screen
        return;
      }
      if (reply && !PremiumStore.getState().sheet) {
        PremiumStore.open({ kind: 'complaintReply', complaint: reply });
      }
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [accessToken, pathname, preview, sheet, myPlan?.announcement?.kind]);

  const close = () => PremiumStore.close();

  // The after-call offer reports how it ended: a purchase attempt is a click, closing it is a dismiss.
  const offerLogId = sheet?.kind === 'premium' ? sheet.offerLogId : undefined;
  const offerReportedRef = useRef<string | null>(null);
  const reportOffer = (event: 'clicked' | 'dismissed') => {
    if (!offerLogId || preview || offerReportedRef.current === offerLogId) return;
    offerReportedRef.current = offerLogId;
    void reportNotificationEvent(offerLogId, event);
  };
  const closePremium = () => {
    reportOffer('dismissed');
    close();
  };

  const closeComplaintReply = (complaintId: string) => {
    close();
    void authService.markComplaintReplySeen(complaintId);
  };

  /** Swaps the buy popup for the success popup, showing what the payment unlocked. */
  const afterPurchase = async (purchase: Parameters<typeof openPurchaseSuccess>[0]) => {
    close();
    await openPurchaseSuccess(purchase, { skipRefresh: preview });
    if (!preview) notifyStatsChanged();
  };

  const closeAnnouncement = () => {
    close();
    if (!preview) void billingApi.markAnnouncementSeen();
  };

  return (
    <>
      <PremiumSheet
        visible={sheet?.kind === 'premium'}
        onClose={closePremium}
        myPlan={myPlan}
        reason={sheet?.kind === 'premium' ? sheet.reason : undefined}
        preview={preview}
        onBuyHints={() => PremiumStore.open({ kind: 'hints', source: 'premium_sheet' })}
        onBuyStart={() => reportOffer('clicked')}
        onPurchased={(outcome) => {
          if (outcome === 'success') {
            void afterPurchase({ kind: 'premium' });
          } else if (outcome === 'pending') {
            // The "Confirming your payment" popup is already showing; keep it open
            void PremiumStore.refresh();
          }
        }}
      />
      <HintPacksSheet
        visible={sheet?.kind === 'hints'}
        onClose={close}
        myPlan={myPlan}
        reason={sheet?.kind === 'hints' ? sheet.reason : undefined}
        preview={preview}
        onSeePremium={() => PremiumStore.open({ kind: 'premium', source: 'hints_sheet', reason: 'hint_limit' })}
        onPurchased={(outcome, pack) => {
          if (outcome === 'success') {
            void afterPurchase({ kind: 'hints', added: pack.hints, packName: pack.name });
          } else if (outcome === 'pending') {
            // The "Confirming your payment" popup is already showing; keep it open
            void PremiumStore.refresh();
          }
        }}
      />
      {sheet?.kind === 'paymentPending' && (
        <PaymentPendingModal visible purchase={sheet.purchase} slow={sheet.slow} onClose={close} />
      )}
      {sheet?.kind === 'purchaseSuccess' && (
        <PurchaseSuccessModal visible purchase={sheet.purchase} myPlan={myPlan} onClose={close} />
      )}
      {sheet?.kind === 'complaintReply' && (
        <ComplaintReplyModal
          complaint={sheet.complaint}
          onClose={() => closeComplaintReply(sheet.complaint.id)}
          onPractice={() => {
            closeComplaintReply(sheet.complaint.id);
            router.navigate('/(tabs)/dashboard');
          }}
        />
      )}
      {sheet?.kind === 'announcement' && (
        <PlanAnnouncementModal
          visible
          kind={sheet.announcement}
          myPlan={myPlan}
          onClose={closeAnnouncement}
          onTryPremium={() => {
            if (!preview) void billingApi.markAnnouncementSeen();
            PremiumStore.open({ kind: 'premium', source: 'announcement' });
          }}
        />
      )}
    </>
  );
}
