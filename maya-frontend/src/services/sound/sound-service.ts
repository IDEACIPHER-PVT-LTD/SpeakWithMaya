import { Platform } from 'react-native';
import { createAudioPlayer } from 'expo-audio';
import { getBackendBaseUrl } from '@/utils/backend-url';

/**
 * Maya Gamified Sound Engine
 * Uses pre-loaded high fidelity audio assets (MP3) with Web Audio API synthesis as 100% offline fallback.
 */

// Audio Assets
const CALL_CONNECTED_ASSET = require('@/assets/sounds/call-connected.mp3');
const CONNECTING_AMBIENT_ASSET = require('@/assets/sounds/connecting-ambient.wav');
const GOOD_JOB_ASSET = require('@/assets/sounds/good job.mp3');
const HINT_BUTTON_ASSET = require('@/assets/sounds/hint button press.mp3');
const OTHER_BUTTON_ASSET = require('@/assets/sounds/other button press.mp3');
const UNDERSTOOD_BUTTON_ASSET = require('@/assets/sounds/understood button press.mp3');
// Seamless loop (no fade in/out inside the file): the old scanning_radar.wav was a single
// 3.4s whoosh fading 3%->100%->3%, so looping it pulsed. Fades are done in code.
const SCANNING_RADAR_ASSET = require('@/assets/sounds/scanning_loop.wav');
const ANALYSIS_COMPLETE_ASSET = require('@/assets/sounds/analysis_complete.wav');
const STEP_POP_ASSET = require('@/assets/sounds/step_pop.wav');
// In-call rewards (synthesised in-house, see reward sounds generator): coin, rising chime, fanfare
const REWARD_XP_ASSET = require('@/assets/sounds/reward_xp.wav');
const REWARD_STREAK_ASSET = require('@/assets/sounds/reward_streak.wav');
const REWARD_MILESTONE_ASSET = require('@/assets/sounds/reward_milestone.wav');
const REWARD_CHARGE_ASSET = require('@/assets/sounds/reward_charge.wav');
// Maya's voice clips are AAC (the WAVs were 7x bigger). To add one from a WAV:
// afconvert in.wav out.m4a -f m4af -d aac -b 48000 -q 127 -s 0
const MAYA_WELCOME_ASSET = require('@/assets/sounds/maya-welcome.m4a');
const MAYA_NAME_PROMPT_ASSET = require('@/assets/sounds/maya-onboarding-name.m4a');
const MAYA_PHONE_PROMPT_ASSET = require('@/assets/sounds/maya-onboarding-phone.m4a');
const MAYA_GOAL_PROMPT_ASSET = require('@/assets/sounds/maya-goal-prompt.m4a');
const MAYA_CHALLENGE_PROMPT_ASSET = require('@/assets/sounds/maya-challenge-prompt.m4a');
const MAYA_LEVEL_PROMPT_ASSET = require('@/assets/sounds/maya-level-prompt.m4a');
const MAYA_EMPLOYMENT_PROMPT_ASSET = require('@/assets/sounds/maya-employment-prompt.m4a');
const MAYA_DAILY_GOAL_PROMPT_ASSET = require('@/assets/sounds/maya-daily-goal-prompt.m4a');
const MAYA_SOCIAL_PROOF_PROMPT_ASSET = require('@/assets/sounds/maya-social-proof-prompt.m4a');

const GOAL_AUDIO_ASSETS: Record<string, any> = {
  'better-job': require('@/assets/sounds/maya-goal-job.m4a'),
  'work-abroad': require('@/assets/sounds/maya-goal-abroad.m4a'),
  'speak-confidently': require('@/assets/sounds/maya-goal-confident.m4a'),
  'travel': require('@/assets/sounds/maya-goal-travel.m4a'),
  'exams': require('@/assets/sounds/maya-goal-exams.m4a'),
};

const CHALLENGE_AUDIO_ASSETS: Record<string, any> = {
  'speaking-confidently': require('@/assets/sounds/maya-challenge-confidence.m4a'),
  'getting-stuck': require('@/assets/sounds/maya-challenge-stuck.m4a'),
  'listening': require('@/assets/sounds/maya-challenge-listening.m4a'),
  'grammar': require('@/assets/sounds/maya-challenge-grammar.m4a'),
  'vocabulary': require('@/assets/sounds/maya-challenge-vocab.m4a'),
};

const LEVEL_AUDIO_ASSETS: Record<string, any> = {
  'beginner': require('@/assets/sounds/maya-level-beginner.m4a'),
  'intermediate': require('@/assets/sounds/maya-level-intermediate.m4a'),
  'upper-intermediate': require('@/assets/sounds/maya-level-upper-intermediate.m4a'),
  'advanced': require('@/assets/sounds/maya-level-advanced.m4a'),
};

const EMPLOYMENT_AUDIO_ASSETS: Record<string, any> = {
  'full-time': require('@/assets/sounds/maya-employment-full-time.m4a'),
  'part-time': require('@/assets/sounds/maya-employment-part-time.m4a'),
  'student': require('@/assets/sounds/maya-employment-student.m4a'),
  'looking-for-job': require('@/assets/sounds/maya-employment-looking-for-job.m4a'),
  'other': require('@/assets/sounds/maya-employment-other.m4a'),
};

const DAILY_GOAL_AUDIO_ASSETS: Record<string, any> = {
  '5-min': require('@/assets/sounds/maya-daily-goal-5min.m4a'),
  '10-min': require('@/assets/sounds/maya-daily-goal-10min.m4a'),
  '15-min': require('@/assets/sounds/maya-daily-goal-15min.m4a'),
  '30-min': require('@/assets/sounds/maya-daily-goal-30min.m4a'),
};

let audioCtx: AudioContext | null = null;
/** Every scanning whoosh still sounding on web (repeats overlap), so stop can fade them all. */
const activeWhooshVoices = new Set<{ sources: AudioScheduledSourceNode[]; gains: GainNode[] }>();
let nativeScanningFadeTimer: ReturnType<typeof setInterval> | null = null;
let activeNativeScanningPlayer: any = null;

interface VoicePlayerHandle {
  stop: () => void;
}

interface VoiceCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
}

