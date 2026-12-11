import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import {
  BenefitList,
  ChangeRow,
  PlanSplitLayout,
  premiumBenefits,
  usePlanPopupIsPhone,
} from './premium-sheet';
import { DEFAULT_PREMIUM, formatLkr, type MyPlan } from '@/services/payment/billing-api';
import type { PurchasedItem } from '@/services/store/premium-store';

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** One label / value line in the "your plan now" card. */
function StatusRow({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <View style={styles.statusRow}>
      <Text style={styles.statusLabel}>{label}</Text>
      <Text style={[styles.statusValue, accent && styles.statusValueAccent]}>{value}</Text>
    </View>
  );
}

/**
 * Shown after a confirmed payment, in the same split layout as the Premium popup:
 * what the learner bought, what changed on their account, and a button back to practice.
 * Used for on-time and late confirmations alike.
 */
export function PurchaseSuccessModal({
  visible,
  purchase,
  myPlan,
  onClose,
}: {
  visible: boolean;
  purchase: PurchasedItem;
  myPlan: MyPlan | null;
  onClose: () => void;
}) {
  const isPhone = usePlanPopupIsPhone();
  const premium = myPlan?.premium ?? DEFAULT_PREMIUM;
  const hintsNow = myPlan?.hints.total;

  if (purchase.kind === 'hints') {
    const added = purchase.added && purchase.added > 0 ? purchase.added : null;
    const rows = (light: boolean) => (
      <>
        {added ? <ChangeRow light={light} label="Hints added" to={`+${added}`} /> : null}
        {typeof hintsNow === 'number' ? (
          <ChangeRow light={light} label="Hints you have now" to={`${hintsNow}`} />
        ) : null}
      </>
    );
    const hasRows = Boolean(added) || typeof hintsNow === 'number';

    return (
      <PlanSplitLayout
        visible={visible}
        onClose={onClose}
        art="bulb"
        title="Hints added"
        subtitle={
          added
            ? `Your payment is confirmed. ${added} more hints are ready for your next call.`
            : 'Your payment is confirmed. Your new hints are ready for your next call.'
        }
        panelExtra={hasRows ? rows(false) : undefined}
      >
        {isPhone && hasRows && <View style={styles.phoneRows}>{rows(true)}</View>}
        <View style={styles.statusCard}>
          <Text style={styles.cardTitle}>Your purchase</Text>
          {purchase.packName ? <StatusRow label="Pack" value={purchase.packName} /> : null}
          {added ? <StatusRow label="Hints added" value={`+${added}`} accent /> : null}
          {typeof hintsNow === 'number' ? <StatusRow label="Hints you have now" value={`${hintsNow}`} /> : null}
          <Text style={styles.cardFine}>Bought hints stay on your account until you use them.</Text>
        </View>
        <MayaPrimaryButton label="Back to practice" onPress={onClose} showArrow={false} height={54} borderRadius={16} />
      </PlanSplitLayout>
    );
  }

  // Premium
  const nextDate = formatDate(myPlan?.nextCharge?.date || myPlan?.plan.periodEndsAt);
  const nextAmount = myPlan?.nextCharge?.amountLkr;
  const rows = (light: boolean) => (
    <>
      <ChangeRow light={light} label="Minutes" from="5 a day" to="Unlimited" />
      <ChangeRow
        light={light}
        label="Hints"
        from={`${myPlan?.hints.starterPerCall ?? 2} a call`}
        to={`${premium.hintsPerMonth} a month`}
      />
    </>
  );

  return (
    <PlanSplitLayout
      visible={visible}
      onClose={onClose}
      art="celebrate"
      title="Welcome to Premium"
      subtitle="Your payment is confirmed. Premium is active now. Here's what you get."
      panelExtra={rows(false)}
    >
      {isPhone && <View style={styles.phoneRows}>{rows(true)}</View>}
      <View style={styles.statusCard}>
        <Text style={styles.cardTitle}>Your plan now</Text>
        <StatusRow label="Minutes" value="Unlimited" accent />
        {typeof hintsNow === 'number' ? <StatusRow label="Hints ready" value={`${hintsNow}`} /> : null}
        {nextDate ? (
          <StatusRow
            label="Next payment"
            value={typeof nextAmount === 'number' ? `${formatLkr(nextAmount)} on ${nextDate}` : nextDate}
          />
        ) : null}
        <Text style={styles.cardFine}>You can cancel anytime from your Account page.</Text>
      </View>
      {!isPhone && (
        <>
          <Text style={styles.sectionTitle}>{"What's included"}</Text>
          <BenefitList items={premiumBenefits(premium.hintsPerMonth)} isPhone={isPhone} noDivider />
        </>
      )}
      <MayaPrimaryButton label="Start practising" onPress={onClose} showArrow={false} height={54} borderRadius={16} />
    </PlanSplitLayout>
  );
}

const styles = StyleSheet.create({
  phoneRows: { marginBottom: 14 },
  statusCard: {
    borderRadius: 16,
    backgroundColor: '#F3F6FF',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
    marginBottom: 18,
  },
  cardTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#2F5BFF' },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  statusLabel: { ...fontStyle('inter', 'medium'), fontSize: 14, color: '#64748B' },
  statusValue: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#0C1B33', flexShrink: 1, textAlign: 'right' },
  statusValueAccent: { color: '#2F5BFF' },
  cardFine: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748B' },
  sectionTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0C1B33', marginBottom: 2 },
});
