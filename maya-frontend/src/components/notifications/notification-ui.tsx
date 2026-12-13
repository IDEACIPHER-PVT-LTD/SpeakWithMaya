import React from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { fontStyle } from '@/theme/fonts';
import { formatHour, reminderTimeOptions } from './reminder-time';

export { REMINDER_TIMES, USUAL_TIME_LABEL, describeReminderTime, formatHour } from './reminder-time';

/** Big two-line options (popup) or compact pills (settings). */
export function ReminderTimePicker({
  value,
  onChange,
  variant,
}: {
  /** null = "My usual time". */
  value: number | null;
  onChange: (hour: number | null) => void;
  variant: 'cards' | 'pills';
}) {
  const options = reminderTimeOptions(value);
  return (
    <View accessibilityRole="radiogroup" style={variant === 'cards' ? styles.cardGrid : styles.pillRow}>
      {options.map((o) => {
        const selected = o.hour === value;
        const key = o.hour ?? 'usual';
        if (variant === 'pills') {
          return (
            <Pressable
              key={key}
              onPress={() => onChange(o.hour)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              style={({ pressed }) => [styles.pill, selected && styles.pillOn, pressed && { opacity: 0.8 }]}
            >
              <Text style={[styles.pillText, selected && styles.pillTextOn]}>{o.hour === null ? o.label : formatHour(o.hour)}</Text>
            </Pressable>
          );
        }
        if (o.hour === null) {
          return (
            <Pressable
              key={key}
              onPress={() => onChange(null)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={o.label}
              style={({ pressed }) => [styles.timeCard, styles.timeCardWide, selected && styles.timeCardOn, pressed && { opacity: 0.85 }]}
            >
              <Text style={styles.timeLabel}>{o.label}</Text>
            </Pressable>
          );
        }
        const hour = o.hour;
        return (
          <Pressable
            key={key}
            onPress={() => onChange(hour)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${o.label ?? ''} ${formatHour(hour)}`.trim()}
            style={({ pressed }) => [styles.timeCard, selected && styles.timeCardOn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.timeLabel}>{o.label ?? 'Your time'}</Text>
            <Text style={styles.timeValue}>{formatHour(hour)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function CheckLine({ children }: { children: string }) {
  return (
    <View style={styles.checkLine}>
      <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
        <Circle cx={12} cy={12} r={10} fill="#EFF6FF" />
        <Path d="M8 12.5l2.6 2.5L16 9.5" stroke="#0D4EFD" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
      <Text style={styles.checkText}>{children}</Text>
    </View>
  );
}

export function NumberedStep({ n, children, right }: { n: number; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={styles.step}>
      <View style={styles.stepNum}>
        <Text style={styles.stepNumText}>{n}</Text>
      </View>
      <Text style={styles.stepText}>{children}</Text>
      {right}
    </View>
  );
}

/** Steps to unblock notifications, which differ between phones and browsers. */
export function unblockSteps(): string[] {
  if (Platform.OS === 'web') {
    return ['Click the lock or settings icon next to the web address', 'Find Notifications', 'Choose Allow, then reload the page'];
  }
  return ['Tap Open settings below', 'Open Notifications', 'Turn on Allow notifications'];
}

export function canOpenSystemSettings(): boolean {
  return Platform.OS !== 'web';
}

export function openSystemSettings(): void {
  Linking.openSettings().catch(() => {});
}

/** On/off switch drawn to match the app (the native Switch looks different on each platform). */
export function MayaSwitch({
  value,
  onChange,
  label,
  disabled,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={() => !disabled && onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      hitSlop={8}
      style={[styles.track, value ? styles.trackOn : styles.trackOff, disabled && { opacity: 0.5 }]}
    >
      <View style={[styles.knob, value ? { alignSelf: 'flex-end' } : { alignSelf: 'flex-start' }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timeCard: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    margin: 1,
  },
  /** "My usual time" takes the whole first row above the four times. */
  timeCardWide: { flexBasis: '100%' },
  timeCardOn: { borderWidth: 2, borderColor: '#0D4EFD', backgroundColor: '#EFF6FF', margin: 0 },
  timeLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#0C1B33' },
  timeValue: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748B', marginTop: 2 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { minHeight: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: '#F1F5F9', justifyContent: 'center' },
  pillOn: { backgroundColor: '#0D4EFD' },
  pillText: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#334155' },
  pillTextOn: { color: '#FFFFFF' },
  checkLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkText: { ...fontStyle('inter', 'regular'), fontSize: 13.5, color: '#334155', flex: 1 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepNum: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#0D4EFD', alignItems: 'center', justifyContent: 'center' },
  stepNumText: { ...fontStyle('outfit', 'bold'), fontSize: 13, color: '#FFFFFF' },
  stepText: { ...fontStyle('inter', 'regular'), fontSize: 14.5, lineHeight: 20, color: '#0C1B33', flex: 1 },
  track: { width: 48, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' },
  trackOn: { backgroundColor: '#0D4EFD' },
  trackOff: { backgroundColor: '#CBD5E1' },
  knob: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    ...Platform.select({
      web: { boxShadow: '0 1px 3px rgba(15,23,42,0.25)' } as any,
      default: { elevation: 2 },
    }),
  },
});
