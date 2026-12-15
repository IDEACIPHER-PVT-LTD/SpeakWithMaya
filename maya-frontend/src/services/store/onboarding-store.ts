import { useState, useEffect } from 'react';
import { Platform } from 'react-native';
import { saveTrackingUserData } from '@/utils/analytics';

export interface UserSessionData {
  id: string;
  phoneNumber: string;
  displayName?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  planTier: 'starter' | 'basic' | 'pro' | 'premium';
  planStatus: string;
  monthlyMinutesAllowance: number;
  addOnMinutesBalance?: number;
  minutesBalance: number;
  minutesResetAt?: string;
  level?: string;
  nativeLanguage?: string;
  goal?: string | null;
  challenge?: string | null;
  employmentStatus?: string | null;
  dailyGoalMinutes?: number | null;
  aiCorrectionMode?: 'let_me_speak' | 'keep_on_track' | 'correct_instantly' | string | null;
  languageMode?: 'english_only' | 'sinhala_support' | 'deep_guidance' | string | null;
  callSettings?: {
    speakingSpeed?: 0.85 | 1 | 1.15;
    showSubtitles?: boolean;
    micSensitivity?: 'quiet' | 'noisy';
    soundEffectsEnabled?: boolean;
  } | null;
  isTestAccount?: boolean;
  lastActiveStep?: string | null;
  isCompleted?: boolean;
  createdAt?: string;
  telcoProvider?: 'ideamart' | 'mspace' | null;
  telcoStatus?: 'ACTIVE' | 'UNSUBSCRIBED' | null;
  hasTelcoSubscription?: boolean;
  isSubscriptionLocked?: boolean;
  isGracePeriodActive?: boolean;
  gracePeriodEndDate?: string | null;
  lastPaymentFailureReason?: string | null;
  activePromoCode?: string | null;
}

export interface BaselineScores {
  overall: number;
  fluency: number;
  grammar: number;
  pronunciation: number;
}

export interface OnboardingState {
  // Auth Session
  accessToken: string | null;
  user: UserSessionData | null;
  isAuthenticated: boolean;

  // Navigation resume point
  lastActiveRoute: string | null;
  isCompleted: boolean;
  hasEnteredDashboard?: boolean;

  // Hydration flag - true once encrypted storage has been fully decrypted & loaded
  isHydrated: boolean;

  // Onboarding answers
  name: string;
  phone: string;
  email: string;
  avatarUrl: string | null;
  goal: string;
  challenge: string;
  level: string;
  employment: string;
  dailyGoalMinutes: number;
  aiCorrectionMode: 'let_me_speak' | 'keep_on_track' | 'correct_instantly';
  languageMode: 'english_only' | 'sinhala_support' | 'deep_guidance' | null;
  nativeLanguage: 'sinhala' | 'tamil' | 'english';
  baselineScores: BaselineScores | null;
  discountWon: string | null;
}

const STORAGE_KEY = 'maya_onboarding_session_v1';

// Initial state
const defaultState: OnboardingState = {
  accessToken: null,
  user: null,
  isAuthenticated: false,
  lastActiveRoute: null,
  isCompleted: false,
  hasEnteredDashboard: false,
  isHydrated: false,
  name: '',
  phone: '',
  email: '',
  avatarUrl: null,
  goal: '',
  challenge: '',
  level: 'Intermediate',
  employment: '',
  dailyGoalMinutes: 10,
  aiCorrectionMode: 'keep_on_track',
  languageMode: null,
  nativeLanguage: 'sinhala',
  baselineScores: null,
  discountWon: null,
};

let memoryState: OnboardingState = { ...defaultState };
const listeners = new Set<(state: OnboardingState) => void>();

function notify() {
  for (const listener of listeners) {
    listener(memoryState);
  }
}

import {
  encryptData,
  decryptData,
  CookieStorage,
} from '@/utils/encrypted-storage';
import { AppStorage, SecureTokenStorage } from '@/services/storage/storage-adapter';
import { isPreAuthRoute, isResumableOnboardingRoute, mergeServerProgress } from './onboarding-resume';

