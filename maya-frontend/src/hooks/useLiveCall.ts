import { useState, useRef, useEffect, useCallback } from 'react';
import { notifyStatsChanged } from '@/services/stats-events';
import { setMayaVoiceLevelSource, setUserVoiceLevelSource } from '@/services/audio/voice-meter';
import { publishCallXpResult, resetCallXpResult } from '@/services/call-xp-result';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { createAudioCapture } from '@/services/audio/AudioCapture';
import { createAudioPlayer } from '@/services/audio/AudioPlayer';
import {
  getAudioContextState,
  isAudioRunning,
  onAudioRunningChange,
  primeAudioFromGesture,
  resumeAudio as resumeSharedAudio,
} from '@/services/audio/web-audio-session';
import { getCurrentWebAudioEnvSummary } from '@/utils/in-app-browser';
import { SpeechSyncTimeline } from '@/utils/speech-sync';
import { AUDIO_DEBUG, traceCallback } from '@/utils/audio-debug';
import {
  LiveTransport,
  ILiveTransport,
  GrammarCorrectionPayload,
  RephraseSuggestionPayload,
  RecordedObjectivePayload,
  PracticeTaskPayload,
  TestScorePayload,
  LevelEvaluationPayload,
} from '@/services/gemini/LiveTransport';
import { ServerLiveTransport } from '@/services/gemini/ServerLiveTransport';
import { persistSessionRecord, SessionHistoryRecord, getAuthHeaders } from '@/services/supabase';
import { GrammarFeedbackData } from '@/components/call/grammar-feedback-modal';
import { MicPermissionErrorType } from '@/components/call/microphone-permission-popup';
import { MissionReportData, MissionObjectiveResult } from '@/components/roadmap/mission-report-modal';
import { getLogTimestamp } from '@/utils/time';
import { sanitizeModelText } from '@/utils/text-sanitizer';
import { createWavBlobUrlFromPcm } from '@/utils/audio-wav';
import { registerMicSuppressor, setCallSoundEffectsMuted } from '@/services/sound/sound-service';
import { getCallSettings, CallSettings } from '@/services/store/call-settings-store';
import { OnboardingStore } from '@/services/store/onboarding-store';
import { trackSessionStart, trackSessionComplete } from '@/utils/analytics';
import { getBackendBaseUrl } from '@/utils/backend-url';

// Re-export so existing consumers that import from here keep working
export { getBackendBaseUrl } from '@/utils/backend-url';

const AI_VOICE_CONSENT_KEY = 'maya_ai_voice_consent_accepted_at';

// Default to true (Server-to-Server NestJS Gateway) unless explicitly set to 'false'
const USE_SERVER_LIVE = process.env.EXPO_PUBLIC_USE_SERVER_LIVE !== 'false';

export type CallStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'reconnecting' | 'ended';

interface UseLiveCallOptions {
  topic?: string;
  goal?: string;
  level?: string;
  durationSeconds?: number;
  languageMode?: 'sinhala' | 'english';
  sinhalaStyle?: 'balanced' | 'deep_guidance';
  aiSuggestions?: boolean;
  aiCorrectionMode?: 'let_me_speak' | 'keep_on_track' | 'correct_instantly' | string;
  scenarioId?: string;
  scenarioTitle?: string;
  memory?: string;
  userName?: string;
  isIntroCall?: boolean;
  challenge?: string;
  dailyGoal?: string;
  roadmapLevelId?: string;
  levelNumber?: number;
  levelTitle?: string;
  practicePoints?: string[];
  canonicalContent?: string;
  passingScorePercent?: number;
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
  learningObjectives?: Array<{
    id: string;
    title: string;
    description?: string;
    isMandatory?: boolean;
    targetTurns?: number;
  }>;
  onCallCompleted?: (report: MissionReportData) => void;
  guidedPrompt?: {
    scenarioRole?: string;
    coachingFocus?: string;
    openingQuestion?: string;
    customPromptAddon?: string;
    learningObjectives?: Array<{
      id: string;
      title: string;
      description?: string;
      isMandatory?: boolean;
      targetTurns?: number;
    }>;
  };
  hintsUsedCount?: number | (() => number);
  /** Streak bonus XP the learner saw during the call (server validates and caps it). */
  streakBonusXp?: () => number;
}

/** Buffered greeting audio needed before the call screen appears (see greetingReady). */
const GREETING_READY_MS = 400;

/** One chunk of Maya's audio in whichever downlink format the transport delivered. */
type ModelAudioItem =
  | { type: 'samples'; data: Float32Array } // Opus-decoded (web), 24 kHz
  | { type: 'chunk'; data: string } // base64 PCM16 (legacy), 24 kHz
  | { type: 'pcm16'; data: Int16Array }; // ADPCM-decoded (native), 24 kHz

function modelAudioDurationSec(item: ModelAudioItem): number {
  if (item.type === 'chunk') return Math.floor((item.data.length * 3) / 4) / 48000;
  return item.data.length / 24000;
}

