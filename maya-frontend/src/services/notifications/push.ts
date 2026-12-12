/**
 * Push notifications for web, Android and iOS.
 *
 * Metro loads push.web.ts in the browser and push.native.ts on Android/iOS. This file only gives
 * TypeScript one module to resolve (same pattern as services/firebase/firebase.ts).
 */
export type PushPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export interface PushService {
  /** Current permission, without asking. */
  getPushPermission(): Promise<PushPermission>;
  /** Asks for permission (call from a user tap) and registers this device. Never throws. */
  enablePush(): Promise<PushPermission>;
  /** If permission is already granted, makes sure the backend has this device's current token. */
  syncPushToken(): Promise<void>;
  /** Local only: deletes this device's push token after a sign-out that did not go through logout(). */
  forgetThisDevice(): Promise<void>;
  /** Removes this device from the signed-in account. Call before signing out. */
  unregisterCurrentDevice(): Promise<void>;
  /** Calls `cb` when the learner opens the app from a notification. Returns an unsubscribe. */
  addNotificationOpenListener(cb: (link: string, logId?: string) => void): () => void;
  /** True on an iPhone/iPad browser tab: web push only works after "Add to Home Screen". */
  needsHomeScreenInstall(): boolean;
}

export {
  getPushPermission,
  enablePush,
  syncPushToken,
  unregisterCurrentDevice,
  forgetThisDevice,
  addNotificationOpenListener,
  needsHomeScreenInstall,
} from './push.web';