let welcomeVoiceHandle: VoicePlayerHandle | null = null;
let namePromptVoiceHandle: VoicePlayerHandle | null = null;
let phonePromptVoiceHandle: VoicePlayerHandle | null = null;
let goalPromptVoiceHandle: VoicePlayerHandle | null = null;
let goalFeedbackVoiceHandle: VoicePlayerHandle | null = null;
let challengePromptVoiceHandle: VoicePlayerHandle | null = null;
let challengeFeedbackVoiceHandle: VoicePlayerHandle | null = null;
let levelPromptVoiceHandle: VoicePlayerHandle | null = null;
let levelFeedbackVoiceHandle: VoicePlayerHandle | null = null;
let employmentPromptVoiceHandle: VoicePlayerHandle | null = null;
let employmentFeedbackVoiceHandle: VoicePlayerHandle | null = null;
let dailyGoalPromptVoiceHandle: VoicePlayerHandle | null = null;
let dailyGoalFeedbackVoiceHandle: VoicePlayerHandle | null = null;
let socialProofPromptVoiceHandle: VoicePlayerHandle | null = null;

// Decoded Web Audio Buffer Cache for 100% reliable iOS/Safari/Android/Windows playback
const audioBufferCache = new Map<string, AudioBuffer>();
const pendingBufferFetches = new Map<string, Promise<AudioBuffer | null>>();

function getAudioContext(): AudioContext | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return null;
  }
  try {
    const AudioContextClass =
      window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) {
      console.warn('[sound-service] ❌ Web Audio API (AudioContext) is not supported in this browser');
      return null;
    }
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
      console.log(`[sound-service] 🔊 AudioContext created. Initial state: "${audioCtx.state}"`);
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().then(() => {
        console.log(`[sound-service] ✅ AudioContext resumed successfully! State: "${audioCtx?.state}"`);
      }).catch((err) => {
        console.warn('[sound-service] ⚠️ AudioContext resume blocked by browser autoplay policy:', err);
      });
    }
    return audioCtx;
  } catch (err) {
    console.error('[sound-service] Error creating AudioContext:', err);
    return null;
  }
}

// Silent 1-sample WAV Data URI to prime iOS audio session into playback mode
const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAA==';
let hasUnlockedAudio = false;

export function unlockAudioSession(): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;

  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  if (!hasUnlockedAudio) {
    hasUnlockedAudio = true;
    try {
      const silentAudio = new Audio(SILENT_WAV);
      silentAudio.volume = 0.01;
      silentAudio.play().catch(() => {});
    } catch {}
  }
}

// Global user interaction listener to un-suspend AudioContext and prime iOS audio session
if (Platform.OS === 'web' && typeof window !== 'undefined') {
  window.addEventListener('click', unlockAudioSession, { passive: true });
  window.addEventListener('touchstart', unlockAudioSession, { passive: true });
  window.addEventListener('touchend', unlockAudioSession, { passive: true });
  window.addEventListener('keydown', unlockAudioSession, { passive: true });
  window.addEventListener('pointerdown', unlockAudioSession, { passive: true });
}

/**
 * Resolve an asset import into a playable URI string across Web and Native.
 */
function getAssetUri(asset: any): string | null {
  if (!asset) return null;
  if (typeof asset === 'string') return asset;
  if (typeof asset === 'object') {
    if (typeof asset.default === 'string') return asset.default;
    if (asset.uri && typeof asset.uri === 'string') return asset.uri;
    if (asset.default?.uri && typeof asset.default.uri === 'string') return asset.default.uri;
  }
  try {
    const { Asset } = require('expo-asset');
    const resolved = Asset.fromModule(asset);
    if (resolved?.uri) return resolved.uri;
  } catch {}
  try {
    const { Image } = require('react-native');
    const resolved = Image.resolveAssetSource(asset);
    if (resolved?.uri) return resolved.uri;
  } catch {}
  return null;
}

const audioCache = new Map<string, HTMLAudioElement>();

function getPreloadedAudio(uri: string): HTMLAudioElement {
  let audio = audioCache.get(uri);
  if (!audio) {
    audio = new Audio(uri);
    audio.preload = 'auto';
    audioCache.set(uri, audio);
  }
  return audio;
}

/**
 * Pre-fetch and decode an audio asset directly into Web Audio memory (AudioBuffer).
 * Immune to iOS Safari HTTP 206 range request bugs, upsamples to native hardware rate (48kHz),
 * and has zero concurrent player limit.
 */
export async function loadAudioBuffer(uri: string): Promise<AudioBuffer | null> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  if (!uri) return null;

  if (audioBufferCache.has(uri)) {
    return audioBufferCache.get(uri)!;
  }
  if (pendingBufferFetches.has(uri)) {
    return pendingBufferFetches.get(uri)!;
  }

  const fetchPromise = (async () => {
    try {
      const res = await fetch(uri);
      if (!res.ok) {
        throw new Error(`Failed to fetch audio: ${res.statusText}`);
      }
      const arrayBuffer = await res.arrayBuffer();
      const ctx = getAudioContext();
      if (!ctx) return null;

      const decodedBuffer = await new Promise<AudioBuffer>((resolve, reject) => {
        try {
          const ret = ctx.decodeAudioData(arrayBuffer, resolve, reject);
          if (ret && typeof (ret as any).then === 'function') {
            (ret as any).then(resolve).catch(reject);
          }
        } catch (e) {
          reject(e);
        }
      });

      audioBufferCache.set(uri, decodedBuffer);
      return decodedBuffer;
    } catch (err) {
      console.warn('[sound-service] loadAudioBuffer error for', uri, err);
      return null;
    } finally {
      pendingBufferFetches.delete(uri);
    }
  })();

  pendingBufferFetches.set(uri, fetchPromise);
  return fetchPromise;
}

/**
 * Universal voice player engine:
 * 1. Checks Web Audio buffer cache (instant playback, 0ms latency, zero iOS player limit).
 * 2. If not cached, fetches & decodes dynamically into Web Audio.
 * 3. Graceful fallback to HTMLAudioElement if Web Audio fails.
 */
let onboardingAudiosEnabled = Platform.OS !== 'web';

if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
  try {
    const val = localStorage.getItem('maya_onboarding_audios_enabled');
    if (val !== null) {
      onboardingAudiosEnabled = val === 'true';
    }
  } catch {}
}

export function areOnboardingAudiosEnabled(): boolean {
  if (Platform.OS !== 'web') {
    return true; // Always enabled by default on mobile apps (no browser autoplay restriction)
  }
  return onboardingAudiosEnabled;
}

export function setOnboardingAudiosEnabled(enabled: boolean): void {
  onboardingAudiosEnabled = enabled;
  if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem('maya_onboarding_audios_enabled', enabled ? 'true' : 'false');
    } catch {}
  }
}

let syncPromise: Promise<boolean> | null = null;