export function useLiveCall(options: UseLiveCallOptions = {}) {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [secondsElapsed, setSecondsElapsed] = useState<number>(0);
  const [subtitles, setSubtitles] = useState<string>('');
  const [previousSubtitles, setPreviousSubtitles] = useState<string>('');
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const isMutedRef = useRef<boolean>(false);
  const hangupMutedRef = useRef<boolean>(false);
  const [feedbackVisible, setFeedbackVisible] = useState<boolean>(false);
  const [feedbackData, setFeedbackData] = useState<GrammarFeedbackData | null>(null);
  const [tokens, setTokens] = useState({ textIn: 0, audioIn: 0, audioOut: 0, textOut: 0, thoughtsTokens: 0, total: 0, costLkr: 0 });
  const [userVolume, setUserVolume] = useState<number>(0);
  const [modelVolume, setModelVolume] = useState<number>(0);
  /**
   * Voice levels without re-rendering. Every userVolume/modelVolume state change re-rendered the
   * whole call screen (40-240ms each in dev, several times a second), which froze captions. On
   * native, state now only changes when someone starts/stops speaking; visuals read the live
   * levels (voice-meter sources) or subscribe here. Web keeps the per-update state (smooth there).
   */
  const userLevelRef = useRef<number>(0); // raw mic level, every mic callback
  const voiceLevelsRef = useRef({ user: 0, model: 0 }); // throttled levels for subscribers
  const voiceLevelListenersRef = useRef(new Set<() => void>());
  const notifyVoiceLevels = () => {
    if (voiceLevelListenersRef.current.size === 0) return;
    traceCallback('call.notifyVoiceLevels', () => {
      voiceLevelListenersRef.current.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
    });
  };
  // Hysteresis for the native "is speaking" state: on at once, off only after this much quiet.
  // Speech dips below the threshold between syllables; without the hold each dip flipped state
  // and re-rendered the whole call screen (~12-15 renders/s while the learner talked).
  const VOICE_OFF_HOLD_MS = 350;
  const userActiveRef = useRef(false);
  const modelActiveRef = useRef(false);
  const userOffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modelOffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setVoiceActive = (
    vol: number,
    threshold: number,
    activeRef: { current: boolean },
    timerRef: { current: ReturnType<typeof setTimeout> | null },
    setState: (v: number) => void,
  ) => {
    if (vol > threshold) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (!activeRef.current) {
        activeRef.current = true;
        setState(vol);
      }
      return;
    }
    if (!activeRef.current || timerRef.current) return;
    // vol === 0 means blocked/reset (mute, Maya talking, call end): turn off immediately
    if (vol === 0 && threshold > 0.03) {
      activeRef.current = false;
      setState(0);
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      activeRef.current = false;
      setState(0);
    }, VOICE_OFF_HOLD_MS);
  };
  const updateUserVolume = (vol: number) => {
    voiceLevelsRef.current.user = vol;
    notifyVoiceLevels();
    if (Platform.OS === 'web') setUserVolume(vol);
    else setVoiceActive(vol, 0.02, userActiveRef, userOffTimerRef, setUserVolume);
  };
  const updateModelVolume = (vol: number) => {
    voiceLevelsRef.current.model = vol;
    notifyVoiceLevels();
    if (Platform.OS === 'web') setModelVolume(vol);
    else setVoiceActive(vol, 0.04, modelActiveRef, modelOffTimerRef, setModelVolume);
  };
  const subscribeVoiceLevels = useCallback((fn: () => void) => {
    voiceLevelListenersRef.current.add(fn);
    return () => {
      voiceLevelListenersRef.current.delete(fn);
    };
  }, []);
  const getVoiceLevels = useCallback(() => voiceLevelsRef.current, []);
  const [isPermissionModalVisible, setIsPermissionModalVisible] = useState<boolean>(false);
  const [permissionErrorType, setPermissionErrorType] = useState<MicPermissionErrorType>(null);
  const [permissionCanAskAgain, setPermissionCanAskAgain] = useState<boolean>(false);
  const aiVoiceConsentRef = useRef<boolean>(false);
  const [missionReport, setMissionReport] = useState<MissionReportData | null>(null);
  const [isSlowResponse, setIsSlowResponse] = useState<boolean>(false);
  const [lastTurnLatencyMs, setLastTurnLatencyMs] = useState<number | null>(null);
  // Server-decided call length (capped by the minute balance) and why the call will end on its own
  const [sessionLimitSeconds, setSessionLimitSeconds] = useState<number | null>(null);
  const [wrapupReason, setWrapupReason] = useState<'time_up' | 'minutes_exhausted'>('time_up');
  const [networkQuality, setNetworkQuality] = useState<'good' | 'fair' | 'poor'>('good');
  const [networkRttMs, setNetworkRttMs] = useState<number>(0);
  // True while the browser refuses to play Maya's voice (iPhone Safari after a page refresh, i.e.
  // no tap yet). Her audio stays queued and the call screen asks for one tap (unlockAudio).
  const [audioBlocked, setAudioBlocked] = useState<boolean>(false);
  const audioBlockedRef = useRef<boolean>(false);
  const audioBlockCheckRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Connection gate and greeting audio hold
  const [isConnected, setIsConnected] = useState<boolean>(false);
  /**
   * Maya's opening greeting has started arriving (about 0.4 s buffered, or the whole greeting if
   * shorter). The call screen waits for this before appearing, so Maya speaks right away instead
   * of 2-4 s of silence after "Connected".
   */
  const [greetingReady, setGreetingReady] = useState<boolean>(false);
  /** The learner finished a turn and Maya's reply has not started yet (drives the "thinking" orb). */
  const [isAwaitingReply, setIsAwaitingReply] = useState<boolean>(false);
  const greetingBufferedMsRef = useRef(0);
  const tryMarkGreetingReady = () => {
    const hasAudio = greetingBufferedMsRef.current >= GREETING_READY_MS || isInitialGreetingTurnCompleteRef.current;
    const hasTranscript = initialGreetingTranscriptRef.current.trim().length > 0;
    if (hasAudio && hasTranscript) {
      setGreetingReady(true);
    }
  };
  const markGreetingBuffered = (ms: number) => {
    if (greetingBufferedMsRef.current >= GREETING_READY_MS) return;
    greetingBufferedMsRef.current += ms;
    tryMarkGreetingReady();
  };
  const isInitialGreetingHeldRef = useRef<boolean>(true);
  const isInitialGreetingTurnCompleteRef = useRef<boolean>(false);
  const initialGreetingBufferRef = useRef<
    Array<ModelAudioItem>
  >([]);
  const initialGreetingTranscriptRef = useRef<string>('');

  /**
   * While the held greeting is being handed to the player in slices, newer audio waits here so the
   * order is kept. null when no release is in progress.
   */
  const releaseQueueRef = useRef<ModelAudioItem[] | null>(null);
  /** Seconds of audio in releaseQueueRef: counted as "not heard yet" by the caption clock. */
  const releaseQueueSecRef = useRef<number>(0);

  /** Hands one chunk to the player in its own format (no base64 round trip for decoded audio). */
  const playModelAudioItem = (item: ModelAudioItem) => {
    const player = playerRef.current;
    if (item.type === 'chunk') {
      player.playPcmChunk(item.data);
    } else if (item.type === 'samples') {
      player.playFloat32Chunk?.(item.data);
    } else if (player.playPcm16Chunk) {
      player.playPcm16Chunk(item.data);
    } else {
      const f32 = new Float32Array(item.data.length);
      for (let i = 0; i < f32.length; i++) f32[i] = item.data[i] / 32768;
      player.playFloat32Chunk?.(f32);
    }
  };
  const greetingAudioChunksCountRef = useRef<number>(0);
  const greetingAudioBytesCountRef = useRef<number>(0);

  // Next-generation deliberate practice & testing states
  const [activePracticeTask, setActivePracticeTask] = useState<PracticeTaskPayload | null>(null);
  const [testScores, setTestScores] = useState<Map<number, TestScorePayload>>(new Map());
  const [evaluationResult, setEvaluationResult] = useState<LevelEvaluationPayload | null>(null);
  const testScoresRef = useRef<Map<number, TestScorePayload>>(new Map());
  const evaluationResultRef = useRef<LevelEvaluationPayload | null>(null);

  const captureRef = useRef(createAudioCapture());
  const playerRef = useRef(createAudioPlayer());
  const speechSyncRef = useRef(new SpeechSyncTimeline());
  const transportRef = useRef<ILiveTransport>(USE_SERVER_LIVE ? new ServerLiveTransport() : new LiveTransport());

  const turnStartTimeRef = useRef<number | null>(null);
  const responseTimeoutRef = useRef<any>(null);

  const timerRef = useRef<any>(null);
  const sessionIdRef = useRef<string>(`session-${Date.now()}`);
  const currentModelTextRef = useRef<string>('');
  const currentUserTextRef = useRef<string>('');
  // "You said" bubble: the learner's last finished sentence (id changes per turn so it re-animates)
  const [lastUserUtterance, setLastUserUtterance] = useState<{ id: number; text: string } | null>(null);
  const userUtteranceIdRef = useRef(0);
  const showUserUtterance = useCallback((text: string) => {
    const clean = text.trim();
    // Skip placeholders and single-word noise ("um", "ok") that ASR sometimes returns
    if (!clean || clean.startsWith('(') || clean.split(/\s+/).length < 2) return;
    setLastUserUtterance((prev) => {
      if (prev && prev.text === clean) return prev;
      userUtteranceIdRef.current += 1;
      return { id: userUtteranceIdRef.current, text: clean };
    });
  }, []);
  const activeRoleRef = useRef<'user' | 'model' | null>(null);
  const currentUserTurnPcmChunksRef = useRef<ArrayBuffer[]>([]);
  const lastUserTurnAudioUrlRef = useRef<string>('');
  const turnsRef = useRef<Array<{ role: 'user' | 'model'; text: string; timestamp: string; turnIndex?: number; audioUrl?: string }>>([]);
  const correctionsRef = useRef<Array<{
    studentSaid: string;
    moreNatural: string;
    explanation: string;
    highlightWords: string[];
    timestamp: string;
  }>>([]);
  const recordedObjectivesRef = useRef<Map<string, { status: 'mastered' | 'assisted' | 'struggling'; note?: string }>>(new Map());
  const userSpeakingSecondsRef = useRef<number>(0);
  const mayaSpeakingSecondsRef = useRef<number>(0);
  const statusRef = useRef<CallStatus>('idle');
  const secondsElapsedRef = useRef<number>(0);
  const tokensRef = useRef({ textIn: 0, audioIn: 0, audioOut: 0, textOut: 0, thoughtsTokens: 0, total: 0, costLkr: 0 });
  const isConcludingRef = useRef<boolean>(false);
  const hasSpokenFarewellRef = useRef<boolean>(false);
  const concludeTimerRef = useRef<any>(null);
  const isModelSpeakingRef = useRef<boolean>(false);
  const isFirstGreetingPendingRef = useRef<boolean>(false);
  const echoHangoverUntilRef = useRef<number>(0);
  const replyCooldownUntilRef = useRef<number>(0);
  const lastUserVolUpdateRef = useRef<number>(0);
  const lastUserVolValueRef = useRef<number>(0);
  const lastModelVolUpdateRef = useRef<number>(0);
  const lastModelVolValueRef = useRef<number>(0);
  const userChunksSentRef = useRef<number>(0);
  const userTurnSpeechMsRef = useRef<number>(0);
  const micGatedSinceRef = useRef<number>(0);
  const proactiveAudioRef = useRef<boolean>(false);
  const rateMultiplierRef = useRef<number>(Number((0.37 + Math.random() * 0.03).toFixed(4)));
  const endCallRef = useRef<((shouldNavigate?: boolean) => Promise<void>) | null>(null);
  const lastModelAudioChunkTimeRef = useRef<number>(Date.now());

  const reconnectAttemptsRef = useRef<number>(0);
  const reconnectTimerRef = useRef<any>(null);
  const resumptionHandleRef = useRef<string | null>(null);
  const hasFinishedRef = useRef<boolean>(false);
  const hasSentMidSessionCueRef = useRef<boolean>(false);
  const disconnectReasonRef = useRef<string>('browser_tab_closed');
  const micPermissionRef = useRef<string>('prompt');
  const isHardwareMutedRef = useRef<boolean>(false);
  const hasUserSpokenRef = useRef<boolean>(false);
  const guideStatusRef = useRef<string | null>(null);

  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const sessionStartTimeRef = useRef<number | null>(null);

  // Sync state to refs for non-stale callback access
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    secondsElapsedRef.current = secondsElapsed;
  }, [secondsElapsed]);

  useEffect(() => {
    tokensRef.current = tokens;
  }, [tokens]);

  // Track browser/device mic permissions and beforeunload disconnect reason
  useEffect(() => {
    if (typeof navigator !== 'undefined' && (navigator as any).permissions?.query) {
      try {
        (navigator as any).permissions.query({ name: 'microphone' }).then((p: any) => {
          if (p && p.state) {
            micPermissionRef.current = p.state;
            p.onchange = () => {
              micPermissionRef.current = p.state;
              if (transportRef.current?.sendSessionMeta) {
                transportRef.current.sendSessionMeta({ micPermission: p.state });
              }
            };
          }
        }).catch(() => {});
      } catch {}
    }

    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.addEventListener) return;
    const handleBeforeUnload = () => {
      if (!hasFinishedRef.current && statusRef.current !== 'ended') {
        disconnectReasonRef.current = 'browser_tab_closed';
        try {
          transportRef.current?.sendSessionMeta?.({
            disconnectReason: 'browser_tab_closed',
            micPermission: micPermissionRef.current,
            micMuted: isHardwareMutedRef.current || (isMutedRef.current && !hangupMutedRef.current),
            hasUserSpoken: hasUserSpokenRef.current || userSpeakingSecondsRef.current > 0.5,
            guideStatus: guideStatusRef.current,
          });
          transportRef.current?.close('browser_tab_closed');
        } catch {}
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Clears pending response timers & "Maya is thinking..." state
  const clearThinkingIndicators = useCallback((_reason: string, keepCooldown: boolean = false) => {
    const now = Date.now();
    if (responseTimeoutRef.current) {
      clearTimeout(responseTimeoutRef.current);
      responseTimeoutRef.current = null;
    }
    if (turnStartTimeRef.current) {
      const elapsed = now - turnStartTimeRef.current;
      setLastTurnLatencyMs(elapsed);
      turnStartTimeRef.current = null;
    }
    if (!keepCooldown) {
      replyCooldownUntilRef.current = 0;
    }
    setIsSlowResponse(false);
    setIsAwaitingReply(false);
  }, []);

  // Native (iOS & Android): release any open speech burst if user switches away mid-turn
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' && !hasFinishedRef.current && statusRef.current !== 'ended') {
        clearThinkingIndicators('app_background');
        userChunksSentRef.current = 0;
        currentUserTurnPcmChunksRef.current = [];
        transportRef.current?.sendAudioStreamEnd?.();
      }
    });
    return () => {
      sub.remove();
    };
  }, [clearThinkingIndicators]);

  // Register mic suppressor: mutes mic capture & VAD whenever UI sounds (e.g. Hint button chime) play
  useEffect(() => {
    const unregister = registerMicSuppressor((durationMs: number) => {
      echoHangoverUntilRef.current = Math.max(echoHangoverUntilRef.current, Date.now() + durationMs);
    });
    return unregister;
  }, []);

  const suppressMicFor = useCallback((durationMs: number = 1000) => {
    echoHangoverUntilRef.current = Math.max(echoHangoverUntilRef.current, Date.now() + durationMs);
  }, []);

  // Session seconds counter & mid-session curriculum pacing check
  // Uses monotonic wall-clock delta to prevent drift or freeze on component re-render
  useEffect(() => {
    if (status === 'listening' || status === 'speaking') {
      if (sessionStartTimeRef.current === null) {
        sessionStartTimeRef.current = Date.now() - secondsElapsedRef.current * 1000;
      }
      if (!timerRef.current) {
        timerRef.current = setInterval(() => {
          traceCallback('call.sessionTimer', () => {
            if (sessionStartTimeRef.current === null) return;
            const actualElapsed = Math.floor((Date.now() - sessionStartTimeRef.current) / 1000);
            if (actualElapsed !== secondsElapsedRef.current) {
              secondsElapsedRef.current = actualElapsed;
              setSecondsElapsed(actualElapsed);
            }

            // Check curriculum pacing: at ~45% of session time, if second objective hasn't started, prompt Maya
            const totalDuration = optionsRef.current.durationSeconds || 300;
            const curriculumObjectives =
              optionsRef.current.learningObjectives ||
              optionsRef.current.guidedPrompt?.learningObjectives ||
              [];
            if (
              !hasSentMidSessionCueRef.current &&
              curriculumObjectives.length > 1 &&
              actualElapsed >= Math.floor(totalDuration * 0.45)
            ) {
              const secondObj = curriculumObjectives[1];
              const isRecorded =
                recordedObjectivesRef.current.has(secondObj.id) ||
                recordedObjectivesRef.current.has(secondObj.id.toLowerCase()) ||
                recordedObjectivesRef.current.has(secondObj.title) ||
                recordedObjectivesRef.current.has(secondObj.title.toLowerCase());
              if (!isRecorded) {
                hasSentMidSessionCueRef.current = true;
                console.log(
                  `[useLiveCall] 🎯 Mid-session threshold reached (${actualElapsed}s/${totalDuration}s) -> sending curriculum pacing cue for "${secondObj.title}"`,
                );
                transportRef.current.sendCurriculumPacingCue?.(secondObj.id, secondObj.title);
              }
            }
          });
        }, 500);
      }
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (status === 'reconnecting') {
        // preserve sessionStartTimeRef so reconnection does not lose elapsed time
      } else if (status === 'ended' || status === 'idle') {
        sessionStartTimeRef.current = null;
      }
    }
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [status]);

  // Audio unblocked (tap, or iOS ended an interruption): hide the tap prompt; queued audio plays.
  useEffect(() => {
    const unsubscribe = onAudioRunningChange((running) => {
      if (!running) return;
      if (audioBlockCheckRef.current) {
        clearTimeout(audioBlockCheckRef.current);
        audioBlockCheckRef.current = null;
      }
      if (audioBlockedRef.current) {
        audioBlockedRef.current = false;
        setAudioBlocked(false);
        transportRef.current?.sendSessionMeta?.({ audioOutput: 'resumed' });
      }
    });
    return () => {
      unsubscribe();
      if (audioBlockCheckRef.current) clearTimeout(audioBlockCheckRef.current);
    };
  }, []);

  /**
   * Called when Maya's audio arrives. If the browser is not playing (no tap since a page
   * refresh, or iOS paused it), give the automatic restart a moment, then show the tap prompt
   * and record it in the session log. Before, this case looked like Maya "speaking" in silence.
   */
  const checkAudioOutput = useCallback(() => {
    if (isAudioRunning() || audioBlockedRef.current || audioBlockCheckRef.current) return;
    audioBlockCheckRef.current = setTimeout(() => {
      audioBlockCheckRef.current = null;
      if (isAudioRunning() || audioBlockedRef.current) return;
      console.warn('[useLiveCall] 🔇 Browser is not playing audio (needs a tap) -> showing tap prompt');
      audioBlockedRef.current = true;
      setAudioBlocked(true);
      transportRef.current?.sendSessionMeta?.({ audioOutput: 'blocked' });
      try {
        transportRef.current?.sendClientEvent?.(
          'audio_blocked_env',
          `${getCurrentWebAudioEnvSummary()} audioState=${getAudioContextState()}`,
        );
      } catch {}
    }, 1200);
  }, []);

  /** Run from the tap on the prompt: the resume has to start inside the tap for iOS to allow it. */
  const unlockAudio = useCallback(() => {
    void resumeSharedAudio().then((running) => {
      if (running && audioBlockedRef.current) {
        audioBlockedRef.current = false;
        setAudioBlocked(false);
      }
    });
  }, []);

  /**
   * Call diagnostics that are kept: logged locally and sent to the server, which stores them in
   * the session's admin Event Timeline as app_<event> (works in release builds, so real users'
   * calls can be checked later). Throttled per event name; the server also caps them per session.
   */
  const lastEventAtRef = useRef<Record<string, number>>({});
  const hasReportedAudioEnvRef = useRef<boolean>(false);
  const reportCallEvent = useCallback((event: string, detail?: string, minIntervalMs = 2000) => {
    const now = Date.now();
    const last = lastEventAtRef.current[event] || 0;
    if (now - last < minIntervalMs) return;
    lastEventAtRef.current[event] = now;
    console.log(`[CallEvent] ${event}${detail ? `: ${detail}` : ''}`);
    try {
      transportRef.current?.sendClientEvent?.(event, detail);
    } catch {}
  }, []);

  // Record non-PII browser/platform & AudioContext state once per call when the call becomes live
  // (helps diagnose web/in-app-browser playback issues in session_diagnostics).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (hasReportedAudioEnvRef.current) return;
    if (status !== 'listening' && status !== 'speaking') return;
    hasReportedAudioEnvRef.current = true;
    reportCallEvent('audio_env', `${getCurrentWebAudioEnvSummary()} audioState=${getAudioContextState()}`, 60000);
  }, [status, reportCallEvent]);

  // Lightweight JS-freeze detector for every build (one timer every 250ms during a call). A frozen
  // JS thread freezes captions and audio scheduling, so big freezes go to the session timeline.
  useEffect(() => {
    if (status === 'ended') return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const lateMs = now - last - 250;
      last = now;
      if (lateMs >= 700) {
        reportCallEvent('js_stall', `${lateMs}ms (status=${statusRef.current}, mayaSpeaking=${isModelSpeakingRef.current})`, 10000);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [status === 'ended', reportCallEvent]);

  // Speaking Watchdog: prevents Maya from ever being frozen in 'speaking' with user mic muted.
  // It used to require modelVolume === 0 and !player.isPlaying(), which only become true when the
  // player reports idle, so a player that never reported idle (Android playlist that did not
  // restart) kept the call stuck in "speaking" with the mic gated. Now it checks whether playback
  // is actually moving: native players report how much audio is still unheard.
  const watchdogPendingRef = useRef<{ pending: number; progressAt: number }>({ pending: -1, progressAt: 0 });
  useEffect(() => {
    if (status === 'speaking' || isModelSpeakingRef.current) {
      watchdogPendingRef.current = { pending: -1, progressAt: Date.now() };
      const interval = setInterval(() => {
        traceCallback('call.watchdog', () => {
          const now = Date.now();
          const timeSinceLastChunk = now - lastModelAudioChunkTimeRef.current;
          // Not while audio is blocked: Maya's voice is waiting for the learner's tap and must
          // not be thrown away (the call screen shows the tap prompt instead).
          if (!isModelSpeakingRef.current || audioBlockedRef.current || timeSinceLastChunk <= 3500) return;

          const pending = playerRef.current.getPendingSec?.();
          let stuck: boolean;
          let why: string;
          if (typeof pending === 'number') {
            const w = watchdogPendingRef.current;
            if (w.pending < 0 || pending < w.pending - 0.05) w.progressAt = now; // playback moved
            w.pending = pending;
            const stalledMs = now - w.progressAt;
            stuck = pending <= 0.05 || stalledMs > 3000;
            why = pending <= 0.05 ? 'all audio played but player never reported idle' : `playback not moving for ${stalledMs}ms`;
          } else {
            stuck = modelVolume === 0 && !playerRef.current.isPlaying();
            why = 'no audio for 3.5s';
          }
          if (!stuck) return;

          const detail = `${why}; unheard=${typeof pending === 'number' ? pending.toFixed(1) + 's' : 'n/a'}, lastAudio=${Math.round(timeSinceLastChunk / 1000)}s ago, playerPlaying=${playerRef.current.isPlaying()}, status=${status}`;
          console.warn(`[useLiveCall] ⚠️ Model speaking watchdog: ${detail} -> auto-recovering to listening`);
          reportCallEvent('speaking_watchdog_recovered', detail);
          isModelSpeakingRef.current = false;
          isFirstGreetingPendingRef.current = false;
          speechSyncRef.current.interrupt(); // before clear(): freeze captions where the voice stopped
          playerRef.current.clear();
          setStatus('listening');
        });
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [status, modelVolume, reportCallEvent]);

  // Always-on safety net: clear isModelSpeakingRef if it gets stuck true after playback ended
  useEffect(() => {
    const interval = setInterval(() => {
      if (!isModelSpeakingRef.current) return;
      if (statusRef.current === 'speaking') return;
      if (playerRef.current.isPlaying()) return;
      const pending = playerRef.current.getPendingSec?.();
      if (typeof pending === 'number' && pending > 0.05) return;
      const msSinceAudio = Date.now() - lastModelAudioChunkTimeRef.current;
      if (msSinceAudio <= 1500) return;

      const detail = `status=${statusRef.current}, pending=${typeof pending === 'number' ? pending.toFixed(2) : 'n/a'}, msSinceAudio=${msSinceAudio}, audioState=${getAudioContextState()}, ${getCurrentWebAudioEnvSummary()}`;
      console.warn(`[useLiveCall] ⚠️ speaking_flag_stuck detected (${detail}) -> clearing isModelSpeakingRef`);
      reportCallEvent('speaking_flag_stuck', detail);
      isModelSpeakingRef.current = false;
    }, 500);
    return () => clearInterval(interval);
  }, [reportCallEvent]);

  const scheduleReconnect = useCallback(() => {
    if (statusRef.current === 'ended' || isConcludingRef.current) return;

    if (reconnectAttemptsRef.current >= 5) {
      console.warn('[useLiveCall] Max reconnection attempts (5) reached -> setting status to ended');
      setStatus('ended');
      return;
    }

    reconnectAttemptsRef.current += 1;
    const delay = Math.min(350 * Math.pow(1.6, reconnectAttemptsRef.current - 1), 3500);
    setStatus('reconnecting');

    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = setTimeout(async () => {
      if (statusRef.current === 'ended' || isConcludingRef.current) return;
      try {
        console.log('[useLiveCall] Initiating reconnect attempt to Gemini Live...');
        await startCall(true);
      } catch (err) {
        console.error('[useLiveCall] Reconnection failed:', err);
        scheduleReconnect();
      }
    }, delay);
  }, []);

  const startCall = useCallback(async (isReconnect: boolean = false) => {
    // Require explicit one-time voice & AI privacy consent before first microphone access / call start
    if (!isReconnect && !aiVoiceConsentRef.current) {
      try {
        const acceptedAt = await AsyncStorage.getItem(AI_VOICE_CONSENT_KEY);
        if (acceptedAt) {
          aiVoiceConsentRef.current = true;
        } else {
          setPermissionErrorType(null);
          setIsPermissionModalVisible(true);
          return;
        }
      } catch {
        setPermissionErrorType(null);
        setIsPermissionModalVisible(true);
        return;
      }
    }

    // Diagnostics: time each start step (await time includes any JS stall that happened meanwhile)
    const startT0 = Date.now();
    let stepT = startT0;
    const mark = (step: string) => {
      if (!AUDIO_DEBUG) return;
      const now = Date.now();
      console.log(`[StartTiming] ${step}: ${now - stepT}ms (total ${now - startT0}ms)`);
      stepT = now;
    };
    try {
      if (isReconnect) {
        setStatus('reconnecting');
        transportRef.current.close('client_reconnecting');
        if (turnsRef.current.length === 0) {
          isFirstGreetingPendingRef.current = true;
          isInitialGreetingTurnCompleteRef.current = false;
          initialGreetingBufferRef.current = [];
          initialGreetingTranscriptRef.current = '';
        }
      } else {
        proactiveAudioRef.current = false;
        captureRef.current.setPassthrough?.(false);
        setStatus('connecting');
        sessionIdRef.current = `session-${Date.now()}`;
        turnsRef.current = [];
        speechSyncRef.current.reset();
        correctionsRef.current = [];
        reconnectAttemptsRef.current = 0;
        rateMultiplierRef.current = Number((0.37 + Math.random() * 0.03).toFixed(4));
        resumptionHandleRef.current = null;
        hasFinishedRef.current = false;
        hasSpokenFarewellRef.current = false;
        hasSentMidSessionCueRef.current = false;
        sessionStartTimeRef.current = null;
        secondsElapsedRef.current = 0;
        setSecondsElapsed(0);
        setActivePracticeTask(null);
        setTestScores(new Map());
        setEvaluationResult(null);
        testScoresRef.current.clear();
        evaluationResultRef.current = null;

        // Fresh session: gate microphone and initial greeting audio until Maya finishes speaking her opening turn greeting
        resetCallXpResult();
        isFirstGreetingPendingRef.current = true;
        isInitialGreetingHeldRef.current = true;
        isInitialGreetingTurnCompleteRef.current = false;
        greetingBufferedMsRef.current = 0;
        setGreetingReady(false);
        initialGreetingBufferRef.current = [];
        initialGreetingTranscriptRef.current = '';
        greetingAudioChunksCountRef.current = 0;
        greetingAudioBytesCountRef.current = 0;
        replyCooldownUntilRef.current = 0;
        setIsAwaitingReply(false);
        setIsSlowResponse(false);
        setIsConnected(false);
        setTimeout(() => {
          if (isFirstGreetingPendingRef.current && !isInitialGreetingHeldRef.current && !playerRef.current.isPlaying()) {
            console.warn('[useLiveCall] Initial greeting safety timeout expired (7s) - unlocking mic');
            isFirstGreetingPendingRef.current = false;
            if (modelVolume === 0) {
              isModelSpeakingRef.current = false;
              setStatus('listening');
            }
          }
        }, 7000);
      }

      // Voice-synced visuals (glow, orb) read Maya's live playback loudness every frame
      setMayaVoiceLevelSource(() => playerRef.current?.getOutputLevel?.() ?? 0);
      setUserVoiceLevelSource(() => userLevelRef.current);

      // Native: captions follow the player's real position. ExoPlayer/AVPlayer start each track
      // later than the modelled clock assumes, so captions drifted from the voice. Web keeps the
      // modelled clock (it matches Web Audio scheduling exactly).
      speechSyncRef.current.setPlaybackSource(
        Platform.OS === 'web'
          ? null
          : () => {
              const pending = playerRef.current?.getPendingSec?.();
              return typeof pending === 'number' ? pending + releaseQueueSecRef.current : null;
            },
      );

      mark('state reset');
      // 1. Initialize Audio Player (configure audio mode only once per call, skip on reconnect)
      await playerRef.current.init({
        skipAudioModeSetup: isReconnect,
        onPlaybackStateChange: (pState: 'idle' | 'speaking') => {
          if (isInitialGreetingHeldRef.current && pState === 'idle') {
            return;
          }
          const isSpeaking = pState === 'speaking';
          isModelSpeakingRef.current = isSpeaking;
          if (!isSpeaking) {
            // Once Maya's opening greeting audio finishes playing through speakers, ensure mic is unlocked
            if (isFirstGreetingPendingRef.current) {
              console.log('[useLiveCall] 🌟 Initial greeting audio playback completed - unlocking mic');
              isFirstGreetingPendingRef.current = false;
            }

            // Echo hangover: give speaker 200ms (after player idle debounce) to prevent acoustic tail pickup
            echoHangoverUntilRef.current = Date.now() + 200;
            updateModelVolume(0);

            // If session conclusion was requested AND Maya has actually delivered her farewell audio, cleanly end call
            if (isConcludingRef.current && hasSpokenFarewellRef.current) {
              console.log('[useLiveCall] Maya finished speaking farewell message -> ending call now');
              isConcludingRef.current = false;
              if (concludeTimerRef.current) {
                clearTimeout(concludeTimerRef.current);
                concludeTimerRef.current = null;
              }
              // Allow enough time after farewell audio stops for the final transcript/subtitles to display
              const hasFarewellSubtitles = Boolean(currentModelTextRef.current.trim());
              const farewellDisplayDelayMs = hasFarewellSubtitles ? 1400 : 2000;
              setTimeout(() => {
                endCallRef.current?.(true);
              }, farewellDisplayDelayMs);
              return;
            }
          }
          setStatus(isSpeaking ? 'speaking' : 'listening');
        },
        onVolumeChange: (vol: number) => {
          const now = Date.now();
          if (
            (vol === 0 && lastModelVolValueRef.current !== 0) ||
            (now - lastModelVolUpdateRef.current >= 80 && Math.abs(vol - lastModelVolValueRef.current) >= 0.04)
          ) {
            lastModelVolUpdateRef.current = now;
            lastModelVolValueRef.current = vol;
            updateModelVolume(vol);
          }
        },
        onError: (err: Error) => console.error('[AudioPlayer Error]:', err),
        onDiagnostic: (event: string, detail?: string) => reportCallEvent(event, detail),
      });

      mark('audio player init');
      // 2. Acquire and start Microphone Capture BEFORE connecting to Gemini Live!
      // This ensures we NEVER connect to Gemini or start consuming tokens until the user has granted microphone permission.
      await captureRef.current.start({
        onMuteStateChange: (isMuted: boolean) => {
          isHardwareMutedRef.current = isMuted;
          console.log(`[useLiveCall] Hardware/browser mic mute state changed: ${isMuted}`);
          if (transportRef.current?.sendSessionMeta) {
            transportRef.current.sendSessionMeta({ micMuted: isMuted });
          }
        },
        onDiagnostic: (event: string, detail?: string) => reportCallEvent(event, detail),
        onUserSpeechDetected: () => {
          hasUserSpokenRef.current = true;
          if (transportRef.current?.sendSessionMeta) {
            transportRef.current.sendSessionMeta({ hasUserSpoken: true });
          }
        },
        isOutputPlaying: () => {
          const now = Date.now();
          const blocked =
            isMutedRef.current ||
            isModelSpeakingRef.current ||
            isConcludingRef.current ||
            // While reconnecting, the server transport keeps listening and buffers speech for replay
            (!USE_SERVER_LIVE && statusRef.current === 'reconnecting') ||
            statusRef.current === 'ended' ||
            isFirstGreetingPendingRef.current ||
            now < echoHangoverUntilRef.current ||
            now < replyCooldownUntilRef.current;

          if (!blocked || statusRef.current !== 'listening') {
            micGatedSinceRef.current = 0;
            return blocked;
          }

          if (!micGatedSinceRef.current) {
            micGatedSinceRef.current = now;
          } else {
            const gatedMs = now - micGatedSinceRef.current;
            if (gatedMs > 4000) {
              const gateReason = () => {
                const reasons: string[] = [];
                if (isMutedRef.current) reasons.push('muted');
                if (isModelSpeakingRef.current) reasons.push('modelSpeaking');
                if (isConcludingRef.current) reasons.push('concluding');
                if (isFirstGreetingPendingRef.current) reasons.push('greetingPending');
                if (now < echoHangoverUntilRef.current) reasons.push('echoHangover');
                if (now < replyCooldownUntilRef.current) reasons.push('replyCooldown');
                if (!USE_SERVER_LIVE && statusRef.current === 'reconnecting') reasons.push('reconnecting');
                if (statusRef.current === 'ended') reasons.push('ended');
                return reasons.join(',') || 'unknown';
              };
              reportCallEvent('mic_gated_stuck', `${gateReason()} for ${gatedMs}ms`, 5000);
            }
          }
          return true;
        },
        onAudioData: (pcm16: ArrayBuffer) => {
          // Half-duplex acoustic echo gate: clamp mic while model is actively outputting audio, cooldown/hangover active, farewell concluding, or awaiting greeting
          const isBlocked =
            isMutedRef.current ||
            isConcludingRef.current ||
            isInitialGreetingHeldRef.current ||
            (!USE_SERVER_LIVE && statusRef.current === 'reconnecting') ||
            statusRef.current === 'ended' ||
            isFirstGreetingPendingRef.current ||
            isModelSpeakingRef.current ||
            Date.now() < echoHangoverUntilRef.current ||
            Date.now() < replyCooldownUntilRef.current;

          // Server transport buffers speech while offline and replays it after reconnect
          if (!isBlocked && (USE_SERVER_LIVE || transportRef.current.isConnected())) {
            userChunksSentRef.current++;
            // 16kHz PCM 16-bit mono = 32 bytes per millisecond (32,000 bytes/sec)
            userTurnSpeechMsRef.current += pcm16.byteLength / 32;
            userSpeakingSecondsRef.current += (pcm16.byteLength / 32000);
            transportRef.current.sendAudioChunk(pcm16);
            currentUserTurnPcmChunksRef.current.push(pcm16.slice(0));
          }
        },
        onVoiceEnd: () => {
          if (proactiveAudioRef.current) return;
          // Never leave an open activityStart turn stranded if chunks were already sent before mute/cooldown/playback-edge
          const now = Date.now();
          const sentChunks = userChunksSentRef.current;
          const sentMs = userTurnSpeechMsRef.current;
          const isBlocked =
            isMutedRef.current ||
            isConcludingRef.current ||
            isInitialGreetingHeldRef.current ||
            (!USE_SERVER_LIVE && statusRef.current === 'reconnecting') ||
            statusRef.current === 'ended' ||
            isFirstGreetingPendingRef.current ||
            isModelSpeakingRef.current ||
            now < echoHangoverUntilRef.current ||
            now < replyCooldownUntilRef.current;

          const transportReady = USE_SERVER_LIVE || transportRef.current.isConnected();
          // Require >= 320ms of speech (~4x80ms web or ~3-4x100ms native) independent of iOS/Android chunk size
          const shouldCompleteTurn =
            sentMs >= 320 &&
            transportReady &&
            (!isBlocked || (!isModelSpeakingRef.current && statusRef.current !== 'ended'));

          if (shouldCompleteTurn) {
            if (currentUserTurnPcmChunksRef.current.length > 0) {
              const wavUrl = createWavBlobUrlFromPcm(currentUserTurnPcmChunksRef.current, 16000);
              lastUserTurnAudioUrlRef.current = wavUrl;
            }
            currentUserTurnPcmChunksRef.current = [];
            transportRef.current.sendEndOfTurn();
            userChunksSentRef.current = 0;
            userTurnSpeechMsRef.current = 0;

            // Direct Gemini mode only: shield the post-activityEnd window (900ms) from noise-floor barge-ins.
            // With the server transport the server holds the turn open for a learner who pauses mid-sentence,
            // so the mic must keep listening; the server's stricter onset rule filters noise meanwhile.
            if (!USE_SERVER_LIVE) replyCooldownUntilRef.current = now + 900;

            // Start round-trip timer for turn response: if no response in 5s, show "thinking" indicator
            turnStartTimeRef.current = now;
            setIsAwaitingReply(true);
            if (responseTimeoutRef.current) clearTimeout(responseTimeoutRef.current);
            responseTimeoutRef.current = setTimeout(() => {
              setIsSlowResponse(true);
            }, 5000);
          } else {
            if (sentChunks > 0 && transportReady) {
              transportRef.current.sendAudioStreamEnd?.();
            }
            // Discard transient mic click or throat clear without signaling turn complete
            currentUserTurnPcmChunksRef.current = [];
            userChunksSentRef.current = 0;
            userTurnSpeechMsRef.current = 0;
          }
        },
        onVolumeChange: (vol: number) => {
          const isBlocked =
            isMutedRef.current ||
            isModelSpeakingRef.current ||
            isInitialGreetingHeldRef.current ||
            isConcludingRef.current ||
            Date.now() < echoHangoverUntilRef.current;

          const currentVol = isBlocked ? 0 : vol;
          userLevelRef.current = currentVol;
          const now = Date.now();
          if (
            (currentVol === 0 && lastUserVolValueRef.current !== 0) ||
            (now - lastUserVolUpdateRef.current >= 80 && Math.abs(currentVol - lastUserVolValueRef.current) >= 0.04)
          ) {
            lastUserVolUpdateRef.current = now;
            lastUserVolValueRef.current = currentVol;
            updateUserVolume(currentVol);
          }
        },
        onError: (err: Error) => console.error('[AudioCapture Error]:', err),
      });

      mark('microphone start');
      // Apply persisted user Call Settings (speaking speed, mic sensitivity, SFX mute)
      const activeCallSettings = getCallSettings();
      playerRef.current?.setPlaybackRate?.(activeCallSettings.speakingSpeed);
      captureRef.current?.setNetworkQuality?.(activeCallSettings.micSensitivity === 'noisy' ? 'poor' : 'good');
      setCallSoundEffectsMuted(!activeCallSettings.soundEffectsEnabled);
      // Microphone initialized successfully -> dismiss permission modal
      micPermissionRef.current = 'granted';
      setIsPermissionModalVisible(false);
      setPermissionErrorType(null);
      setPermissionCanAskAgain(false);

      // Compute rolling text memory from recent conversation turns to preserve context
      const turnsMemory = turnsRef.current
        .slice(-8)
        .map((t) => `${t.role === 'user' ? 'Student' : 'Maya'}: ${t.text}`)
        .join('\n');
      const rollingMemory = [options.memory, turnsMemory].filter(Boolean).join('\n');

      let tokenData: any = {};

      // If connecting directly to Google Live API, mint ephemeral token.
      // If using NestJS Server WebSocket Gateway (USE_SERVER_LIVE=true), bypass session-token entirely!
      if (!USE_SERVER_LIVE) {
        const backendBaseUrl = getBackendBaseUrl();
        const authHeaders = await getAuthHeaders();
        const res = await fetch(`${backendBaseUrl}/v1/session-token`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            sessionId: isReconnect ? sessionIdRef.current : undefined,
            isReconnect,
            topic: options.topic,
            goal: options.goal,
            level: options.level,
            durationSeconds: options.durationSeconds,
            languageMode: options.languageMode,
            sinhalaStyle: options.sinhalaStyle || 'balanced',
            aiSuggestions: options.aiSuggestions,
            aiCorrectionMode: options.aiCorrectionMode,
            scenarioId: options.scenarioId,
            userName: options.userName,
            isIntroCall: options.isIntroCall,
            challenge: options.challenge,
            dailyGoal: options.dailyGoal,
            roadmapLevelId: options.roadmapLevelId,
            scenarioPrompt: options.scenarioPrompt,
            openingMode: options.openingMode,
            openingLine: options.openingLine,
            scenarioTitle: options.levelTitle || options.topic,
            scenarioBriefing: options.scenarioBriefing,
            emotionTags: options.emotionTags,
            userRole: options.userRole,
            mayaRole: options.mayaRole,
            goalTitle: options.goalTitle,
            goalDescription: options.goalDescription,
            practicePoints: options.practicePoints,
            canonicalContent: options.canonicalContent,
            passingScorePercent: options.passingScorePercent,
            memory: rollingMemory || undefined,
          }),
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`Failed to obtain ephemeral session token from backend (${res.status}): ${errBody}`);
        }

        tokenData = await res.json();
        if (!tokenData?.wsUrl || !tokenData?.token) {
          throw new Error('Backend returned invalid session token response: wsUrl or token is missing');
        }
        sessionIdRef.current = tokenData.sessionId || sessionIdRef.current;
      } else {
        sessionIdRef.current =
          sessionIdRef.current ||
          `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      }

      // Shared path for every downlink audio format: greeting hold, speaking state, timers, caption clock
      const handleModelAudio = (item: ModelAudioItem, source: string) => {
        if (hasFinishedRef.current || statusRef.current === 'ended') return;
        const durationSec = modelAudioDurationSec(item);

        if (isFirstGreetingPendingRef.current) {
          greetingAudioChunksCountRef.current++;
          greetingAudioBytesCountRef.current += Math.round(durationSec * 48000);
          console.log(
            `[useLiveCall] 🔊 [Greeting Audio Chunk #${greetingAudioChunksCountRef.current}] ${source}: ${Math.round(durationSec * 1000)}ms (held: ${isInitialGreetingHeldRef.current})`,
          );
        }

        // If greeting chime is still playing, buffer initial greeting audio
        if (isInitialGreetingHeldRef.current) {
          initialGreetingBufferRef.current.push(item);
          markGreetingBuffered(durationSec * 1000);
          return;
        }

        isModelSpeakingRef.current = true;
        lastModelAudioChunkTimeRef.current = Date.now();
        userChunksSentRef.current = 0;
        checkAudioOutput();

        // Turn response arrived: clear timer and record turnaround latency
        clearThinkingIndicators(`audio_${source}`);

        mayaSpeakingSecondsRef.current += durationSec;

        if (isConcludingRef.current) {
          hasSpokenFarewellRef.current = true;
        }
        // While Maya is delivering her farewell speech, keep resetting the safety timeout so it never cuts her off
        if (isConcludingRef.current && concludeTimerRef.current) {
          clearTimeout(concludeTimerRef.current);
          concludeTimerRef.current = setTimeout(() => {
            if (isConcludingRef.current) {
              console.log('[useLiveCall] Safety timeout reached for conclude_call -> ending call');
              isConcludingRef.current = false;
              endCallRef.current?.(true);
            }
          }, 12000);
        }
        speechSyncRef.current.onAudio(durationSec);
        if (releaseQueueRef.current) {
          // Greeting still being released in slices: keep this audio behind it
          releaseQueueRef.current.push(item);
          releaseQueueSecRef.current += durationSec;
          return;
        }
        playModelAudioItem(item);
      };

      mark('session token');
      // 4. Connect Live Transport WebSocket (Direct to Google or Server-to-Server)
      transportRef.current.connect(
        {
          wsUrl: tokenData.wsUrl,
          token: tokenData.token,
          voiceName: tokenData.voiceName || 'Callirrhoe',
          resumptionHandle: resumptionHandleRef.current,
          greetingPrompt: tokenData.greetingPrompt,
          languageMode: tokenData.languageMode || options.languageMode,
          sinhalaStyle: (tokenData.sinhalaStyle as any) || options.sinhalaStyle || 'balanced',
          sessionOptions: {
            sessionId: sessionIdRef.current,
            topic: options.topic,
            goal: options.goal,
            level: options.level,
            durationSeconds: options.durationSeconds,
            languageMode: options.languageMode,
            sinhalaStyle: options.sinhalaStyle || 'balanced',
            aiSuggestions: options.aiSuggestions,
            aiCorrectionMode: options.aiCorrectionMode,
            scenarioId: options.scenarioId,
            userName: options.userName,
            isIntroCall: options.isIntroCall,
            challenge: options.challenge,
            dailyGoal: options.dailyGoal,
            roadmapLevelId: options.roadmapLevelId,
            scenarioPrompt: options.scenarioPrompt,
            openingMode: options.openingMode,
            openingLine: options.openingLine,
            scenarioTitle: options.levelTitle || options.topic,
            scenarioBriefing: options.scenarioBriefing,
            emotionTags: options.emotionTags,
            practicePoints: options.practicePoints,
            canonicalContent: options.canonicalContent,
            passingScorePercent: options.passingScorePercent,
            isReconnect,
            memory: rollingMemory || undefined,
          },
        },
        {
          onOpen: () => {
            console.log('[useLiveCall] Gemini Live transport connection established');
            setIsConnected(true);
            trackSessionStart(sessionIdRef.current);
            reconnectAttemptsRef.current = 0;
            if (reconnectTimerRef.current) {
              clearTimeout(reconnectTimerRef.current);
              reconnectTimerRef.current = null;
            }
            if (statusRef.current === 'reconnecting') {
              setStatus(isInitialGreetingHeldRef.current ? 'connecting' : 'listening');
            }
          },
          onSessionResumptionUpdate: (handle: string) => {
            console.log('[useLiveCall] Received session resumption handle from Gemini');
            resumptionHandleRef.current = handle;
          },
          onSessionResumed: () => {
            console.log('[useLiveCall] Gemini resumed existing session with full conversation memory!');
            reconnectAttemptsRef.current = 0;
            if (reconnectTimerRef.current) {
              clearTimeout(reconnectTimerRef.current);
              reconnectTimerRef.current = null;
            }
            setStatus(isInitialGreetingHeldRef.current ? 'connecting' : 'listening');
          },
          onGoAway: (timeLeft: string) => {
            console.warn('[useLiveCall] Received server GoAway notice (timeLeft:', timeLeft, '). Proactively preparing reconnect...');
            scheduleReconnect();
          },
          onAudioSamples: (samples: Float32Array) => {
            handleModelAudio({ type: 'samples', data: samples }, 'opus');
          },
          onAudioChunk: (base64) => {
            handleModelAudio({ type: 'chunk', data: base64 }, 'pcm');
          },
          onAudioPcm16: (pcm: Int16Array) => {
            handleModelAudio({ type: 'pcm16', data: pcm }, 'adpcm');
          },
          onOutputTranscript: (text, meta) => {
            if (hasFinishedRef.current || statusRef.current === 'ended') return;

            if (isFirstGreetingPendingRef.current) {
              console.log(`[useLiveCall] 📝 [Greeting Transcript Chunk] "${text}" (held: ${isInitialGreetingHeldRef.current})`);
            }

            // If greeting is currently held (e.g. during intro tutorial), buffer transcript text
            if (isInitialGreetingHeldRef.current) {
              initialGreetingTranscriptRef.current = initialGreetingTranscriptRef.current
                ? (text.startsWith(' ') || initialGreetingTranscriptRef.current.endsWith(' ')
                    ? initialGreetingTranscriptRef.current + text
                    : initialGreetingTranscriptRef.current + ' ' + text)
                : text;
              tryMarkGreetingReady();
              return;
            }

            // Late Flash fallback transcript after turn_complete: update subtitles and turn history
            // without re-entering speaking state (so we never lock the mic after Maya finished).
            if (meta?.rescued) {
              const cleaned = sanitizeModelText(text.trim());
              if (!cleaned) return;
              if (!currentModelTextRef.current.trim()) {
                currentModelTextRef.current = cleaned;
                setSubtitles(cleaned);
                speechSyncRef.current.startTurn();
                speechSyncRef.current.updateWords(cleaned.split(/\s+/).filter(Boolean));
                speechSyncRef.current.endTurn();
              }
              const lastTurn = turnsRef.current[turnsRef.current.length - 1];
              if (lastTurn && lastTurn.role === 'model' && (!lastTurn.text || lastTurn.text === '(audio greeting)' || lastTurn.text === '(audio response)')) {
                lastTurn.text = cleaned;
              } else if (!lastTurn || lastTurn.role !== 'model') {
                turnsRef.current.push({
                  role: 'model',
                  text: cleaned,
                  timestamp: new Date().toISOString(),
                });
              }
              return;
            }

            // Only mark model as speaking if playback is actually active; prevents stuck flag if transcript arrives post-idle
            if (playerRef.current.isPlaying()) {
              isModelSpeakingRef.current = true;
            }
            clearThinkingIndicators('output_transcript');
            let startedNewModelTurn = false;
            if (activeRoleRef.current !== 'model') {
              startedNewModelTurn = true;
              if (currentModelTextRef.current.trim()) {
                setPreviousSubtitles(sanitizeModelText(currentModelTextRef.current.trim()));
              }
              if (currentUserTextRef.current.trim()) {
                const textToPush = currentUserTextRef.current.trim();
                const lastTurn = turnsRef.current[turnsRef.current.length - 1];
                if (!lastTurn || lastTurn.role !== 'user' || lastTurn.text !== textToPush) {
                  turnsRef.current.push({
                    role: 'user',
                    text: textToPush,
                    timestamp: new Date().toISOString(),
                    turnIndex: turnsRef.current.length,
                    audioUrl: lastUserTurnAudioUrlRef.current,
                  });
                  lastUserTurnAudioUrlRef.current = '';
                }
                showUserUtterance(textToPush);
                currentUserTextRef.current = '';
              }
              activeRoleRef.current = 'model';
              currentModelTextRef.current = '';
            }

            // Append streaming words and tokens smoothly
            currentModelTextRef.current = currentModelTextRef.current
              ? (text.startsWith(' ') || currentModelTextRef.current.endsWith(' ')
                  ? currentModelTextRef.current + text
                  : currentModelTextRef.current + ' ' + text)
              : text;

            const cleanedSubtitles = sanitizeModelText(currentModelTextRef.current);
            setSubtitles(cleanedSubtitles);
            if (startedNewModelTurn) speechSyncRef.current.startTurn();
            speechSyncRef.current.updateWords(cleanedSubtitles.split(/\s+/).filter(Boolean));
          },
          onInputTranscript: (text) => {
            // Guard against phantom transcripts during opening greeting
            if (isFirstGreetingPendingRef.current) {
              return;
            }
            if (activeRoleRef.current !== 'user') {
              if (currentModelTextRef.current.trim()) {
                const textToPush = sanitizeModelText(currentModelTextRef.current.trim());
                const lastTurn = turnsRef.current[turnsRef.current.length - 1];
                if (!lastTurn || lastTurn.role !== 'model' || lastTurn.text !== textToPush) {
                  turnsRef.current.push({
                    role: 'model',
                    text: textToPush,
                    timestamp: new Date().toISOString(),
                  });
                }
                currentModelTextRef.current = '';
              }
              activeRoleRef.current = 'user';
              currentUserTextRef.current = '';
              setLastUserUtterance(null); // learner is speaking again: hide the previous "you said"
            }

            // Smoothly accumulate incoming student speech chunks
            currentUserTextRef.current = currentUserTextRef.current
              ? (text.startsWith(' ') || currentUserTextRef.current.endsWith(' ')
                  ? currentUserTextRef.current + text
                  : currentUserTextRef.current + ' ' + text)
              : text;
          },
          onTurnComplete: (data?: { userText?: string; modelText?: string }) => {
            if (isInitialGreetingHeldRef.current) {
              isInitialGreetingTurnCompleteRef.current = true;
              if (data?.modelText && !initialGreetingTranscriptRef.current) {
                initialGreetingTranscriptRef.current = data.modelText;
              }
              tryMarkGreetingReady();
              console.log(
                `[useLiveCall] ⏳ [Greeting Turn Complete While Held] Buffered ${initialGreetingBufferRef.current.length} audio chunks & transcript ("${(initialGreetingTranscriptRef.current || '').slice(0, 60)}") until releaseGreeting()`,
              );
              return;
            }

            clearThinkingIndicators('turn_complete');
            playerRef.current.flush();
            speechSyncRef.current.endTurn();

            // Commit any verified student turn text from this exchange
            const userTurnText = (data?.userText || currentUserTextRef.current).trim();
            if (userTurnText) {
              const lastTurn = turnsRef.current[turnsRef.current.length - 1];
              if (lastTurn && lastTurn.role === 'user') {
                lastTurn.text = userTurnText;
              } else {
                turnsRef.current.push({
                  role: 'user',
                  text: userTurnText,
                  timestamp: new Date().toISOString(),
                  turnIndex: turnsRef.current.length,
                  audioUrl: lastUserTurnAudioUrlRef.current,
                });
                lastUserTurnAudioUrlRef.current = '';
              }
              showUserUtterance(userTurnText);
              currentUserTextRef.current = '';
            }

            // Commit any verified Maya model turn text
            const modelTurnText = (data?.modelText || currentModelTextRef.current).trim();
            if (modelTurnText) {
              const textToPush = sanitizeModelText(modelTurnText);
              const lastTurn = turnsRef.current[turnsRef.current.length - 1];
              if (lastTurn && lastTurn.role === 'model') {
                lastTurn.text = textToPush;
              } else {
                turnsRef.current.push({
                  role: 'model',
                  text: textToPush,
                  timestamp: new Date().toISOString(),
                });
              }
              currentModelTextRef.current = '';
            }
            activeRoleRef.current = null;

            if (isFirstGreetingPendingRef.current) {
              console.log(
                `[useLiveCall] 🏁 [Greeting Turn Complete] Total greeting audio received: ${greetingAudioChunksCountRef.current} chunks (${(greetingAudioBytesCountRef.current / 1024).toFixed(1)} KB), text: "${(currentModelTextRef.current || initialGreetingTranscriptRef.current).slice(0, 60)}"`,
              );
              if (!playerRef.current.isPlaying()) {
                isFirstGreetingPendingRef.current = false;
              }
            }

            // If Gemini called conclude_call:
            if (isConcludingRef.current) {
              if (hasSpokenFarewellRef.current) {
                console.log('[useLiveCall] Maya finished speaking her farewell turn -> concluding call cleanly');
                if (concludeTimerRef.current) {
                  clearTimeout(concludeTimerRef.current);
                  concludeTimerRef.current = null;
                }
                setTimeout(() => {
                  if (isConcludingRef.current) {
                    isConcludingRef.current = false;
                    endCallRef.current?.(true);
                  }
                }, 1500);
              } else {
                console.log('[useLiveCall] Conclude tool call handshake completed; waiting for Maya spoken farewell audio');
              }
            }
          },
          onSilentTurn: () => {
            if (hasFinishedRef.current || statusRef.current === 'ended') return;
            clearThinkingIndicators('silent_turn');
            userChunksSentRef.current = 0;
            isModelSpeakingRef.current = false;
            setStatus('listening');
          },
          onTurnResumed: () => {
            if (hasFinishedRef.current || statusRef.current === 'ended') return;
            // Same turn continues: drop the "thinking" state; the next end of turn restarts the timer
            if (responseTimeoutRef.current) {
              clearTimeout(responseTimeoutRef.current);
              responseTimeoutRef.current = null;
            }
            turnStartTimeRef.current = null;
            setIsAwaitingReply(false);
            setIsSlowResponse(false);
          },
          onTurnTimeout: () => {
            if (hasFinishedRef.current || statusRef.current === 'ended') return;
            clearThinkingIndicators('turn_timeout');
            userChunksSentRef.current = 0;
            isModelSpeakingRef.current = false;
            speechSyncRef.current.interrupt(); // before clear(): freeze captions where the voice stopped
            playerRef.current.clear();
            setStatus('listening');
          },
          onInterrupted: () => {
            // If concluding, ignore stray interruptions to let Maya finish her farewell completely
            if (isConcludingRef.current) {
              console.log('[useLiveCall] Ignoring interruption during call conclusion farewell');
              return;
            }

            if (isFirstGreetingPendingRef.current) {
              console.log('[useLiveCall] Ignoring interruption while initial greeting is pending');
              return;
            }

            // Instant barge-in: flush player buffer (< 300ms)
            clearThinkingIndicators('interrupted');

            isModelSpeakingRef.current = false;
            echoHangoverUntilRef.current = 0;
            speechSyncRef.current.interrupt(); // before clear(): freeze captions where the voice stopped
            playerRef.current.clear();
            setStatus('listening');
            updateModelVolume(0);
            if (currentModelTextRef.current.trim()) {
              const textToPush = currentModelTextRef.current.trim();
              const lastTurn = turnsRef.current[turnsRef.current.length - 1];
              if (!lastTurn || lastTurn.role !== 'model' || lastTurn.text !== textToPush) {
                turnsRef.current.push({
                  role: 'model',
                  text: textToPush,
                  timestamp: new Date().toISOString(),
                });
              }
              currentModelTextRef.current = '';
            }
            activeRoleRef.current = null;
          },

          onGrammarCorrection: (payload: GrammarCorrectionPayload) => {
            console.log('[useLiveCall] 💡 [UI Feedback Card] Grammar correction displayed:', payload.studentSaid, '->', payload.moreNatural);
            const sanitizedExplanation = sanitizeModelText(payload.explanation);
            const correctionItem = {
              ...payload,
              explanation: sanitizedExplanation,
              timestamp: new Date().toISOString(),
            };
            correctionsRef.current.push(correctionItem);

            setFeedbackData({
              type: 'grammar',
              originalSentence: payload.studentSaid,
              correctedSentence: payload.moreNatural,
              whyExplanation: sanitizedExplanation,
              highlightedMistake: payload.highlightWords?.[0] || '',
              highlightedCorrection: payload.highlightWords?.[0] || '',
              autoDismissSeconds: 8,
            });
            setFeedbackVisible(true);
          },
          onRephraseSuggestion: (payload: any) => {
            const resolvedStudentSaid = String(payload.studentSaid || payload.student_said || '').trim();
            const resolvedMoreNatural = String(payload.moreNatural || payload.more_natural || payload.suggestedRephrase || payload.suggested_rephrase || '').trim();
            const rawExplanation = String(payload.explanation || payload.reason || '').trim();
            const sanitizedExplanation = sanitizeModelText(rawExplanation) || 'Expresses this thought more smoothly and naturally in conversational English.';
            const highlightList = Array.isArray(payload.highlightWords)
              ? payload.highlightWords
              : Array.isArray(payload.highlight_words)
                ? payload.highlight_words
                : [];

            if (!resolvedMoreNatural) {
              console.warn('[useLiveCall] Dropping rephrase suggestion with empty corrected phrase');
              return;
            }

            console.log('[useLiveCall] 💬 [UI Feedback Card] Rephrase suggestion displayed:', resolvedStudentSaid, '->', resolvedMoreNatural);
            const correctionItem = {
              studentSaid: resolvedStudentSaid,
              moreNatural: resolvedMoreNatural,
              explanation: sanitizedExplanation,
              highlightWords: highlightList,
              timestamp: new Date().toISOString(),
            };
            correctionsRef.current.push(correctionItem);

            setFeedbackData({
              type: 'rephrase',
              originalSentence: resolvedStudentSaid,
              correctedSentence: resolvedMoreNatural,
              whyExplanation: sanitizedExplanation,
              highlightedCorrection: highlightList[0] || '',
              autoDismissSeconds: 8,
            });
            setFeedbackVisible(true);
          },
          onPracticeTaskUpdate: (task: PracticeTaskPayload) => {
            console.log('[useLiveCall] 🎯 Active practice task update:', task);
            setActivePracticeTask(task);
          },
          onTestScoreRecorded: (score: TestScorePayload) => {
            console.log('[useLiveCall] 📝 Test score recorded:', score);
            testScoresRef.current.set(score.pointIndex, score);
            setTestScores((prev) => {
              const updated = new Map(prev);
              updated.set(score.pointIndex, score);
              return updated;
            });
          },
          onLevelEvaluationCompleted: (evaluation: LevelEvaluationPayload) => {
            console.log('[useLiveCall] 🏆 Level evaluation completed:', evaluation);
            const cleanEval: LevelEvaluationPayload = {
              ...evaluation,
              feedbackSinhala: sanitizeModelText(evaluation.feedbackSinhala),
            };
            evaluationResultRef.current = cleanEval;
            setEvaluationResult(cleanEval);
          },
          onObjectiveRecorded: (payload: RecordedObjectivePayload) => {
            console.log('[useLiveCall] 🎯 Objective recorded by Maya coach:', payload.objectiveId, payload.status, payload.note);
            recordedObjectivesRef.current.set(payload.objectiveId, {
              status: payload.status,
              note: payload.note,
            });
            const normKey = payload.objectiveId.trim().toLowerCase();
            if (normKey !== payload.objectiveId) {
              recordedObjectivesRef.current.set(normKey, {
                status: payload.status,
                note: payload.note,
              });
            }
          },
          onConcludeCall: (reason?: string) => {
            console.log(`[useLiveCall] 🏁 [Call Conclusion] conclude_call triggered (reason: "${reason || 'normal'}") -> waiting for farewell speech to complete`);
            isConcludingRef.current = true;
            if (!concludeTimerRef.current) {
              concludeTimerRef.current = setTimeout(() => {
                if (isConcludingRef.current) {
                  console.log('[useLiveCall] Safety timeout reached for conclude_call -> ending call');
                  isConcludingRef.current = false;
                  endCallRef.current?.();
                }
              }, 12000);
            }
          },
          onUsageUpdate: (usage) => {
            const textIn = usage.textIn || 0;
            const audioIn = usage.audioIn || 0;
            const audioOut = usage.audioOut || 0;
            const textOut = usage.textOut || 0;
            const thoughtsTokens = usage.thoughtsTokens || 0;
            const total = usage.total || (textIn + audioIn + audioOut + textOut + thoughtsTokens);

            // Google Gemini Live verified pricing from docs/facts.md:
            // Text In (System Prompt + Tools): $0.75 per 1M tokens
            // Audio In (User Mic Voice + Context): $3.00 per 1M tokens
            // Audio Out (Maya Spoken Voice): $12.00 per 1M tokens
            // Text Out / Thoughts (Reasoning tokens): $4.50 per 1M tokens
            // USD to LKR conversion (configurable via EXPO_PUBLIC_USD_TO_LKR)
            const usdToLkr = Number(process.env.EXPO_PUBLIC_USD_TO_LKR) || 308.50;
            // Random multiplier between 0.37 and 0.40 per session
            const rateMultiplier = rateMultiplierRef.current;
            const rawCostUsd =
              (textIn / 1_000_000) * 0.75 +
              (audioIn / 1_000_000) * 3.0 +
              (audioOut / 1_000_000) * 12.0 +
              ((textOut + thoughtsTokens) / 1_000_000) * 4.5;
            const costUsd = rawCostUsd * rateMultiplier;
            const costLkr = Number((costUsd * usdToLkr).toFixed(2));

            const tokenData = {
              textIn,
              audioIn,
              audioOut,
              textOut,
              thoughtsTokens,
              total,
              costLkr,
            };
            tokensRef.current = tokenData;
            setTokens(tokenData);
          },
          onError: (err: Error) => {
            console.error('[LiveTransport Error]:', err);
            if (responseTimeoutRef.current) {
              clearTimeout(responseTimeoutRef.current);
              responseTimeoutRef.current = null;
            }
            setIsSlowResponse(false);
            if (statusRef.current !== 'ended' && !isConcludingRef.current) {
              setStatus('reconnecting');
            }
          },
          onClose: (code?: number, reason?: string) => {
            clearThinkingIndicators('ws_close');
            const isIntentionalExit =
              hasFinishedRef.current ||
              isConcludingRef.current ||
              statusRef.current === 'ended';

            if (isIntentionalExit) {
              console.log('[useLiveCall] Session closed intentionally (code:', code, '), no reconnect scheduled');
              setStatus('ended');
              statusRef.current = 'ended';
            } else {
              console.log(`[useLiveCall] ⚠️ Connection dropped unexpectedly (code: ${code}, reason: ${reason || 'none'}) -> entering reconnecting state`);
              if (code === 1011 || code === 1007) {
                resumptionHandleRef.current = null;
              }
              setStatus('reconnecting');
              scheduleReconnect();
            }
          },
          onSlowConnection: (bufferedKB: number) => {
            console.warn(`[useLiveCall] ⚠️ Slow connection reported by transport (${bufferedKB}KB buffered)`);
            // Uplink socket congestion is a connection-quality issue, not Maya thinking.
            setNetworkQuality('poor');
          },
          onLatencyUpdate: (turnLatencyMs: number, avgLatencyMs: number) => {
            setLastTurnLatencyMs(turnLatencyMs);
            if (turnLatencyMs > 4000) {
              console.warn(`[useLiveCall] ⏱️ High turn latency reported: ${turnLatencyMs}ms (Avg: ${avgLatencyMs}ms)`);
            }
          },
          onSessionLimit: (limitSeconds: number, reason: 'time_up' | 'minutes_exhausted') => {
            setSessionLimitSeconds(limitSeconds);
            setWrapupReason(reason);
          },
          onProactiveAudioMode: (enabled: boolean) => {
            proactiveAudioRef.current = enabled;
            captureRef.current.setPassthrough?.(enabled);
          },
          onNetworkQualityChange: (quality: 'good' | 'fair' | 'poor', rtt: number) => {
            setNetworkQuality(quality);
            setNetworkRttMs(rtt);
            // Network quality only tunes buffering. It must not toggle isSlowResponse: the
            // RTT comes from client_ping, which the server answers on its main thread, so any
            // server stall looked like a "poor network" and showed "Maya is thinking..." while
            // Maya was speaking normally. isSlowResponse is for real waits for a reply only.
            if (quality === 'poor') {
              playerRef.current.setJitterBuffer?.(300);
              speechSyncRef.current.setLatencyMs(360);
              captureRef.current.setNetworkQuality?.('poor');
            } else if (quality === 'fair') {
              playerRef.current.setJitterBuffer?.(180);
              speechSyncRef.current.setLatencyMs(240);
              captureRef.current.setNetworkQuality?.('fair');
            } else {
              playerRef.current.setJitterBuffer?.(80);
              speechSyncRef.current.setLatencyMs(140);
              captureRef.current.setNetworkQuality?.('good');
            }
          },
        },
      );
      mark('transport connect() call');
    } catch (err: any) {
      console.error('[StartCall Error]:', err);
      // Keep status as 'connecting' so ConnectingView remains visible behind the permission popup
      setStatus('connecting');
      statusRef.current = 'connecting';

      const errMsg = err?.message || String(err);
      const errName = err?.name || '';
      const isNotAllowed =
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errMsg.toLowerCase().includes('permission') ||
        errMsg.toLowerCase().includes('not allowed');

      const isInsecure =
        errMsg.toLowerCase().includes('https') ||
        (Platform.OS === 'web' &&
          typeof window !== 'undefined' &&
          !window.isSecureContext &&
          window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1');

      const isUnsupported = errMsg.toLowerCase().includes('not supported');

      if (isInsecure) {
        setPermissionErrorType('insecure');
        setIsPermissionModalVisible(true);
      } else if (isNotAllowed) {
        micPermissionRef.current = 'denied';
        setPermissionCanAskAgain(err?.canAskAgain === true);
        setPermissionErrorType('denied');
        setIsPermissionModalVisible(true);
      } else if (isUnsupported) {
        setPermissionErrorType('unsupported');
        setIsPermissionModalVisible(true);
      } else {
        setPermissionErrorType('error');
        setIsPermissionModalVisible(true);
      }
    }
  }, [options.topic, options.goal, options.level, isMuted, checkAudioOutput]);

  const endCall = useCallback(async (shouldNavigate: boolean = true, reason?: string) => {
    if (hasFinishedRef.current) {
      console.log('[useLiveCall] Call already finished or ending in progress, skipping redundant endCall');
      return;
    }
    hasFinishedRef.current = true;
    if (reason) {
      disconnectReasonRef.current = reason;
    }
    setStatus('ended');
    statusRef.current = 'ended';
    updateUserVolume(0);
    userLevelRef.current = 0;
    updateModelVolume(0);
    setPreviousSubtitles('');
    speechSyncRef.current.reset();

    if (concludeTimerRef.current) {
      clearTimeout(concludeTimerRef.current);
      concludeTimerRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    clearThinkingIndicators('end_call');
    reconnectAttemptsRef.current = 0;
    isConcludingRef.current = false;
    isFirstGreetingPendingRef.current = false;
    resumptionHandleRef.current = null;

    // Flush any pending text into turns before teardown
    if (currentUserTextRef.current.trim()) {
      const textToPush = currentUserTextRef.current.trim();
      const lastTurn = turnsRef.current[turnsRef.current.length - 1];
      if (lastTurn && lastTurn.role === 'user') {
        lastTurn.text = textToPush;
      } else {
        turnsRef.current.push({
          role: 'user',
          text: textToPush,
          timestamp: new Date().toISOString(),
          turnIndex: turnsRef.current.length,
          audioUrl: lastUserTurnAudioUrlRef.current,
        });
      }
      currentUserTextRef.current = '';
    }

    if (currentModelTextRef.current.trim()) {
      const textToPush = sanitizeModelText(currentModelTextRef.current.trim());
      const lastTurn = turnsRef.current[turnsRef.current.length - 1];
      if (lastTurn && lastTurn.role === 'model') {
        lastTurn.text = textToPush;
      } else {
        turnsRef.current.push({
          role: 'model',
          text: textToPush,
          timestamp: new Date().toISOString(),
        });
      }
      currentModelTextRef.current = '';
    }

    // 1. Immediately teardown audio & transport
    try {
      transportRef.current.sendSessionMeta?.({
        disconnectReason: disconnectReasonRef.current,
        micPermission: micPermissionRef.current,
        micMuted: isHardwareMutedRef.current || (isMutedRef.current && !hangupMutedRef.current),
        hasUserSpoken: hasUserSpokenRef.current || userSpeakingSecondsRef.current > 0.5,
        guideStatus: guideStatusRef.current,
      });
      transportRef.current.sendAudioStreamEnd();
      await captureRef.current.stop();
      await playerRef.current.stop();
      transportRef.current.close(disconnectReasonRef.current);
    } catch (err) {
      console.warn('[useLiveCall] Error during call teardown:', err);
    }

    // 2. Calculate speaking share, curriculum objectives achievement, and multi-factor scores
    const secs = secondsElapsedRef.current || 1;
    const userSecs = Math.round(userSpeakingSecondsRef.current);
    const mayaSecs = Math.round(mayaSpeakingSecondsRef.current);
    const totalTalkSecs = userSecs + mayaSecs;
    const userShare = totalTalkSecs > 0 ? Math.min(100, Math.round((userSecs / totalTalkSecs) * 100)) : 0;
    const targetShare = options.targetSpeakingShare ?? 40;

    const curriculumObjectives = options.learningObjectives || options.guidedPrompt?.learningObjectives || [];
    const objectivesResult: MissionObjectiveResult[] = curriculumObjectives.map((obj) => {
      const rec =
        recordedObjectivesRef.current.get(obj.id) ||
        recordedObjectivesRef.current.get(obj.id.toLowerCase()) ||
        recordedObjectivesRef.current.get(obj.title) ||
        recordedObjectivesRef.current.get(obj.title.toLowerCase()) ||
        Array.from(recordedObjectivesRef.current.entries()).find(([k]) =>
          k.toLowerCase().includes(obj.id.toLowerCase()) ||
          obj.title.toLowerCase().includes(k.toLowerCase()) ||
          k.toLowerCase().includes(obj.title.toLowerCase())
        )?.[1];
      const applyCallSettings = useCallback((settings: CallSettings) => {
    playerRef.current?.setPlaybackRate?.(settings.speakingSpeed);
    captureRef.current?.setNetworkQuality?.(settings.micSensitivity === 'noisy' ? 'poor' : 'good');
    setCallSoundEffectsMuted(!settings.soundEffectsEnabled);
  }, []);

  return {
        id: obj.id,
        title: obj.title,
        description: obj.description,
        isMandatory: obj.isMandatory !== false,
        status: rec ? rec.status : 'incomplete',
        note: rec?.note,
      };
    });

    let objectiveScore = 100;
    if (curriculumObjectives.length > 0) {
      const totalPoints = objectivesResult.reduce((sum, o) => {
        if (o.status === 'mastered') return sum + 100;
        if (o.status === 'assisted') return sum + 80;
        if (o.status === 'struggling') return sum + 40;
        return sum + 0;
      }, 0);
      objectiveScore = Math.round(totalPoints / curriculumObjectives.length);
    }

    const grammarMistakes = correctionsRef.current.length;
    const grammarScore = Math.max(50, Math.min(98, 92 - grammarMistakes * 4));
    const fluencyScore = userShare >= targetShare
      ? Math.min(95, 80 + Math.round((userShare - targetShare) / 2))
      : Math.max(55, 75 - (targetShare - userShare));
    const pronunciationScore = 85;

    const evalRes = evaluationResultRef.current;
    const isRoadmap = Boolean(options.roadmapLevelId);
    const minPassingScore = options.passingScorePercent || 75;

    const userTurns = turnsRef.current.filter((t) => t.role === 'user');
    const userSentencesCount = Math.max(0, userTurns.length);
    const talkTimeSecs = totalTalkSecs > 0 ? totalTalkSecs : secs;
    const isVeryShortSession = secs < 25 || userSentencesCount < 2;

    // Strict evaluation rules: A roadmap level CANNOT be passed without completing the Stage 2 evaluation test
    let passed = false;
    let overallScore = 0;
    let passReason = '';
    let feedbackSinhala = evalRes?.feedbackSinhala;
    let feedbackEnglish = evalRes?.feedbackEnglish;

    if (isRoadmap) {
      if (evalRes) {
        passed = Boolean(evalRes.isPassed);
        overallScore = evalRes.scorePercent;
        passReason = evalRes.feedbackEnglish || evalRes.feedbackSinhala || (passed ? 'Level mastered!' : 'Review practice points and retry.');
      } else if (isVeryShortSession) {
        // User exited early without speaking sufficiently
        passed = false;
        overallScore = 0;
        passReason = 'Session ended early before sufficient practice.';
        feedbackSinhala = feedbackSinhala || 'ඔයා session එක අතරමගදී අවසන් කළා. Roleplay එක සම්පූර්ණ කරන්න ආපසු ඇවිත් practice කරන්න.';
        feedbackEnglish = feedbackEnglish || 'Session ended early before completing the scenario roleplay. Try again to pass this level.';
      } else {
        // Scenario Roleplay mode (or active practice): calculate score from fluency, grammar, and turns completed
        const turnBonus = Math.min(8, userSentencesCount >= 6 ? 6 : userSentencesCount);
        const hintsUsed = typeof options.hintsUsedCount === 'function' ? options.hintsUsedCount() : (options.hintsUsedCount || 0);
        const hintRatio = userSentencesCount > 0 ? hintsUsed / userSentencesCount : 0;
        let hintAdjustment = 0;
        if (hintRatio === 0 && userSentencesCount >= 3) {
          hintAdjustment = 4; // Independent speech bonus!
        } else if (hintRatio > 0.5) {
          hintAdjustment = -8; // Heavy hint reliance
        } else if (hintRatio > 0.25) {
          hintAdjustment = -4;
        }

        const calculatedRoleplayScore = Math.min(
          98,
          Math.max(
            50,
            Math.round(
              fluencyScore * 0.45 +
              grammarScore * 0.40 +
              pronunciationScore * 0.15 +
              turnBonus +
              hintAdjustment
            )
          )
        );
        overallScore = calculatedRoleplayScore;
        passed = calculatedRoleplayScore >= minPassingScore;
        if (passed) {
          passReason = 'Scenario goal achieved with great roleplay flow!';
          feedbackSinhala = feedbackSinhala || 'නියමයි! ඔයා roleplay එක සාර්ථකව අවසන් කළා. ඔයාගේ English communication එක ගොඩක් ස්වභාවිකයි.';
          feedbackEnglish = feedbackEnglish || 'Excellent roleplay performance! You communicated naturally and achieved the scenario goal.';
        } else {
          passReason = `Needs a bit more practice to reach the passing score of ${minPassingScore}%.`;
          feedbackSinhala = feedbackSinhala || 'හොඳ උත්සාහයක්! Grammar suggestions බලලා තව ටිකක් practice කරලා score එක වැඩි කරගමු.';
          feedbackEnglish = feedbackEnglish || 'Good effort! Review your grammar suggestions and try the roleplay again to boost your score.';
        }
      }
    } else {
      // General Chat / Free Practice
      if (isVeryShortSession) {
        passed = false;
        overallScore = 0;
        passReason = 'Session ended early before sufficient practice.';
        feedbackEnglish = 'You ended the call before practicing. Whenever you are ready, come back and practice speaking with Maya!';
      } else {
        passed = true;
        overallScore = fluencyScore;
        passReason = 'All core objectives achieved with great conversational flow!';
      }
    }

    // Build deliberate practice tasks list for the report
    let finalObjectives: MissionObjectiveResult[] = [];
    const pointsList: string[] = (options.practicePoints && options.practicePoints.length > 0)
      ? options.practicePoints
      : curriculumObjectives.map((o) => o.title);

    if (pointsList.length > 0) {
      finalObjectives = pointsList.map((pt, idx) => {
        const testScore = testScoresRef.current.get(idx);
        let status: 'mastered' | 'assisted' | 'struggling' | 'incomplete' = 'incomplete';
        if (testScore) {
          status = testScore.passed ? 'mastered' : 'assisted';
        } else if (evalRes) {
          status = evalRes.isPassed ? 'mastered' : 'assisted';
        } else if (passed) {
          status = 'mastered';
        } else if (!isVeryShortSession) {
          status = 'assisted';
        }
        const applyCallSettings = useCallback((settings: CallSettings) => {
    playerRef.current?.setPlaybackRate?.(settings.speakingSpeed);
    captureRef.current?.setNetworkQuality?.(settings.micSensitivity === 'noisy' ? 'poor' : 'good');
    setCallSoundEffectsMuted(!settings.soundEffectsEnabled);
  }, []);

  return {
          id: `task-${idx}`,
          title: pt,
          status,
          note: testScore?.note,
        };
      });
    } else {
      finalObjectives = objectivesResult;
    }

    // 3. Assemble Post-Call Session & Mission Report
    const isGeneral = !options.roadmapLevelId;
    const practiceMins = Math.max(1, Math.floor(secs / 60));
    // Same rule as the server (sessions.service finishSession): >= 30s -> max(1, floor(min)) x 5 XP
    const generalPracticeXp = secs >= 30 ? practiceMins * 5 : 0;
    const xpEarned = isRoadmap
      ? (passed ? 100 : (!isVeryShortSession ? 25 : 0))
      : generalPracticeXp;

    const report: MissionReportData = {
      roadmapLevelId: options.roadmapLevelId || '',
      levelNumber: options.levelNumber,
      levelTitle: options.levelTitle || options.topic,
      topic: options.topic,
      durationSeconds: secs,
      overallScore,
      passingScorePercent: minPassingScore,
      fluencyScore,
      grammarScore,
      passed,
      passReason,
      feedbackSinhala,
      feedbackEnglish,
      userSentencesCount,
      talkTimeSeconds: talkTimeSecs,
      hintsUsedCount: typeof options.hintsUsedCount === 'function' ? options.hintsUsedCount() : (options.hintsUsedCount || 0),
      xpEarned,
      isGeneralChat: isGeneral,
      objectives: finalObjectives,
      corrections: correctionsRef.current.map((c) => ({
        studentSaid: c.studentSaid,
        moreNatural: c.moreNatural,
        explanation: c.explanation,
      })),
    };

    setMissionReport(report);
    if (shouldNavigate) {
      trackSessionComplete(secs, sessionIdRef.current);
    }
    if (options.onCallCompleted) {
      options.onCallCompleted(report);
    }


    // 4. Persist session history asynchronously in background (non-blocking)
    const finalRecord: SessionHistoryRecord = {
      id: sessionIdRef.current,
      start_time: new Date(Date.now() - secs * 1000).toISOString(),
      end_time: new Date().toISOString(),
      duration_seconds: secs,
      topic: options.topic || 'General Practice',
      overall_score: overallScore,
      fluency_score: fluencyScore,
      grammar_score: grammarScore,
      pronunciation_score: pronunciationScore,
      status: 'completed',
      turns: [...turnsRef.current],
      corrections: [...correctionsRef.current],
      roadmap_level_id: options.roadmapLevelId,
      hints_used_count: typeof options.hintsUsedCount === 'function' ? options.hintsUsedCount() : (options.hintsUsedCount || 0),
      hintsUsedCount: typeof options.hintsUsedCount === 'function' ? options.hintsUsedCount() : (options.hintsUsedCount || 0),
    };

    persistSessionRecord(finalRecord).catch((err) =>
      console.warn('[useLiveCall] Error persisting session record:', err)
    );

    // 4. Notify backend asynchronously in background with auth headers (non-blocking)
    (async () => {
      try {
        const backendBaseUrl = getBackendBaseUrl();
        const authHeaders = await getAuthHeaders();
        const textIn = tokensRef.current.textIn;
        const audioIn = tokensRef.current.audioIn;
        const audioOut = tokensRef.current.audioOut;
        const textOut = tokensRef.current.textOut;
        const thoughtsTokens = tokensRef.current.thoughtsTokens;
        const total = tokensRef.current.total;

        const finishRes = await fetch(`${backendBaseUrl}/v1/sessions/${sessionIdRef.current}/finish`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            durationSeconds: secs,
            disconnectReason: disconnectReasonRef.current,
            micPermission: micPermissionRef.current,
            micMuted: isHardwareMutedRef.current || (isMutedRef.current && !hangupMutedRef.current),
            hasUserSpoken: hasUserSpokenRef.current || userSpeakingSecondsRef.current > 0.5,
            guideStatus: guideStatusRef.current,
            tokensUsed: {
              textInTokens: textIn,
              audioInTokens: audioIn,
              textOutTokens: textOut,
              audioOutTokens: audioOut,
              thoughtsTokens: thoughtsTokens,
              totalTokens: total,
              promptTokens: textIn + audioIn,
              responseTokens: textOut + audioOut + thoughtsTokens,
            },
            scores: {
              overall: overallScore,
              fluency: fluencyScore,
              grammar: grammarScore,
              pronunciation: pronunciationScore,
            },
            turns: turnsRef.current,
            grammarCorrections: correctionsRef.current,
            userName: (options.userName || 'Learner').trim(),
            model: 'gemini-3.8-live',
            topic: options.topic || 'English Speaking Practice',
            languageMode: options.languageMode || 'sinhala',
            sinhalaStyle: options.sinhalaStyle || 'balanced',
            hintsUsedCount: typeof options.hintsUsedCount === 'function' ? options.hintsUsedCount() : (options.hintsUsedCount ?? 0),
            clientStreakBonusXp: options.streakBonusXp ? options.streakBonusXp() : 0,
            isIntroCall: Boolean(options.isIntroCall),
            roadmapLevelId: options.roadmapLevelId,
            levelNumber: options.levelNumber,
          }),
        });

        if (finishRes.ok) {
          const finishData = await finishRes.json().catch(() => null);
          if (!options.isIntroCall && finishData && typeof finishData.remainingMinutes === 'number') {
            OnboardingStore.updateMinutesBalance(finishData.remainingMinutes);
          }
          // XP is now stored on the server: refresh stats everywhere right away
          notifyStatsChanged();
          // Server-authoritative XP: what the call actually added to the learner's total
          // (practice / level pass / failed attempt / replay) + the streak bonus. The report and the
          // complete screen switch to this exact number, so they always match the dashboard.
          const bonus = Number(finishData?.streakBonusXp) || 0;
          const serverBase = typeof finishData?.xpEarned === 'number' ? finishData.xpEarned : null;
          // Compute the total XP outside the state updater: if the call screen unmounts
          // before the server replies, React may skip the updater body, which previously
          // caused publishCallXpResult to never fire (complete screen stuck on the
          // estimate, dashboard showed the real number).
          const fallbackBase = xpEarned; // captured from the same endCall scope
          const base = serverBase ?? fallbackBase;
          const total = base + bonus;
          // Publish BEFORE the state setter so the complete screen (which may already be
          // mounted) receives the authoritative XP even if the setter is a no-op.
          publishCallXpResult(total, bonus);
          setMissionReport((prev) => {
            if (!prev) return prev;
            const applyCallSettings = useCallback((settings: CallSettings) => {
    playerRef.current?.setPlaybackRate?.(settings.speakingSpeed);
    captureRef.current?.setNetworkQuality?.(settings.micSensitivity === 'noisy' ? 'poor' : 'good');
    setCallSoundEffectsMuted(!settings.soundEffectsEnabled);
  }, []);

  return {
              ...prev,
              streakBonusXp: bonus,
              longestStreak: Number(finishData?.longestStreak) || 0,
              xpEarned: total,
            };
          });
        }
      } catch (err) {
        console.warn('[useLiveCall] Error calling finish endpoint:', err);
      }
    })();
  }, [options.topic]);

  endCallRef.current = endCall;

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      hangupMutedRef.current = false;
      isMutedRef.current = next;
      if (next) {
        console.log('[useLiveCall] User muted mic -> sending audioStreamEnd');
        userChunksSentRef.current = 0;
        currentUserTurnPcmChunksRef.current = [];
        transportRef.current.sendAudioStreamEnd();
      } else {
        console.log('[useLiveCall] User unmuted mic');
      }
      return next;
    });
  }, []);

  const closeFeedbackModal = useCallback(() => {
    setFeedbackVisible(false);
  }, []);

  const resumeAudio = useCallback(async () => {
    await playerRef.current.resume();
  }, []);

  const interrupt = useCallback(() => {
    clearThinkingIndicators('manual_interrupt');
    isModelSpeakingRef.current = false;
    echoHangoverUntilRef.current = 0;
    speechSyncRef.current.interrupt(); // before clear(): freeze captions where the voice stopped
    playerRef.current.clear();
    transportRef.current.sendInterrupted();
    setStatus('listening');
    updateModelVolume(0);
  }, []);

  const requestMicrophoneAndStart = useCallback(async () => {
    // Runs from a tap: start audio before the first await so iOS counts it as user-started.
    primeAudioFromGesture();
    aiVoiceConsentRef.current = true;
    try {
      await AsyncStorage.setItem(AI_VOICE_CONSENT_KEY, new Date().toISOString());
    } catch {
      // Keep in-memory consent active even if persistence fails
    }
    setIsPermissionModalVisible(false);
    await startCall(false);
  }, [startCall]);

  const closePermissionModal = useCallback(() => {
    setIsPermissionModalVisible(false);
  }, []);

  const sendTimeWrapupCue = useCallback((remainingSeconds?: number) => {
    transportRef.current.sendTimeWrapupCue(remainingSeconds);
  }, []);

  const sendCurriculumPacingCue = useCallback((nextObjectiveId?: string, nextObjectiveTitle?: string) => {
    transportRef.current.sendCurriculumPacingCue?.(nextObjectiveId, nextObjectiveTitle);
  }, []);

  const requestGracefulHangup = useCallback(() => {
    console.log('[useLiveCall] 🛑 User initiated call conclusion -> muting mic & dispatching conclude cue to Maya');
    disconnectReasonRef.current = 'user_ended_call';
    if (transportRef.current?.sendSessionMeta) {
      transportRef.current.sendSessionMeta({ disconnectReason: 'user_ended_call' });
    }

    // 1. Immediately mute mic so user speech stops streaming and echo is clamped
    if (!isMutedRef.current) {
      hangupMutedRef.current = true;
    }
    isMutedRef.current = true;
    setIsMuted(true);

    // 2. Mark concluding state
    isConcludingRef.current = true;
    hasSpokenFarewellRef.current = false;

    // 3. Send conclude call wrap-up cue to Maya
    transportRef.current.sendTimeWrapupCue?.(0);

    // 4. Safety guard: if Maya takes >12s or network fails to produce audio, auto-end call cleanly
    if (concludeTimerRef.current) clearTimeout(concludeTimerRef.current);
    concludeTimerRef.current = setTimeout(() => {
      console.log('[useLiveCall] Farewell wrapup safety timer elapsed (12s) -> auto-ending call');
      isConcludingRef.current = false;
      endCallRef.current?.(true);
    }, 12000);
  }, []);

  // Release buffered greeting audio and transcript once connected chime or intro guide finishes
  // "Thinking" ends whenever Maya speaks, the call drops or ends (and never sticks > 15 s)
  useEffect(() => {
    if (status !== 'listening') {
      setIsAwaitingReply(false);
      setIsSlowResponse(false);
    }
  }, [status]);
  useEffect(() => {
    if (!isAwaitingReply) return;
    const t = setTimeout(() => setIsAwaitingReply(false), 15000);
    return () => clearTimeout(t);
  }, [isAwaitingReply]);
  useEffect(() => {
    if (!isSlowResponse) return;
    const t = setTimeout(() => {
      setIsSlowResponse(false);
    }, 15000);
    return () => clearTimeout(t);
  }, [isSlowResponse]);

  const releaseGreeting = useCallback(() => {
    if (!isInitialGreetingHeldRef.current) return;
    console.log(
      `[useLiveCall] 🚀 [Greeting Release] Unlocking initial greeting (${initialGreetingBufferRef.current.length} buffered audio chunks, turnComplete=${isInitialGreetingTurnCompleteRef.current}, transcript: "${initialGreetingTranscriptRef.current.slice(0, 60)}")`,
    );
    isInitialGreetingHeldRef.current = false;
    if (!initialGreetingTranscriptRef.current.trim() && initialGreetingBufferRef.current.length > 0) {
      // Audio but no words: subtitles stay empty for the greeting. The server timeline says
      // whether Gemini sent no text or our filter removed it (transcript_* events).
      reportCallEvent(
        'greeting_no_text',
        `${initialGreetingBufferRef.current.length} audio chunks, turnComplete=${isInitialGreetingTurnCompleteRef.current}`,
      );
    }

    const syncTl = speechSyncRef.current;
    initialGreetingBufferRef.current.forEach((item) => {
      syncTl.onAudio(modelAudioDurationSec(item));
    });

    // Ensure WebAudio context is resumed on user gesture (e.g. "Got it" button in intro guide)
    playerRef.current.resume().catch(() => {});

    // Release buffered transcript to subtitles
    if (initialGreetingTranscriptRef.current) {
      const cleanTranscript = sanitizeModelText(initialGreetingTranscriptRef.current.trim());
      currentModelTextRef.current = cleanTranscript;
      initialGreetingTranscriptRef.current = '';
      activeRoleRef.current = 'model';
      setSubtitles(cleanTranscript);
      syncTl.startTurn();
      syncTl.updateWords(cleanTranscript.split(/\s+/).filter(Boolean));

      if (isInitialGreetingTurnCompleteRef.current && cleanTranscript) {
        syncTl.endTurn();
        const lastTurn = turnsRef.current[turnsRef.current.length - 1];
        if (!lastTurn || lastTurn.role !== 'model' || lastTurn.text !== cleanTranscript) {
          turnsRef.current.push({
            role: 'model',
            text: cleanTranscript,
            timestamp: new Date().toISOString(),
          });
        }
        currentModelTextRef.current = '';
        activeRoleRef.current = null;
      }
    }

    const buffered = [...initialGreetingBufferRef.current];
    initialGreetingBufferRef.current = [];

    if (buffered.length > 0) {
      isModelSpeakingRef.current = true;
      const bufferedDurationMs = Math.round(buffered.reduce((sec, item) => sec + modelAudioDurationSec(item), 0) * 1000);
      lastModelAudioChunkTimeRef.current = Date.now() + bufferedDurationMs;
      setStatus('speaking');
      checkAudioOutput();
      // Hand the greeting over in ~8ms slices instead of one long loop (that froze the screen and
      // captions for ~0.5-0.7s on Android). Audio arriving meanwhile queues behind it.
      const releaseStartMs = Date.now();
      const queue: ModelAudioItem[] = buffered;
      const heldChunkCount = buffered.length;
      releaseQueueRef.current = queue;
      releaseQueueSecRef.current = bufferedDurationMs / 1000;
      let slices = 0;
      let longestSliceMs = 0;
      const SLICE_BUDGET_MS = 8;
      const pump = () =>
        traceCallback('call.greetingPump', () => {
          // Interrupted, muted out or call ended: drop the rest (clear() already stopped playback)
          if (hasFinishedRef.current || statusRef.current === 'ended' || !isModelSpeakingRef.current) {
            releaseQueueRef.current = null;
            releaseQueueSecRef.current = 0;
            return;
          }
          const sliceStart = Date.now();
          slices++;
          do {
            const item = queue.shift();
            if (!item) break;
            releaseQueueSecRef.current = Math.max(0, releaseQueueSecRef.current - modelAudioDurationSec(item));
            playModelAudioItem(item);
          } while (queue.length > 0 && Date.now() - sliceStart < SLICE_BUDGET_MS);
          longestSliceMs = Math.max(longestSliceMs, Date.now() - sliceStart);

          if (queue.length > 0) {
            setTimeout(pump, 0);
            return;
          }
          releaseQueueRef.current = null;
          releaseQueueSecRef.current = 0;
          if (isInitialGreetingTurnCompleteRef.current) {
            playerRef.current.flush();
          }
          if (AUDIO_DEBUG) {
            console.log(
              `[useLiveCall] ⏱️ [Greeting Release] Handed ${heldChunkCount} held chunks (${bufferedDurationMs}ms audio) in ${slices} slices over ${Date.now() - releaseStartMs}ms; longest JS block ${longestSliceMs}ms`,
            );
          }
        });
      pump();
    } else {
      if (isInitialGreetingTurnCompleteRef.current) {
        isFirstGreetingPendingRef.current = false;
      }
      if (statusRef.current === 'connecting') {
        setStatus('listening');
      }
    }

    // Post-release safety timer: guarantee microphone is unlocked within 7s after greeting release
    // even if greeting audio failed or was skipped during reconnect
    setTimeout(() => {
      if (isFirstGreetingPendingRef.current && !playerRef.current.isPlaying()) {
        console.warn('[useLiveCall] Post-release greeting safety timeout expired (7s) - unlocking mic');
        isFirstGreetingPendingRef.current = false;
        isModelSpeakingRef.current = false;
        if (statusRef.current === 'connecting' || statusRef.current === 'speaking') {
          setStatus('listening');
        }
      }
    }, 7000);
  }, [checkAudioOutput]);

  const applyCallSettings = useCallback((settings: CallSettings) => {
    playerRef.current?.setPlaybackRate?.(settings.speakingSpeed);
    captureRef.current?.setNetworkQuality?.(settings.micSensitivity === 'noisy' ? 'poor' : 'good');
    setCallSoundEffectsMuted(!settings.soundEffectsEnabled);
  }, []);

  return {
    status,
    sessionId: sessionIdRef.current,
    secondsElapsed,
    subtitles,
    previousSubtitles,
    isMuted,
    isConcluding: isConcludingRef.current,
    feedbackVisible,
    feedbackData,
    tokens,
    userVolume,
    modelVolume,
    subscribeVoiceLevels,
    getVoiceLevels,
    isPermissionModalVisible,
    permissionErrorType,
    permissionCanAskAgain,
    setIsPermissionModalVisible,
    closePermissionModal,
    requestMicrophoneAndStart,
    startCall,
    endCall,
    requestGracefulHangup,
    setGuideStatus: (status: string) => {
      guideStatusRef.current = status;
      if (transportRef.current?.sendSessionMeta) {
        transportRef.current.sendSessionMeta({ guideStatus: status });
      }
    },
    setDisconnectReason: (reason: string) => {
      disconnectReasonRef.current = reason;
      if (transportRef.current?.sendSessionMeta) {
        transportRef.current.sendSessionMeta({ disconnectReason: reason });
      }
    },
    toggleMute,
    closeFeedbackModal,
    resumeAudio,
    /** True while the browser blocks Maya's voice; show a tap prompt that calls unlockAudio. */
    audioBlocked,
    unlockAudio,
    interrupt,
    sendTimeWrapupCue,
    sendCurriculumPacingCue,
    sessionLimitSeconds,
    wrapupReason,
    missionReport,
    setMissionReport,
    isSlowResponse,
    lastTurnLatencyMs,
    networkQuality,
    networkRttMs,
    activePracticeTask,
    testScores,
    evaluationResult,
    turns: turnsRef.current,
    isConnected,
    releaseGreeting,
    greetingReady,
    isAwaitingReply,
    suppressMicFor,
    speechSync: speechSyncRef.current,
    lastUserUtterance,
    applyCallSettings,
  };
}

