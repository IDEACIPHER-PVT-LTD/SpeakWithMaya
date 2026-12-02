import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import { getMayaVoiceLevel, getUserVoiceLevel, shapeOutputLevel } from '@/services/audio/voice-meter';
import { traceCallback } from '@/utils/audio-debug';

/**
 * Maps a raw voice RMS level (normal speech is only ~0.02-0.15 of 0..1) to a visible 0..1:
 * subtracts a small noise floor, boosts and applies a gentle curve so ordinary speech moves the
 * visuals clearly while shouting does not simply max everything out.
 */
export function shapeVoiceLevel(raw: number, noiseFloor = 0.012, gain = 4.2): number {
  if (!Number.isFinite(raw) || raw <= noiseFloor) return 0;
  const v = Math.min(1, (raw - noiseFloor) * gain);
  return Math.pow(v, 0.65);
}

/**
 * Smoothed, shaped voice level as an Animated.Value, updated every frame WITHOUT re-rendering:
 * fast attack (~60 ms) so syllables pop, slow release (~260 ms) so it pulses instead of flickering.
 * `minActive` keeps a visible floor while someone is talking, so it never looks dead.
 */
export function useSmoothedVoiceLevel(
  raw: number,
  active: boolean,
  minActive = 0.18,
  /** Read Maya's live playback loudness every frame instead of `raw` (word-synced). */
  liveMaya = false,
  /** Read the learner's live mic loudness every frame instead of `raw` (native calls). */
  liveUser = false,
): Animated.Value {
  const [value] = useState(() => new Animated.Value(0));
  const targetRef = useRef(0);
  const currentRef = useRef(0);
  const liveRef = useRef(liveMaya);
  liveRef.current = liveMaya;
  const liveUserRef = useRef(liveUser);
  liveUserRef.current = liveUser;
  const minActiveRef = useRef(minActive);
  minActiveRef.current = minActive;

  const isLive = liveMaya || liveUser;

  useEffect(() => {
    const shaped = shapeVoiceLevel(raw);
    const target = active ? Math.max(minActive, shaped) : shaped * 0.5;
    targetRef.current = target;
    if (Platform.OS !== 'web' && !isLive) {
      Animated.timing(value, {
        toValue: target,
        duration: target > currentRef.current ? 80 : 220,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
      currentRef.current = target;
    }
  }, [raw, active, minActive, isLive, value]);

  useEffect(() => {
    // Native: drive 60fps interpolation on the UI thread via Animated.timing (zero JS rAF / setValue).
    if (Platform.OS !== 'web') {
      if (!isLive) return;
      const push = () => {
        traceCallback('anim.voiceLevelTick', () => {
          let target = 0;
          if (liveRef.current) {
            target = shapeOutputLevel(getMayaVoiceLevel());
          } else if (liveUserRef.current) {
            const rawUser = getUserVoiceLevel();
            const shaped = shapeVoiceLevel(rawUser);
            target = rawUser > 0.02 ? Math.max(minActiveRef.current, shaped) : shaped * 0.5;
          }
          if (Math.abs(target - currentRef.current) > 0.01 || (target === 0 && currentRef.current !== 0)) {
            currentRef.current = target;
            Animated.timing(value, {
              toValue: target,
              duration: 90,
              easing: Easing.linear,
              useNativeDriver: true,
            }).start();
          }
        });
      };
      push();
      const id = setInterval(push, 85);
      return () => {
        clearInterval(id);
      };
    }

    // Web: rAF + setValue is fast on DOM and native driver isn't used.
    if (!isLive && !active && raw <= 0.012 && currentRef.current < 0.001) {
      if (currentRef.current !== 0) {
        currentRef.current = 0;
        value.setValue(0);
      }
      return;
    }

    let frame = 0;
    let last = Date.now();
    const tick = () => {
      let keepRunning = true;
      traceCallback('anim.voiceLevelTick', () => {
        const now = Date.now();
        const dt = Math.min(64, now - last);
        last = now;
        const live = liveRef.current;
        let target = targetRef.current;
        if (live) {
          target = shapeOutputLevel(getMayaVoiceLevel());
        } else if (liveUserRef.current) {
          const rawUser = getUserVoiceLevel();
          const shaped = shapeVoiceLevel(rawUser);
          target = rawUser > 0.02 ? Math.max(minActiveRef.current, shaped) : shaped * 0.5;
        }
        const cur = currentRef.current;
        const tau = target > cur ? (live ? 25 : 60) : live ? 140 : 260;
        const next = cur + (target - cur) * (1 - Math.exp(-dt / tau));
        if (!live && !liveUserRef.current && target === 0 && next < 0.001) {
          currentRef.current = 0;
          if (cur !== 0) value.setValue(0);
          keepRunning = false;
          return;
        }
        if (Math.abs(next - cur) > 0.001) {
          currentRef.current = next;
          value.setValue(next);
        }
      });
      if (keepRunning) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, isLive, active, raw]);

  return value;
}