export function syncAppConfigAudioSettings(): Promise<boolean> {
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    try {
      const baseUrl = getBackendBaseUrl();
      const targetUrl = `${baseUrl.replace(/\/$/, '')}/v1/app-config`;

      const res = await fetch(targetUrl);
      if (res.ok) {
        const data = await res.json();
        if (typeof data.onboardingAudiosEnabled === 'boolean') {
          setOnboardingAudiosEnabled(data.onboardingAudiosEnabled);
          return data.onboardingAudiosEnabled;
        }
      }
    } catch (e) {
      // ignore
    }
    return onboardingAudiosEnabled;
  })();
  return syncPromise;
}

// Automatically sync on initial module load on web
if (Platform.OS === 'web' && typeof window !== 'undefined') {
  syncAppConfigAudioSettings();
}

function playUniversalVoiceAsset(
  asset: any,
  callbacks?: VoiceCallbacks,
  onSetHandle?: (handle: VoicePlayerHandle | null) => void,
): void {
  if (!areOnboardingAudiosEnabled()) {
    callbacks?.onEnd?.();
    return;
  }

  // Native mobile playback (iOS / Android) via expo-audio from bundled APK assets
  if (Platform.OS !== 'web') {
    try {
      let isStopped = false;
      const player = createAudioPlayer(asset);
      let hasStarted = false;

      const sub = player.addListener('playbackStatusUpdate', (status) => {
        if (isStopped) return;
        if (status.playing && !hasStarted) {
          hasStarted = true;
          callbacks?.onStart?.();
        }
        if (status.didJustFinish) {
          cleanup();
          callbacks?.onEnd?.();
        }
      });

      const cleanup = () => {
        try {
          sub.remove();
        } catch {}
        try {
          player.pause();
        } catch {}
        try {
          (player as any).remove?.();
        } catch {}
        onSetHandle?.(null);
      };

      const handle: VoicePlayerHandle = {
        stop: () => {
          isStopped = true;
          cleanup();
        },
      };

      onSetHandle?.(handle);
      player.play();
      return;
    } catch (err) {
      console.warn('[sound-service] Native expo-audio playback error:', err);
      callbacks?.onError?.(err);
      callbacks?.onEnd?.();
      return;
    }
  }

  unlockAudioSession();

  const uri = getAssetUri(asset);
  if (!uri) {
    callbacks?.onEnd?.();
    return;
  }

  let isStopped = false;
  let activeBufferSource: AudioBufferSourceNode | null = null;
  let activeAudioElement: HTMLAudioElement | null = null;

  const handle: VoicePlayerHandle = {
    stop: () => {
      isStopped = true;
      if (activeBufferSource) {
        try {
          activeBufferSource.onended = null;
          activeBufferSource.stop(0);
          activeBufferSource.disconnect();
        } catch {}
        activeBufferSource = null;
      }
      if (activeAudioElement) {
        try {
          activeAudioElement.onended = null;
          activeAudioElement.onerror = null;
          activeAudioElement.pause();
          activeAudioElement.currentTime = 0;
        } catch {}
        activeAudioElement = null;
      }
      onSetHandle?.(null);
    },
  };

  onSetHandle?.(handle);

  const ctx = getAudioContext();
  const cachedBuffer = audioBufferCache.get(uri);

  // Strategy 1: Instant Web Audio buffer playback (0ms, 100% reliable on iOS/Android/Desktop)
  if (ctx && cachedBuffer) {
    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const source = ctx.createBufferSource();
      source.buffer = cachedBuffer;

      const gain = ctx.createGain();
      gain.gain.value = 1.0;
      source.connect(gain);
      gain.connect(ctx.destination);

      source.onended = () => {
        if (!isStopped) {
          onSetHandle?.(null);
          callbacks?.onEnd?.();
        }
      };

      activeBufferSource = source;
      source.start(0);
      callbacks?.onStart?.();
      return;
    } catch (e) {
      console.warn('[sound-service] Instant Web Audio playback failed:', e);
    }
  }

  // Strategy 2: Fetch and decode buffer, with fallback to HTMLAudioElement
  loadAudioBuffer(uri)
    .then((buffer) => {
      if (isStopped) return;
      if (buffer && ctx) {
        try {
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
          const source = ctx.createBufferSource();
          source.buffer = buffer;

          const gain = ctx.createGain();
          gain.gain.value = 1.0;
          source.connect(gain);
          gain.connect(ctx.destination);

          source.onended = () => {
            if (!isStopped) {
              onSetHandle?.(null);
              callbacks?.onEnd?.();
            }
          };

          activeBufferSource = source;
          source.start(0);
          callbacks?.onStart?.();
          return;
        } catch (e) {
          console.warn('[sound-service] Async Web Audio playback failed:', e);
        }
      }

      // Strategy 3: HTMLAudioElement fallback
      if (!isStopped) {
        playWithAudioElement();
      }
    })
    .catch(() => {
      if (!isStopped) {
        playWithAudioElement();
      }
    });

  function playWithAudioElement() {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      callbacks?.onError?.(new Error('Audio playback not supported on this platform'));
      return;
    }
    try {
      const audio = new Audio(uri || undefined);
      activeAudioElement = audio;
      audio.volume = 1.0;

      audio.onplay = () => {
        if (!isStopped) callbacks?.onStart?.();
      };

      audio.onended = () => {
        if (!isStopped) {
          onSetHandle?.(null);
          callbacks?.onEnd?.();
        }
      };

      audio.onerror = (e) => {
        if (!isStopped) {
          onSetHandle?.(null);
          callbacks?.onError?.(e);
        }
      };

      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          if (!isStopped) {
            onSetHandle?.(null);
            callbacks?.onError?.(err);
          }
        });
      }
    } catch (err) {
      if (!isStopped) {
        onSetHandle?.(null);
        callbacks?.onError?.(err);
      }
    }
  }
}

// Preload audio assets in web browser
if (Platform.OS === 'web' && typeof window !== 'undefined') {
  setTimeout(() => {
    try {
      preloadAllOnboardingVoicesInOrder();
      [
        CALL_CONNECTED_ASSET,
        GOOD_JOB_ASSET,
        HINT_BUTTON_ASSET,
        OTHER_BUTTON_ASSET,
        UNDERSTOOD_BUTTON_ASSET,
        SCANNING_RADAR_ASSET,
        ANALYSIS_COMPLETE_ASSET,
        STEP_POP_ASSET,
      ].forEach((asset) => {
        const uri = getAssetUri(asset);
        if (uri) getPreloadedAudio(uri);
      });
    } catch {}
  }, 200);
}

type MicSuppressor = (durationMs: number) => void;
let activeMicSuppressor: MicSuppressor | null = null;

