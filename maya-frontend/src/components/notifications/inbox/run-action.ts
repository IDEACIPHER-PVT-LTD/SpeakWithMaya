import { router } from 'expo-router';
import { InboxStore, YourWeekStore } from '@/services/notifications/inbox-store';
import type { InboxItem } from '@/services/notifications/inbox-model';
import { safeAppLink } from '@/services/notifications/push-link';
import { openPremiumSheet, PremiumStore } from '@/services/store/premium-store';

/** What tapping an in-app message does. It is always marked read first. */
export function runInboxAction(item: InboxItem): void {
  void InboxStore.read(item.id);
  const action = item.action;
  if (!action) return;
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
  }
}
