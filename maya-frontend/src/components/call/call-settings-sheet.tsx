import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fontStyle } from '@/theme/fonts';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import {
  CallSettings,
  MicSensitivity,
  SpeakingSpeed,
} from '@/services/store/call-settings-store';

interface CallSettingsSheetProps {
  visible: boolean;
  onClose: () => void;
  settings: CallSettings;
  onChange: (patch: Partial<CallSettings>) => void;
}

const SPEED_OPTIONS: { value: SpeakingSpeed; label: string; sub: string }[] = [
  { value: 0.85, label: '0.85x', sub: 'Slow' },
  { value: 1, label: '1.0x', sub: 'Normal' },
  { value: 1.15, label: '1.15x', sub: 'Fast' },
];

const MIC_OPTIONS: { value: MicSensitivity; label: string; sub: string }[] = [
  { value: 'quiet', label: 'Quiet Room', sub: 'High sensitivity' },
  { value: 'noisy', label: 'Noisy Room', sub: 'Filters background' },
];

export function CallSettingsSheet({
  visible,
  onClose,
  settings,
  onChange,
}: CallSettingsSheetProps) {
  const { isDesktop } = useBreakpoint();
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View
        style={[
          styles.overlay,
          isDesktop ? styles.overlayDesktop : styles.overlayMobile,
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close call settings"
        />

        <View
          style={[
            styles.sheet,
            isDesktop
              ? styles.sheetDesktop
              : [styles.sheetMobile, { paddingBottom: Math.max(insets.bottom, 20) }],
          ]}
        >
          {!isDesktop && <View style={styles.dragHandle} />}

          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <View style={styles.headerIconBadge}>
                <Feather name="sliders" size={18} color="#2563EB" />
              </View>
              <View>
                <Text style={styles.title}>Call Settings</Text>
                <Text style={styles.subtitle}>Saved to your account for future calls</Text>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButton,
                pressed && styles.pressed,
              ]}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Feather name="x" size={20} color="#64748B" />
            </Pressable>
          </View>

          {/* 1. Maya Speaking Speed */}
          <View style={styles.section}>
            <View style={styles.sectionLabelRow}>
              <Ionicons name="speedometer-outline" size={16} color="#475569" />
              <Text style={styles.sectionLabel}>Maya Speaking Speed</Text>
            </View>
            <View style={styles.segmentedRow}>
              {SPEED_OPTIONS.map((opt) => {
                const active = settings.speakingSpeed === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => onChange({ speakingSpeed: opt.value })}
                    style={({ pressed }) => [
                      styles.segmentItem,
                      active && styles.segmentItemActive,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text
                      style={[
                        styles.segmentTitle,
                        active && styles.segmentTitleActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                    <Text
                      style={[
                        styles.segmentSub,
                        active && styles.segmentSubActive,
                      ]}
                    >
                      {opt.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 2. Room Environment / Mic Sensitivity */}
          <View style={styles.section}>
            <View style={styles.sectionLabelRow}>
              <Feather name="mic" size={16} color="#475569" />
              <Text style={styles.sectionLabel}>Room Environment</Text>
            </View>
            <View style={styles.segmentedRow}>
              {MIC_OPTIONS.map((opt) => {
                const active = settings.micSensitivity === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => onChange({ micSensitivity: opt.value })}
                    style={({ pressed }) => [
                      styles.segmentItem,
                      active && styles.segmentItemActive,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <Text
                      style={[
                        styles.segmentTitle,
                        active && styles.segmentTitleActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                    <Text
                      style={[
                        styles.segmentSub,
                        active && styles.segmentSubActive,
                      ]}
                    >
                      {opt.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 3. Toggles */}
          <View style={styles.togglesCard}>
            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <View style={styles.toggleIconWrap}>
                  <Ionicons name="chatbox-ellipses-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>Live Captions</Text>
                  <Text style={styles.toggleDesc}>Show Maya&apos;s words on screen</Text>
                </View>
              </View>
              <Switch
                value={settings.showSubtitles}
                onValueChange={(val) => onChange({ showSubtitles: val })}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={settings.showSubtitles ? '#2563EB' : '#F8FAFC'}
                ios_backgroundColor="#CBD5E1"
              />
            </View>

            <View style={styles.toggleDivider} />

            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <View style={styles.toggleIconWrap}>
                  <Ionicons name="volume-medium-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>In-Call Sound Effects</Text>
                  <Text style={styles.toggleDesc}>Chimes when connecting & ending</Text>
                </View>
              </View>
              <Switch
                value={settings.soundEffectsEnabled}
                onValueChange={(val) => onChange({ soundEffectsEnabled: val })}
                trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                thumbColor={settings.soundEffectsEnabled ? '#2563EB' : '#F8FAFC'}
                ios_backgroundColor="#CBD5E1"
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  overlayMobile: {
    justifyContent: 'flex-end',
  },
  overlayDesktop: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingTop: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...Platform.select({
      web: {
        boxShadow: '0 20px 48px rgba(15, 23, 42, 0.18)',
      },
      default: {
        elevation: 12,
      },
    }),
  },
  sheetMobile: {
    width: '100%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  sheetDesktop: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 24,
    paddingBottom: 24,
    paddingTop: 20,
  },
  dragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  headerIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#0F172A',
  },
  subtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  closeButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
  section: {
    marginBottom: 16,
  },
  sectionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  sectionLabel: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#334155',
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
  },
  segmentItemActive: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
  },
  segmentTitle: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#1E293B',
  },
  segmentTitleActive: {
    color: '#1D4ED8',
  },
  segmentSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  segmentSubActive: {
    color: '#3B82F6',
  },
  togglesCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: 12,
  },
  toggleInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  toggleIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleTextCol: {
    flex: 1,
  },
  toggleTitle: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 14,
    color: '#0F172A',
  },
  toggleDesc: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  toggleDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
  },
});
