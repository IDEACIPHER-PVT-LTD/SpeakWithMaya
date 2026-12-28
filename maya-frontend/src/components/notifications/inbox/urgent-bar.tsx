import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';
import { useInbox } from '@/services/notifications/inbox-store';
import { stripItems } from '@/services/notifications/inbox-model';
import { runInboxAction, runSecondaryAction, secondaryAction } from './run-action';

const COLORS = {
  red: { bg: '#FEF2F2', border: '#FECACA', iconBg: '#FEE2E2', icon: '#DC2626', strong: '#B91C1C', text: '#7F1D1D', button: '#EF4444' },
  orange: { bg: '#FFF7ED', border: '#FED7AA', iconBg: '#FFEDD5', icon: '#EA580C', strong: '#C2410C', text: '#7C2D12', button: '#EA580C' },
  blue: { bg: '#EFF6FF', border: '#BFDBFE', iconBg: '#DBEAFE', icon: '#0D4EFD', strong: '#1D4ED8', text: '#1E3A8A', button: '#0D4EFD' },
};

/** Desktop: an urgent message as a full-width bar under the header; no dismiss (canvas DesktopStrip). */
export function UrgentBar() {
  const { items } = useInbox();
  const item = stripItems(items, new Date()).find((i) => i.surface === 'urgent');
  if (!item) return null;
  const second = secondaryAction(item);
  const c = item.type === 'payment_failed' ? COLORS.red : item.type === 'maintenance' ? COLORS.orange : COLORS.blue;
  return (
    <View style={[styles.bar, { backgroundColor: c.bg, borderBottomColor: c.border }]} accessibilityRole="alert">
      <View style={[styles.icon, { backgroundColor: c.iconBg }]}>
        <Ionicons name="alert-circle-outline" size={18} color={c.icon} />
      </View>
      <Text style={[styles.text, { color: c.text }]}>
        <Text style={[styles.strong, { color: c.strong }]}>{item.title}</Text> {item.body}
      </Text>
      {second ? (
        <Pressable onPress={() => runSecondaryAction(item)} accessibilityRole="button" style={[styles.button, styles.secondary, { borderColor: c.border }]}>
          <Text style={[styles.buttonText, { color: c.strong }]}>{second.label}</Text>
        </Pressable>
      ) : null}
      {item.cta ? (
        <Pressable onPress={() => runInboxAction(item)} accessibilityRole="button" style={[styles.button, { backgroundColor: c.button }]}>
          <Text style={styles.buttonText}>{item.cta}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 32, borderBottomWidth: 1 },
  icon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, ...fontStyle('inter', 'regular'), fontSize: 14 },
  strong: { ...fontStyle('inter', 'bold') },
  button: { height: 36, paddingHorizontal: 18, borderRadius: 12, justifyContent: 'center' },
  secondary: { backgroundColor: '#FFFFFF', borderWidth: 1.5 },
  buttonText: { ...fontStyle('inter', 'bold'), fontSize: 13.5, color: '#FFFFFF' },
});
