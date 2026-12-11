import React from 'react';
import { View, Text, StyleSheet, Image, ActivityIndicator } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { PlanModalFrame } from './plan-modal-frame';
import { MAYA_ART } from './premium-sheet';
import type { PurchasedItem } from '@/services/store/premium-store';

const MAYA_WIDTH = 116;

/**
 * Compact popup while a payment PayHere reported as successful is still being confirmed by the
 * server. It switches to the success popup by itself once the payment is confirmed; closing it
 * does not stop the check. `slow` is set when the check has taken longer than usual.
 */
export function PaymentPendingModal({
  visible,
  purchase,
  slow,
  onClose,
}: {
  visible: boolean;
  purchase: PurchasedItem;
  slow?: boolean;
  onClose: () => void;
}) {
  const what = purchase.kind === 'hints' ? 'your hints' : 'Premium';
  return (
    <PlanModalFrame visible={visible} onClose={onClose} maxWidth={420}>
      <View style={styles.body}>
        <View style={styles.art}>
          <View style={styles.halo} />
          <Image
            source={MAYA_ART.confirming.source}
            style={{ width: MAYA_WIDTH, height: MAYA_WIDTH * MAYA_ART.confirming.ratio }}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
            accessible={false}
          />
        </View>

        <Text style={styles.title}>Confirming your payment</Text>
        <Text style={styles.subtitle}>
          {slow
            ? `This is taking longer than usual. We'll add ${what} as soon as PayHere confirms it. You don't need to pay again.`
            : `This usually takes a few seconds. We'll show ${what} on your account as soon as it's confirmed.`}
        </Text>

        <View style={[styles.status, slow && styles.statusSlow]} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={slow ? '#B45309' : '#2F5BFF'} />
          <Text style={[styles.statusText, slow && styles.statusTextSlow]}>
            {slow ? 'Still waiting for PayHere' : 'Checking with PayHere'}
          </Text>
        </View>

        <MayaPrimaryButton label="Continue" onPress={onClose} showArrow={false} height={50} borderRadius={14} />
        <Text style={styles.fine}>You can keep using the app while we check.</Text>
      </View>
    </PlanModalFrame>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 22, paddingTop: 26, paddingBottom: 20, alignItems: 'stretch' },
  art: { alignSelf: 'center', alignItems: 'center', justifyContent: 'flex-end', marginBottom: 12 },
  halo: {
    position: 'absolute',
    bottom: 0,
    width: MAYA_WIDTH * 1.12,
    height: MAYA_WIDTH * 1.12,
    borderRadius: MAYA_WIDTH * 0.56,
    backgroundColor: '#E8EEFF',
  },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 22, lineHeight: 27, color: '#0C1B33', textAlign: 'center' },
  subtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    lineHeight: 20,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    alignSelf: 'center',
    backgroundColor: '#F3F6FF',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: 16,
    marginBottom: 18,
  },
  statusSlow: { backgroundColor: '#FFF7ED' },
  statusText: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#2F5BFF' },
  statusTextSlow: { color: '#B45309' },
  fine: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94A3B8', textAlign: 'center', marginTop: 10 },
});