/**
 * Register a mic suppressor callback (e.g., from useLiveCall) to temporarily
 * mute mic capture and VAD whenever UI sounds play during a call.
 */
export function registerMicSuppressor(suppressor: MicSuppressor | null): () => void {
  activeMicSuppressor = suppressor;
  return () => {
    if (activeMicSuppressor === suppressor) {
      activeMicSuppressor = null;
    }
  };
}

export function suppressMicDuringSound(durationMs: number): void {
  if (activeMicSuppressor) {
    try {
      activeMicSuppressor(durationMs);
    } catch (e) {
      console.warn('[sound-service] Error calling activeMicSuppressor:', e);
    }
  }
}

let callSoundEffectsMuted = false;

/**
 * Mute or unmute all in-call UI sound effects (connecting tone, connected chime, etc.).
 */
export function setCallSoundEffectsMuted(muted: boolean): void {
  callSoundEffectsMuted = muted;
}

/**
 * Universal sound player using HTMLAudioElement with instant overlapping cloning
 * and automatic fallback to Web Audio synthesis.
 */
export function playSoundAsset(
  asset: any,
  volume: number = 0.75,
  fallbackFn?: () => void,
  onEnded?: () => void,
  maxDurationMs?: number,
  suppressMic: boolean = true,
): void {
  if (callSoundEffectsMuted) {
    if (onEnded) onEnded();
    return;
  }
  const estimatedDuration = maxDurationMs || 1000;
  if (suppressMic) {
    suppressMicDuringSound(estimatedDuration + 250);
  }

  let hasTriggeredEnded = false;
  const notifyEnded = () => {
    if (!hasTriggeredEnded) {
      hasTriggeredEnded = true;
      if (onEnded) onEnded();
    }
  };

  // Native mobile audio SFX playback (iOS / Android)
  if (Platform.OS !== 'web') {
    try {
      const player = createAudioPlayer(asset);
      player.volume = Math.max(0, Math.min(1, volume));

      const sub = player.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish) {
          try { sub.remove(); } catch {}
          try { (player as any).remove?.(); } catch {}
          notifyEnded();
        }
      });

      if (maxDurationMs) {
        setTimeout(() => {
          try { sub.remove(); } catch {}
          try { player.pause(); } catch {}
          try { (player as any).remove?.(); } catch {}
          notifyEnded();
        }, maxDurationMs);
      }

      player.play();
      return;
    } catch (err) {
      console.warn('[sound-service] Native playSoundAsset error:', err);
      if (fallbackFn) fallbackFn();
      notifyEnded();
      return;
    }
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const uri = getAssetUri(asset);
      if (uri) {
        const audio = getPreloadedAudio(uri);
        const player = (audio.cloneNode(true) as HTMLAudioElement) || audio;
        player.volume = Math.max(0, Math.min(1, volume));

        player.onended = notifyEnded;
        const endTimeoutMs = maxDurationMs ? maxDurationMs : 2200;
        setTimeout(notifyEnded, endTimeoutMs);

        if (maxDurationMs) {
          setTimeout(() => {
            try {
              player.pause();
              player.currentTime = 0;
            } catch {}
          }, maxDurationMs);
        }

        player.play().catch(() => {
          try {
            audio.currentTime = 0;
            audio.volume = Math.max(0, Math.min(1, volume));
            audio.onended = notifyEnded;
            if (maxDurationMs) {
              setTimeout(() => {
                try {
                  audio.pause();
                  audio.currentTime = 0;
                } catch {}
              }, maxDurationMs);
            }
            audio.play().catch(() => {
              if (fallbackFn) fallbackFn();
              notifyEnded();
            });
          } catch {
            if (fallbackFn) fallbackFn();
            notifyEnded();
          }
        });
        return;
      }
    } catch (err) {
      console.warn('[sound-service] playSoundAsset error:', err);
    }
  }

  if (fallbackFn) {
    fallbackFn();
  }
  if (onEnded) {
    setTimeout(notifyEnded, 1500);
  }
}

/**
 * Soft looping "sonar ping" while a call connects (connecting-ambient.wav: one gentle ping every
 * 2 s, 4 s seamless loop).
 * Quiet on purpose (calm, not a ringtone). Returns stop(fadeMs): fades out, then releases the
 * player. While it plays the mic is kept suppressed so the tone can never be heard as speech.
 * If playback is blocked (browser autoplay policy) it simply stays silent.
 */
export function startConnectingTone(volume = 0.18): (fadeMs?: number) => void {
  if (callSoundEffectsMuted) {
    return () => {};
  }
  let stopped = false;
  let player: any = null;
  let micTimer: ReturnType<typeof setInterval> | null = null;
  const setVol = (v: number) => {
    try {
      if (player) player.volume = Math.max(0, Math.min(1, v));
    } catch {}
  };
  const release = () => {
    if (micTimer) clearInterval(micTimer);
    micTimer = null;
    try {
      player?.pause();
    } catch {}
    if (Platform.OS !== 'web') {
      try {
        player?.remove?.();
      } catch {}
    }
    player = null;
  };

  try {
    if (Platform.OS !== 'web') {
      player = createAudioPlayer(CONNECTING_AMBIENT_ASSET);
      player.loop = true;
    } else if (typeof window !== 'undefined') {
      const uri = getAssetUri(CONNECTING_AMBIENT_ASSET);
      if (uri) {
        player = new Audio(uri);
        player.loop = true;
      }
    }
    if (player) {
      setVol(volume);
      const p = player.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      suppressMicDuringSound(1300);
      micTimer = setInterval(() => suppressMicDuringSound(1300), 1000);
    }
  } catch (err) {
    console.warn('[sound-service] connecting tone failed:', err);
    release();
  }

  return (fadeMs = 300) => {
    if (stopped) return;
    stopped = true;
    if (!player) return release();
    const steps = Math.max(1, Math.round(fadeMs / 30));
    let i = 0;
    const fade = setInterval(() => {
      i += 1;
      setVol(volume * (1 - i / steps));
      if (i >= steps) {
        clearInterval(fade);
        release();
      }
    }, 30);
  };
}

/**
 * Call Connected Sound (call-connected.mp3)
 * Plays when connection establishes with Maya.
 * Supports onEnded callback so screen transition and greeting audio
 * begin cleanly right after the chime completes.
 */
export function playCallConnectedSound(onEnded?: () => void): void {
  console.log('[sound-service] 📞 playCallConnectedSound() called');
  playSoundAsset(
    CALL_CONNECTED_ASSET,
    0.85,
    () => {
      playAnalysisCompleteSound();
    },
    onEnded,
  );
}

/**
 * Good Job Sound (good job.mp3)
 * Plays on the session completion screen.
 */
