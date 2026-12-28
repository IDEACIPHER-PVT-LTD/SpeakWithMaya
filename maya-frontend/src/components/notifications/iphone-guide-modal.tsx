import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { PlanSplitLayout } from '@/components/premium/premium-sheet';
import { ReminderAsk } from '@/services/notifications/reminder-ask';
import { NumberedStep } from './notification-ui';

function IconBox({ children, filled }: { children: React.ReactNode; filled?: boolean }) {
  return <View style={[styles.iconBox, filled && styles.iconBoxFilled]}>{children}</View>;
}

/** iPhone browsers only allow web push for sites opened from the Home Screen (iOS 16.4+). */
export function IphoneGuideModal({ visible }: { visible: boolean }) {
  const close = () => ReminderAsk.close();
  return (
    <PlanSplitLayout
      visible={visible}
      onClose={close}
      art="waving"
      title="Get reminders on your iPhone"
      subtitle="First add Maya to your Home Screen. It takes a few seconds."
    >
      <View style={styles.steps}>
        <NumberedStep
          n={1}
          right={
            <IconBox>
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
                <Path d="M12 3v12M8 7l4-4 4 4M7 11H5v10h14V11h-2" stroke="#0D4EFD" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </IconBox>
          }
        >
          In Safari, tap the <Text style={styles.bold}>Share</Text> button
        </NumberedStep>
        <NumberedStep
          n={2}
          right={
            <IconBox>
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
                <Rect x={4} y={4} width={16} height={16} rx={4} stroke="#0D4EFD" strokeWidth={2} />
                <Path d="M12 8.5v7M8.5 12h7" stroke="#0D4EFD" strokeWidth={2} strokeLinecap="round" />
              </Svg>
            </IconBox>
          }
        >
          Scroll down and tap <Text style={styles.bold}>Add to Home Screen</Text>
        </NumberedStep>
        <NumberedStep
          n={3}
          right={
            <IconBox filled>
              <Text style={styles.appIconText}>Maya</Text>
            </IconBox>
          }
        >
          Tap <Text style={styles.bold}>Add</Text>, then open Maya from your Home Screen
        </NumberedStep>
        <NumberedStep
          n={4}
          right={
            <IconBox>
              <Feather name="bell" size={20} color="#0D4EFD" />
            </IconBox>
          }
        >
          Turn on reminders in Account › Notifications
        </NumberedStep>
      </View>
      <Text style={styles.note}>
        Needs iOS 16.4 or later. On iPhone, Safari only sends notifications to sites opened from the Home Screen.
      </Text>
      <MayaPrimaryButton label="Got it" onPress={close} showArrow={false} height={54} borderRadius={16} />
    </PlanSplitLayout>
  );
}

const styles = StyleSheet.create({
  steps: { gap: 14, marginBottom: 14 },
  bold: { ...fontStyle('inter', 'semiBold') },
  iconBox: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  iconBoxFilled: { backgroundColor: '#0D4EFD' },
  appIconText: { ...fontStyle('outfit', 'bold'), fontSize: 13, color: '#FFFFFF' },
  note: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    lineHeight: 18,
    color: '#334155',
    backgroundColor: '#F3F6FF',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 18,
  },
});
