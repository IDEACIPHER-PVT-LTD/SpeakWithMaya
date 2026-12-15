import { useState, useEffect, useCallback, useMemo } from 'react';
import { AppState, Platform } from 'react-native';
import { useOnboardingStore, OnboardingStore } from '@/services/store/onboarding-store';
import { getBackendBaseUrl } from '@/hooks/useLiveCall';
import { fetchPracticeSessionSummaries } from '@/services/supabase';
import { authService } from '@/services/auth/auth-service';
import { AppStorage } from '@/services/storage/storage-adapter';
import { levelProgress } from '@/utils/levels';
import { onStatsChanged } from '@/services/stats-events';

export interface UserStats {
  // Quota & Minutes
  minutesBalance: number;
  monthlyMinutesAllowance: number;
  usedMinutes: number;
  totalMinutes: number;
  resetsInText: string;
  isTimeExpired: boolean;
  /** Paying Premium learner (any paid tier, not a trial, not past due): minutes are unlimited. */
  isUnlimited: boolean;
  isPro: boolean;
  isTrialing: boolean;
  planTier: 'starter' | 'basic' | 'pro' | 'premium';
  planStatus: string;
  isTestAccount: boolean;
  isPastDue: boolean;
  hasTelcoSubscription: boolean;
  isTelcoUnsubscribed: boolean;
  telcoProvider: 'ideamart' | 'mspace' | null;
  isSubscriptionLocked: boolean;
  isGracePeriodActive: boolean;
  gracePeriodEndDate: string | null;
  lastPaymentFailureReason: string | null;

  // Level, XP & Rank
  completedLessonsCount: number;
  currentLevelNumber: number;
  levelLabel: string;
  xpLabel: string;
  totalXp: number;
  levelXp: number;
  targetLevelXp: number;
  progress: number; // 0 to 1
  rank: number | null;
  practicedMinutes: number;

  // User Profile
  displayName: string;
  initials: string;
  phoneNumber: string;
  nativeLanguageDisplay: string;
  memberSinceText: string;
  dailyGoalDisplay: string;

  // Actions & Loading State
  isStatsLoading: boolean;
  refreshStats: () => Promise<void>;
  /**
   * Latest server XP + the total already celebrated (profiles.last_seen_xp). In memory only,
   * never from the device cache, so a stale cache can never replay the dashboard XP fill.
   */
  xpSnapshot: XpSnapshot | null;
}

export interface XpSnapshot {
  totalXp: number;
  /** null = never set on this account (first time: set silently, no animation). */
  lastSeenXp: number | null;
}

let serverXpSnapshot: XpSnapshot | null = null;

/** Called right when the dashboard starts the XP fill, so it can never play twice. */
export function markXpSeenLocally(xp: number) {
  if (serverXpSnapshot) serverXpSnapshot = { ...serverXpSnapshot, lastSeenXp: xp };
}

// ─────────────────────────────────────────────────────────────────────────────
// Level & XP Persistent & In-Memory Instant Cache
// ─────────────────────────────────────────────────────────────────────────────

interface CachedStats {
  earnedXp: number;
  completedLessonsCount: number;
  rank: number | null;
  practicedMinutes: number;
}

const STATS_CACHE_KEY_PREFIX = 'maya_user_stats_cache_';
const STATS_CACHE_KEY_DEFAULT = 'maya_user_stats_cache_v1';

function getStoredStatsCache(userId?: string): CachedStats | null {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      if (userId) {
        const userRaw = window.localStorage.getItem(`${STATS_CACHE_KEY_PREFIX}${userId}`);
        if (userRaw) {
          const parsed = JSON.parse(userRaw);
          if (typeof parsed.earnedXp === 'number') {
            return {
              earnedXp: parsed.earnedXp,
              completedLessonsCount: parsed.completedLessonsCount || 0,
              rank: typeof parsed.rank === 'number' && parsed.rank > 0 ? parsed.rank : null,
              practicedMinutes: parsed.practicedMinutes || 0,
            };
          }
        }
      }
      const raw = window.localStorage.getItem(STATS_CACHE_KEY_DEFAULT);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.earnedXp === 'number') {
          return {
            earnedXp: parsed.earnedXp,
            completedLessonsCount: parsed.completedLessonsCount || 0,
            rank: typeof parsed.rank === 'number' && parsed.rank > 0 ? parsed.rank : null,
            practicedMinutes: parsed.practicedMinutes || 0,
          };
        }
      }
    } catch {}
  }
  return null;
}