/**
 * In-call reward sounds. Kept short and soft so they never leak into the mic as speech
 * (milestones also mute the mic while they play, see call-rewards.tsx).
 */
export function playRewardSound(kind: 'xp' | 'streak' | 'milestone' | 'charge'): void {
  const asset =
    kind === 'milestone'
      ? REWARD_MILESTONE_ASSET
      : kind === 'charge'
        ? REWARD_CHARGE_ASSET
        : kind === 'streak'
          ? REWARD_STREAK_ASSET
          : REWARD_XP_ASSET;
  const volume = kind === 'milestone' || kind === 'charge' ? 0.6 : 0.45;
  const shouldSuppressMic = kind === 'milestone' || kind === 'charge';
  playSoundAsset(
    asset,
    volume,
    undefined,
    undefined,
    kind === 'milestone' ? 1300 : kind === 'charge' ? 1000 : 600,
    shouldSuppressMic,
  );
}

export function playGoodJobSound(): void {
  console.log('[sound-service] 🌟 playGoodJobSound() called');
  playSoundAsset(GOOD_JOB_ASSET, 0.85, () => {
    playFinishReviewFanfare();
  });
}

/**
 * Hint Button Press Sound (hint button press.mp3)
 * Plays when the user taps the Hint lightbulb button during a call.
 * Uses gentle 0.40 volume and caps playback to 900ms to prevent acoustic leakage into mic.
 */
export function playHintButtonSound(): void {
  console.log('[sound-service] 💡 playHintButtonSound() called');
  playSoundAsset(
    HINT_BUTTON_ASSET,
    0.4,
    () => {
      playStepPop(2);
    },
    undefined,
    900,
  );
}

/**
 * Other Button Press Sound (other button press.mp3)
 * Plays for interactive toggles, controls, and secondary buttons.
 */
export function playOtherButtonSound(): void {
  console.log('[sound-service] 🔘 playOtherButtonSound() called');
  playSoundAsset(
    OTHER_BUTTON_ASSET,
    0.45,
    () => {
      playStepPop(0);
    },
    undefined,
    600,
  );
}

/**
 * Understood Button Press Sound (understood button press.mp3)
 * Plays when tapping "Understood" cards, feedback ratings, and session-review actions.
 */
export function playUnderstoodTapSound(): void {
  console.log('[sound-service] 👍 playUnderstoodTapSound() called');
  playSoundAsset(
    UNDERSTOOD_BUTTON_ASSET,
    0.5,
    () => {
      playSynthesizedUnderstoodTap();
    },
    undefined,
    800,
  );
}

export const playUnderstoodButtonSound = playUnderstoodTapSound;

/**
 * 1. Gentle Soft Whoosh / Wind Shimmer Sweep / Native Radar Scanning
 */
export function playScanningSound(): void {
  stopScanningSound();

  // Mobile Native Audio SFX playback (iOS / Android)
  if (Platform.OS !== 'web') {
    try {
      const player = createAudioPlayer(SCANNING_RADAR_ASSET);
      // Seamless loop for as long as the analyzing screen waits (analysis + first-card voice
      // can take 20s+). Fade in once here; stopScanningSound() fades it out.
      player.loop = true;
      player.volume = 0;
      player.play();
      activeNativeScanningPlayer = player;
      const target = 0.45;
      let step = 0;
      if (nativeScanningFadeTimer) clearInterval(nativeScanningFadeTimer);
      nativeScanningFadeTimer = setInterval(() => {
        step++;
        if (activeNativeScanningPlayer !== player) {
          if (nativeScanningFadeTimer) clearInterval(nativeScanningFadeTimer);
          nativeScanningFadeTimer = null;
          return;
        }
        try { player.volume = Math.min(target, (target * step) / 15); } catch {}
        if (step >= 15) {
          if (nativeScanningFadeTimer) clearInterval(nativeScanningFadeTimer);
          nativeScanningFadeTimer = null;
        }
      }, 40); // 15 x 40ms = 0.6s fade-in
    } catch (err) {
      console.warn('[sound-service] Native playScanningSound error:', err);
    }
    return;
  }

  // Web Audio API: one continuous, gapless scanning bed until stopScanningSound().
  // (The old version re-triggered a 3.4s whoosh with its own fade-in every 3.2s, which
  // pulsed audibly.) Looped noise + slow LFOs: fades in once, then holds steady.
  playContinuousScanning();
}

function playContinuousScanning(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const loopSeconds = 4;
    const bufferSize = Math.floor(ctx.sampleRate * loopSeconds);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Warm pink-ish noise (looped; noise has no audible seam)
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      data[i] = (b0 + b1 + b2) * 0.35;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    // Bandpass that sweeps slowly and continuously 300..800 Hz (LFO, no restarts)
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.value = 550;
    const sweepLfo = ctx.createOscillator();
    sweepLfo.frequency.value = 1 / 6; // one sweep every 6s
    const sweepDepth = ctx.createGain();
    sweepDepth.gain.value = 250;
    sweepLfo.connect(sweepDepth);
    sweepDepth.connect(filter.frequency);

    // Soft glass shimmer, its pitch drifting with the same slow LFO
    const shimmerOsc = ctx.createOscillator();
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.value = 1027;
    const shimmerDepth = ctx.createGain();
    shimmerDepth.gain.value = 147;
    sweepLfo.connect(shimmerDepth);
    shimmerDepth.connect(shimmerOsc.frequency);
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.05;

    // Master: fade in ONCE, then hold steady
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.42, now + 0.8);

    noise.connect(filter);
    filter.connect(master);
    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(master);
    master.connect(ctx.destination);

    noise.start(now);
    sweepLfo.start(now);
    shimmerOsc.start(now);

    const voice = { sources: [noise, sweepLfo, shimmerOsc] as AudioScheduledSourceNode[], gains: [master] };
    activeWhooshVoices.add(voice);
    noise.onended = () => activeWhooshVoices.delete(voice);
  } catch (err) {
    console.error('[sound-service] Whoosh play error:', err);
  }
}

/**
 * Stop active scanning sound across Native and Web
 */
