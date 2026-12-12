import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  deleteToken,
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type Messaging,
} from 'firebase/messaging';
import type { PushPermission } from './push';
import { registerDevice, unregisterDevice } from './notifications-api';
import { safeAppLink } from './push-link';

const SW_PATH = '/firebase-messaging-sw.js';
const TOKEN_KEY = 'maya_push_token';

// Public client identifiers (not secrets). Must be written out in full so Expo inlines them.
const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};
const VAPID_KEY = process.env.EXPO_PUBLIC_FIREBASE_VAPID_KEY;

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // iPadOS reports itself as a Mac; touch support gives it away.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

export function needsHomeScreenInstall(): boolean {
  return isIosDevice() && !isStandalone();
}

let messagingPromise: Promise<Messaging | null> | null = null;

function messaging(): Promise<Messaging | null> {
  if (!messagingPromise) {
    messagingPromise = (async () => {
      if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('Notification' in window)) return null;
      if (!firebaseConfig.apiKey || !firebaseConfig.appId || !VAPID_KEY) return null;
      if (!(await isSupported().catch(() => false))) return null;
      const app: FirebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
      return getMessaging(app);
    })().catch((err) => {
      if (__DEV__) console.warn('[Push] web messaging unavailable', err);
      return null;
    });
  }
  return messagingPromise;
}

export async function getPushPermission(): Promise<PushPermission> {
  if (needsHomeScreenInstall()) return 'unsupported';
  if (!(await messaging())) return 'unsupported';
  return Notification.permission as PushPermission;
}

async function registerToken(m: Messaging): Promise<void> {
  const registration = await navigator.serviceWorker.register(SW_PATH);
  const token = await getToken(m, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
  if (!token) return;
  const previous = localStorage.getItem(TOKEN_KEY);
  await registerDevice(token, 'web');
  localStorage.setItem(TOKEN_KEY, token);
  if (previous && previous !== token) await unregisterDevice(previous).catch(() => {});
}

export async function enablePush(): Promise<PushPermission> {
  try {
    if (needsHomeScreenInstall()) return 'unsupported';
    const m = await messaging();
    if (!m) return 'unsupported';
    const result = (await Notification.requestPermission()) as PushPermission;
    if (result === 'granted') await registerToken(m);
    return result;
  } catch (err) {
    if (__DEV__) console.warn('[Push] enablePush failed', err);
    return typeof Notification !== 'undefined' ? (Notification.permission as PushPermission) : 'unsupported';
  }
}

export async function syncPushToken(): Promise<void> {
  try {
    if (needsHomeScreenInstall()) return;
    const m = await messaging();
    if (!m || Notification.permission !== 'granted') return;
    await registerToken(m);
  } catch (err) {
    if (__DEV__) console.warn('[Push] syncPushToken failed', err);
  }
}

export async function unregisterCurrentDevice(): Promise<void> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
  if (!token) return;
  localStorage.removeItem(TOKEN_KEY);
  try {
    await unregisterDevice(token);
  } catch (err) {
    if (__DEV__) console.warn('[Push] unregister failed', err);
  }
  try {
    const m = await messaging();
    if (m) await deleteToken(m);
  } catch {}
}

/**
 * Web taps: the service worker opens the link with `?push=<logId>` (added by the backend), so on
 * load we read that once and strip it from the address bar. A push that arrives while the page is
 * open is shown by onMessage as a normal browser notification; clicking it focuses the page.
 */
export function addNotificationOpenListener(cb: (link: string, logId?: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const url = new URL(window.location.href);
  const logId = url.searchParams.get('push');
  if (logId) {
    url.searchParams.delete('push');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    // Already on the target page: report the open without navigating.
    setTimeout(() => cb(url.pathname + url.search, logId), 0);
  }

  let unsubscribe: (() => void) | null = null;
  let cancelled = false;
  messaging().then((m) => {
    if (!m || cancelled) return;
    unsubscribe = onMessage(m, (payload) => {
      const link = safeAppLink(payload.data?.link) ?? '/';
      const id = payload.data?.logId;
      if (Notification.permission !== 'granted' || !payload.notification?.title) return;
      const n = new Notification(payload.notification.title, {
        body: payload.notification.body,
        icon: '/icon-192.png',
      });
      n.onclick = () => {
        window.focus();
        n.close();
        cb(link, id);
      };
    });
  });
  return () => {
    cancelled = true;
    unsubscribe?.();
  };
}
