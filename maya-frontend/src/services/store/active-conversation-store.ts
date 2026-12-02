import { useState, useEffect } from 'react';
import { Platform } from 'react-native';
import { OnboardingStore } from './onboarding-store';
import { AppStorage } from '@/services/storage/storage-adapter';

export interface ActiveConversationState {
  userId?: string;          // Scoped owner ID
  sessionId?: string;
  scenarioId: string;       // e.g. 'casual-chat', 'workplace', 'job-interview', 'travel-english', 'role-play', 'ielts-speaking'
  scenarioTitle: string;    // e.g. 'Job Interview', 'Casual Chat', 'Workplace'
  topic: string;            // e.g. 'Tell me about yourself'
  summary?: string | null;  // e.g. 'Practiced answering why you are a good fit for this role'
  nextFollowup?: string | null;
  lastPracticedAt: string;  // ISO timestamp
  durationSeconds?: number;
}

const STORAGE_KEY = 'maya_active_conversation_v1';

function getCurrentUserId(): string | undefined {
  try {
    return OnboardingStore.getState().user?.id;
  } catch {
    return undefined;
  }
}

let memoryState: ActiveConversationState | null = loadInitialState();
const listeners = new Set<(state: ActiveConversationState | null) => void>();

function notify() {
  for (const listener of listeners) {
    listener(memoryState);
  }
}

const DASHBOARD_SCENARIO_IDS = new Set([
  'casual-chat',
  'workplace',
  'travel-english',
  'role-play',
  'job-interview',
  'ielts-speaking',
]);

const RATING_WORDS = new Set([
  'good',
  'great',
  'awesome',
  'nice',
  'bad',
  'poor',
  'okay',
  'ok',
  'fine',
  'terrible',
  'excellent',
  'well',
  'average',
  'super',
]);

/**
 * Validates whether a string is a genuine AI conversation summary rather than
 * a student's rating review / single-word sentiment comment (e.g. "Good", "Bad", "Okay").
 */
export function isValidConversationSummary(summary?: string | null): boolean {
  if (!summary || typeof summary !== 'string') return false;
  const trimmed = summary.trim();
  if (trimmed.length < 8) return false;
  const lower = trimmed.toLowerCase();
  if (RATING_WORDS.has(lower)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 3 && (RATING_WORDS.has(words[0]?.toLowerCase() || '') || trimmed.length < 15)) {
    return false;
  }
  return true;
}

export function isRoadmapOrIntroTopic(
  topic?: string | null,
  scenarioTitle?: string | null,
  scenarioId?: string | null,
  roadmapLevelId?: string | null,
  summary?: string | null,
): boolean {
  if (roadmapLevelId) return true;
  if (
    scenarioId &&
    (scenarioId.startsWith('lvl-') ||
      scenarioId.includes('roadmap') ||
      scenarioId.includes('mission') ||
      scenarioId.includes('intro'))
  ) {
    return true;
  }

  const metaText = [topic, scenarioTitle, scenarioId]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const fullText = [metaText, summary]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (!fullText) return false;

  // Check topic / scenarioTitle / scenarioId for intro or roadmap markers
  if (
    metaText.includes('intro call') ||
    metaText.includes('introductory') ||
    metaText === 'intro' ||
    metaText.includes('onboarding') ||
    metaText.includes('assessment') ||
    metaText.includes('placement') ||
    metaText.includes('free trial') ||
    metaText.includes('diagnostic') ||
    metaText.includes('roadmap') ||
    metaText.includes('milestone') ||
    metaText.includes('lvl-') ||
    /\blevel\s*\d+/i.test(metaText) ||
    metaText.includes('week review')
  ) {
    return true;
  }

  // If this session explicitly belongs to one of the 6 dashboard scenarios, do not false-positive on its summary
  if (scenarioId && DASHBOARD_SCENARIO_IDS.has(scenarioId) && !metaText.includes('room mix')) {
    return false;
  }

  return (
    // Specific roadmap curriculum scenario signatures (e.g. Level 1: Room Mix-Up at the Hotel)
    fullText.includes('hospitality & conflict') ||
    fullText.includes('room mix-up') ||
    fullText.includes('room mix up') ||
    fullText.includes('ocean-view suite') ||
    fullText.includes('ocean view suite') ||
    fullText.includes('garden room') ||
    fullText.includes('garden suite') ||
    fullText.includes('spa credit') ||
    fullText.includes('crying friend') ||
    fullText.includes('strict interview') ||
    fullText.includes('engineering director') ||
    fullText.includes('bank account balance')
  );
}

function loadInitialState(): ActiveConversationState | null {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      const currentUserId = getCurrentUserId();
      const userKey = currentUserId ? `${STORAGE_KEY}_${currentUserId}` : STORAGE_KEY;
      const raw = window.localStorage.getItem(userKey) || window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (currentUserId && parsed.userId && parsed.userId !== currentUserId) {
          return null;
        }
        if (
          isRoadmapOrIntroTopic(
            parsed.topic,
            parsed.scenarioTitle,
            parsed.scenarioId,
            parsed.roadmapLevelId,
            parsed.summary
          )
        ) {
          window.localStorage.removeItem(userKey);
          window.localStorage.removeItem(STORAGE_KEY);
          return null;
        }
        if (parsed.summary && !isValidConversationSummary(parsed.summary)) {
          parsed.summary = undefined;
        }
        return parsed;
      }
    } catch {}
  }
  return null;
}

