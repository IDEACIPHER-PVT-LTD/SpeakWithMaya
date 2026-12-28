import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fontStyle } from '@/theme/fonts';
import { PlanModalFrame } from '@/components/premium/plan-modal-frame';
import { mayaAlert } from '@/components/ui/alert-modal';
import {
  enablePush,
  getPushPermission,
  needsHomeScreenInstall,
  type PushPermission,
} from '@/services/notifications/push';
import {
  getEmailPreferences,
  getPreferences,
  updateEmailPreferences,
  updatePreferences,
  type EmailPreferences,
  type NotificationPreferences,
} from '@/services/notifications/notifications-api';
import { ReminderAsk } from '@/services/notifications/reminder-ask';
import { MayaSwitch, ReminderTimePicker, canOpenSystemSettings, openSystemSettings } from './notification-ui';

type Device = 'on' | 'off' | 'blocked' | 'iphone' | 'unsupported';

function toDevice(p: PushPermission): Device {
  if (p === 'granted') return 'on';
  if (p === 'denied') return 'blocked';
  if (p === 'default') return 'off';
  return needsHomeScreenInstall() ? 'iphone' : 'unsupported';
}

type PrefPatch = Partial<Omit<NotificationPreferences, 'offersConsentAt'>>;

/** Account › Notifications: this device's permission plus the three message types and the reminder time. */
export function NotificationsSettingsModal({ visible }: { visible: boolean }) {
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [emailPrefs, setEmailPrefs] = useState<EmailPreferences | null>(null);
  const [device, setDevice] = useState<Device | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [turningOn, setTurningOn] = useState(false);

  const load = useCallback(() => {
    getPushPermission().then((p) => setDevice(toDevice(p)));
    getPreferences()
      .then((p) => {
        setPrefs(p);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true));
    // Email switches are extra: if they fail to load, the section is simply hidden.
    getEmailPreferences()
      .then(setEmailPrefs)
      .catch(() => setEmailPrefs(null));
  }, []);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const retry = () => {
    setLoadFailed(false);
    load();
  };

  const close = () => ReminderAsk.close();

  const change = async (patch: PrefPatch) => {
    if (!prefs) return;
    const before = prefs;
    setPrefs({ ...prefs, ...patch });
    try {
      setPrefs(await updatePreferences(patch, 'settings'));
    } catch {
      setPrefs(before);
      mayaAlert.toast('Could not save that change. Please try again.', 'error');
    }
  };

  const changeEmail = async (patch: Partial<EmailPreferences>) => {
    if (!emailPrefs) return;
    const before = emailPrefs;
    setEmailPrefs({ ...emailPrefs, ...patch });
    try {
      setEmailPrefs(await updateEmailPreferences(patch));
    } catch {
      setEmailPrefs(before);
      mayaAlert.toast('Could not save that change. Please try again.', 'error');
    }
  };

  const turnOn = async () => {
    setTurningOn(true);
    const p = await enablePush();
    setTurningOn(false);
    setDevice(toDevice(p));
    if (p === 'granted' || p === 'denied') ReminderAsk.markDone();
  };

  return (
    <PlanModalFrame
      visible={visible}
      onClose={close}
      maxWidth={520}
      header={
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">
            Notifications
          </Text>
        </View>
      }
    >
      <View style={styles.body}>

        {device === 'on' && (
          <View style={[styles.banner, styles.bannerOn]}>
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
              <Circle cx={12} cy={12} r={10} fill="#10B981" />
              <Path d="M8 12.5l2.6 2.5L16 9.5" stroke="#FFFFFF" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
            <Text style={styles.bannerOnText}>Notifications are on for this device.</Text>
          </View>
        )}
        {device === 'off' && (
          <View style={[styles.banner, styles.bannerCard]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>Notifications are off on this device</Text>
              <Text style={styles.bannerText}>Turn them on to get the reminders you choose below.</Text>
              <Pressable
                onPress={turnOn}
                disabled={turningOn}
                accessibilityRole="button"
                style={({ pressed }) => [styles.bannerButton, pressed && { opacity: 0.85 }]}
              >
                {turningOn ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.bannerButtonText}>Turn on notifications</Text>}
              </Pressable>
            </View>
          </View>
        )}
        {device === 'blocked' && (
          <View style={[styles.banner, styles.bannerWarn]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.bannerTitle, { color: '#7C2D12' }]}>{"Your device is blocking Maya's notifications"}</Text>
              <Text style={[styles.bannerText, { color: '#9A3412' }]}>{canOpenSystemSettings()
                  ? 'Open settings, then Notifications, and allow them for SpeakWithMaya.'
                  : "In your browser's site settings for this page, set Notifications to Allow, then reload."}</Text>
              {canOpenSystemSettings() && (
                <Pressable
                  onPress={openSystemSettings}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.bannerButtonOutline, pressed && { opacity: 0.85 }]}
                >
                  <Text style={styles.bannerButtonOutlineText}>Open settings</Text>
                </Pressable>
              )}
            </View>
          </View>
        )}
        {device === 'iphone' && (
          <View style={[styles.banner, styles.bannerInfo]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>On iPhone, add Maya to your Home Screen first</Text>
              <Text style={styles.bannerText}>Safari only allows notifications for sites opened from the Home Screen.</Text>
              <Pressable
                onPress={() => ReminderAsk.openIphoneGuide()}
                accessibilityRole="button"
                style={({ pressed }) => [styles.bannerButton, pressed && { opacity: 0.85 }]}
              >
                <Text style={styles.bannerButtonText}>Show me how</Text>
              </Pressable>
            </View>
          </View>
        )}
        {device === 'unsupported' && (
          <View style={[styles.banner, styles.bannerCard]}>
            <Text style={styles.bannerText}>{"This browser can't show notifications. Your choices below still apply on your other devices."}</Text>
          </View>
        )}

        {loadFailed ? (
          <View style={styles.row}>
            <Text style={[styles.rowSubtitle, { flex: 1 }]}>Could not load your notification settings.</Text>
            <Pressable onPress={retry} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.retry}>Try again</Text>
            </Pressable>
          </View>
        ) : !prefs ? (
          <ActivityIndicator color="#0D4EFD" style={{ marginVertical: 32 }} />
        ) : (
          <>
            <View style={styles.rowCard}>
              <View style={styles.rowInner}>
                <View style={[styles.iconBox, { backgroundColor: '#EFF6FF' }]}>
                  <Feather name="bell" size={20} color="#0D4EFD" />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>Practice reminders</Text>
                  <Text style={styles.rowSubtitle}>One nudge a day, skipped if you have already practised.</Text>
                </View>
                <MayaSwitch label="Practice reminders" value={prefs.reminders} onChange={(v) => change({ reminders: v })} />
              </View>
              {prefs.reminders && (
                <View style={styles.timeArea}>
                  <Text style={styles.timeLabel}>Remind me around</Text>
                  <ReminderTimePicker value={prefs.reminderHour} onChange={(h) => change({ reminderHour: h })} variant="pills" />
                </View>
              )}
            </View>

            <View style={[styles.rowCard, styles.rowInner]}>
              <View style={[styles.iconBox, { backgroundColor: '#E6F9F0' }]}>
                <Ionicons name="stats-chart-outline" size={20} color="#10B981" />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Progress updates</Text>
                <Text style={styles.rowSubtitle}>Streaks, goals you reach and your weekly summary.</Text>
              </View>
              <MayaSwitch label="Progress updates" value={prefs.progress} onChange={(v) => change({ progress: v })} />
            </View>

            <View style={[styles.rowCard, styles.rowInner, { alignItems: 'flex-start' }]}>
              <View style={[styles.iconBox, { backgroundColor: '#FFF4E5' }]}>
                <Feather name="tag" size={19} color="#D97706" />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>Offers and discounts</Text>
                <Text style={styles.rowSubtitle}>
                  Send me deals on Premium and hint packs. Off unless you turn it on, and you can turn it off anytime.
                </Text>
              </View>
              <MayaSwitch label="Offers and discounts" value={prefs.offers} onChange={(v) => change({ offers: v })} />
            </View>

            {emailPrefs && (
              <>
                <Text style={styles.sectionLabel} accessibilityRole="header">
                  Email
                </Text>
                <View style={[styles.rowCard, styles.rowInner]}>
                  <View style={[styles.iconBox, { backgroundColor: '#E6F9F0' }]}>
                    <Feather name="mail" size={19} color="#10B981" />
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle}>Weekly report</Text>
                    <Text style={styles.rowSubtitle}>Your days, minutes and XP for the week, every Sunday.</Text>
                  </View>
                  <MayaSwitch label="Weekly report email" value={emailPrefs.weeklyReport} onChange={(v) => changeEmail({ weeklyReport: v })} />
                </View>
                <View style={[styles.rowCard, styles.rowInner]}>
                  <View style={[styles.iconBox, { backgroundColor: '#EFF6FF' }]}>
                    <Feather name="mail" size={19} color="#0D4EFD" />
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle}>Reminder emails</Text>
                    <Text style={styles.rowSubtitle}>A short note when you have been away for a while.</Text>
                  </View>
                  <MayaSwitch label="Reminder emails" value={emailPrefs.reminders} onChange={(v) => changeEmail({ reminders: v })} />
                </View>
                <View style={[styles.rowCard, styles.rowInner]}>
                  <View style={[styles.iconBox, { backgroundColor: '#FEF3C7' }]}>
                    <Feather name="gift" size={19} color="#D97706" />
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle}>News and offers</Text>
                    <Text style={styles.rowSubtitle}>New features and special offers from Maya, now and then.</Text>
                  </View>
                  <MayaSwitch label="News and offers email" value={emailPrefs.newsAndOffers ?? true} onChange={(v) => changeEmail({ newsAndOffers: v })} />
                </View>
              </>
            )}

            <Text style={styles.footnote}>
              Maya never sends notifications or emails between 9 PM and 8 AM. Payment and account messages, including receipts, always come through.
            </Text>
          </>
        )}
      </View>
    </PlanModalFrame>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 18, paddingTop: 26, paddingBottom: 12, backgroundColor: '#F8FAFC' },
  body: { paddingHorizontal: 18, paddingTop: 2, paddingBottom: 22, gap: 12, backgroundColor: '#F8FAFC' },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 22, color: '#0C1B33', paddingRight: 40 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 14 },
  bannerOn: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0', paddingVertical: 12 },
  bannerOnText: { ...fontStyle('inter', 'regular'), fontSize: 13.5, color: '#065F46', flex: 1 },
  bannerCard: { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' },
  bannerWarn: { backgroundColor: '#FFF7ED', borderColor: '#FED7AA' },
  bannerInfo: { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
  bannerTitle: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: '#0C1B33' },
  bannerText: { ...fontStyle('inter', 'regular'), fontSize: 12.5, lineHeight: 18, color: '#475569', marginTop: 4 },
  bannerButton: {
    alignSelf: 'flex-start',
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: '#0D4EFD',
    justifyContent: 'center',
    marginTop: 12,
  },
  bannerButtonText: { ...fontStyle('outfit', 'semiBold'), fontSize: 14.5, color: '#FFFFFF' },
  bannerButtonOutline: {
    alignSelf: 'flex-start',
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FDBA74',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    marginTop: 12,
  },
  bannerButtonOutlineText: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#7C2D12' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  retry: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#0D4EFD' },
  rowCard: { backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E2E8F0' },
  rowInner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  iconBox: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  rowText: { flex: 1, marginRight: 10 },
  rowTitle: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: '#0F172A' },
  rowSubtitle: { ...fontStyle('inter', 'regular'), fontSize: 12.5, lineHeight: 17, color: '#64748B', marginTop: 3 },
  timeArea: { paddingLeft: 74, paddingRight: 16, paddingBottom: 16 },
  timeLabel: { ...fontStyle('inter', 'semiBold'), fontSize: 12.5, color: '#475569', marginBottom: 8 },
  sectionLabel: { ...fontStyle('outfit', 'bold'), fontSize: 15, color: '#0C1B33', marginTop: 8, marginHorizontal: 4 },
  footnote: { ...fontStyle('inter', 'regular'), fontSize: 12, lineHeight: 17, color: '#64748B', marginHorizontal: 4, marginTop: 2 },
});
