import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { timeLabel, type InboxItem } from '@/services/notifications/inbox-model';
import { visualFor } from './inbox-visuals';

/** One message in the bell (canvas Main board row). */
export function InboxRow({ item, now, onPress }: { item: InboxItem; now: Date; onPress: (item: InboxItem) => void }) {
  const visual = visualFor(item.type);
  return (
    <Pressable
      onPress={() => onPress(item)}
      accessibilityRole="button"
      accessibilityLabel={`${item.read ? '' : 'Unread. '}${item.title}. ${item.body}`}
      style={({ pressed }) => [styles.row, !item.read && styles.unread, pressed && styles.pressed]}
    >
      <View style={[styles.tile, { backgroundColor: visual.tint }]}>
        <Image source={visual.image} style={styles.picture} resizeMode="contain" />
      </View>
      <View style={styles.text}>
        <View style={styles.head}>
          <Text style={styles.title} numberOfLines={2}>
            {item.title}
          </Text>
          <Text style={styles.time}>{timeLabel(item.createdAt, now)}</Text>
        </View>
        <Text style={styles.body}>{item.body}</Text>
      </View>
      {item.read ? <View style={styles.dotSpace} /> : <View style={styles.dot} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 12, borderRadius: 16, backgroundColor: '#FFFFFF', marginBottom: 6 },
  unread: { backgroundColor: '#F5F8FF' },
  pressed: { opacity: 0.85 },
  tile: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  picture: { width: 36, height: 36 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  title: { flex: 1, ...fontStyle('outfit', 'semiBold'), fontSize: 15, color: '#0f172a' },
  time: { ...fontStyle('inter', 'regular'), fontSize: 11, color: '#94a3b8' },
  body: { ...fontStyle('inter', 'regular'), fontSize: 13, lineHeight: 18, color: '#475569' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#0D4EFD', marginTop: 6 },
  dotSpace: { width: 8 },
});
