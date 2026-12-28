import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import * as SplashScreen from 'expo-splash-screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';

const MAYA_CUTOUT = require('@/assets/images/maya-cutout.webp');

const EASE_OUT = Easing.bezier(0.16, 1, 0.3, 1);
const EASE_OVERSHOOT = Easing.bezier(0.34, 1.56, 0.64, 1);
const EASE_IN_OUT = Easing.bezier(0.65, 0, 0.35, 1);

interface NativeAnimatedSplashProps {
  children: React.ReactNode;
  /** Flip to true once the app is ready (fonts loaded, store hydrated). Defaults to true. */
  ready?: boolean;
  /** Minimum time the splash stays up so the intro never feels cut off. */
  minDurationMs?: number;
  /** Safety cap so a stuck ready prop never traps the user on the splash. */
  maxDurationMs?: number;
  onAnimationComplete?: () => void;
}

/**
 * Native-only orchestrated splash screen featuring Maya cutout, floating XP/streak chips,
 * and a subtle fade-out exit once `ready` and `minDurationMs` have both elapsed.
 * Automatically bypassed on Web.
 */
export function NativeAnimatedSplash({
  children,
  ready = true,
  minDurationMs = 2200,
  maxDurationMs = 6000,
  onAnimationComplete,
}: NativeAnimatedSplashProps) {
  const isWeb = Platform.OS === 'web';
  const reduceMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  // Reference design is 390x844; cap scale slightly on tablets so layout stays balanced
  const scaleFactor = Math.min(screenWidth, 430) / 390;
  const s = (n: number) => Math.round(n * scaleFactor);

  const [visible, setVisible] = useState(!isWeb);
  const [minElapsed, setMinElapsed] = useState(isWeb);
  const [timedOut, setTimedOut] = useState(false);
  const [exiting, setExiting] = useState(false);

  const mountedRef = useRef(true);
  const hiddenOsSplashRef = useRef(false);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDoneRef = useRef(onAnimationComplete);
  onDoneRef.current = onAnimationComplete;

  // Shared animation values
  const wordmarkProg = useSharedValue(0);
  const taglineProg = useSharedValue(0);
  const discScale = useSharedValue(0.6);
  const discOpacity = useSharedValue(0);
  const mayaProg = useSharedValue(0);
  const xpPop = useSharedValue(0);
  const streakPop = useSharedValue(0);
  const xpBob = useSharedValue(0);
  const streakBob = useSharedValue(0);
  const footerProg = useSharedValue(0);
  const exitProg = useSharedValue(0);

  const stopAll = useCallback(() => {
    [
      wordmarkProg,
      taglineProg,
      discScale,
      discOpacity,
      mayaProg,
      xpPop,
      streakPop,
      xpBob,
      streakBob,
      footerProg,
      exitProg,
    ].forEach((sv) => cancelAnimation(sv));
  }, [
    wordmarkProg,
    taglineProg,
    discScale,
    discOpacity,
    mayaProg,
    xpPop,
    streakPop,
    xpBob,
    streakBob,
    footerProg,
    exitProg,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      stopAll();
    };
  }, [stopAll]);

  // Hide static OS splash as soon as the overlay commits its layout
  const handleOverlayLayout = useCallback(() => {
    if (hiddenOsSplashRef.current) return;
    hiddenOsSplashRef.current = true;
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // Orchestrated intro choreography
  useEffect(() => {
    if (isWeb) return;

    if (reduceMotion) {
      wordmarkProg.value = 1;
      taglineProg.value = 1;
      discScale.value = 1;
      discOpacity.value = 1;
      mayaProg.value = 1;
      xpPop.value = 1;
      streakPop.value = 1;
      footerProg.value = 1;
      return;
    }

    // Header: wordmark + tagline fade up 12px (600ms, stagger 120ms)
    wordmarkProg.value = withTiming(1, { duration: 600, easing: EASE_OUT });
    taglineProg.value = withDelay(120, withTiming(1, { duration: 600, easing: EASE_OUT }));

    // Light-blue disc scales 0.6 -> 1 (700ms)
    discOpacity.value = withTiming(1, { duration: 400, easing: EASE_OUT });
    discScale.value = withTiming(1, { duration: 700, easing: EASE_OUT });

    // Maya rises 70px with fade (850ms, delay 250ms)
    mayaProg.value = withDelay(250, withTiming(1, { duration: 850, easing: EASE_OUT }));

    // Chips pop scale 0.5 -> 1 with overshoot (520ms) at 1000ms and 1200ms, then bob 6px / 2.6s
    xpPop.value = withDelay(1000, withTiming(1, { duration: 520, easing: EASE_OVERSHOOT }));
    streakPop.value = withDelay(1200, withTiming(1, { duration: 520, easing: EASE_OVERSHOOT }));

    xpBob.value = withDelay(
      1520,
      withRepeat(withTiming(1, { duration: 2600, easing: EASE_IN_OUT }), -1, true),
    );
    streakBob.value = withDelay(
      1720,
      withRepeat(
        withSequence(withTiming(1, { duration: 2600, easing: EASE_IN_OUT })),
        -1,
        true,
      ),
    );

    // Footer fades up at 1100ms
    footerProg.value = withDelay(1100, withTiming(1, { duration: 500, easing: EASE_OUT }));
  }, [
    isWeb,
    reduceMotion,
    wordmarkProg,
    taglineProg,
    discScale,
    discOpacity,
    mayaProg,
    xpPop,
    streakPop,
    xpBob,
    streakBob,
    footerProg,
  ]);

  // Minimum display duration timer
  useEffect(() => {
    if (isWeb) return;
    const minMs = reduceMotion ? Math.min(minDurationMs, 450) : minDurationMs;
    const t = setTimeout(() => {
      if (mountedRef.current) setMinElapsed(true);
    }, minMs);
    return () => clearTimeout(t);
  }, [isWeb, minDurationMs, reduceMotion]);

  // Fail-safe max duration timer
  useEffect(() => {
    if (isWeb || !maxDurationMs) return;
    const t = setTimeout(() => {
      if (mountedRef.current) setTimedOut(true);
    }, maxDurationMs);
    return () => clearTimeout(t);
  }, [isWeb, maxDurationMs]);

  // Exit once both `ready` and `minDurationMs` have elapsed (or timed out)
  useEffect(() => {
    if (isWeb || exiting || !minElapsed) return;
    if (!ready && !timedOut) return;

    setExiting(true);
    const exitDuration = reduceMotion ? 180 : 420;
    exitProg.value = withTiming(1, { duration: exitDuration, easing: EASE_IN_OUT });

    exitTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      stopAll();
      setVisible(false);
      onDoneRef.current?.();
    }, exitDuration + 20);
  }, [isWeb, exiting, minElapsed, ready, timedOut, reduceMotion, exitProg, stopAll]);

  // Animated styles
  const overlayStyle = useAnimatedStyle(() => ({
    opacity: interpolate(exitProg.value, [0, 1], [1, 0]),
    transform: [{ scale: interpolate(exitProg.value, [0, 1], [1, 1.04]) }],
  }));

  const wordmarkStyle = useAnimatedStyle(() => ({
    opacity: wordmarkProg.value,
    transform: [{ translateY: interpolate(wordmarkProg.value, [0, 1], [12, 0]) }],
  }));

  const taglineStyle = useAnimatedStyle(() => ({
    opacity: taglineProg.value,
    transform: [{ translateY: interpolate(taglineProg.value, [0, 1], [12, 0]) }],
  }));

  const discStyle = useAnimatedStyle(() => ({
    opacity: discOpacity.value,
    transform: [{ scale: discScale.value }],
  }));

  const mayaStyle = useAnimatedStyle(() => ({
    opacity: mayaProg.value,
    transform: [{ translateY: interpolate(mayaProg.value, [0, 1], [70, 0]) }],
  }));

  const xpChipStyle = useAnimatedStyle(() => ({
    opacity: interpolate(xpPop.value, [0, 0.25, 1], [0, 1, 1]),
    transform: [
      { scale: interpolate(xpPop.value, [0, 1], [0.5, 1]) },
      { translateY: interpolate(xpBob.value, [0, 1], [0, -6]) },
    ],
  }));

  const streakChipStyle = useAnimatedStyle(() => ({
    opacity: interpolate(streakPop.value, [0, 0.25, 1], [0, 1, 1]),
    transform: [
      { scale: interpolate(streakPop.value, [0, 1], [0.5, 1]) },
      { translateY: interpolate(streakBob.value, [0, 1], [0, -6]) },
    ],
  }));

  const footerStyle = useAnimatedStyle(() => ({
    opacity: footerProg.value,
    transform: [{ translateY: interpolate(footerProg.value, [0, 1], [10, 0]) }],
  }));

  if (isWeb) {
    return <>{children}</>;
  }

  const discSize = s(320);
  const mayaWidth = s(340);
  const mayaHeight = s(580);
  const fadeHeight = Math.round(mayaHeight * 0.22);

  return (
    <View style={styles.root}>
      {children}

      {visible && (
        <Animated.View
          onLayout={handleOverlayLayout}
          pointerEvents="none"
          style={[styles.overlay, overlayStyle]}
          accessibilityLabel="SpeakwithMaya"
        >
          {/* Header: Wordmark + Tagline */}
          <View style={[styles.header, { top: s(64) + insets.top }]}>
            <Animated.View style={[styles.wordmarkRow, wordmarkStyle]}>
              <Text style={[styles.wordmarkInk, { fontSize: s(28) }]}>Speakwith</Text>
              <Text style={[styles.wordmarkBlue, { fontSize: s(28) }]}>Maya</Text>
            </Animated.View>
            <Animated.Text style={[styles.tagline, { fontSize: s(13) }, taglineStyle]}>
              Practice · Improve · Be Confident
            </Animated.Text>
          </View>

          {/* Centered Stage (matches 390px-wide coordinate frame) */}
          <View style={[styles.stage, { width: s(390) }]}>
            {/* Light-blue background disc */}
            <Animated.View
              style={[
                styles.disc,
                {
                  width: discSize,
                  height: discSize,
                  borderRadius: discSize / 2,
                  top: s(290),
                  left: (s(390) - discSize) / 2,
                },
                discStyle,
              ]}
            />

            {/* Maya transparent cutout with bottom 20% white gradient fade */}
            <Animated.View
              style={[
                styles.mayaFrame,
                {
                  width: mayaWidth,
                  height: mayaHeight,
                  left: s(25),
                  top: s(176),
                },
                mayaStyle,
              ]}
            >
              <Image
                source={MAYA_CUTOUT}
                style={styles.mayaImage}
                resizeMode="contain"
                fadeDuration={0}
                accessibilityIgnoresInvertColors
              />
              <View style={[styles.bottomFadeWrap, { height: fadeHeight }]} pointerEvents="none">
                <Svg width="100%" height="100%" preserveAspectRatio="none">
                  <Defs>
                    <LinearGradient id="mayaBottomFade" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                      <Stop offset="1" stopColor="#FFFFFF" stopOpacity="1" />
                    </LinearGradient>
                  </Defs>
                  <Rect x="0" y="0" width="100%" height="100%" fill="url(#mayaBottomFade)" />
                </Svg>
              </View>
            </Animated.View>

            {/* +10 XP Chip (left 16, top 338, above her open hand) */}
            <Animated.View style={[styles.chip, { left: s(16), top: s(338) }, xpChipStyle]}>
              <View style={[styles.chipIconCircle, { backgroundColor: '#FEF3C7' }]}>
                <Ionicons name="star" size={14} color="#F59E0B" />
              </View>
              <Text style={styles.chipText}>+10 XP</Text>
            </Animated.View>

            {/* 7 day streak Chip (right 12, top 214, below tagline & beside her head) */}
            <Animated.View style={[styles.chip, { right: s(12), top: s(214) }, streakChipStyle]}>
              <View style={[styles.chipIconCircle, { backgroundColor: '#FFEDD5' }]}>
                <Ionicons name="flame" size={14} color="#F97316" />
              </View>
              <Text style={styles.chipText}>7 day streak</Text>
            </Animated.View>
          </View>

          {/* Footer */}
          <Animated.Text
            style={[
              styles.footerText,
              { bottom: s(44) + insets.bottom },
              footerStyle,
            ]}
          >
            AI English Speaking Coach
          </Animated.Text>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#FFFFFF',
    zIndex: 9999,
    alignItems: 'center',
  },
  header: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 3,
  },
  wordmarkRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: 4,
  },
  wordmarkInk: {
    ...fontStyle('outfit', 'extraBold'),
    color: '#0F172A',
    letterSpacing: -0.5,
  },
  wordmarkBlue: {
    ...fontStyle('outfit', 'extraBold'),
    color: '#0D4EFD',
    letterSpacing: -0.5,
  },
  tagline: {
    ...fontStyle('inter', 'medium'),
    color: '#64748B',
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  stage: {
    flex: 1,
    position: 'relative',
  },
  disc: {
    position: 'absolute',
    backgroundColor: '#E8EEFF',
  },
  mayaFrame: {
    position: 'absolute',
    overflow: 'hidden',
  },
  mayaImage: {
    width: '100%',
    height: '100%',
  },
  bottomFadeWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  chip: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 999,
    paddingVertical: 7,
    paddingLeft: 8,
    paddingRight: 14,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 4,
    zIndex: 4,
  },
  chipIconCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 14,
    color: '#0F172A',
  },
  footerText: {
    position: 'absolute',
    ...fontStyle('inter', 'regular'),
    fontSize: 11.5,
    letterSpacing: 0.5,
    color: '#64748B',
  },
});
