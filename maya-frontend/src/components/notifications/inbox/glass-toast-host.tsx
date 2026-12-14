import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeOut, SlideInDown, SlideInUp, useReducedMotion } from 'react-native-reanimated';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { InboxStore } from '@/services/notifications/inbox-store';
import { isCallRoute, type InboxItem } from '@/services/notifications/inbox-model';
import { runInboxAction } from './run-action';
import { visualFor } from './inbox-visuals';

const SHOW_MS = 4000;
/** Frosted glass on web; native gets the same translucent white without the blur. */
const GLASS = Platform.OS === 'web' ? ({ backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as object) : {};

/**
 * Live moments while the learner is in the app (canvas LiveToast / DesktopToast): top on phone,
 * bottom right on desktop, 4 s each, one at a time. Never on a call screen: they wait until it closes.
 */
export function GlassToastHost() {
  const pathname = usePathname();
  const { isDesktop } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [current, setCurrent] = useState<InboxItem | null>(null);
  const onCall = isCallRoute(pathname);

  const blocked = onCall || current !== null;

  // Take the next toast once nothing is showing and the learner is not on a call screen.
  useEffect(() => {
    if (blocked) return;
    let taken = false;
    const take = () => {
      if (taken || InboxStore.getState().toastQueue.length === 0) return;
      const next = InboxStore.shiftToast();
      if (!next) return;
      taken = true;
      setCurrent(next);
      AccessibilityInfo.announceForAccessibility(next.title);
    };
    const first = setTimeout(take, 0);
    const off = InboxStore.subscribe(take);
    return () => {
      clearTimeout(first);
      off();
    };
  }, [blocked]);

  useEffect(() => {
    if (!current) return;
    const t = setTimeout(() => setCurrent(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [current]);

  // Hidden on a call screen (one already showing is not brought back).
  if (!current || onCall) return null;
  const visual = visualFor(current.type);
  const entering = reduceMotion ? undefined : isDesktop ? SlideInDown : SlideInUp;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        key={current.id}
        entering={entering}
        exiting={reduceMotion ? undefined : FadeOut}
        style={[styles.toast, GLASS, isDesktop ? styles.desktop : [styles.phone, { top: insets.top + 10 }]]}
      >
        <Pressable
          onPress={() => {
            setCurrent(null);
            runInboxAction(current);
          }}
          accessibilityRole="button"
          accessibilityLabel={`${current.title}. ${current.body}`}
          style={styles.inner}
        >
          <View style={[styles.tile, { backgroundColor: visual.tint }]}>
            <Image source={visual.image} style={styles.picture} resizeMode="contain" />
          </View>
          <View style={styles.text}>
            <Text style={styles.title} numberOfLines={2}>
              {current.title}
            </Text>
            <Text style={styles.body} numberOfLines={2}>
              {current.body}
            </Text>
          </View>
          <Text style={styles.now}>now</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 1,
    borderColor: 'rgba(226,232,240,0.9)',
    shadowColor: '#0f172a',
    shadowOpacity: 0.18,
    shadowRadius: 36,
    shadowOffset: { width: 0, height: 16 },
    elevation: 12,
  },
  phone: { left: 12, right: 12 },
  desktop: { right: 28, bottom: 28, width: 380 },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 12 },
  tile: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  picture: { width: 36, height: 36 },
  text: { flex: 1, minWidth: 0 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: '#0f172a' },
  body: { ...fontStyle('inter', 'regular'), fontSize: 12.5, color: '#475569' },
  now: { ...fontStyle('inter', 'regular'), fontSize: 11, color: '#94a3b8', alignSelf: 'flex-start' },
});