// Hydration tracking - resolves once encrypted storage has been fully loaded
let hydrationResolve: (() => void) | null = null;
const hydrationPromise = new Promise<void>((resolve) => {
  hydrationResolve = resolve;
});

function markHydrated() {
  memoryState = { ...memoryState, isHydrated: true };
  if (memoryState.user?.id) {
    saveTrackingUserData({
      user_id: memoryState.user.id,
      first_name: memoryState.user.displayName || memoryState.name,
      email: memoryState.user.email || memoryState.email,
      phone: memoryState.user.phoneNumber || memoryState.phone,
    });
  }
  hydrationResolve?.();
  hydrationResolve = null;
  notify();
}

function sanitizePersistedState(parsed: any): OnboardingState {
  const cookieToken = CookieStorage.get('maya_auth_token');
  const accessToken = parsed?.accessToken || cookieToken || null;
  const isAuthenticated = Boolean(accessToken);

  // Prefer a valid post-auth route; if lastActiveRoute was polluted with a pre-auth route
  // (e.g. '/onboarding/phone?mode=login'), fall back to user.lastActiveStep
  const rawLastRoute: string | null = !isPreAuthRoute(parsed?.lastActiveRoute)
    ? parsed.lastActiveRoute
    : !isPreAuthRoute(parsed?.user?.lastActiveStep)
    ? parsed.user.lastActiveStep
    : null;

  // Cached copy of the server's answer only: the next /v1/auth/me read corrects it
  const isCompleted = Boolean(parsed?.isCompleted || parsed?.user?.isCompleted);

  let lastActiveRoute: string | null = null;
  if (isCompleted && isAuthenticated) {
    lastActiveRoute = '/(tabs)/dashboard';
  } else if (rawLastRoute && !isPreAuthRoute(rawLastRoute)) {
    lastActiveRoute = rawLastRoute;
  }

  return {
    ...defaultState,
    ...parsed,
    accessToken,
    isAuthenticated,
    isCompleted,
    lastActiveRoute,
    isHydrated: true,
  };
}

let persistVersion = 0;

// Cross-platform persistence adapter with AES-GCM encryption & tamper detection
function loadPersistedState(): OnboardingState {
  // Synchronous Web fast-path
  const syncRaw = AppStorage.getSync(STORAGE_KEY);
  if (syncRaw && syncRaw.startsWith('{')) {
    try {
      const parsed = JSON.parse(syncRaw);
      const state = sanitizePersistedState(parsed);
      const currentVersion = ++persistVersion;
      const { isHydrated, ...persistable } = state;
      encryptData(JSON.stringify(persistable)).then((enc) => {
        if (currentVersion === persistVersion) {
          AppStorage.setItem(STORAGE_KEY, enc);
        }
      });
      setTimeout(() => { hydrationResolve?.(); hydrationResolve = null; }, 0);
      return state;
    } catch {}
  }

  // Universal Asynchronous loader (Web, iOS, Android)
  AppStorage.getItem(STORAGE_KEY)
    .then(async (raw) => {
      if (raw) {
        if (raw.startsWith('{')) {
          try {
            const parsed = JSON.parse(raw);
            const state = sanitizePersistedState(parsed);
            memoryState = state;
            markHydrated();
            return;
          } catch {}
        }

        const decrypted = await decryptData(raw);
        if (decrypted) {
          try {
            const parsed = JSON.parse(decrypted);
            const sanitized = sanitizePersistedState(parsed);
            memoryState = sanitized;
            if (
              sanitized.lastActiveRoute !== parsed?.lastActiveRoute ||
              sanitized.isCompleted !== Boolean(parsed?.isCompleted)
            ) {
              persistState(sanitized);
            }
          } catch {
            memoryState = { ...defaultState, isHydrated: true };
          }
        } else {
          console.warn('[OnboardingStore] ⚠️ Purging tampered client storage.');
          await AppStorage.removeItem(STORAGE_KEY);
          await SecureTokenStorage.removeToken('maya_auth_token');
          memoryState = { ...defaultState, isHydrated: true };
        }
        markHydrated();
        return;
      }

      // Fallback: recover token from SecureTokenStorage if present
      const fallbackToken = await SecureTokenStorage.getToken('maya_auth_token');
      if (fallbackToken) {
        memoryState = {
          ...defaultState,
          accessToken: fallbackToken,
          isAuthenticated: true,
          isHydrated: true,
        };
      } else {
        memoryState = { ...defaultState, isHydrated: true };
      }
      markHydrated();
    })
    .catch((err) => {
      console.warn('[OnboardingStore] Storage load error:', err);
      memoryState = { ...defaultState, isHydrated: true };
      markHydrated();
    });

  // Return initial memoryState while async hydration completes
  return memoryState;
}