function parseStoredConversation(raw: string | null): ActiveConversationState | null {
  if (!raw) return null;
  try {
    const currentUserId = getCurrentUserId();
    const parsed = JSON.parse(raw);
    if (currentUserId && parsed.userId && parsed.userId !== currentUserId) {
      return null;
    }
    if (
      isRoadmapOrIntroTopic(
        parsed.topic,
        parsed.scenarioTitle,
        parsed.scenarioId,
        parsed.roadmapLevelId,
        parsed.summary,
      )
    ) {
      return null;
    }
    if (parsed.summary && !isValidConversationSummary(parsed.summary)) {
      parsed.summary = undefined;
    }
    return parsed;
  } catch {
    return null;
  }
}

function hydrateNativeStorage() {
  if (Platform.OS === 'web') return;
  const currentUserId = getCurrentUserId();
  const userKey = currentUserId ? `${STORAGE_KEY}_${currentUserId}` : STORAGE_KEY;
  AppStorage.getItem(userKey)
    .then((raw) => raw ?? (currentUserId ? AppStorage.getItem(STORAGE_KEY) : null))
    .then((raw) => {
      if (memoryState !== null) return;
      const parsed = parseStoredConversation(raw);
      if (parsed) {
        memoryState = parsed;
        notify();
      }
    })
    .catch(() => {});
}
hydrateNativeStorage();

function persistState(state: ActiveConversationState | null) {
  memoryState = state;
  notify();
  const currentUserId = state?.userId || getCurrentUserId();
  const userKey = currentUserId ? `${STORAGE_KEY}_${currentUserId}` : STORAGE_KEY;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      if (state) {
        window.localStorage.setItem(userKey, JSON.stringify(state));
      } else {
        window.localStorage.removeItem(userKey);
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {}
  } else {
    if (state) {
      void AppStorage.setItem(userKey, JSON.stringify(state)).catch(() => {});
    } else {
      void AppStorage.removeItem(userKey).catch(() => {});
      void AppStorage.removeItem(STORAGE_KEY).catch(() => {});
    }
  }
}

export const ActiveConversationStore = {
  getState(): ActiveConversationState | null {
    const currentUserId = getCurrentUserId();
    if (memoryState && currentUserId && memoryState.userId && memoryState.userId !== currentUserId) {
      // Belongs to a different account, clear stale cache
      memoryState = null;
      return null;
    }
    if (
      memoryState &&
      isRoadmapOrIntroTopic(
        memoryState.topic,
        memoryState.scenarioTitle,
        memoryState.scenarioId,
        (memoryState as any).roadmapLevelId,
        memoryState.summary
      )
    ) {
      memoryState = null;
      persistState(null);
      return null;
    }
    if (memoryState?.summary && !isValidConversationSummary(memoryState.summary)) {
      memoryState.summary = undefined;
    }
    return memoryState;
  },

  setActive(conv: Partial<ActiveConversationState> & { scenarioId: string; scenarioTitle: string; roadmapLevelId?: string }) {
    // Strictly do not create a resume card for intro calls, assessments, or ANY roadmap curriculum sessions
    if (isRoadmapOrIntroTopic(conv.topic, conv.scenarioTitle, conv.scenarioId, conv.roadmapLevelId, conv.summary)) {
      persistState(null);
      return;
    }

    const currentUserId = conv.userId || getCurrentUserId();
    const rawSummary = conv.summary !== undefined ? conv.summary : memoryState?.summary;
    const sanitizedSummary = isValidConversationSummary(rawSummary) ? rawSummary : undefined;

    const updated: ActiveConversationState = {
      userId: currentUserId,
      sessionId: conv.sessionId || memoryState?.sessionId,
      scenarioId: conv.scenarioId,
      scenarioTitle: conv.scenarioTitle,
      topic: conv.topic || memoryState?.topic || conv.scenarioTitle,
      summary: sanitizedSummary,
      nextFollowup: conv.nextFollowup !== undefined ? conv.nextFollowup : memoryState?.nextFollowup,
      lastPracticedAt: conv.lastPracticedAt || new Date().toISOString(),
      durationSeconds: conv.durationSeconds || memoryState?.durationSeconds,
    };
    persistState(updated);
  },

  setSummary(summary: string, nextFollowup?: string, sessionId?: string) {
    if (!memoryState) return;
    const sanitizedSummary = isValidConversationSummary(summary) ? summary : undefined;
    const updated: ActiveConversationState = {
      ...memoryState,
      summary: sanitizedSummary,
      nextFollowup: nextFollowup || memoryState.nextFollowup,
      sessionId: sessionId || memoryState.sessionId,
      lastPracticedAt: new Date().toISOString(),
    };
    persistState(updated);
  },

  clear() {
    persistState(null);
  },

  subscribe(listener: (state: ActiveConversationState | null) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useActiveConversation(): ActiveConversationState | null {
  const [state, setState] = useState<ActiveConversationState | null>(() => ActiveConversationStore.getState());

  useEffect(() => {
    setState(ActiveConversationStore.getState());
    const unsubStore = ActiveConversationStore.subscribe((updated) => {
      setState(updated);
    });

    // When OnboardingStore hydrates (providing the authenticated user ID), re-check storage immediately!
    const unsubOnboarding = OnboardingStore.subscribe((onboardingState) => {
      if (onboardingState.isHydrated) {
        if (!memoryState) {
          const fresh = loadInitialState();
          if (fresh) {
            memoryState = fresh;
            notify();
          }
        }
        setState(ActiveConversationStore.getState());
      }
    });

    return () => {
      unsubStore();
      unsubOnboarding();
    };
  }, []);

  return state;
}
