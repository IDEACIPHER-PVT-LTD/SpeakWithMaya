/**
 * Firebase (Analytics + Crashlytics) for the Android and iOS apps.
 *
 * Metro loads firebase.native.ts on Android/iOS and firebase.web.ts on the web (React Native
 * Firebase has no web support). This file only gives TypeScript one module to resolve.
 */
export interface FirebaseService {
  /** Starts Crashlytics so it catches JavaScript crashes. Call once at app start. */
  initFirebase(): void;
  /** Logs an analytics event. Only allowlisted, non-personal fields are sent. */
  logFirebaseEvent(name: string, params?: Record<string, unknown>): void;
  /** Ties analytics and crash reports to the learner's account id (never name, email or phone). */
  setFirebaseUserId(userId: string | null): void;
  /** Reports a caught error to Crashlytics. */
  recordFirebaseError(error: unknown, context?: string): void;
}

export { initFirebase, logFirebaseEvent, setFirebaseUserId, recordFirebaseError } from './firebase.web';
