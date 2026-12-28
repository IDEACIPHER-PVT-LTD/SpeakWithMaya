import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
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

const MIC_OPTIONS: {
  value: MicSensitivity;
  label: string;
  sub: string;
  icon: 'home-outline' | 'cafe-outline';
}[] = [
  { value: 'quiet', label: 'Quiet Room', sub: 'High sensitivity', icon: 'home-outline' },
  { value: 'noisy', label: 'Noisy Room', sub: 'Filters background', icon: 'cafe-outline' },
];

function ModernToggle({
  value,
  onValueChange,
  accessibilityLabel,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
}) {
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(anim, {
      toValue: value ? 1 : 0,
      useNativeDriver: true,
      speed: 22,
      bounciness: 6,
    }).start();
  }, [value, anim]);

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 20],
  });

  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={accessibilityLabel}
      hitSlop={8}
      style={({ pressed }) => [
        styles.toggleTrack,
        value ? styles.toggleTrackOn : styles.toggleTrackOff,
        pressed && styles.togglePressed,
      ]}
    >
      <Animated.View
        style={[
          styles.toggleThumb,
          { transform: [{ translateX }] },
        ]}
      />
    </Pressable>
  );
}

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
              : [styles.sheetMobile, { paddingBottom: Math.max(insets.bottom, 22) }],
          ]}
        >
          {!isDesktop && <View style={styles.dragHandle} />}

          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <View style={styles.headerIconBadge}>
                <Feather name="sliders" size={18} color="#2563EB" />
              </View>
              <View style={styles.headerTextCol}>
                <Text style={styles.title}>Call Settings</Text>
                <Text style={styles.subtitle}>Synced to your account for future calls</Text>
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
              <Feather name="x" size={18} color="#475569" />
            </Pressable>
          </View>

          {/* 1. Maya Speaking Speed */}
          <View style={styles.section}>
            <View style={styles.sectionLabelRow}>
              <Ionicons name="speedometer-outline" size={15} color="#64748B" />
              <Text style={styles.sectionLabel}>Maya Speaking Speed</Text>
            </View>
            <View style={styles.segmentedTrack}>
              {SPEED_OPTIONS.map((opt) => {
                const active = settings.speakingSpeed === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => onChange({ speakingSpeed: opt.value })}
                    style={({ pressed }) => [
                      styles.segmentPill,
                      active && styles.segmentPillActive,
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

          {/* 2. Room Environment */}
          <View style={styles.section}>
            <View style={styles.sectionLabelRow}>
              <Feather name="mic" size={14} color="#64748B" />
              <Text style={styles.sectionLabel}>Room Environment</Text>
            </View>
            <View style={styles.segmentedTrack}>
              {MIC_OPTIONS.map((opt) => {
                const active = settings.micSensitivity === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => onChange({ micSensitivity: opt.value })}
                    style={({ pressed }) => [
                      styles.segmentPill,
                      styles.segmentPillRow,
                      active && styles.segmentPillActive,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <View
                      style={[
                        styles.segmentIconWrap,
                        active && styles.segmentIconWrapActive,
                      ]}
                    >
                      <Ionicons
                        name={opt.icon}
                        size={16}
                        color={active ? '#2563EB' : '#64748B'}
                      />
                    </View>
                    <View style={styles.segmentTextCol}>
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
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 3. Toggles */}
          <View style={styles.togglesCard}>
            <Pressable
              onPress={() => onChange({ showSubtitles: !settings.showSubtitles })}
              style={({ pressed }) => [
                styles.toggleRow,
                pressed && styles.toggleRowPressed,
              ]}
            >
              <View style={styles.toggleInfo}>
                <View style={styles.toggleIconWrap}>
                  <Ionicons name="chatbox-ellipses-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>Live Captions</Text>
                  <Text style={styles.toggleDesc}>Show Maya&apos;s words on screen</Text>
                </View>
              </View>
              <ModernToggle
                value={settings.showSubtitles}
                onValueChange={(val) => onChange({ showSubtitles: val })}
                accessibilityLabel="Live Captions"
              />
            </Pressable>

            <View style={styles.toggleDivider} />

            <Pressable
              onPress={() => onChange({ soundEffectsEnabled: !settings.soundEffectsEnabled })}
              style={({ pressed }) => [
                styles.toggleRow,
                pressed && styles.toggleRowPressed,
              ]}
            >
              <View style={styles.toggleInfo}>
                <View style={styles.toggleIconWrap}>
                  <Ionicons name="volume-medium-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>In-Call Sound Effects</Text>
                  <Text style={styles.toggleDesc}>Chimes when connecting & ending</Text>
                </View>
              </View>
              <ModernToggle
                value={settings.soundEffectsEnabled}
                onValueChange={(val) => onChange({ soundEffectsEnabled: val })}
                accessibilityLabel="In-Call Sound Effects"
              />
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.42)',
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
    paddingHorizontal: 22,
    paddingTop: 12,
    borderWidth: 1,
    borderColor: 'rgba(226, 232, 240, 0.9)',
    ...Platform.select({
      web: {
        boxShadow: '0 24px 56px rgba(15, 23, 42, 0.18)',
      },
      default: {
        elevation: 14,
      },
    }),
  },
  sheetMobile: {
    width: '100%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  sheetDesktop: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 28,
    paddingBottom: 24,
    paddingTop: 22,
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  headerTextCol: {
    flex: 1,
  },
  headerIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#0F172A',
    letterSpacing: -0.2,
  },
  subtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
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
    marginBottom: 18,
  },
  sectionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  sectionLabel: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12.5,
    color: '#475569',
    letterSpacing: 0.1,
  },
  segmentedTrack: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 16,
    padding: 4,
    gap: 4,
  },
  segmentPill: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentPillRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 9,
    paddingHorizontal: 12,
  },
  segmentPillActive: {
    backgroundColor: '#FFFFFF',
    ...Platform.select({
      web: {
        boxShadow: '0 2px 8px rgba(15, 23, 42, 0.08)',
      },
      default: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 4,
        elevation: 2,
      },
    }),
  },
  segmentIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentIconWrapActive: {
    backgroundColor: '#EFF6FF',
  },
  segmentTextCol: {
    flex: 1,
  },
  segmentTitle: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13.5,
    color: '#475569',
  },
  segmentTitleActive: {
    color: '#0F172A',
  },
  segmentSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
  },
  segmentSubActive: {
    color: '#2563EB',
  },
  togglesCard: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    overflow: 'hidden',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 14,
    gap: 12,
  },
  toggleRowPressed: {
    backgroundColor: '#F1F5F9',
  },
  toggleInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
  },
  toggleIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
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
    marginHorizontal: 14,
  },
  toggleTrack: {
    width: 48,
    height: 28,
    borderRadius: 14,
    padding: 3,
    justifyContent: 'center',
  },
  toggleTrackOn: {
    backgroundColor: '#2563EB',
  },
  toggleTrackOff: {
    backgroundColor: '#CBD5E1',
  },
  togglePressed: {
    opacity: 0.9,
  },
  toggleThumb: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    ...Platform.select({
      web: {
        boxShadow: '0 1px 4px rgba(15, 23, 42, 0.22)',
      },
      default: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.22,
        shadowRadius: 3,
        elevation: 2,
      },
    }),
  },
});
