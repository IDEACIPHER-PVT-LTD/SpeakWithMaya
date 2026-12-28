import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { mayaAlert } from '@/components/ui/alert-modal';
import { notificationsAdminApi } from '@/services/admin/notifications-admin-api';
import type { LanguageMode } from '@/services/admin/notifications-admin';
import { Segmented, TEAL_DARK, adminStyles as s } from './shared';

const LANGUAGES: { value: LanguageMode; label: string; explain: string }[] = [
  { value: 'si', label: 'Sinhala', explain: 'Every learner gets Sinhala.' },
  { value: 'en', label: 'English', explain: 'Every learner gets English.' },
  { value: 'country', label: 'By country', explain: 'Sri Lankan numbers (+94) get Sinhala. Everyone else, and learners without a number, get English.' },
];

/** The two settings that apply to every message: which language, and whether anything goes out. */
export function SettingsCard({ killSwitch, languageMode, stacked, onChanged }: { killSwitch: boolean; languageMode: LanguageMode; stacked: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<'language' | 'pause' | null>(null);
  const current = LANGUAGES.find((l) => l.value === languageMode) ?? LANGUAGES[0];

  const changeLanguage = async (mode: LanguageMode) => {
    const next = LANGUAGES.find((l) => l.value === mode)!;
    const ok = await mayaAlert.confirm({
      title: mode === 'country' ? 'Send messages by country?' : `Send every message in ${next.label}?`,
      message: `${next.explain} This applies to automatic and custom messages, push and in the app, from the next message on. Emails don’t change.`,
      confirmText: 'Change',
      cancelText: 'Cancel',
      type: 'warning',
    });
    if (!ok) return;
    setBusy('language');
    try {
      await notificationsAdminApi.setLanguage(mode);
      onChanged();
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not change the language.');
    } finally {
      setBusy(null);
    }
  };

  const togglePause = async () => {
    const pausing = !killSwitch;
    const ok = await mayaAlert.confirm({
      title: pausing ? 'Pause all notifications?' : 'Resume notifications?',
      message: pausing
        ? 'Reminders, progress messages, offers and custom messages stop, in the app and as pushes, until you resume. Billing and account messages still go out.'
        : 'Automatic and custom messages go out again. Custom messages that were waiting are sent.',
      confirmText: pausing ? 'Pause' : 'Resume',
      cancelText: 'Cancel',
      type: 'warning',
      isDestructive: pausing,
    });
    if (!ok) return;
    setBusy('pause');
    try {
      await notificationsAdminApi.setKillSwitch(pausing);
      onChanged();
    } catch (e: any) {
      await mayaAlert.error(e?.message || 'Could not change it.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={[s.card, { padding: 0, gap: 0 }]}>
      <View style={[styles.setting, stacked && styles.settingStacked]}>
        <View style={styles.settingText}>
          <View style={styles.settingTitleRow}>
            <Feather name="globe" size={16} color={TEAL_DARK} />
            <Text style={styles.settingTitle}>Message language</Text>
          </View>
          <Text style={s.cardSub}>{current.explain} Applies to push and in-app messages; emails stay as they are.</Text>
        </View>
        <View style={styles.settingControl}>
          {busy === 'language' ? (
            <ActivityIndicator color={TEAL_DARK} />
          ) : (
            <Segmented options={LANGUAGES} value={languageMode} onChange={changeLanguage} disabled={!!busy} />
          )}
        </View>
      </View>

      <View style={s.divider} />

      <View style={[styles.setting, stacked && styles.settingStacked, killSwitch && styles.paused]}>
        <View style={styles.settingText}>
          <View style={styles.settingTitleRow}>
            <View style={[styles.dot, { backgroundColor: killSwitch ? '#dc2626' : '#10b981' }]} />
            <Text style={styles.settingTitle}>{killSwitch ? 'Sending is paused' : 'Sending is on'}</Text>
          </View>
          <Text style={s.cardSub}>
            {killSwitch
              ? 'Only billing and account messages go out. Custom messages wait until you resume.'
              : 'Pause stops every message except billing and account ones, for example after sending something by mistake.'}
          </Text>
        </View>
        <View style={styles.settingControl}>
          <Pressable
            onPress={togglePause}
            disabled={!!busy}
            accessibilityRole="button"
            style={({ pressed }) => [killSwitch ? s.btnPrimary : [s.btnGhost, styles.pauseBtn], pressed && { opacity: 0.8 }]}
          >
            {busy === 'pause' ? (
              <ActivityIndicator size="small" color={killSwitch ? '#fff' : '#b91c1c'} />
            ) : (
              <Text style={killSwitch ? s.btnPrimaryText : [s.btnGhostText, { color: '#b91c1c' }]}>{killSwitch ? 'Resume' : 'Pause all'}</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  setting: { flexDirection: 'row', alignItems: 'center', gap: 20, padding: 20 },
  settingStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 14 },
  settingText: { flex: 1, minWidth: 0, gap: 4 },
  settingTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  settingTitle: { ...fontStyle('inter', 'bold'), fontSize: 15, color: '#0f172a' },
  settingControl: { flexShrink: 0 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  paused: { backgroundColor: '#fef2f2', borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  pauseBtn: { borderColor: '#fecaca' },
});
