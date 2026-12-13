import { router } from 'expo-router';
import { InboxStore, YourWeekStore } from '@/services/notifications/inbox-store';
import type { InboxAction, InboxItem } from '@/services/notifications/inbox-model';
import { safeAppLink } from '@/services/notifications/push-link';
import { openPremiumSheet, PremiumStore } from '@/services/store/premium-store';
import { paymentApi } from '@/services/payment/payment-api';
import { mayaAlert } from '@/components/ui/alert-modal';

const ACCOUNT = '/(tabs)/account';

/**
 * Pays a late Premium charge on the saved card, the same way Home and Account do. When it fails,
 * Account opens so the learner can change the card. The payment item leaves Home by itself once
 * the backend sees the payment.
 */
async function payNow(): Promise<void> {
  try {
    const res = await paymentApi.retryMySubscription();
    await mayaAlert.success(res.msg || 'Payment successful.', 'Payment successful');
  } catch (err: any) {
    await mayaAlert.error(err?.message || 'The payment did not go through. Please change your card.', 'Payment failed');
    router.push(ACCOUNT as never);
  }
}

async function run(action: InboxAction, item: InboxItem): Promise<void> {
  switch (action.kind) {
    case 'week':
      YourWeekStore.open(item);
      return;
    case 'premium':
      openPremiumSheet('inbox');
      return;
    case 'hint_packs':
      PremiumStore.open({ kind: 'hints', source: 'inbox' });
      return;
    case 'route':
      router.push((safeAppLink(action.target) ?? '/dashboard') as never);
      return;
    case 'pay':
      await payNow();
      return;
    case 'change_card':
      router.push(ACCOUNT as never);
      return;
  }
}

/** What tapping an in-app message does. It is always marked read first. */
export async function runInboxAction(item: InboxItem): Promise<void> {
  void InboxStore.read(item.id);
  if (item.action) await run(item.action, item);
}

/** The item's second button (payload.secondary, e.g. "Change card" next to "Pay now"). */
export function secondaryAction(item: InboxItem): { kind: InboxAction['kind']; label: string } | null {
  const s = (item.payload as { secondary?: { kind?: unknown; label?: unknown } } | null)?.secondary;
  return s && typeof s.kind === 'string' && typeof s.label === 'string' ? { kind: s.kind as InboxAction['kind'], label: s.label } : null;
}

export async function runSecondaryAction(item: InboxItem): Promise<void> {
  const s = secondaryAction(item);
  if (!s) return;
  void InboxStore.read(item.id);
  await run({ kind: s.kind }, item);
}