function persistState(state: OnboardingState) {
  memoryState = state;
  try {
    const currentVersion = ++persistVersion;
    const { isHydrated, ...persistable } = state;
    const json = JSON.stringify(persistable);

    encryptData(json).then((encrypted) => {
      if (currentVersion === persistVersion) {
        AppStorage.setItem(STORAGE_KEY, encrypted);
      }
    });

    if (state.accessToken) {
      SecureTokenStorage.setToken('maya_auth_token', state.accessToken);
    } else {
      SecureTokenStorage.removeToken('maya_auth_token');
    }
  } catch (err) {
    console.warn('[OnboardingStore] Error persisting state:', err);
  }
  notify();
}

// Initialize on file evaluation
memoryState = loadPersistedState();

export const OnboardingStore = {
  getState(): OnboardingState {
    return memoryState;
  },

  /**
   * Returns a promise that resolves once encrypted storage has been fully loaded.
   * Use this to block routing decisions until state is ready.
   */
  waitForHydration(): Promise<void> {
    if (memoryState.isHydrated) {
      return Promise.resolve();
    }
    return Promise.race([
      hydrationPromise,
      new Promise<void>((resolve) =>
        setTimeout(() => {
          if (!memoryState.isHydrated) {
            markHydrated();
          }
          resolve();
        }, 800),
      ),
    ]);
  },

  subscribe(listener: (state: OnboardingState) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /**
   * Save authenticated session upon phone OTP approval.
   * Ensures the user never has to log in again.
   */
  setAuthSession(token: string, user: UserSessionData) {
    // `user` comes from the server (login or /v1/auth/me): its completion flag and step win over
    // this cache, so a stale local "finished" can no longer skip the learner to the dashboard.
    const { isCompleted, lastActiveRoute: nextLastActiveRoute } = mergeServerProgress(
      { isCompleted: memoryState.isCompleted, lastActiveRoute: memoryState.lastActiveRoute },
      { isCompleted: user.isCompleted, lastActiveStep: user.lastActiveStep },
    );

    const updated: OnboardingState = {
      ...memoryState,
      accessToken: token,
      user: {
        ...user,
        email: user.email || memoryState.email || memoryState.user?.email || null,
        avatarUrl: user.avatarUrl || memoryState.avatarUrl || memoryState.user?.avatarUrl || null,
        isCompleted,
        lastActiveStep: nextLastActiveRoute,
      },
      isAuthenticated: true,
      phone: user.phoneNumber || memoryState.phone,
      name: user.displayName !== undefined && user.displayName !== null && user.displayName !== '' ? user.displayName : memoryState.name,
      email: user.email || memoryState.email || '',
      avatarUrl: user.avatarUrl || memoryState.avatarUrl || null,
      level: user.level || memoryState.level,
      goal: user.goal || memoryState.goal,
      challenge: user.challenge || memoryState.challenge,
      employment: user.employmentStatus || memoryState.employment,
      dailyGoalMinutes: user.dailyGoalMinutes || memoryState.dailyGoalMinutes,
      nativeLanguage: (user.nativeLanguage as any) || memoryState.nativeLanguage,
      isCompleted,
      hasEnteredDashboard: isCompleted && Boolean(memoryState.hasEnteredDashboard),
      lastActiveRoute: nextLastActiveRoute,
    };
    persistState(updated);
  },

  /**
   * Updates user's live practice minutes balance (e.g. after call or top-up)
   */
  updateMinutesBalance(newBalance: number) {
    if (!memoryState.user) return;
    const updatedUser = { ...memoryState.user, minutesBalance: newBalance };
    const updated: OnboardingState = { ...memoryState, user: updatedUser };
    persistState(updated);
  },

  /**
   * Remembers the exact route the user reached (e.g. '/onboarding/personalized-plan')
   * so that if they close the browser or app, they resume right back here without restarting.
   */
  setLastActiveRoute(route: string) {
    // Never pollute persistent storage with pre-auth routes (/onboarding/name, /onboarding/phone?mode=login, /onboarding/otp)
    if (isPreAuthRoute(route)) {
      return;
    }

    // Only onboarding steps are remembered. Reaching the dashboard never finishes onboarding here:
    // the server does that (authService.completeOnboarding) and setAuthSession mirrors it.
    if (memoryState.isCompleted || !isResumableOnboardingRoute(route)) {
      return;
    }

    const updated: OnboardingState = {
      ...memoryState,
      lastActiveRoute: route,
      user: memoryState.user
        ? {
            ...memoryState.user,
            lastActiveStep: route,
          }
        : null,
    };
    persistState(updated);
  },

  /**
   * Marks onboarding as fully completed when entering Dashboard/Roadmap.
   */
  setOnboardingCompleted() {
    const updated: OnboardingState = {
      ...memoryState,
      isCompleted: true,
      lastActiveRoute: '/(tabs)/dashboard',
      user: memoryState.user
        ? {
            ...memoryState.user,
            isCompleted: true,
            lastActiveStep: '/(tabs)/dashboard',
          }
        : null,
    };
    persistState(updated);
  },

  /**
   * Marks that the user has reached the main Dashboard / app tabs.
   * Once true, all `/onboarding/*` routes are permanently locked for this session.
   */
  markDashboardEntered() {
    const updated: OnboardingState = {
      ...memoryState,
      isCompleted: true,
      hasEnteredDashboard: true,
      lastActiveRoute: '/(tabs)/dashboard',
      user: memoryState.user
        ? {
            ...memoryState.user,
            isCompleted: true,
            lastActiveStep: '/(tabs)/dashboard',
          }
        : null,
    };
    persistState(updated);
  },

  /**
   * Sets the preferred coaching language mode ('english_only' | 'sinhala_support' | 'deep_guidance')
   */
  setLanguageMode(mode: 'english_only' | 'sinhala_support' | 'deep_guidance') {
    const updated: OnboardingState = {
      ...memoryState,
      languageMode: mode,
      user: memoryState.user
        ? {
            ...memoryState.user,
            languageMode: mode,
          }
        : null,
    };
    persistState(updated);
  },

  /**
   * Updates individual onboarding choices.
   */
  updateField<K extends keyof OnboardingState>(key: K, value: OnboardingState[K]) {
    const updated: OnboardingState = {
      ...memoryState,
      [key]: value,
    };
    persistState(updated);
  },

  /**
   * Clears state for logout or testing reset.
   */
  clear() {
    // Invalidate any in-flight async encryptData writes so they cannot re-populate storage after logout
    ++persistVersion;
    try {
      AppStorage.removeItem(STORAGE_KEY);
      AppStorage.removeItem('maya_active_conversation_v1');
      AppStorage.removeItem('maya_user_stats_cache_v1');
      AppStorage.clearPrefix('maya_active_conversation_v1');
      AppStorage.clearPrefix('maya_user_stats_cache_');
      SecureTokenStorage.removeToken('maya_auth_token');
    } catch {}
    // Keep isHydrated true - the store is already loaded, this is a runtime clear (logout)
    memoryState = { ...defaultState, isHydrated: true };
    notify();
  },
};

/**
 * Reactive React hook to consume OnboardingStore state.
 */
export function useOnboardingStore(): OnboardingState {
  const [state, setState] = useState<OnboardingState>(OnboardingStore.getState());

  useEffect(() => {
    return OnboardingStore.subscribe((newState) => {
      setState(newState);
    });
  }, []);

  return state;
}
