import React from 'react';
import { Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { PracticeIntent, YourWeekStore, useYourWeek } from '@/services/notifications/inbox-store';
import { useActiveConversation } from '@/services/store/active-conversation-store';
import { weekDots, weekRangeLabel, weekTitle } from './week-dots';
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

function Tile({ value, label, accent }: { value: string; label: string; accent?: boolean }) {
  return (
    <View style={styles.tile}>
      <Text style={[styles.tileValue, accent && styles.tileValueAccent]}>{value}</Text>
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
  const title = weekTitle(w.days ?? 0);

  const content = (
    <>
      <View style={[styles.head, isDesktop && styles.headDesktop]}>
        <View style={styles.pictureWrap}>
          <View style={styles.glow} />
          <Image source={THUMB} style={styles.picture} resizeMode="contain" />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {title.lead}
          {title.highlight ? <Text style={styles.titleHighlight}>{title.highlight}</Text> : null}
        </Text>
        {w.from && w.to ? <Text style={styles.range}>Your week with Maya, {weekRangeLabel(w.from, w.to)}</Text> : null}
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
      <View style={styles.tiles}>
        <Tile value={String(w.minutes ?? 0)} label="minutes with Maya" />
        {xp > 0 && <Tile value={`+${xp}`} label="XP earned" accent />}
      </View>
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
  head: { alignItems: 'center', gap: 4 },
  headDesktop: { marginTop: 8 },
  pictureWrap: { width: 170, height: 130, alignItems: 'center', justifyContent: 'center', marginBottom: -6 },
  glow: {
    position: 'absolute',
    bottom: 10,
    width: 170,
    height: 90,
    borderRadius: 85,
    backgroundColor: 'rgba(59, 130, 246, 0.16)',
    filter: Platform.OS === 'web' ? 'blur(22px)' : undefined,
  },
  picture: { width: 170, height: 130 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 24, lineHeight: 32, color: '#0C1B33', textAlign: 'center' },
  titleHighlight: { color: '#2563EB' },
  range: { ...fontStyle('inter', 'semiBold'), fontSize: 14, lineHeight: 21, color: '#64748B', textAlign: 'center' },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#e2e8f0' },
  tileValue: { ...fontStyle('outfit', 'bold'), fontSize: 22, lineHeight: 28, color: '#0C1B33' },
  tileValueAccent: { color: '#2563EB' },
  tileLabel: { ...fontStyle('inter', 'medium'), fontSize: 12.5, color: '#64748B' },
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
