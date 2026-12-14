import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { PlanSplitLayout } from '@/components/premium/premium-sheet';
import { mayaAlert } from '@/components/ui/alert-modal';
import { enablePush, needsHomeScreenInstall } from '@/services/notifications/push';
import { updatePreferences } from '@/services/notifications/notifications-api';
import { ReminderAsk } from '@/services/notifications/reminder-ask';
import {
  CheckLine,
  NumberedStep,
  ReminderTimePicker,
  canOpenSystemSettings,
  describeReminderTime,
  openSystemSettings,
  unblockSteps,
} from './notification-ui';

type Stage = 'ask' | 'on' | 'blocked';

const COPY: Record<Stage, { title: string; subtitle: (time: string) => string }> = {
  ask: { title: 'Want a reminder to practise?', subtitle: () => 'Maya can nudge you once a day, so you keep your streak going.' },
  on: { title: 'Reminders are on', subtitle: (t) => `See you tomorrow. Maya will remind you around ${t}.` },
  blocked: { title: 'Notifications are off for Maya', subtitle: () => 'Your device is blocking them. You can turn them on in settings.' },
};

/** The "soft ask": explains reminders before the system permission prompt, which only shows after "Yes". */
export function ReminderAskModal({ visible }: { visible: boolean }) {
  const [stage, setStage] = useState<Stage>('ask');
  /** null = "My usual time" (the default): Maya follows when the learner usually practises. */
  const [hour, setHour] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  // Back to the first step once the sheet has slid away, ready for the next time.
  const close = () => {
    ReminderAsk.close();
    setTimeout(() => setStage('ask'), 400);
  };

  const savePrefs = () =>
    updatePreferences({ reminders: true, reminderHour: hour }, 'soft_ask').catch(() =>
      mayaAlert.toast('Could not save your reminder time. You can set it in Account.', 'error'),
    );

  const onYes = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (needsHomeScreenInstall()) {
        await savePrefs();
        ReminderAsk.openIphoneGuide();
        return;
      }
      const permission = await enablePush();
      if (permission === 'granted') {
        await savePrefs();
        await ReminderAsk.markDone();
        setStage('on');
      } else if (permission === 'denied') {
        await ReminderAsk.markDone();
        setStage('blocked');
      } else {
        close();
      }
    } finally {
      setBusy(false);
    }
  };

  const copy = COPY[stage];
  return (
    <PlanSplitLayout visible={visible} onClose={close} art="clock" title={copy.title} subtitle={copy.subtitle(describeReminderTime(hour))}>
      {stage === 'ask' && (
        <>
          <Text style={styles.label}>When should Maya remind you?</Text>
          <ReminderTimePicker value={hour} onChange={setHour} variant="cards" />
          <View style={styles.checks}>
            <CheckLine>One reminder a day, never more</CheckLine>
            <CheckLine>Nothing between 9 PM and 8 AM</CheckLine>
            <CheckLine>Turn it off anytime in Account</CheckLine>
          </View>
          <MayaPrimaryButton label="Yes, remind me" onPress={onYes} loading={busy} showArrow={false} height={54} borderRadius={16} />
          <Pressable onPress={close} hitSlop={8} style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.6 }]}>
            <Text style={styles.secondaryText}>Not now</Text>
          </Pressable>
        </>
      )}

      {stage === 'on' && (
        <>
          <View style={styles.infoBox}>
            <Text style={styles.infoTitle}>Your reminder</Text>
            <Text style={styles.infoText}>Every day around {describeReminderTime(hour)}, unless you have already practised.</Text>
            <Text style={styles.infoFine}>Change the time or turn it off in Account › Notifications.</Text>
          </View>
          <MayaPrimaryButton label="Done" onPress={close} showArrow={false} height={54} borderRadius={16} />
        </>
      )}

      {stage === 'blocked' && (
        <>
          <View style={styles.steps}>
            {unblockSteps().map((s, i) => (
              <NumberedStep key={s} n={i + 1}>
                {s}
              </NumberedStep>
            ))}
          </View>
          {canOpenSystemSettings() ? (
            <MayaPrimaryButton
              label="Open settings"
              onPress={() => {
                openSystemSettings();
                close();
              }}
              showArrow={false}
              height={54}
              borderRadius={16}
            />
          ) : (
            <MayaPrimaryButton label="Got it" onPress={close} showArrow={false} height={54} borderRadius={16} />
          )}
          {canOpenSystemSettings() && (
            <Pressable onPress={close} hitSlop={8} style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.6 }]}>
              <Text style={styles.secondaryText}>Not now</Text>
            </Pressable>
          )}
        </>
      )}
    </PlanSplitLayout>
  );
}

const styles = StyleSheet.create({
  label: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0C1B33', marginBottom: 10 },
  checks: { gap: 8, marginTop: 16, marginBottom: 18 },
  steps: { gap: 12, marginBottom: 18 },
  secondary: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, marginTop: 6 },
  secondaryText: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#475569' },
  infoBox: { borderRadius: 14, backgroundColor: '#F3F6FF', paddingHorizontal: 16, paddingVertical: 14, marginBottom: 18 },
  infoTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#2F5BFF', marginBottom: 4 },
  infoText: { ...fontStyle('inter', 'medium'), fontSize: 14, lineHeight: 20, color: '#0C1B33' },
  infoFine: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748B', marginTop: 6 },
});
