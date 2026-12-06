import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import {
  BenefitList,
  ChangeRow,
  PlanPopupFooter,
  PlanSplitLayout,
  PremiumPriceBlock,
  premiumBenefits,
  usePlanPopupIsPhone,
} from './premium-sheet';
import { DEFAULT_PREMIUM, formatLkr, type MyPlan, type PlanAnnouncementKind } from '@/services/payment/billing-api';

/** What each old plan cost and included, for the "your plan moved" comparison. */
const OLD_PLANS: Record<string, { price: string; minutes: string }> = {
  basic: { price: 'LKR 3,600 a month', minutes: '600 a month' },
  pro: { price: 'LKR 5,400 a month', minutes: '900 a month' },
  premium: { price: 'LKR 7,200 a month', minutes: '1,200 a month' },
  '3-months-pro': { price: 'LKR 8,640 per 3 months', minutes: '1,800 per 3 months' },
};

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * One-time plan announcement, in the same split layout as the Premium popup.
 * plan_moved: subscribers moved from Basic / Pro / old Premium / 3 Months Pro.
 * meet_premium: introduction of Premium for Starter and telco learners.
 */
export function PlanAnnouncementModal({
  visible,
  kind,
  myPlan,
  onClose,
  onTryPremium,
}: {
  visible: boolean;
  kind: PlanAnnouncementKind;
  myPlan: MyPlan | null;
  onClose: () => void;
  onTryPremium: () => void;
}) {
  const isPhone = usePlanPopupIsPhone();
  const premium = myPlan?.premium ?? DEFAULT_PREMIUM;
  const benefits = premiumBenefits(premium.hintsPerMonth);

  if (kind === 'plan_moved') {
    const fromPlan = (myPlan?.announcement?.fromPlan || '').toLowerCase();
    const fromLabel = myPlan?.announcement?.fromPlanLabel || 'Your old plan';
    const old = OLD_PLANS[fromPlan];
    const paidUntil = formatDate(myPlan?.nextCharge?.date || myPlan?.plan.periodEndsAt);
    const nextAmount = myPlan?.nextCharge?.amountLkr ?? premium.priceLkr;
    const newPrice = `${formatLkr(nextAmount)} a month`;

    let billingLine: string;
    if (fromPlan === '3-months-pro') {
      billingLine = paidUntil
        ? `Your 3-month payment covers you until ${paidUntil}. After that, ${newPrice} on your saved card.`
        : `When your 3-month period ends, Premium continues at ${newPrice}.`;
    } else if (fromPlan === 'basic') {
      billingLine = paidUntil
        ? `Same price as before: ${newPrice}. Your next payment is on ${paidUntil}.`
        : `Same price as before: ${newPrice}.`;
    } else {
      billingLine = paidUntil
        ? `Your price drops to ${newPrice} from your next payment on ${paidUntil}.`
        : `Premium is ${newPrice} from your next payment.`;
    }

    const rows = (light: boolean) => (
      <>
        <ChangeRow light={light} label="Plan" from={fromLabel} to="Premium" />
        <ChangeRow light={light} label="Minutes" from={old?.minutes} to="Unlimited" />
        <ChangeRow
          light={light}
          label="Price"
          from={old && old.price !== newPrice ? old.price : undefined}
          to={old && old.price === newPrice ? `${newPrice}, same` : newPrice}
        />
      </>
    );

    return (
      <PlanSplitLayout
        visible={visible}
        onClose={onClose}
        art="thumbsUp"
        title="Your plan is now Premium"
        subtitle="We made our plans simpler and moved you over automatically. There's nothing you need to do."
        panelExtra={rows(false)}
      >
        {isPhone && <View style={styles.phoneRows}>{rows(true)}</View>}
        <View style={styles.billing}>
          <Text style={styles.billingTitle}>Your billing</Text>
          <Text style={styles.billingText}>{billingLine}</Text>
          <Text style={styles.billingFine}>You can cancel anytime from your Account page.</Text>
        </View>
        <Text style={styles.sectionTitle}>What you get now</Text>
        <BenefitList items={isPhone ? benefits.slice(0, 4) : benefits} isPhone={isPhone} noDivider />
        <MayaPrimaryButton label="Start practising" onPress={onClose} showArrow={false} height={54} borderRadius={16} />
      </PlanSplitLayout>
    );
  }

  // meet_premium: introduction for learners who do not pay yet
  const intro = Boolean(myPlan?.introOfferAvailable) && premium.introMonths > 0;
  return (
    <PlanSplitLayout
      visible={visible}
      onClose={onClose}
      art="waving"
      title="One plan. Unlimited English practice."
      subtitle="Talk with Maya as much as you want, every day, and get a hint whenever you're stuck."
      panelExtra={
        <>
          <ChangeRow label="Minutes" from="5 a day" to="Unlimited" />
          <ChangeRow
            label="Hints"
            from={`${myPlan?.hints.starterPerCall ?? 2} a call`}
            to={`${premium.hintsPerMonth} a month`}
          />
        </>
      }
    >
      <PremiumPriceBlock myPlan={myPlan} caption={intro ? 'Welcome offer for you' : 'Monthly plan'} />
      <BenefitList items={benefits} isPhone={isPhone} />
      <MayaPrimaryButton
        label={intro ? `Try Premium for ${formatLkr(premium.introPriceLkr)}` : 'See Premium'}
        onPress={onTryPremium}
        showArrow={false}
        height={54}
        borderRadius={16}
      />
      <PlanPopupFooter closeLabel="Not now" onClose={onClose} />
    </PlanSplitLayout>
  );
}

const styles = StyleSheet.create({
  phoneRows: { marginBottom: 14 },
  billing: {
    borderRadius: 14,
    backgroundColor: '#F3F6FF',
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 18,
  },
  billingTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#2F5BFF', marginBottom: 4 },
  billingText: { ...fontStyle('inter', 'medium'), fontSize: 14, lineHeight: 20, color: '#0C1B33' },
  billingFine: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#64748B', marginTop: 6 },
  sectionTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 13.5, color: '#0C1B33', marginBottom: 2 },
});
