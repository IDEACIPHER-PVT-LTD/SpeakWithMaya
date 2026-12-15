import { getAnalytics, logEvent, setUserId as setAnalyticsUserId } from '@react-native-firebase/analytics';
import {
  getCrashlytics,
  log as crashlyticsLog,
  recordError,
  setUserId as setCrashlyticsUserId,
} from '@react-native-firebase/crashlytics';
import { toFirebaseEventName, toFirebaseParams } from './firebase-analytics-params';

/** Analytics must never break the app: every call is wrapped and failures are only logged. */
function safely(label: string, fn: () => unknown): void {
  try {
    const result = fn();
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      (result as Promise<unknown>).catch((err) => {
        if (__DEV__) console.warn(`[Firebase] ${label} failed`, err);
      });
    }
  } catch (err) {
    if (__DEV__) console.warn(`[Firebase] ${label} failed`, err);
  }
}

export function initFirebase(): void {
  // Creating the Crashlytics instance installs its global JS error handler.
  safely('initFirebase', () => getCrashlytics());
}

export function logFirebaseEvent(name: string, params: Record<string, unknown> = {}): void {
  safely(`logEvent(${name})`, () =>
    // The typed overloads only list Google's recommended event names; ours are custom.
    (logEvent as unknown as (a: unknown, n: string, p?: Record<string, string | number>) => void)(
      getAnalytics(),
      toFirebaseEventName(name),
      toFirebaseParams(params),
    ),
  );
}

export function setFirebaseUserId(userId: string | null): void {
  safely('setUserId', () => setAnalyticsUserId(getAnalytics(), userId || null));
  safely('crashlytics.setUserId', () => setCrashlyticsUserId(getCrashlytics(), userId || ''));
}

export function recordFirebaseError(error: unknown, context?: string): void {
  safely('recordError', () => {
    const crashlytics = getCrashlytics();
    if (context) crashlyticsLog(crashlytics, context);
    recordError(crashlytics, error instanceof Error ? error : new Error(String(error)));
  });
}
