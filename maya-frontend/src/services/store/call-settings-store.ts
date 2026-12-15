import { useMemo } from 'react';
import { OnboardingStore, useOnboardingStore } from '@/services/store/onboarding-store';
import { getBackendBaseUrl } from '@/utils/backend-url';

export type SpeakingSpeed = 0.85 | 1 | 1.15;
export type MicSensitivity = 'quiet' | 'noisy';

export interface CallSettings {
  speakingSpeed: SpeakingSpeed;
  showSubtitles: boolean;
  micSensitivity: MicSensitivity;
  soundEffectsEnabled: boolean;
}

const DEFAULT_SETTINGS: CallSettings = {
  speakingSpeed: 1,
  showSubtitles: true,
  micSensitivity: 'quiet',
  soundEffectsEnabled: true,
};

function sanitize(raw: any): CallSettings {
  const speed = raw?.speakingSpeed === 0.85 || raw?.speakingSpeed === 1.15 ? raw.speakingSpeed : 1;
  const micSensitivity: MicSensitivity = raw?.micSensitivity === 'noisy' ? 'noisy' : 'quiet';
  return {
    speakingSpeed: speed,
    showSubtitles: typeof raw?.showSubtitles === 'boolean' ? raw.showSubtitles : true,
    micSensitivity,
    soundEffectsEnabled: typeof raw?.soundEffectsEnabled === 'boolean' ? raw.soundEffectsEnabled : true,
  };
}

export function getCallSettings(): CallSettings {
  return sanitize(OnboardingStore.getState().user?.callSettings);
}

/**
 * Updates in-memory OnboardingStore immediately and persists to PostgreSQL (`profiles.call_settings`)
 * so settings follow the user's account across all devices.
 */
export function updateCallSettings(patch: Partial<CallSettings>): CallSettings {
  const state = OnboardingStore.getState();
  const next = sanitize({ ...getCallSettings(), ...patch });
  if (state.user && state.accessToken) {
    OnboardingStore.setAuthSession(state.accessToken, { ...state.user, callSettings: next });
  }
  if (state.accessToken) {
    void fetch(`${getBackendBaseUrl()}/v1/users/onboarding-preferences`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.accessToken}`,
      },
      body: JSON.stringify({ callSettings: next }),
    }).catch(() => {});
  }
  return next;
}

export function useCallSettings(): CallSettings {
  const store = useOnboardingStore();
  return useMemo(() => sanitize(store.user?.callSettings), [store.user?.callSettings]);
}