function loadInitialStatsCache(): CachedStats {
  return getStoredStatsCache() || { earnedXp: 0, completedLessonsCount: 0, rank: null, practicedMinutes: 0 };
}

let globalStatsCache: CachedStats = loadInitialStatsCache();
let hasResolvedStatsOnce = Platform.OS === 'web' && getStoredStatsCache() !== null;
const statsListeners = new Set<(stats: CachedStats) => void>();
let inFlightRefreshPromise: Promise<void> | null = null;
let pendingRefetchAfterInFlight = false;

export function updateGlobalStats(newStats: CachedStats, userId?: string) {
  globalStatsCache = newStats;
  hasResolvedStatsOnce = true;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STATS_CACHE_KEY_DEFAULT, JSON.stringify(newStats));
      if (userId) {
        window.localStorage.setItem(`${STATS_CACHE_KEY_PREFIX}${userId}`, JSON.stringify(newStats));
      }
    } catch {}
  } else {
    const key = userId ? `${STATS_CACHE_KEY_PREFIX}${userId}` : STATS_CACHE_KEY_DEFAULT;
    void AppStorage.setItem(key, JSON.stringify(newStats)).catch(() => {});
  }
  for (const listener of statsListeners) {
    listener(globalStatsCache);
  }
}

export function clearStatsCache() {
  globalStatsCache = { earnedXp: 0, completedLessonsCount: 0, rank: null, practicedMinutes: 0 };
  hasResolvedStatsOnce = false;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STATS_CACHE_KEY_DEFAULT);
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(STATS_CACHE_KEY_PREFIX)) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {}
  } else {
    void AppStorage.removeItem(STATS_CACHE_KEY_DEFAULT).catch(() => {});
  }
  for (const listener of statsListeners) {
    listener(globalStatsCache);
  }
}

// Clear memory/storage cache on logout
OnboardingStore.subscribe((state) => {
  if (!state.isAuthenticated && (globalStatsCache.earnedXp > 0 || globalStatsCache.completedLessonsCount > 0)) {
    clearStatsCache();
  }
});

function formatDurationLeft(diffMs: number): string {
  const totalMins = Math.max(1, Math.ceil(diffMs / 60000));
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days >= 1) {
    return hours > 0 ? `Resets in ${days}d ${hours}h` : `Resets in ${days}d`;
  }
  if (hours >= 1) {
    return `Resets in ${hours}h ${mins}m`;
  }
  return `Resets in ${mins}m`;
}

function calculateResetsIn(resetAt?: string, isStarter: boolean = false): string {
  const now = Date.now();
  if (resetAt) {
    try {
      const target = new Date(resetAt).getTime();
      if (Number.isFinite(target) && target > now) {
        return formatDurationLeft(target - now);
      }
    } catch {}
  }
  if (isStarter) {
    // Daily starter quota resets at next midnight
    const nextMidnight = new Date(now);
    nextMidnight.setHours(24, 0, 0, 0);
    return formatDurationLeft(nextMidnight.getTime() - now);
  }
  return 'Resets in 30d';
}

