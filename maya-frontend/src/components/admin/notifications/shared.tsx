import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';

/** Same look as Admin › Plans & Hints. */

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={adminStyles.field}>
      <Text style={adminStyles.fieldLabel}>{label}</Text>
      {children}
      {!!hint && <Text style={adminStyles.fieldHint}>{hint}</Text>}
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
            style={[adminStyles.chip, on && adminStyles.chipOn]}
          >
            <Text style={[adminStyles.chipText, on && adminStyles.chipTextOn]}>{o.label}</Text>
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

export const adminStyles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', padding: 18 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  cardTitle: { ...fontStyle('inter', 'bold'), fontSize: 16, color: '#0f172a' },
  cardSub: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#64748b', marginBottom: 14, lineHeight: 19 },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  field: { flexGrow: 1, flexBasis: 220, minWidth: 180, marginTop: 12 },
  fieldLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 12.5, color: '#334155', marginBottom: 6 },
  fieldHint: { ...fontStyle('inter', 'regular'), fontSize: 11.5, color: '#94a3b8', marginTop: 4 },
  input: {
    height: 40,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#fff',
  },
  multi: { height: 76, paddingTop: 9, textAlignVertical: 'top' },
  short: { maxWidth: 220 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, height: 34, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#f8fafc' },
  chipOn: { borderColor: '#0d9488', backgroundColor: '#f0fdfa' },
  chipText: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#475569' },
  chipTextOn: { ...fontStyle('inter', 'semiBold'), color: '#0f766e' },
  inlineError: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#dc2626', marginTop: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 16 },
  countText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#0f766e', marginRight: 'auto' },
  btnPrimary: { minWidth: 110, height: 40, paddingHorizontal: 16, borderRadius: 8, backgroundColor: '#0d9488', alignItems: 'center', justifyContent: 'center' },
  btnPrimaryText: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#fff' },
  btnGhost: { height: 40, paddingHorizontal: 14, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  btnGhostText: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#475569' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  toggle: { width: 40, height: 22, borderRadius: 11, backgroundColor: '#cbd5e1', padding: 2 },
  toggleOn: { backgroundColor: '#0d9488' },
  toggleKnob: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff' },
  toggleKnobOn: { transform: [{ translateX: 18 }] },
  toggleText: { ...fontStyle('inter', 'medium'), fontSize: 13, color: '#334155' },
  row: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  rowTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 14.5, color: '#0f172a' },
  rowMeta: { ...fontStyle('inter', 'regular'), fontSize: 12.5, color: '#64748b', marginTop: 2, lineHeight: 18 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, borderWidth: 1, alignSelf: 'flex-start' },
  pillText: { ...fontStyle('inter', 'semiBold'), fontSize: 11.5 },
  empty: { ...fontStyle('inter', 'regular'), fontSize: 13, color: '#94a3b8', paddingVertical: 10 },
  group: { ...fontStyle('inter', 'semiBold'), fontSize: 12.5, color: '#64748b', marginTop: 14, marginBottom: 2 },
});
