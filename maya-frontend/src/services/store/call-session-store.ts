import { Platform } from 'react-native';
import { router } from 'expo-router';
import { ActiveConversationStore, isRoadmapOrIntroTopic } from './active-conversation-store';
import { primeAudioFromGesture } from '@/services/audio/web-audio-session';

/**
 * The chosen call (roleplay, roadmap level, length...) used to live only in memory, so a page
 * refresh on the call screen silently restarted a default "Casual Chat" call. On web it is now
 * also kept in this tab's sessionStorage (cleared when the tab closes; the phone number is left out).
 */
const STORAGE_KEY = 'maya_active_call_config_v1';

function persistConfig(config: CallSessionConfig | null) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    if (!config) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    const { phone: _phone, ...rest } = config;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    /* private mode / storage full: the in-memory copy still works */
  }
}

function restoreConfig(): CallSessionConfig | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CallSessionConfig) : null;
  } catch {
    return null;
  }
}

export interface CallSessionConfig {
  topic?: string;
  durationSeconds?: number;
  durationMinutes?: number;
  languageMode?: 'sinhala' | 'english';
  sinhalaStyle?: 'balanced' | 'deep_guidance';
  aiSuggestions?: boolean;
  aiCorrectionMode?: 'let_me_speak' | 'keep_on_track' | 'correct_instantly';
  scenarioId?: string;
  scenarioTitle?: string;
  roadmapLevelId?: string;
  practicePoints?: string[];
  canonicalContent?: string;
  passingScorePercent?: number;
  levelNumber?: number;
  scenarioPrompt?: string;
  openingMode?: 'maya_explains_first' | 'maya_in_character' | 'user_starts';
  openingLine?: string;
  scenarioBriefing?: string;
  emotionTags?: string[];
  userRole?: string;
  mayaRole?: string;
  goalTitle?: string;
  goalDescription?: string;
  targetSpeakingShare?: number;
  isIntroCall?: boolean;
  memory?: string;
  userName?: string;
  goal?: string;
  challenge?: string;
  level?: string;
  dailyGoal?: string;
  employment?: string;
  phone?: string;
}


let activeSessionConfig: CallSessionConfig | null = null;

export const CallSessionStore = {
  getConfig(): CallSessionConfig | null {
    if (!activeSessionConfig) activeSessionConfig = restoreConfig(); // after a page refresh
    return activeSessionConfig;
  },

  setConfig(config: CallSessionConfig) {
    activeSessionConfig = config;
    persistConfig(config);
  },

  clearConfig() {
    activeSessionConfig = null;
    persistConfig(null);
  },

  /**
   * Enterprise-grade clean route transition to a live call session.
   * Keeps sensitive and bulky configurations inside the store with zero URL leakage.
   */
  startCall(config: CallSessionConfig, options?: { isIntroCall?: boolean }) {
    // Every call starts from a tap that lands here synchronously (dashboard, roadmap...). Start
    // audio now, inside that tap: once the call screen has waited on "Connecting..." it is too
    // late for iPhone Safari, which then keeps Maya's voice muted.
    primeAudioFromGesture();

    activeSessionConfig = {
      ...config,
      isIntroCall: options?.isIntroCall ?? config.isIntroCall ?? false,
    };
    persistConfig(activeSessionConfig);

    if (
      activeSessionConfig.isIntroCall ||
      config.roadmapLevelId ||
      config.levelNumber ||
      isRoadmapOrIntroTopic(config.topic, config.scenarioTitle, config.scenarioId, config.roadmapLevelId)
    ) {
      // Intro calls and roadmap curriculum sessions must NEVER create or update a resume card in dashboard
      ActiveConversationStore.clear();
    } else {
      try {
        ActiveConversationStore.setActive({
          scenarioId: config.scenarioId || 'casual-chat',
          scenarioTitle: config.scenarioTitle || 'Casual Chat',
          topic: config.topic || config.scenarioTitle || 'Casual Chat',
          roadmapLevelId: config.roadmapLevelId,
        });
      } catch {}
    }

    if (activeSessionConfig.isIntroCall) {
      router.replace('/onboarding/call' as any);
    } else {
      router.push('/call' as any);
    }
  },

  /** Alias for startCall to guarantee resilient caller compatibility */
  startSession(config: CallSessionConfig, options?: { isIntroCall?: boolean }) {
    this.startCall(config, options);
  },
};