function computeInitials(name: string): string {
  if (!name || !name.trim()) return 'M';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatMemberSince(dateStr?: string): string {
  if (!dateStr) return 'Member since today';
  try {
    const date = new Date(dateStr);
    return `Member since ${date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })}`;
  } catch {
    return 'Member since 2026';
  }
}

export function useUserStats(): UserStats {
  const store = useOnboardingStore();
  const user = store.user;

  // Initialize immediately from synchronous cache so Level and XP show with 0ms delay
  const [statsState, setStatsState] = useState<CachedStats>(() => {
    if (user?.id) {
      const userCached = getStoredStatsCache(user.id);
      if (userCached) return userCached;
    }
    return globalStatsCache;
  });

  const [isStatsLoading, setIsStatsLoading] = useState<boolean>(() => !hasResolvedStatsOnce);

  useEffect(() => {
    // Keep local component state in sync with global cache updates
    const listener = (newStats: CachedStats) => {
      setStatsState(newStats);
      if (hasResolvedStatsOnce) setIsStatsLoading(false);
    };
    statsListeners.add(listener);
    return () => {
      statsListeners.delete(listener);
    };
  }, []);

  // Hydrate cached stats from AppStorage on native so Level/XP appear immediately
  useEffect(() => {
    if (Platform.OS === 'web' || hasResolvedStatsOnce) return;
    let mounted = true;
    const key = user?.id ? `${STATS_CACHE_KEY_PREFIX}${user.id}` : STATS_CACHE_KEY_DEFAULT;
    AppStorage.getItem(key)
      .then((raw) => raw ?? (user?.id ? AppStorage.getItem(STATS_CACHE_KEY_DEFAULT) : null))
      .then((raw) => {
        if (!mounted || !raw || hasResolvedStatsOnce) return;
        const parsed = JSON.parse(raw);
        if (typeof parsed?.earnedXp === 'number') {
          updateGlobalStats(
            {
              earnedXp: parsed.earnedXp,
              completedLessonsCount: parsed.completedLessonsCount || 0,
              rank: typeof parsed.rank === 'number' && parsed.rank > 0 ? parsed.rank : null,
              practicedMinutes: parsed.practicedMinutes || 0,
            },
            user?.id,
          );
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [user?.id]);

  // When user ID is hydrated, load user-specific stats cache if available
  useEffect(() => {
    if (user?.id) {
      const userCached = getStoredStatsCache(user.id);
      if (
        userCached &&
        (userCached.earnedXp !== statsState.earnedXp ||
          userCached.completedLessonsCount !== statsState.completedLessonsCount)
      ) {
        updateGlobalStats(userCached, user.id);
      }
    }
  }, [user?.id]);

  const planTier = (user?.planTier || 'starter').toLowerCase() as 'starter' | 'basic' | 'pro' | 'premium';
  const isStarter = planTier === 'starter';
  const isPro = planTier === 'pro' || planTier === 'premium' || planTier === 'basic';
  const defaultMonthlyAllowance = planTier === 'premium' ? 1200 : planTier === 'pro' ? 900 : planTier === 'basic' ? 600 : 3;
  const monthlyMinutesAllowance = isStarter
    ? Math.min(3, user?.monthlyMinutesAllowance ?? 3)
    : (user?.monthlyMinutesAllowance ?? defaultMonthlyAllowance);
  const addOnMinutesBalance = user?.addOnMinutesBalance ?? 0;
  const minutesBalance = user?.minutesBalance ?? (monthlyMinutesAllowance + addOnMinutesBalance);

  // Total available talk time capacity for this billing cycle = monthly plan allowance + all add-on top-ups
  const effectiveAddOn = addOnMinutesBalance > 0
    ? addOnMinutesBalance
    : Math.max(0, minutesBalance - monthlyMinutesAllowance);
  const totalMinutes = monthlyMinutesAllowance + effectiveAddOn;
  const usedMinutes = Math.max(0, totalMinutes - minutesBalance);
  const planStatusLower = String(user?.planStatus || 'active').toLowerCase();
  // Same rule as the backend hasUnlimitedMinutes(): paid tier, active or cancelled-in-period.
  const isUnlimited = !isStarter && (planStatusLower === 'active' || planStatusLower === 'canceled') &&
    !(user?.planTier === 'pro' && Boolean(user?.activePromoCode));
  const isTimeExpired = !isUnlimited && minutesBalance <= 0;
  const resetsInText = calculateResetsIn(user?.minutesResetAt, isStarter);

  const displayName = user?.displayName || store.name || 'Learner';
  const initials = computeInitials(displayName);
  const phoneNumber = user?.phoneNumber || store.phone || '';
  const rawLang = user?.nativeLanguage || store.nativeLanguage || 'sinhala';
  const nativeLanguageDisplay = rawLang.charAt(0).toUpperCase() + rawLang.slice(1);
  const memberSinceText = formatMemberSince(user?.createdAt);
  const dailyMins = user?.dailyGoalMinutes || store.dailyGoalMinutes || 10;
  const dailyGoalDisplay = `${dailyMins} min daily`;

  const refreshStats = useCallback(async () => {
    // If running on web and currently on an admin route, or if no user is authenticated, skip network sync
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      return;
    }
    if (!store.accessToken && !user?.id) {
      return;
    }

    if (inFlightRefreshPromise) {
      pendingRefetchAfterInFlight = true;
      return inFlightRefreshPromise;
    }

    pendingRefetchAfterInFlight = false;
    inFlightRefreshPromise = (async () => {
      try {
        // 1. Always sync user profile, quotas, and preferences directly from database
        await authService.fetchUserProfile();

        // 2. Fetch roadmap progress and practice sessions
        const baseUrl = getBackendBaseUrl();
        const token = store.accessToken;
        const headers: Record<string, string> = {};
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }

        const [progressRes, sessions] = await Promise.all([
          fetch(`${baseUrl}/v1/roadmap/user-progress`, { headers }).catch(() => null),
          fetchPracticeSessionSummaries().catch(() => []),
        ]);

        const completedIds = new Set<string>();
        let totalXpAccumulated = 0;
        let hasPracticeProgressFromDb = false;
        let serverRank: number | null = null;
        let serverMinutesConsumed: number = 0;
        let serverTotalXp: number | null = null;

        if (progressRes && progressRes.ok) {
          try {
            const data = await progressRes.json();
            if (typeof data.rank === 'number' && data.rank > 0) {
              serverRank = data.rank;
            }
            if (typeof data.minutesConsumed === 'number') {
              serverMinutesConsumed = data.minutesConsumed;
            }
            if (typeof data.totalXp === 'number') {
              serverTotalXp = data.totalXp;
              serverXpSnapshot = {
                totalXp: data.totalXp,
                lastSeenXp: typeof data.lastSeenXp === 'number' ? data.lastSeenXp : null,
              };
            } else if (typeof data.xp === 'number') {
              serverTotalXp = data.xp;
            }
            if (Array.isArray(data.progress)) {
              data.progress.forEach((p: any) => {
                if (p.status === 'completed' || p.isPassed) {
                  const lvlId = String(p.roadmapLevelId || p.levelNumber || '');
                  if (lvlId.startsWith('practice-')) {
                    hasPracticeProgressFromDb = true;
                  }
                  completedIds.add(lvlId);
                  totalXpAccumulated += typeof p.xpEarned === 'number' ? p.xpEarned : Number(p.xpEarned) || 0;
                }
              });
            }
          } catch {}
        }

        let totalSessionSeconds = 0;
        let normalSessionXp = 0;
        if (Array.isArray(sessions)) {
          sessions.forEach((s: any) => {
            const dur = Number(s.duration_seconds || 0);
            totalSessionSeconds += dur;
            // Award 5 XP per 1 minute practiced for normal/general sessions
            const isRoadmap = Boolean(s.roadmap_level_id || s.roadmapLevelId);
            if (!isRoadmap && dur >= 30) {
              const mins = Math.max(1, Math.floor(dur / 60));
              normalSessionXp += mins * 5;
            }
          });
        }

        if (!hasPracticeProgressFromDb && normalSessionXp > 0) {
          totalXpAccumulated += normalSessionXp;
        }

        // Authoritative server XP from leaderboard / roadmap progress takes precedence
        // to prevent discrepancies between the top bar and leaderboard table
        const finalEarnedXp = serverTotalXp !== null ? serverTotalXp : totalXpAccumulated;

        const practicedMinutes = Math.max(
          serverMinutesConsumed,
          Math.round(totalSessionSeconds / 60),
          usedMinutes,
        );

        // If the user has 0 XP and 0 practiced minutes, their rank is null (displayed as N/A)
        const hasActivity = finalEarnedXp > 0 || practicedMinutes > 0;
        const effectiveRank: number | null =
          !hasActivity
            ? null
            : serverRank && serverRank > 0
            ? serverRank
            : null;

        updateGlobalStats(
          {
            completedLessonsCount: completedIds.size,
            earnedXp: finalEarnedXp,
            rank: effectiveRank,
            practicedMinutes,
          },
          user?.id,
        );
      } catch {}
      finally {
        hasResolvedStatsOnce = true;
        setIsStatsLoading(false);
        inFlightRefreshPromise = null;
        if (pendingRefetchAfterInFlight) {
          pendingRefetchAfterInFlight = false;
          void refreshStats();
        }
      }
    })();

    return inFlightRefreshPromise;
  }, [store.accessToken, user?.id]);

  // Re-fetch the moment the server confirms new XP (call finished), on every mounted screen
  useEffect(() => onStatsChanged(() => void refreshStats()), [refreshStats]);

  useEffect(() => {
    // Initial fetch on mount
    refreshStats();

    // Auto-sync when window / browser tab regains focus or becomes visible
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handleFocus = () => {
        if (!window.location.pathname.startsWith('/admin')) {
          refreshStats();
        }
      };
      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible' && !window.location.pathname.startsWith('/admin')) {
          refreshStats();
        }
      };

      window.addEventListener('focus', handleFocus);
      document.addEventListener('visibilitychange', handleVisibilityChange);

      // No periodic polling: stats refresh on focus / visibility (above), right after a call
      // finishes, and when the server pushes a change over the /events WebSocket.

      return () => {
        window.removeEventListener('focus', handleFocus);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshStats();
      }
    });
    return () => sub.remove();
  }, [refreshStats]);

  // Level & XP from the shared level curve (180 XP for level 1, +60 per level, max 600)
  const totalXp = statsState.earnedXp;
  const lp = levelProgress(totalXp);
  const currentLevelNumber = lp.level;
  const levelXp = lp.intoLevel;
  const targetLevelXp = lp.needed;
  const progress = lp.progress;
  const levelLabel = `Level ${currentLevelNumber}`;
  const xpLabel = `${levelXp} / ${targetLevelXp} XP`;

    const effectivePracticedMinutes = statsState.practicedMinutes || usedMinutes;
    const hasActivity = totalXp > 0 || effectivePracticedMinutes > 0;

    return {
      minutesBalance,
      monthlyMinutesAllowance,
      usedMinutes,
      totalMinutes,
      resetsInText,
      isTimeExpired,
      isUnlimited,
      isPro,
      isTrialing: user?.planStatus === 'trialing' || (user?.planTier === 'pro' && Boolean(user?.activePromoCode)),
      planTier,
      planStatus: user?.planStatus || 'active',
      isTestAccount: user?.isTestAccount === true,
      isPastDue: user?.planStatus === 'past_due',
      hasTelcoSubscription: Boolean(user?.hasTelcoSubscription),
      isTelcoUnsubscribed: user?.telcoStatus === 'UNSUBSCRIBED',
      telcoProvider: user?.telcoProvider || null,
      isSubscriptionLocked: Boolean(
        user?.isSubscriptionLocked ||
        user?.planStatus === 'past_due' ||
        (user?.hasTelcoSubscription && user?.telcoStatus === 'UNSUBSCRIBED') ||
        // Ended Pro Pass learners are back on Starter: show them as normal Starter, not locked
        (user?.planStatus === 'expired' && user?.planTier !== 'starter')
      ),
      isGracePeriodActive: Boolean(user?.isGracePeriodActive),
      gracePeriodEndDate: user?.gracePeriodEndDate || null,
      lastPaymentFailureReason: user?.lastPaymentFailureReason || null,
      completedLessonsCount: statsState.completedLessonsCount,
      currentLevelNumber,
      levelLabel,
      xpLabel,
      totalXp,
      levelXp,
      targetLevelXp,
      progress,
      rank: hasActivity ? statsState.rank : null,
      practicedMinutes: effectivePracticedMinutes,
      displayName,
    initials,
    phoneNumber,
    nativeLanguageDisplay,
    memberSinceText,
    dailyGoalDisplay,
    isStatsLoading,
    refreshStats,
    xpSnapshot: serverXpSnapshot,
  };
}
