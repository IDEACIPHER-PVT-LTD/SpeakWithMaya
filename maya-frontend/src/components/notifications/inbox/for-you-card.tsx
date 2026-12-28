import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';
import { useInbox } from '@/services/notifications/inbox-store';
import { stripItems, type InboxItem } from '@/services/notifications/inbox-model';
import { runInboxAction } from './run-action';
import { visualFor } from './inbox-visuals';

/** The For-you messages shown on desktop Home; empty means no card (the hero keeps its width). */
export function forYouItems(items: InboxItem[], now: Date): InboxItem[] {
  return stripItems(items, now).filter((i) => i.surface === 'foryou');
}

/** Desktop: "For you" beside the hero, at the hero's height, with arrows and dots (canvas DesktopStrip). */
export function ForYouCard({ style }: { style?: StyleProp<ViewStyle> }) {
  const { items } = useInbox();
  const list = forYouItems(items, new Date());
  const [index, setIndex] = useState(0);
  if (!list.length) return null;
  const i = ((index % list.length) + list.length) % list.length;
  const item = list[i];
  const visual = visualFor(item.type);
  return (
    <View style={[styles.card, style]}>
      <View style={styles.head}>
        <Text style={styles.heading}>For you</Text>
        {list.length > 1 && (
          <View style={styles.arrows}>
            <Pressable onPress={() => setIndex(i - 1)} accessibilityRole="button" accessibilityLabel="Previous" style={styles.arrow}>
              <Ionicons name="chevron-back" size={14} color="#475569" />
            </Pressable>
            <Pressable onPress={() => setIndex(i + 1)} accessibilityRole="button" accessibilityLabel="Next" style={styles.arrow}>
              <Ionicons name="chevron-forward" size={14} color="#475569" />
            </Pressable>
          </View>
        )}
      </View>
      <View style={styles.middle}>
        <View style={[styles.tile, { backgroundColor: visual.tint }]}>
          <Image source={visual.image} style={styles.picture} resizeMode="contain" />
        </View>
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={3}>
            {item.title}
          </Text>
          <Text style={styles.body} numberOfLines={3}>
            {item.body}
          </Text>
        </View>
      </View>
      <View style={styles.foot}>
        {item.cta ? (
          <Pressable onPress={() => runInboxAction(item)} accessibilityRole="button" style={styles.cta}>
            <Text style={styles.ctaText}>{item.cta}</Text>
          </Pressable>
        ) : (
          <View style={styles.ctaSpace} />
        )}
        {list.length > 1 && (
          <View style={styles.dots}>
            {list.map((d, k) => (
              <View key={d.id} style={[styles.dot, k === i && styles.dotOn]} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { minWidth: 250, borderRadius: 24, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#e2e8f0', paddingVertical: 18, paddingHorizontal: 20 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
  heading: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: '#0f172a' },
  arrows: { flexDirection: 'row', gap: 6 },
  arrow: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  middle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 },
  tile: { width: 88, height: 88, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  picture: { width: 72, height: 72 },
  text: { flex: 1, minWidth: 0, gap: 4 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 17, lineHeight: 21, color: '#0f172a' },
  body: { ...fontStyle('inter', 'regular'), fontSize: 13, lineHeight: 19, color: '#64748b' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cta: { flex: 1, height: 42, borderRadius: 14, borderWidth: 1.5, borderColor: '#2B5BFF', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  ctaText: { ...fontStyle('inter', 'bold'), fontSize: 13.5, color: '#2B5BFF' },
  ctaSpace: { flex: 1 },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#CBD5E1' },
  dotOn: { width: 16, backgroundColor: '#0D4EFD' },
});
