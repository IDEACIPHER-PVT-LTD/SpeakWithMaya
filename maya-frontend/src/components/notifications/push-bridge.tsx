import { useEffect } from 'react';
import { router } from 'expo-router';
import { OnboardingStore } from '@/services/store/onboarding-store';
import {
  addNotificationOpenListener,
  enablePush,
  forgetThisDevice,
  getPushPermission,
  syncPushToken,
  unregisterCurrentDevice,
} from '@/services/notifications/push';
import { reportNotificationEvent } from '@/services/notifications/notifications-api';
import { runWhenSignedIn } from '@/services/notifications/when-signed-in';

/**
 * Keeps this device's push token registered while signed in, and handles taps on notifications:
 * reports the open and goes to the in-app link. Renders nothing.
 */
export function PushBridge() {
  useEffect(() => {
    let syncedFor: string | null = null;
    const sync = (token: string | null) => {
      if (!token || token === syncedFor) return;
      syncedFor = token;
      syncPushToken();
    };
    sync(OnboardingStore.getState().accessToken);
    const unsubStore = OnboardingStore.subscribe((s) => {
      if (s.accessToken) return sync(s.accessToken);
      // Signed out by any path (logout, expired or revoked session): this device stops getting
      // the old account's pushes. logout() has already told the backend; this is the local half.
      if (syncedFor) forgetThisDevice();
      syncedFor = null;
    });

    const unsubOpen = addNotificationOpenListener((link, logId) => {
      // A tap can start the app before the saved sign-in has loaded: report once it has.
      if (logId) {
        runWhenSignedIn(
          () => OnboardingStore.getState().accessToken,
          (listener) => OnboardingStore.subscribe(() => listener()),
          () => reportNotificationEvent(logId, 'opened'),
        );
      }
      const current =
        typeof window !== 'undefined' && window.location ? window.location.pathname + window.location.search : null;
      if (link !== current) router.push(link as never);
    });

    if (__DEV__) {
      (globalThis as any).__mayaPush = {
        getPushPermission,
        enablePush,
        syncPushToken,
        unregisterCurrentDevice,
        /** Dev only: your account id, for sending yourself a test push from the admin endpoint. */
        userId: () => OnboardingStore.getState().user?.id ?? null,
      };
    }

    return () => {
      unsubStore();
      unsubOpen();
    };
  }, []);

  return null;
}
