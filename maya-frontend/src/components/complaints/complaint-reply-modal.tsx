import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { PlanSplitLayout, usePlanPopupIsPhone } from '@/components/premium/premium-sheet';
import type { MyComplaint } from '@/services/auth/auth-service';

function shorten(text: string, max = 140): string {
  const t = (text || '').trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * Shown once when the team has resolved one of the learner's complaints with a reply.
 * Same popup layout as the plan announcement (derived layout, see design/manifest.md).
 */
export function ComplaintReplyModal({
  complaint,
  onClose,
  onPractice,
}: {
  complaint: MyComplaint;
  onClose: () => void;
  onPractice: () => void;
}) {
  const isPhone = usePlanPopupIsPhone();
  return (
    <PlanSplitLayout
      visible
      onClose={onClose}
      art="fixedIt"
      contentAlign="top"
      compact
      title="We fixed it"
      subtitle="Thanks for telling us. Here's our reply to your message."
    >
      <View style={styles.box}>
        <Text style={styles.label}>You wrote</Text>
        <Text style={styles.quote}>“{shorten(complaint.message)}”</Text>
      </View>
      <View style={[styles.box, styles.replyBox]}>
        <Text style={[styles.label, styles.replyLabel]}>Our reply</Text>
        <Text style={styles.reply}>{complaint.adminReply}</Text>
      </View>
      {/* Desktop: message at the top, buttons pinned to the bottom of the panel */}
      {!isPhone && <View style={styles.spacer} />}
      <MayaPrimaryButton label="Try it now" onPress={onPractice} showArrow={false} height={54} borderRadius={16} />
      <Text style={styles.close} onPress={onClose} suppressHighlighting>
        Close
      </Text>
    </PlanSplitLayout>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 12,
  },
  replyBox: { backgroundColor: '#F3F6FF', marginBottom: 20 },
  spacer: { flex: 1, minHeight: 12 },
  label: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#64748B', marginBottom: 4 },
  replyLabel: { color: '#2F5BFF' },
  quote: { ...fontStyle('inter', 'regular'), fontSize: 14, lineHeight: 20, color: '#475569' },
  reply: { ...fontStyle('inter', 'medium'), fontSize: 15, lineHeight: 22, color: '#0C1B33' },
  close: {
    ...fontStyle('inter', 'medium'),
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    paddingTop: 14,
    paddingBottom: 6,
  },
});
