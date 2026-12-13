import React from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { PracticeIntent, YourWeekStore, useYourWeek } from '@/services/notifications/inbox-store';
import { useActiveConversation } from '@/services/store/active-conversation-store';
import { weekDots, weekRangeLabel } from './week-dots';
import { practiceLabel } from './practice-label';

const THUMB = require('@/assets/images/mayathumb.png');

interface WeekPayload {
  days?: number;
  minutes?: number;
  xp?: number;
  practisedDays?: string[];
  from?: string;
  to?: string;
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileValue}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </View>
  );
}

/**
 * The weekly report's "Your week" view: a bottom sheet on phone, a 440 px side panel on desktop
 * (canvas WeekSheet / DesktopWeek). English, as on the canvas. Its button is the hero's own.
 */
export function YourWeekHost() {
  const item = useYourWeek();
  const conv = useActiveConversation();
  const { isDesktop } = useBreakpoint();
  if (!item) return null;
  const w = (item.payload ?? {}) as WeekPayload;
  const close = () => YourWeekStore.close();
  const practise = () => {
    close();
    PracticeIntent.request();
    router.navigate('/dashboard');
  };
  const dots = w.to ? weekDots(w.practisedDays ?? [], w.to) : [];
  const xp = w.xp ?? 0;

  const content = (
    <>
      <View style={[styles.head, isDesktop && styles.headDesktop]}>
        <Image source={THUMB} style={styles.picture} resizeMode="contain" />
        <View style={styles.headText}>
          <Text style={styles.title} accessibilityRole="header">
            Your week with Maya
          </Text>
          {w.from && w.to ? <Text style={styles.range}>{weekRangeLabel(w.from, w.to)}</Text> : null}
        </View>
      </View>
      <View style={styles.tiles}>
        <Tile value={String(w.days ?? 0)} label="days practised" />
        <Tile value={String(w.minutes ?? 0)} label="minutes" />
        {xp > 0 && <Tile value={`+${xp}`} label="XP" />}
      </View>
      {dots.length > 0 && (
        <View style={styles.dots}>
          {dots.map((d, k) => (
            <View key={k} style={styles.dotCol} accessibilityLabel={d.done ? 'Practised' : 'Not practised'}>
              <View style={[styles.dot, d.done && styles.dotDone]}>{d.done ? <Text style={styles.fire}>🔥</Text> : null}</View>
              <Text style={[styles.dotLabel, d.done && styles.dotLabelDone]}>{d.label}</Text>
            </View>
          ))}
        </View>
      )}
      <Pressable onPress={practise} accessibilityRole="button" style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
        <Text style={styles.buttonText}>{practiceLabel(conv)}</Text>
      </Pressable>
    </>
  );

  return (
    <Modal visible transparent animationType={isDesktop ? 'fade' : 'slide'} onRequestClose={close}>
      <View style={[styles.root, isDesktop && styles.rootDesktop]}>
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={close} accessibilityLabel="Close your week" />
        {isDesktop ? (
          <View style={styles.panel} accessibilityViewIsModal accessibilityLabel="Your week">
            <Pressable onPress={close} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={16} color="#475569" />
            </Pressable>
            <ScrollView contentContainerStyle={styles.panelContent}>{content}</ScrollView>
          </View>
        ) : (
          <View style={styles.sheet} accessibilityViewIsModal accessibilityLabel="Your week">
            <View style={styles.handle} />
            {content}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  rootDesktop: { flexDirection: 'row', justifyContent: 'flex-end' },
  backdrop: { backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 12,
    paddingHorizontal: 22,
    paddingBottom: 28,
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: -12 },
    elevation: 16,
  },
  panel: {
    width: 440,
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderBottomLeftRadius: 28,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: -12, height: 0 },
    elevation: 16,
  },
  panelContent: { padding: 28, gap: 14 },
  close: { position: 'absolute', top: 22, right: 22, zIndex: 2, width: 34, height: 34, borderRadius: 17, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: '#E2E8F0' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headDesktop: { marginTop: 8, paddingRight: 40 },
  picture: { width: 64, height: 64 },
  headText: { flex: 1 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 22, color: '#0C1B33' },
  range: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#64748b' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, padding: 12, borderRadius: 16, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#e2e8f0' },
  tileValue: { ...fontStyle('inter', 'extraBold'), fontSize: 22, color: '#0f172a' },
  tileLabel: { ...fontStyle('inter', 'regular'), fontSize: 11.5, color: '#64748b' },
  dots: { flexDirection: 'row', justifyContent: 'space-between', padding: 14, borderRadius: 16, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' },
  dotCol: { alignItems: 'center', gap: 5 },
  dot: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#F1F5F9', borderWidth: 1.5, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: '#FFF4E5', borderColor: '#FDBA74' },
  fire: { fontSize: 14 },
  dotLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 11, color: '#94a3b8' },
  dotLabelDone: { color: '#EA580C' },
  button: {
    height: 52,
    borderRadius: 16,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2563EB',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  pressed: { opacity: 0.9 },
  buttonText: { ...fontStyle('outfit', 'semiBold'), fontSize: 16, color: '#FFFFFF' },
});
