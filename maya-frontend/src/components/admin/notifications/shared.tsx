import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';

/**
 * Building blocks for Admin › Notifications, in the admin teal look. Spacing comes from the gap
 * of the container (16 inside a card, 20 between cards), never from margins on single fields.
 */

export const TEAL = '#0d9488';
export const TEAL_DARK = '#0f766e';

/** A label above its input. Takes only the height it needs. */
export function Field({ label, hint, aside, children, style }: { label: string; hint?: string; aside?: React.ReactNode; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[adminStyles.field, style]}>
      <View style={adminStyles.fieldLabelRow}>
        <Text style={adminStyles.fieldLabel}>{label}</Text>
        {aside}
      </View>
      {children}
      {!!hint && <Text style={adminStyles.fieldHint}>{hint}</Text>}
    </View>
  );
}

/** Side by side when there is room, stacked on a phone. Each child gets an equal share. */
export function Columns({ stacked, children, gap = 16 }: { stacked: boolean; children: React.ReactNode; gap?: number }) {
  return (
    <View style={{ flexDirection: stacked ? 'column' : 'row', gap, alignItems: stacked ? 'stretch' : 'flex-start' }}>
      {React.Children.toArray(children).map((c, i) => (
        <View key={i} style={stacked ? undefined : { flex: 1, minWidth: 0 }}>
          {c}
        </View>
      ))}
    </View>
  );
}

export function Chips<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={adminStyles.chips}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value || 'none'}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [adminStyles.chip, on && adminStyles.chipOn, pressed && { opacity: 0.8 }]}
          >
            <Text style={[adminStyles.chipText, on && adminStyles.chipTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One choice out of a few, as a single control (language, tabs). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={adminStyles.segment} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => !on && onChange(o.value)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled }}
            style={({ pressed }) => [adminStyles.segmentItem, on && adminStyles.segmentItemOn, pressed && !on && { opacity: 0.7 }]}
          >
            <Text style={[adminStyles.segmentText, on && adminStyles.segmentTextOn]}>{o.label}</Text>
            {o.count !== undefined && (
              <View style={[adminStyles.segmentCount, on && adminStyles.segmentCountOn]}>
                <Text style={[adminStyles.segmentCountText, on && { color: TEAL_DARK }]}>{o.count}</Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Toggle({ on, onPress, label, disabled }: { on: boolean; onPress: () => void; label: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      style={[adminStyles.toggleRow, disabled && { opacity: 0.5 }]}
    >
      <View style={[adminStyles.toggle, on && adminStyles.toggleOn]}>
        <View style={[adminStyles.toggleKnob, on && adminStyles.toggleKnobOn]} />
      </View>
      <Text style={adminStyles.toggleText}>{label}</Text>
    </Pressable>
  );
}

const TONES = {
  neutral: { bg: '#f1f5f9', color: '#475569' },
  teal: { bg: '#ccfbf1', color: TEAL_DARK },
  red: { bg: '#fee2e2', color: '#b91c1c' },
  amber: { bg: '#fef3c7', color: '#92400e' },
} as const;

export function Tag({ label, tone = 'neutral' }: { label: string; tone?: keyof typeof TONES }) {
  const t = TONES[tone];
  return (
    <View style={[adminStyles.tag, { backgroundColor: t.bg }]}>
      <Text style={[adminStyles.tagText, { color: t.color }]}>{label}</Text>
    </View>
  );
}

export function CardHeader({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <View style={adminStyles.cardHeader}>
      <View style={{ flex: 1, minWidth: 200, gap: 4 }}>
        <Text style={adminStyles.cardTitle}>{title}</Text>
        {!!sub && <Text style={adminStyles.cardSub}>{sub}</Text>}
      </View>
      {right}
    </View>
  );
}

/** A centred pop-up for admin forms; the backdrop and ✕ close it. */
export function AdminModal({ visible, title, sub, onClose, children, width = 760 }: { visible: boolean; title: string; sub?: string; onClose: () => void; children: React.ReactNode; width?: number }) {
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={adminStyles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[adminStyles.modalCard, { maxWidth: width }]}>
          <View style={adminStyles.modalHead}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={adminStyles.modalTitle}>{title}</Text>
              {!!sub && <Text style={adminStyles.cardSub}>{sub}</Text>}
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={({ pressed }) => [adminStyles.modalClose, pressed && { opacity: 0.6 }]}>
              <Feather name="x" size={18} color="#475569" />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={adminStyles.modalBody} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export const adminStyles = StyleSheet.create({
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  modalCard: { width: '100%', maxHeight: '92%', backgroundColor: '#fff', borderRadius: 18, overflow: 'hidden' },
  modalHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 22, paddingTop: 20, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  modalTitle: { ...fontStyle('inter', 'bold'), fontSize: 18, color: '#0f172a' },
  modalClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#f1f5f9', alignItems: 'center', justifyContent: 'center' },
  modalBody: { padding: 22, gap: 18 },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#e2e8f0', padding: 20, gap: 16 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 },
  cardTitle: { ...fontStyle('inter', 'bold'), fontSize: 16, color: '#0f172a' },
  cardSub: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#64748b', lineHeight: 19 },
  divider: { height: 1, backgroundColor: '#f1f5f9' },

  field: { gap: 6 },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  fieldLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#334155' },
  fieldHint: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94a3b8', lineHeight: 17 },
  input: {
    height: 42,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#fff',
  },
  multi: { height: 84, paddingTop: 10, textAlignVertical: 'top' },
  short: { maxWidth: 200 },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, height: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#fff' },
  chipOn: { borderColor: TEAL, backgroundColor: '#f0fdfa' },
  chipText: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#475569' },
  chipTextOn: { ...fontStyle('inter', 'semiBold'), color: TEAL_DARK },

  segment: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', backgroundColor: '#f1f5f9', borderRadius: 12, padding: 4, gap: 4 },
  segmentItem: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 36, paddingHorizontal: 14, borderRadius: 9 },
  segmentItemOn: { backgroundColor: '#fff', shadowColor: '#0f172a', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { ...fontStyle('inter', 'medium'), fontSize: 13.5, color: '#64748b' },
  segmentTextOn: { ...fontStyle('inter', 'semiBold'), color: '#0f172a' },
  segmentCount: { minWidth: 22, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: '#e2e8f0', alignItems: 'center', justifyContent: 'center' },
  segmentCountOn: { backgroundColor: '#ccfbf1' },
  segmentCountText: { ...fontStyle('inter', 'semiBold'), fontSize: 11.5, color: '#475569' },

  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, alignSelf: 'flex-start' },
  tagText: { ...fontStyle('inter', 'semiBold'), fontSize: 11.5 },

  inlineError: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#dc2626' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  btnPrimary: { minWidth: 110, height: 42, paddingHorizontal: 18, borderRadius: 10, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' },
  btnPrimaryText: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#fff' },
  btnGhost: { height: 42, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#fff' },
  btnGhostText: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#475569' },

  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  toggle: { width: 40, height: 22, borderRadius: 11, backgroundColor: '#cbd5e1', padding: 2 },
  toggleOn: { backgroundColor: TEAL },
  toggleKnob: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff' },
  toggleKnobOn: { transform: [{ translateX: 18 }] },
  toggleText: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#334155' },

  rowTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 14.5, color: '#0f172a' },
  rowMeta: { ...fontStyle('inter', 'regular'), fontSize: 12.5, color: '#64748b', lineHeight: 18 },
  empty: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#94a3b8', paddingVertical: 24, textAlign: 'center' },
});
