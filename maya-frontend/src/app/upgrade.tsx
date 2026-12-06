import React, { useEffect } from 'react';
import { View, ActivityIndicator, Platform } from 'react-native';
import { router } from 'expo-router';
import { openPremiumSheet, PremiumStore } from '@/services/store/premium-store';
import { handlePaymentReturnFromUrl } from '@/services/payment/purchase';
import { notifyStatsChanged } from '@/services/stats-events';
import { mayaAlert } from '@/components/ui/alert-modal';

/**
 * The old /upgrade page is now the Premium popup. This route stays so old links, bookmarks,
 * SMS links and PayHere return URLs (/upgrade?payment=...&order_id=...) keep working:
 * it finishes a PayHere return if there is one, then goes to the dashboard with the popup open.
 */
export default function UpgradeRedirect() {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const outcome = Platform.OS === 'web' ? await handlePaymentReturnFromUrl() : 'none';
      if (cancelled) return;
      router.replace('/(tabs)/dashboard');
      if (outcome === 'success') {
        await PremiumStore.refresh();
        notifyStatsChanged();
        await mayaAlert.success('Premium is active. Enjoy unlimited practice with Maya!', 'Welcome to Premium');
      } else if (outcome === 'none' || outcome === 'cancelled') {
        setTimeout(() => openPremiumSheet('upgrade_link'), 350);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' }}>
      <ActivityIndicator color="#2B5BFF" />
    </View>
  );
}