export function stopScanningSound(fadeMs: number = 120): void {
  // Mobile Native: step the volume down, then release the player
  if (Platform.OS !== 'web' && activeNativeScanningPlayer) {
    const player = activeNativeScanningPlayer;
    activeNativeScanningPlayer = null;
    if (nativeScanningFadeTimer) clearInterval(nativeScanningFadeTimer);
    const release = () => {
      try { player.pause(); } catch {}
      try { player.remove?.(); } catch {}
    };
    const steps = Math.max(1, Math.round(fadeMs / 40));
    const startVolume = typeof player.volume === 'number' ? player.volume : 0.45;
    let step = 0;
    if (steps <= 1) {
      release();
    } else {
      nativeScanningFadeTimer = setInterval(() => {
        step++;
        try { player.volume = Math.max(0, startVolume * (1 - step / steps)); } catch {}
        if (step >= steps) {
          if (nativeScanningFadeTimer) clearInterval(nativeScanningFadeTimer);
          nativeScanningFadeTimer = null;
          release();
        }
      }, 40);
    }
  }

  // Web Audio API: ramp every overlapping whoosh to silence, then stop them
  if (audioCtx && activeWhooshVoices.size > 0) {
    const ctx = audioCtx;
    const fadeSec = Math.max(0.05, fadeMs / 1000);
    for (const voice of [...activeWhooshVoices]) {
      try {
        for (const g of voice.gains) {
          g.gain.cancelScheduledValues(ctx.currentTime);
          g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), ctx.currentTime);
          g.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + fadeSec);
        }
        for (const src of voice.sources) {
          try { src.stop(ctx.currentTime + fadeSec + 0.02); } catch {}
        }
      } catch {}
      activeWhooshVoices.delete(voice);
    }
  }
}

/**
 * 2. Juicy Gamified Checkmark Pop
 */
function playSynthesizedStepPop(stepIndex: number = 0): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const freqs = [523.25, 659.25, 783.99, 1046.50];
    const targetFreq = freqs[stepIndex % freqs.length] || 523.25;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(targetFreq * 1.3, now);
    osc.frequency.exponentialRampToValueAtTime(targetFreq, now + 0.03);
    osc.frequency.exponentialRampToValueAtTime(targetFreq * 0.85, now + 0.18);

    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.18);
  } catch (err) {
    console.error('[sound-service] Step pop error:', err);
  }
}

export function playStepPop(stepIndex: number = 0): void {
  playSoundAsset(
    STEP_POP_ASSET,
    0.55,
    () => {
      playSynthesizedStepPop(stepIndex);
    },
    undefined,
    300,
  );
}

/**
 * 2b. Crisp, Ultra-Low-Latency Spin Wheel Ratchet Tick Sound
 */
let lastWheelTickTime = 0;
export function playWheelTickSound(progress: number = 0): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    // Prevent overlapping audio nodes during high-velocity initial spin
    if (now - lastWheelTickTime < 0.045) return;
    lastWheelTickTime = now;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    // Subtle rising pitch as the wheel decelerates toward the winning slice
    const baseFreq = 680 + Math.min(1, Math.max(0, progress)) * 340;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseFreq * 1.35, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.55, now + 0.032);

    gain.gain.setValueAtTime(0.38, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.034);
  } catch {}
}

/**
 * 2c. Playful "Almost / Try Again" 2-note chime when wheel lands on Try Again
 */
export function playTryAgainSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [587.33, 493.88]; // D5 -> B4 playful bounce
    notes.forEach((freq, idx) => {
      const startTime = now + idx * 0.12;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(0.32, startTime + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + 0.24);
    });
  } catch {}
}

/**
 * 3. Celebratory Analysis Complete Chime
 */
function playSynthesizedAnalysisComplete(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const notes = [523.25, 659.25, 783.99, 1046.50];
    const now = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const noteDelay = idx * 0.06;
      const startTime = now + noteDelay;
      const noteDuration = 0.85;

      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(freq * 2, startTime);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.exponentialRampToValueAtTime(0.38, startTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + noteDuration);

      osc.connect(gain);
      harmonic.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      harmonic.start(startTime);
      osc.stop(startTime + noteDuration);
      harmonic.stop(startTime + noteDuration);
    });
  } catch (err) {
    console.error('[sound-service] Complete sound error:', err);
  }
}

export function playAnalysisCompleteSound(): void {
  // Soft fade instead of a hard cut, so the completion chime lands cleanly
  stopScanningSound(400);
  playSoundAsset(
    ANALYSIS_COMPLETE_ASSET,
    0.7,
    () => {
      playSynthesizedAnalysisComplete();
    },
    undefined,
    1500,
  );
}

/**
 * 4. Synthesized fallback for Understood tap
 */
function playSynthesizedUnderstoodTap(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;

    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(1400, now);
    clickOsc.frequency.exponentialRampToValueAtTime(320, now + 0.025);

    clickGain.gain.setValueAtTime(0.4, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);

    clickOsc.connect(clickGain);
    clickGain.connect(ctx.destination);

    clickOsc.start(now);
    clickOsc.stop(now + 0.025);

    const tones = [587.33, 880.00];
    tones.forEach((freq, idx) => {
      const startTime = now + idx * 0.035;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.exponentialRampToValueAtTime(0.35, startTime + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.16);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + 0.16);
    });
  } catch (err) {
    console.warn('[sound-service] Understood tap sound error:', err);
  }
}

/**
 * 5. Celebratory "Finish Review" Victory Fanfare
 */
function playSynthesizedFinishReviewFanfare(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.50];

    notes.forEach((freq, idx) => {
      const startTime = now + idx * 0.055;
      const duration = 0.55;

      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(freq * 1.5, startTime);

      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.exponentialRampToValueAtTime(0.45, startTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      harmonic.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      harmonic.start(startTime);
      osc.stop(startTime + duration);
      harmonic.stop(startTime + duration);
    });
  } catch (err) {
    console.warn('[sound-service] Finish review fanfare error:', err);
  }
}

export function playFinishReviewFanfare(): void {
  playSoundAsset(
    ANALYSIS_COMPLETE_ASSET,
    0.75,
    () => {
      playSynthesizedFinishReviewFanfare();
    },
    undefined,
    1800,
  );
}

/**
 * 6. Maya's High-Fidelity Welcome Voice Introduction
 * Plays Kokoro-82M cheerful neural voice (Heart + Sky blend)
 */
export function playMayaWelcomeVoice(callbacks?: VoiceCallbacks): void {
  stopMayaWelcomeVoice();
  playUniversalVoiceAsset(MAYA_WELCOME_ASSET, callbacks, (h) => {
    welcomeVoiceHandle = h;
  });
}

export function stopMayaWelcomeVoice(): void {
  welcomeVoiceHandle?.stop();
  welcomeVoiceHandle = null;
}

/**
 * 7. Maya's Onboarding Name Prompt Voice
 * Plays Kokoro-82M cheerful neural voice (Heart + Sky blend)
 * "Hi! I'm Maya, your personal English speaking coach. What should I call you?"
 */
