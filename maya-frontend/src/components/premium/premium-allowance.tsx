import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';

/** Small "Premium" pill for the talk-time card header. */
export function PremiumPill() {
  return (
    <View style={styles.pill}>
      <Ionicons name="diamond" size={11} color="#2B5BFF" />
      <Text style={styles.pillText}>Premium</Text>
    </View>
  );
}

export interface PremiumAllowanceProps {
  /** Hints the learner has left; undefined while loading. */
  hintsLeft?: number;
  /** 'tiles' = side by side (Home on phones); 'rows' = stacked (narrow sidebar). */
  layout?: 'tiles' | 'rows';
  compact?: boolean;
}

/**
 * Premium talk time: "Unlimited talk time" and "{n} hints left" as two small
 * items, in place of a big "Unlimited" and an always-full bar.
 */
export function PremiumAllowance({ hintsLeft, layout = 'tiles', compact = false }: PremiumAllowanceProps) {
  const rows = layout === 'rows';
  const item = [styles.item, rows ? styles.itemRow : [styles.itemTile, compact && styles.itemCompact]];
  const icon = [styles.icon, compact && styles.iconCompact];
  return (
    <View style={[rows ? styles.rows : styles.tiles, compact && styles.wrapCompact]}>
      <View style={item}>
        <View style={icon}>
          <Ionicons name="infinite" size={compact ? 16 : 18} color="#2B5BFF" />
        </View>
        <View style={styles.textCol}>
          <Text style={[styles.value, compact && styles.valueCompact]} numberOfLines={1}>Unlimited</Text>
          <Text style={styles.label} numberOfLines={1}>talk time</Text>
        </View>
      </View>
      <View style={item}>
        <View style={[icon, styles.iconHints]}>
          <Ionicons name="bulb-outline" size={compact ? 15 : 17} color="#D97706" />
        </View>
        <View style={styles.textCol}>
          <Text style={[styles.value, compact && styles.valueCompact]} numberOfLines={1}>
            {typeof hintsLeft === 'number' ? hintsLeft : '–'}
          </Text>
          <Text style={styles.label} numberOfLines={1}>hints left</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#EEF2FF',
  },
  pillText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11,
    color: '#2B5BFF',
  },
  tiles: { flexDirection: 'row', gap: 10, marginTop: 12 },
  rows: { gap: 12, marginTop: 14 },
  wrapCompact: { marginTop: 8, gap: 6 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#EEF2F7',
  },
  itemTile: { flex: 1, paddingVertical: 10, paddingHorizontal: 12 },
  // Rows sit flat on the card: no box of their own, only the coloured icon.
  itemRow: { paddingVertical: 2, backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 },
  itemCompact: { paddingVertical: 6 },
  icon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EEF2FF',
  },
  iconCompact: { width: 28, height: 28, borderRadius: 9 },
  iconHints: { backgroundColor: '#FEF3C7' },
  textCol: { flexShrink: 1 },
  value: {
    ...fontStyle('inter', 'bold'),
    fontSize: 15,
    color: '#0f172a',
  },
  valueCompact: { fontSize: 14 },
  label: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 1,
  },
});
