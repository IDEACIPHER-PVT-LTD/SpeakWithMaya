import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';
import { InboxStore, useInbox } from '@/services/notifications/inbox-store';
import { stripItems, type InboxItem } from '@/services/notifications/inbox-model';
import { runInboxAction } from './run-action';
import { visualFor } from './inbox-visuals';

interface Look {
  bg: string;
  border: string;
  title: string;
  text: string;
  tile: string;
  button: string;
  buttonText: string;
  closeBg: string;
  closeIcon: string;
}

const WEEK: Look = { bg: '#0D4EFD', border: '#0D4EFD', title: '#FFFFFF', text: 'rgba(255,255,255,0.85)', tile: '#FFFFFF', button: '#FFFFFF', buttonText: '#0D4EFD', closeBg: 'rgba(255,255,255,0.2)', closeIcon: '#FFFFFF' };
const PAYMENT: Look = { bg: '#FFF8F8', border: '#FECACA', title: '#0f172a', text: '#475569', tile: '#FFFFFF', button: '#EF4444', buttonText: '#FFFFFF', closeBg: 'rgba(148,163,184,0.18)', closeIcon: '#64748B' };
const MAINTENANCE: Look = { bg: '#FFF7ED', border: '#FED7AA', title: '#0f172a', text: '#475569', tile: '#FFFFFF', button: '#FFFFFF', buttonText: '#EA580C', closeBg: 'rgba(148,163,184,0.18)', closeIcon: '#64748B' };
const PLAIN: Look = { bg: '#FFFFFF', border: '#e2e8f0', title: '#0f172a', text: '#64748b', tile: '', button: '#0D4EFD', buttonText: '#FFFFFF', closeBg: 'rgba(148,163,184,0.18)', closeIcon: '#64748B' };

function lookFor(item: InboxItem): Look {
  if (item.type === 'weekly_report') return WEEK;
  if (item.type === 'payment_failed') return PAYMENT;
  if (item.type === 'maintenance') return MAINTENANCE;
  return PLAIN;
}

/** Phone and tablet Home: the top message as one slim card, the rest peeking behind (canvas HomeStack). */
export function MessageStrip() {
  const { items } = useInbox();
  const shown = stripItems(items, new Date());
  const top = shown[0];
  if (!top) return null;
  const look = lookFor(top);
  const visual = visualFor(top.type);
  const behind = Math.min(shown.length - 1, 2);
  return (
    <View style={[styles.wrap, behind > 0 && styles.wrapPeek]}>
      {behind >= 2 && <View style={[styles.peek, styles.peekBack]} />}
      {behind >= 1 && <View style={[styles.peek, styles.peekFront]} />}
      <View style={[styles.card, { backgroundColor: look.bg, borderColor: look.border }]}>
        <Pressable
          onPress={() => runInboxAction(top)}
          accessibilityRole="button"
          accessibilityLabel={`${top.title}. ${top.body}`}
          style={styles.main}
        >
          <View style={[styles.tile, { backgroundColor: look.tile || visual.tint }]}>
            <Image source={visual.image} style={styles.picture} resizeMode="contain" />
          </View>
          <View style={styles.text}>
            <Text style={[styles.title, { color: look.title }]} numberOfLines={2}>
              {top.title}
            </Text>
            <Text style={[styles.body, { color: look.text }]} numberOfLines={2}>
              {top.body}
            </Text>
          </View>
          {top.cta ? (
            <View style={[styles.cta, { backgroundColor: look.button }, look === MAINTENANCE && styles.ctaOutline]}>
              <Text style={[styles.ctaText, { color: look.buttonText }]}>{top.cta}</Text>
            </View>
          ) : null}
        </Pressable>
        {top.surface !== 'urgent' && (
          <Pressable
            onPress={() => void InboxStore.dismiss(top.id)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            hitSlop={6}
            style={[styles.close, { backgroundColor: look.closeBg }]}
          >
            <Ionicons name="close" size={14} color={look.closeIcon} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative' },
  wrapPeek: { paddingBottom: 8 },
  peek: { position: 'absolute', height: 20 },
  peekBack: { left: 18, right: 18, bottom: 0, borderRadius: 14, backgroundColor: '#E8EEFB' },
  peekFront: { left: 9, right: 9, bottom: 4, borderRadius: 16, backgroundColor: '#D6E0F7' },
  card: {
    zIndex: 3,
    minHeight: 64,
    borderRadius: 18,
    borderWidth: 1.5,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.1,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 4,
  },
  main: { flex: 1, minWidth: 0, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  picture: { width: 32, height: 32 },
  text: { flex: 1, minWidth: 0 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 14.5, lineHeight: 19 },
  body: { ...fontStyle('inter', 'regular'), fontSize: 12, lineHeight: 17 },
  cta: { height: 30, paddingHorizontal: 11, borderRadius: 10, justifyContent: 'center' },
  ctaOutline: { borderWidth: 1.5, borderColor: '#FDBA74' },
  ctaText: { ...fontStyle('inter', 'bold'), fontSize: 12 },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
