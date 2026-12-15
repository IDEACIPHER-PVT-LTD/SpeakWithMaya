import { PermissionsAndroid, Platform } from 'react-native';
import {
  AuthorizationStatus,
  deleteToken,
  getInitialNotification,
  getMessaging,
  getToken,
  hasPermission,
  onNotificationOpenedApp,
  onTokenRefresh,
  requestPermission,
  type RemoteMessage,
} from '@react-native-firebase/messaging';
import type { PushPermission } from './push';
import { registerDevice, unregisterDevice } from './notifications-api';
import { safeAppLink } from './push-link';

const platform = Platform.OS === 'ios' ? 'ios' : 'android';
let lastToken: string | null = null;
let refreshUnsub: (() => void) | null = null;

export function needsHomeScreenInstall(): boolean {
  return false;
}

function toPermission(status: number): PushPermission {
  if (status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL) return 'granted';
  if (status === AuthorizationStatus.DENIED) return 'denied';
  return 'default';
}

async function androidNeedsRuntimePermission(): Promise<boolean> {
  return Platform.OS === 'android' && Number(Platform.Version) >= 33;
}

export async function getPushPermission(): Promise<PushPermission> {
  try {
    if (await androidNeedsRuntimePermission()) {
      const ok = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (!ok) return 'default'; // Android cannot tell "never asked" from "denied" without asking.
    }
    return toPermission(await hasPermission(getMessaging()));
  } catch {
    return 'unsupported';
  }
}

async function registerToken(): Promise<void> {
  const m = getMessaging();
  const token = await getToken(m);
  if (!token) return;
  await registerDevice(token, platform);
  if (lastToken && lastToken !== token) await unregisterDevice(lastToken).catch(() => {});
  lastToken = token;
  if (!refreshUnsub) {
    refreshUnsub = onTokenRefresh(m, (next) => {
      const old = lastToken;
      lastToken = next;
      registerDevice(next, platform)
        .then(() => (old && old !== next ? unregisterDevice(old) : undefined))
        .catch((err) => __DEV__ && console.warn('[Push] token refresh register failed', err));
    });
  }
}

export async function enablePush(): Promise<PushPermission> {
  try {
    if (await androidNeedsRuntimePermission()) {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (result !== PermissionsAndroid.RESULTS.GRANTED) return 'denied';
    }
    const permission = toPermission(await requestPermission(getMessaging()));
    if (permission === 'granted') await registerToken();
    return permission;
  } catch (err) {
    if (__DEV__) console.warn('[Push] enablePush failed', err);
    return getPushPermission();
  }
}

export async function syncPushToken(): Promise<void> {
  try {
    if ((await getPushPermission()) !== 'granted') return;
    await registerToken();
  } catch (err) {
    if (__DEV__) console.warn('[Push] syncPushToken failed', err);
  }
}

export async function unregisterCurrentDevice(): Promise<void> {
  refreshUnsub?.();
  refreshUnsub = null;
  try {
    const m = getMessaging();
    const token = lastToken ?? (await getToken(m).catch(() => null));
    lastToken = null;
    if (token) await unregisterDevice(token).catch(() => {});
    await deleteToken(m);
  } catch (err) {
    if (__DEV__) console.warn('[Push] unregister failed', err);
  }
}

/** Signed out without logout() (session expired or revoked): stop pushes on this phone. No call to our backend. */
export async function forgetThisDevice(): Promise<void> {
  refreshUnsub?.();
  refreshUnsub = null;
  if (!lastToken) return;
  lastToken = null;
  try {
    await deleteToken(getMessaging());
  } catch {}
}

export function addNotificationOpenListener(cb: (link: string, logId?: string) => void): () => void {
  const handle = (message: RemoteMessage | null) => {
    if (!message) return;
    const data = message.data ?? {};
    const link = safeAppLink(data.link) ?? '/';
    cb(link, typeof data.logId === 'string' ? data.logId : undefined);
  };
  let unsub: (() => void) | null = null;
  try {
    const m = getMessaging();
    getInitialNotification(m)
      .then((message) => {
        if (__DEV__) console.log('[Push] app started from a notification:', message ? JSON.stringify(message.data) : 'no');
        handle(message);
      })
      .catch((err) => {
        if (__DEV__) console.warn('[Push] getInitialNotification failed', err);
      });
    unsub = onNotificationOpenedApp(m, handle);
  } catch (err) {
    if (__DEV__) console.warn('[Push] open listener failed', err);
  }
  return () => unsub?.();
}
