import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Image,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { fontStyle } from '@/theme/fonts';

const MAYA_CUTOUT = require('@/assets/images/maya-cutout.webp');

interface DesktopLoadingScreenProps {
  message?: string;
}

/**
 * Branded loading screen shown on Web while fonts load and the app initializes.
 * Desktop/tablet (>=768px) uses a two-column split matching the Maya mascot splash;
 * mobile web (<768px) stacks cleanly.
 */
export function DesktopLoadingScreen({
  message: _message = 'Loading SpeakwithMaya...',
}: DesktopLoadingScreenProps) {
  const { isPhone } = useBreakpoint();
  const { width, height } = useWindowDimensions();
  const useNative = Platform.OS !== 'web';

  const enterAnim = useRef(new Animated.Value(0)).current;
  const barAnim = useRef(new Animated.Value(0)).current;
  const bobAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 550,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: useNative,
    }).start();

    const barLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(barAnim, {
          toValue: 1,
          duration: 1400,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: useNative,
        }),
        Animated.timing(barAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: useNative,
        }),
      ]),
    );

    const bobLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(bobAnim, {
          toValue: 1,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(bobAnim, {
          toValue: 0,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ]),
    );

    barLoop.start();
    bobLoop.start();
    return () => {
      barLoop.stop();
      bobLoop.stop();
    };
  }, [enterAnim, barAnim, bobAnim, useNative]);

  const contentOpacity = enterAnim;
  const mayaTranslateY = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });
  const chipBobY = bobAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -6] });

  const trackWidth = isPhone ? Math.min(240, width - 80) : 260;
  const barTranslateX = barAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-70, trackWidth],
  });

  if (isPhone) {
    const discSize = Math.min(280, width * 0.72);
    const stageW = Math.min(360, width - 24);
    const stageH = Math.min(500, Math.round(height * 0.58));
    const mayaH = Math.round(stageH * 0.94);
    const mayaW = Math.round(mayaH * (640 / 1092));
    return (
      <View style={styles.container}>
        <Animated.View style={[styles.mobileWrap, { opacity: contentOpacity }]}>
          <View style={styles.mobileHeader}>
            <View style={styles.wordmarkRow}>
              <Text style={[styles.wordmarkInk, { fontSize: 28 }]}>Speakwith</Text>
              <Text style={[styles.wordmarkBlue, { fontSize: 28 }]}>Maya</Text>
            </View>
            <Text style={[styles.tagline, { fontSize: 13, marginBottom: 18 }]}>
              Practice · Improve · Be Confident
            </Text>
            <View style={styles.loaderRow}>
              <View style={styles.starBadge}>
                <Ionicons name="star" size={16} color="#FFFFFF" />
              </View>
              <View style={[styles.track, { width: trackWidth }]}>
                <Animated.View style={[styles.bar, { transform: [{ translateX: barTranslateX }] }]} />
              </View>
            </View>
          </View>

          <View style={[styles.mobileStage, { width: stageW, height: stageH }]}>
            <View
              style={[
                styles.disc,
                {
                  width: discSize,
                  height: discSize,
                  borderRadius: discSize / 2,
                  bottom: Math.round(stageH * 0.06),
                },
              ]}
            />
            <Animated.View
              style={[
                styles.mayaWrap,
                { width: mayaW, height: mayaH, transform: [{ translateY: mayaTranslateY }] },
              ]}
            >
              <Image source={MAYA_CUTOUT} style={styles.mayaImage} resizeMode="contain" />
              <View style={styles.bottomFade} pointerEvents="none">
                <Svg width="100%" height="100%" preserveAspectRatio="none">
                  <Defs>
                    <LinearGradient id="webMobileFade" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                      <Stop offset="1" stopColor="#FFFFFF" stopOpacity="1" />
                    </LinearGradient>
                  </Defs>
                  <Rect x="0" y="0" width="100%" height="100%" fill="url(#webMobileFade)" />
                </Svg>
              </View>
            </Animated.View>

            <Animated.View
              style={[
                styles.chip,
                {
                  left: 4,
                  top: Math.round(stageH * 0.4),
                  transform: [{ translateY: chipBobY }],
                },
              ]}
            >
              <View style={[styles.chipIconCircle, { backgroundColor: '#FEF3C7' }]}>
                <Ionicons name="star" size={14} color="#F59E0B" />
              </View>
              <Text style={styles.chipText}>+10 XP</Text>
            </Animated.View>

            <Animated.View
              style={[
                styles.chip,
                {
                  right: 4,
                  top: Math.round(stageH * 0.04),
                  transform: [{ translateY: chipBobY }],
                },
              ]}
            >
              <View style={[styles.chipIconCircle, { backgroundColor: '#FFEDD5' }]}>
                <Ionicons name="flame" size={14} color="#F97316" />
              </View>
              <Text style={styles.chipText}>7 day streak</Text>
            </Animated.View>
          </View>

          <Text style={styles.footerText}>AI English Speaking Coach</Text>
        </Animated.View>
      </View>
    );
  }

  // Desktop / Tablet (>=768px): 2-column split matching reference
  const stageHeight = Math.min(720, Math.max(520, height * 0.88));
  const mayaH = Math.round(stageHeight * 0.92);
  const mayaW = Math.round(mayaH * (640 / 1092));
  const discSize = Math.round(mayaW * 0.94);

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.desktopGrid, { opacity: contentOpacity }]}>
        {/* Left Column: Wordmark, Tagline, Star Progress Bar, Footer */}
        <View style={styles.leftCol}>
          <View style={styles.leftCenter}>
            <View style={styles.wordmarkRow}>
              <Text style={styles.wordmarkInk}>Speakwith</Text>
              <Text style={styles.wordmarkBlue}>Maya</Text>
            </View>
            <Text style={styles.tagline}>Practice · Improve · Be Confident</Text>

            <View style={styles.loaderRow}>
              <View style={styles.starBadge}>
                <Ionicons name="star" size={17} color="#FFFFFF" />
              </View>
              <View style={[styles.track, { width: trackWidth }]}>
                <Animated.View style={[styles.bar, { transform: [{ translateX: barTranslateX }] }]} />
              </View>
            </View>
          </View>

          <Text style={styles.desktopFooter}>AI English Speaking Coach</Text>
        </View>

        {/* Right Column: Maya Cutout + Disc + Floating Chips */}
        <View style={[styles.rightCol, { height: stageHeight, width: Math.max(mayaW + 100, 420) }]}>
          <View
            style={[
              styles.disc,
              {
                width: discSize,
                height: discSize,
                borderRadius: discSize / 2,
                bottom: Math.round(mayaH * 0.12),
              },
            ]}
          />

          <Animated.View
            style={[
              styles.mayaWrap,
              {
                width: mayaW,
                height: mayaH,
                transform: [{ translateY: mayaTranslateY }],
              },
            ]}
          >
            <Image source={MAYA_CUTOUT} style={styles.mayaImage} resizeMode="contain" />
            <View style={styles.bottomFade} pointerEvents="none">
              <Svg width="100%" height="100%" preserveAspectRatio="none">
                <Defs>
                  <LinearGradient id="webDesktopFade" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
                    <Stop offset="1" stopColor="#FFFFFF" stopOpacity="1" />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="100%" height="100%" fill="url(#webDesktopFade)" />
              </Svg>
            </View>
          </Animated.View>

          {/* +10 XP Chip above her open hand */}
          <Animated.View
            style={[
              styles.chip,
              {
                left: 0,
                top: Math.round(stageHeight * 0.42),
                transform: [{ translateY: chipBobY }],
              },
            ]}
          >
            <View style={[styles.chipIconCircle, { backgroundColor: '#FEF3C7' }]}>
              <Ionicons name="star" size={14} color="#F59E0B" />
            </View>
            <Text style={styles.chipText}>+10 XP</Text>
          </Animated.View>

          {/* 7 day streak Chip above her head */}
          <Animated.View
            style={[
              styles.chip,
              {
                right: 12,
                top: Math.round(stageHeight * 0.06),
                transform: [{ translateY: chipBobY }],
              },
            ]}
          >
            <View style={[styles.chipIconCircle, { backgroundColor: '#FFEDD5' }]}>
              <Ionicons name="flame" size={14} color="#F97316" />
            </View>
            <Text style={styles.chipText}>7 day streak</Text>
          </Animated.View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  desktopGrid: {
    flex: 1,
    width: '100%',
    maxWidth: 1120,
    paddingHorizontal: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  leftCol: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    paddingVertical: 40,
  },
  leftCenter: {
    justifyContent: 'center',
  },
  wordmarkRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: 8,
  },
  wordmarkInk: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 46,
    color: '#0F172A',
    letterSpacing: -0.8,
  },
  wordmarkBlue: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 46,
    color: '#0D4EFD',
    letterSpacing: -0.8,
  },
  tagline: {
    ...fontStyle('inter', 'medium'),
    fontSize: 16,
    color: '#64748B',
    marginBottom: 34,
  },
  loaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  starBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
    marginRight: -10,
    borderWidth: 2,
    borderColor: '#FEF3C7',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  track: {
    height: 10,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  bar: {
    width: 72,
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#0D4EFD',
  },
  desktopFooter: {
    position: 'absolute',
    bottom: 36,
    left: 0,
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748B',
    letterSpacing: 0.3,
  },
  rightCol: {
    alignItems: 'center',
    justifyContent: 'flex-end',
    position: 'relative',
  },
  disc: {
    position: 'absolute',
    backgroundColor: '#E8EEFF',
  },
  mayaWrap: {
    position: 'relative',
    overflow: 'hidden',
  },
  mayaImage: {
    width: '100%',
    height: '100%',
  },
  bottomFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '22%',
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
  mobileWrap: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 40,
    paddingHorizontal: 24,
  },
  mobileHeader: {
    alignItems: 'center',
  },
  mobileStage: {
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  footerText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11.5,
    color: '#64748B',
    letterSpacing: 0.4,
  },
});