export function playMayaNamePromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaNamePromptVoice();
  playUniversalVoiceAsset(MAYA_NAME_PROMPT_ASSET, callbacks, (h) => {
    namePromptVoiceHandle = h;
  });
}

export function stopMayaNamePromptVoice(): void {
  namePromptVoiceHandle?.stop();
  namePromptVoiceHandle = null;
}

/**
 * 8. Maya's Onboarding Phone Prompt Voice
 * Plays Kokoro-82M cheerful neural voice (Heart + Sky blend)
 * "To continue, enter your phone number and enable your Starter Plan. Enter your mobile number to get started!"
 */
export function playMayaPhonePromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaPhonePromptVoice();
  playUniversalVoiceAsset(MAYA_PHONE_PROMPT_ASSET, callbacks, (h) => {
    phonePromptVoiceHandle = h;
  });
}

export function stopMayaPhonePromptVoice(): void {
  phonePromptVoiceHandle?.stop();
  phonePromptVoiceHandle = null;
}

/**
 * Sequentially preloads all onboarding voice assets in the exact chronological order
 * of the user journey (Welcome -> Name -> Phone -> Goal -> Challenge), ensuring
 * each upcoming screen's audio is fully loaded into memory before the user arrives.
 */
let hasInitiatedSequentialPreload = false;
let preloadTimers: ReturnType<typeof setTimeout>[] = [];

export function cancelOnboardingVoicePreload(): void {
  if (preloadTimers.length > 0) {
    preloadTimers.forEach((t) => clearTimeout(t));
    preloadTimers = [];
  }
}

export function preloadAllOnboardingVoicesInOrder(): void {
  if (!areOnboardingAudiosEnabled()) return;
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  if (
    window.location.hostname.startsWith('admin.') ||
    window.location.pathname.startsWith('/admin')
  ) {
    return;
  }
  if (hasInitiatedSequentialPreload) return;
  hasInitiatedSequentialPreload = true;

  // Only preload the immediate initial screens here so we never saturate the browser's
  // 6-connection HTTP pool during initial boot. Subsequent steps preload on their own screens.
  const orderedAssets = [
    MAYA_WELCOME_ASSET,
    MAYA_NAME_PROMPT_ASSET,
    MAYA_PHONE_PROMPT_ASSET,
    MAYA_GOAL_PROMPT_ASSET,
  ];

  let delay = 250;
  orderedAssets.forEach((asset) => {
    const timer = setTimeout(() => {
      try {
        const uri = getAssetUri(asset);
        if (uri) {
          loadAudioBuffer(uri);
        }
      } catch (e) {
        console.warn('[sound-service] sequential preload error for asset:', e);
      }
    }, delay);
    preloadTimers.push(timer);
    delay += 350;
  });
}

/**
 * 8d. Maya's Level Question Prompt Voice
 * "What's your current level? Be honest -- I'll meet you right where you are!"
 */
export function playMayaLevelPromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaLevelPromptVoice();
  playUniversalVoiceAsset(MAYA_LEVEL_PROMPT_ASSET, callbacks, (h) => {
    levelPromptVoiceHandle = h;
  });
}

export function stopMayaLevelPromptVoice(): void {
  levelPromptVoiceHandle?.stop();
  levelPromptVoiceHandle = null;
}

/**
 * 8e. Maya's Employment Question Prompt Voice
 * "What is your current employment status? This helps us personalise your practice sessions!"
 */
export function playMayaEmploymentPromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaEmploymentPromptVoice();
  playUniversalVoiceAsset(MAYA_EMPLOYMENT_PROMPT_ASSET, callbacks, (h) => {
    employmentPromptVoiceHandle = h;
  });
}

export function stopMayaEmploymentPromptVoice(): void {
  employmentPromptVoiceHandle?.stop();
  employmentPromptVoiceHandle = null;
}

/**
 * 8f. Maya's Daily Goal Question Prompt Voice
 * "How much can you practice daily? Even five or ten minutes a day makes a HUGE difference!"
 */
export function playMayaDailyGoalPromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaDailyGoalPromptVoice();
  playUniversalVoiceAsset(MAYA_DAILY_GOAL_PROMPT_ASSET, callbacks, (h) => {
    dailyGoalPromptVoiceHandle = h;
  });
}

export function stopMayaDailyGoalPromptVoice(): void {
  dailyGoalPromptVoiceHandle?.stop();
  dailyGoalPromptVoiceHandle = null;
}

/**
 * Preload all Maya Level Voice audio assets into memory
 */
export function preloadLevelVoices(): void {
  if (!areOnboardingAudiosEnabled()) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const promptUri = getAssetUri(MAYA_LEVEL_PROMPT_ASSET);
      if (promptUri) loadAudioBuffer(promptUri);
      Object.values(LEVEL_AUDIO_ASSETS).forEach((asset) => {
        const uri = getAssetUri(asset);
        if (uri) loadAudioBuffer(uri);
      });
    } catch (e) {
      console.warn('[sound-service] preloadLevelVoices error:', e);
    }
  }
}

/**
 * Maya's Level Selection Feedback Voice
 */
export function playMayaLevelFeedbackVoice(
  levelId: string,
  callbacks?: VoiceCallbacks,
): void {
  stopMayaLevelPromptVoice();
  stopMayaLevelFeedbackVoice();

  const asset = LEVEL_AUDIO_ASSETS[levelId];
  if (!asset) {
    callbacks?.onEnd?.();
    return;
  }

  playUniversalVoiceAsset(asset, callbacks, (h) => {
    levelFeedbackVoiceHandle = h;
  });
}

export function stopMayaLevelFeedbackVoice(): void {
  levelFeedbackVoiceHandle?.stop();
  levelFeedbackVoiceHandle = null;
}

/**
 * Preload all Maya Employment Voice audio assets into memory
 */
export function preloadEmploymentVoices(): void {
  if (!areOnboardingAudiosEnabled()) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const promptUri = getAssetUri(MAYA_EMPLOYMENT_PROMPT_ASSET);
      if (promptUri) loadAudioBuffer(promptUri);
      Object.values(EMPLOYMENT_AUDIO_ASSETS).forEach((asset) => {
        const uri = getAssetUri(asset);
        if (uri) loadAudioBuffer(uri);
      });
    } catch (e) {
      console.warn('[sound-service] preloadEmploymentVoices error:', e);
    }
  }
}

/**
 * Maya's Employment Selection Feedback Voice
 */
export function playMayaEmploymentFeedbackVoice(
  employmentId: string,
  callbacks?: VoiceCallbacks,
): void {
  stopMayaEmploymentPromptVoice();
  stopMayaEmploymentFeedbackVoice();

  const asset = EMPLOYMENT_AUDIO_ASSETS[employmentId];
  if (!asset) {
    callbacks?.onEnd?.();
    return;
  }

  playUniversalVoiceAsset(asset, callbacks, (h) => {
    employmentFeedbackVoiceHandle = h;
  });
}

export function stopMayaEmploymentFeedbackVoice(): void {
  employmentFeedbackVoiceHandle?.stop();
  employmentFeedbackVoiceHandle = null;
}

/**
 * Preload all Maya Daily Goal Voice audio assets into memory
 */
export function preloadDailyGoalVoices(): void {
  if (!areOnboardingAudiosEnabled()) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const promptUri = getAssetUri(MAYA_DAILY_GOAL_PROMPT_ASSET);
      if (promptUri) loadAudioBuffer(promptUri);
      Object.values(DAILY_GOAL_AUDIO_ASSETS).forEach((asset) => {
        const uri = getAssetUri(asset);
        if (uri) loadAudioBuffer(uri);
      });
    } catch (e) {
      console.warn('[sound-service] preloadDailyGoalVoices error:', e);
    }
  }
}

/**
 * Maya's Daily Goal Selection Feedback Voice
 */
export function playMayaDailyGoalFeedbackVoice(
  dailyGoalId: string,
  callbacks?: VoiceCallbacks,
): void {
  stopMayaDailyGoalPromptVoice();
  stopMayaDailyGoalFeedbackVoice();

  const asset = DAILY_GOAL_AUDIO_ASSETS[dailyGoalId];
  if (!asset) {
    callbacks?.onEnd?.();
    return;
  }

  playUniversalVoiceAsset(asset, callbacks, (h) => {
    dailyGoalFeedbackVoiceHandle = h;
  });
}

export function stopMayaDailyGoalFeedbackVoice(): void {
  dailyGoalFeedbackVoiceHandle?.stop();
  dailyGoalFeedbackVoiceHandle = null;
}

/**
 * Preload all Maya Goal Voice audio assets into memory
 */
export function preloadGoalVoices(): void {
  if (!areOnboardingAudiosEnabled()) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const promptUri = getAssetUri(MAYA_GOAL_PROMPT_ASSET);
      if (promptUri) loadAudioBuffer(promptUri);
      Object.values(GOAL_AUDIO_ASSETS).forEach((asset) => {
        const uri = getAssetUri(asset);
        if (uri) loadAudioBuffer(uri);
      });
    } catch (e) {
      console.warn('[sound-service] preloadGoalVoices error:', e);
    }
  }
}

/**
 * 8b. Maya's Goal Question Prompt Voice
 * "What's your biggest goal? Pick what matters most to you right now!"
 */
export function playMayaGoalPromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaGoalPromptVoice();
  playUniversalVoiceAsset(MAYA_GOAL_PROMPT_ASSET, callbacks, (h) => {
    goalPromptVoiceHandle = h;
  });
}

export function stopMayaGoalPromptVoice(): void {
  goalPromptVoiceHandle?.stop();
  goalPromptVoiceHandle = null;
}

/**
 * Preload all Maya Challenge Voice audio assets into memory
 */
export function preloadChallengeVoices(): void {
  if (!areOnboardingAudiosEnabled()) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const promptUri = getAssetUri(MAYA_CHALLENGE_PROMPT_ASSET);
      if (promptUri) loadAudioBuffer(promptUri);
      Object.values(CHALLENGE_AUDIO_ASSETS).forEach((asset) => {
        const uri = getAssetUri(asset);
        if (uri) loadAudioBuffer(uri);
      });
    } catch (e) {
      console.warn('[sound-service] preloadChallengeVoices error:', e);
    }
  }
}

/**
 * 8c. Maya's Challenge Question Prompt Voice
 * "What's hardest for you right now? Pick your biggest challenge when speaking English."
 */
export function playMayaChallengePromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaChallengePromptVoice();
  playUniversalVoiceAsset(MAYA_CHALLENGE_PROMPT_ASSET, callbacks, (h) => {
    challengePromptVoiceHandle = h;
  });
}

export function stopMayaChallengePromptVoice(): void {
  challengePromptVoiceHandle?.stop();
  challengePromptVoiceHandle = null;
}

/**
 * 9. Maya's Personalized Goal Selection Feedback Voices
 * Plays tailored encouragement when user selects their goal.
 */
export function playMayaGoalFeedbackVoice(
  goalId: string,
  callbacks?: VoiceCallbacks,
): void {
  stopMayaGoalPromptVoice();
  stopMayaGoalFeedbackVoice();

  const asset = GOAL_AUDIO_ASSETS[goalId];
  if (!asset) {
    callbacks?.onEnd?.();
    return;
  }

  playUniversalVoiceAsset(asset, callbacks, (h) => {
    goalFeedbackVoiceHandle = h;
  });
}

export function stopMayaGoalFeedbackVoice(): void {
  goalFeedbackVoiceHandle?.stop();
  goalFeedbackVoiceHandle = null;
}

/**
 * 10. Maya's Personalized Challenge Selection Feedback Voices
 * Plays tailored encouragement when user selects their biggest challenge.
 */
export function playMayaChallengeFeedbackVoice(
  challengeId: string,
  callbacks?: VoiceCallbacks,
): void {
  stopMayaChallengePromptVoice();
  stopMayaChallengeFeedbackVoice();

  const asset = CHALLENGE_AUDIO_ASSETS[challengeId];
  if (!asset) {
    callbacks?.onEnd?.();
    return;
  }

  playUniversalVoiceAsset(asset, callbacks, (h) => {
    challengeFeedbackVoiceHandle = h;
  });
}

export function stopMayaChallengeFeedbackVoice(): void {
  challengeFeedbackVoiceHandle?.stop();
  challengeFeedbackVoiceHandle = null;
}

/**
 * 11. Maya's Social Proof Screen Voice Prompt
 * Plays Gemini TTS Callirrhoe voice:
 * "See your progress in just two weeks! The more you practice, the more confident you'll become! Over ten thousand people already use Maya to speak English!"
 */
export function playMayaSocialProofPromptVoice(callbacks?: VoiceCallbacks): void {
  stopMayaSocialProofPromptVoice();
  playUniversalVoiceAsset(MAYA_SOCIAL_PROOF_PROMPT_ASSET, callbacks, (h) => {
    socialProofPromptVoiceHandle = h;
  });
}

export function stopMayaSocialProofPromptVoice(): void {
  socialProofPromptVoiceHandle?.stop();
  socialProofPromptVoiceHandle = null;
}

