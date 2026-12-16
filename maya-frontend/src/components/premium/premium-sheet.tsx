import React, { useEffect, useState } from 'react';
import { reportOfferViewed } from '@/services/notifications/notifications-api';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Image,
  Animated,
  AccessibilityInfo,
  useWindowDimensions,
} from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Rect, Path, Circle } from 'react-native-svg';
import { fontStyle } from '@/theme/fonts';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { PlanModalFrame } from './plan-modal-frame';
import { DEFAULT_PREMIUM, formatLkr, type MyPlan } from '@/services/payment/billing-api';
import { purchase, type PurchaseOutcome } from '@/services/payment/purchase';

export type PremiumSheetReason = 'daily_limit' | 'hint_limit' | 'roadmap_locked' | 'feature';

const HEADLINES: Record<string, { title: string; subtitle: string }> = {
  daily_limit: {
    title: "You've used today's free minutes",
    subtitle: 'Go Premium and keep talking with Maya as long as you like, every day.',
  },
  hint_limit: {
    title: 'Out of free hints for this call',
    subtitle: 'Premium gives you a fresh set of hints every month, plus unlimited practice.',
  },
  roadmap_locked: {
    title: 'Unlock every roadmap level',
    subtitle: 'Premium opens the full learning path, from your first steps to confident speaking.',
  },
  default: {
    title: 'Speak English without limits',
    subtitle: 'One simple plan. Unlimited conversations with Maya and everything you need to improve fast.',
  },
};

/** Crown mark used in the Premium popups. */
export function CrownIcon({ size = 22, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"
        fill={color}
        stroke={color}
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function CheckIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={11} fill="#E8EEFF" />
      <Path d="M7.5 12.5l3 3 6-6.5" stroke="#2F5BFF" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Maya illustrations for the plan popups (transparent PNGs), with their height / width ratio. */
export const MAYA_ART = {
  /** Complaint fixed: the main Maya character (as on the dashboard) holding a wrench, job done. */
  fixedIt: { source: require('@/assets/images/maya-fixed-it.webp'), ratio: 751 / 760 },
  thumbsUp: { source: require('@/assets/images/maya-celebrate.webp'), ratio: 578 / 632 },
  waving: { source: require('@/assets/images/maya-wave-cheer.webp'), ratio: 1241 / 1267 },
  /** Premium is active: both fists up. */
  celebrate: { source: require('@/assets/images/maya-premium-celebrate.webp'), ratio: 757 / 785 },
  /** Hints added: holding a glowing lightbulb. */
  bulb: { source: require('@/assets/images/maya-hints-bulb.webp'), ratio: 764 / 689 },
  /** Hint packs: finger on chin, a lightbulb above. */
  thinking: { source: require('@/assets/images/maya-hints-thinking.webp'), ratio: 728 / 668 },
  /** Payment still being confirmed: looking at her phone. */
  confirming: { source: require('@/assets/images/maya-payment-confirming.webp'), ratio: 764 / 595 },
  /** Practice reminders: pointing at an alarm clock. */
  clock: { source: require('@/assets/images/mayaclock.png'), ratio: 229 / 214 },
};
export type MayaArt = keyof typeof MAYA_ART;

/** Deep brand-blue panel behind Maya (left panel on desktop, header on phones). */
function BluePanel({ children, style }: { children: React.ReactNode; style?: any }) {
  return (
    <View style={[styles.bluePanel, style]}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          <LinearGradient id="premiumPanel" x1="0" y1="0" x2="0.6" y2="1">
            <Stop offset="0" stopColor="#3561FF" />
            <Stop offset="1" stopColor="#1A36C8" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#premiumPanel)" />
      </Svg>
      {children}
    </View>
  );
}

/** Maya rises into place once when the popup opens (skipped with reduce motion). */
function MayaRise({ visible, width, art }: { visible: boolean; width: number; art: MayaArt }) {
  const [rise] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!visible) {
      rise.setValue(0);
      return;
    }
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduce) => {
        if (cancelled) return;
        if (reduce) rise.setValue(1);
        else Animated.spring(rise, { toValue: 1, damping: 14, stiffness: 120, delay: 120, useNativeDriver: true }).start();
      });
    return () => {
      cancelled = true;
    };
  }, [visible, rise]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        opacity: rise,
        transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [36, 0] }) }],
      }}
    >
      {/* Soft halo so Maya's blue top stands out from the blue panel */}
      <View style={[styles.halo, { width: width * 0.86, height: width * 0.86, borderRadius: width * 0.43, left: width * 0.07, top: width * 0.06 }]} />
      <Image
        source={MAYA_ART[art].source}
        style={{ width, height: width * MAYA_ART[art].ratio }}
        resizeMode="contain"
        accessibilityIgnoresInvertColors
        accessible={false}
      />
    </Animated.View>
  );
}

/** "Old value -> Premium value", the change the learner gets (on the blue panel). */
export function ChangeRow({
  label,
  from,
  to,
  light,
}: {
  label: string;
  /** Leave out when nothing changes (only `to` is shown). */
  from?: string;
  to: string;
  /** Dark text for white backgrounds (phone layout). */
  light?: boolean;
}) {
  return (
    <View style={[styles.changeRow, light && styles.changeRowLight]}>
      <Text style={[styles.changeLabel, light && styles.changeLabelLight]}>{label}</Text>
      <View style={styles.changeValues}>
        {from ? (
          <>
            <Text style={[styles.changeFrom, light && styles.changeFromLight]}>{from}</Text>
            <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
              <Path
                d="M5 12h14m-5-5l5 5-5 5"
                stroke={light ? '#94A3B8' : 'rgba(255,255,255,0.7)'}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </>
        ) : null}
        <Text style={[styles.changeTo, light && styles.changeToLight]}>{to}</Text>
      </View>
    </View>
  );
}

/** Benefit list: one line each with a short note on desktop, a two-column grid on phones. */
export function BenefitList({
  items,
  isPhone,
  noDivider,
}: {
  items: { title: string; sub: string }[];
  isPhone: boolean;
  /** Skip the top divider (when a heading sits right above the list). */
  noDivider?: boolean;
}) {
  return (
    <View style={[styles.benefits, isPhone && styles.benefitsPhone, noDivider && styles.benefitsNoDivider]}>
      {items.map((b) => (
        <View key={b.title} style={[styles.benefitRow, isPhone && styles.benefitRowPhone]}>
          <CheckIcon size={isPhone ? 18 : 20} />
          <View style={styles.benefitText}>
            <Text style={[styles.benefitTitle, isPhone && styles.benefitTitlePhone]} numberOfLines={1}>
              {b.title}
            </Text>
            {!isPhone && <Text style={styles.benefitSub}>{b.sub}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

/** True below 768 px: plan popups switch to the bottom-sheet layout. */
export function usePlanPopupIsPhone(): boolean {
  return useWindowDimensions().width < 768;
}

/**
 * Shared layout for the plan popups, sized to fit without scrolling.
 * Desktop/tablet: blue panel (title, subtitle, `panelExtra`, Maya) on the left, `children` on the right.
 * Phone: bottom sheet with a blue header (title, subtitle, Maya) above `children`.
 */
export function PlanSplitLayout({
  visible,
  onClose,
  title,
  subtitle,
  art,
  panelExtra,
  contentAlign = 'center',
  compact = false,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle: string;
  art: MayaArt;
  panelExtra?: React.ReactNode;
  /** Desktop: 'top' starts short content near the top of the white panel instead of centring it. */
  contentAlign?: 'center' | 'top';
  /** Desktop: smaller window and Maya, height follows the content (for short popups). */
  compact?: boolean;
  children: React.ReactNode;
}) {
  const isPhone = usePlanPopupIsPhone();
  if (isPhone) {
    return (
      <PlanModalFrame visible={visible} onClose={onClose}>
        <BluePanel style={styles.phoneHeader}>
          <View style={styles.phoneHeaderText}>
            <Text style={styles.phoneTitle}>{title}</Text>
            <Text style={styles.phoneSubtitle} numberOfLines={3}>
              {subtitle}
            </Text>
          </View>
          <View style={styles.phoneMaya}>
            <MayaRise visible={visible} width={150} art={art} />
          </View>
        </BluePanel>
        <View style={styles.phoneBody}>{children}</View>
      </PlanModalFrame>
    );
  }
  return (
    <PlanModalFrame visible={visible} onClose={onClose} maxWidth={compact ? 760 : 860}>
      <View style={[styles.split, compact && styles.splitCompact]}>
        <BluePanel style={[styles.left, compact && styles.leftCompact]}>
          <View style={styles.leftText}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
            {panelExtra ? <View style={styles.changes}>{panelExtra}</View> : null}
          </View>
          <View style={styles.leftMaya}>
            <MayaRise visible={visible} width={compact ? 230 : 300} art={art} />
          </View>
        </BluePanel>
        <View style={[styles.right, contentAlign === 'top' && styles.rightTop, compact && styles.rightCompact]}>{children}</View>
      </View>
    </PlanModalFrame>
  );
}

/** "Maybe later" + secure-payment line under the main button. */
export function PlanPopupFooter({ closeLabel, onClose, preview }: { closeLabel: string; onClose: () => void; preview?: boolean }) {
  return (
    <>
      <View style={styles.footerRow}>
        <Pressable onPress={onClose} hitSlop={8} style={({ pressed }) => [pressed && { opacity: 0.6 }]}>
          <Text style={styles.secondaryText}>{closeLabel}</Text>
        </Pressable>
        <View style={styles.secureRow}>
          <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
            <Path d="M6 10V8a6 6 0 1112 0v2m-13 0h14v11H5V10z" stroke="#94A3B8" strokeWidth={2} strokeLinejoin="round" />
          </Svg>
          <Text style={styles.secureText}>Secure payment by PayHere</Text>
        </View>
      </View>
      {preview && <Text style={styles.previewNote}>Preview mode: no payment will be made.</Text>}
    </>
  );
}

/** Intro / full price block shared by the Premium popup and the Premium introduction. */
export function PremiumPriceBlock({ myPlan, caption }: { myPlan: MyPlan | null; caption?: string }) {
  const isPhone = usePlanPopupIsPhone();
  const premium = myPlan?.premium ?? DEFAULT_PREMIUM;
  const intro = Boolean(myPlan?.introOfferAvailable) && premium.introMonths > 0;
  const savePercent = Math.round((1 - premium.introPriceLkr / premium.priceLkr) * 100);
  const priceNow = intro ? premium.introPriceLkr : premium.priceLkr;
  return (
    <View style={styles.price}>
      <View style={styles.priceTop}>
        <Text style={styles.priceCaption}>{caption ?? (intro ? 'First-time offer' : 'Monthly plan')}</Text>
        {intro && savePercent > 0 && (
          <View style={styles.saveBadge}>
            <Text style={styles.saveBadgeText}>Save {savePercent}%</Text>
          </View>
        )}
      </View>
      <View style={styles.priceRow}>
        <Text style={[styles.priceMain, isPhone && styles.priceMainPhone]}>{formatLkr(priceNow)}</Text>
        <Text style={styles.pricePeriod}>/ month</Text>
        {intro && <Text style={styles.priceStrike}>{formatLkr(premium.priceLkr)}</Text>}
      </View>
      <Text style={styles.priceNote}>
        {intro
          ? `For your first ${premium.introMonths} months, then ${formatLkr(premium.priceLkr)} a month. Cancel anytime.`
          : 'Billed monthly. Cancel anytime.'}
      </Text>
    </View>
  );
}

/** The Premium benefits, short enough to fit without scrolling. */
export function premiumBenefits(hintsPerMonth: number) {
  return [
    { title: 'Unlimited conversation', sub: 'No daily minute limit' },
    { title: `${hintsPerMonth} hints a month`, sub: 'Sinhala and English help' },
    { title: '30-minute calls', sub: 'Room for real practice' },
    { title: 'Every roadmap level', sub: 'Step by step to fluency' },
    { title: 'Detailed feedback', sub: 'Grammar and pronunciation' },
  ];
}

export function PremiumSheet({
  visible,
  onClose,
  myPlan,
  reason,
  preview,
  onPurchased,
  onBuyHints,
  onBuyStart,
}: {
  visible: boolean;
  onClose: () => void;
  myPlan: MyPlan | null;
  reason?: PremiumSheetReason;
  preview?: boolean;
  onPurchased: (outcome: PurchaseOutcome) => void;
  onBuyHints: () => void;
  /** Called when the learner taps buy, before checkout opens (on web the page may leave for PayHere). */
  onBuyStart?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const isPhone = usePlanPopupIsPhone();
  const premium = myPlan?.premium ?? DEFAULT_PREMIUM;
  const intro = Boolean(myPlan?.introOfferAvailable) && premium.introMonths > 0;
  const isPremium = Boolean(myPlan?.plan.isPremium);
  // Seeing the first-time price without buying earns one reminder 3 days later (backend decides).
  useEffect(() => {
    if (intro && !isPremium && !preview) void reportOfferViewed();
  }, [intro, isPremium, preview]);
  const headline = HEADLINES[reason || 'default'] || HEADLINES.default;
  const priceNow = intro ? premium.introPriceLkr : premium.priceLkr;

  const handleBuy = async () => {
    onBuyStart?.();
    if (preview) {
      onPurchased('success');
      return;
    }
    setBusy(true);
    try {
      const outcome = await purchase({
        id: intro ? 'premium-intro' : 'premium',
        kind: 'premium',
        label: premium.name,
        amountLkr: priceNow,
        period: '/ month',
      });
      onPurchased(outcome);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PlanSplitLayout
      visible={visible}
      onClose={onClose}
      art="thumbsUp"
      title={isPremium ? "You're on Premium" : headline.title}
      subtitle={isPremium ? 'Unlimited practice is active on your account.' : headline.subtitle}
      panelExtra={
        isPremium ? null : (
          <>
            <ChangeRow label="Minutes" from="5 a day" to="Unlimited" />
            <ChangeRow
              label="Hints"
              from={`${myPlan?.hints.starterPerCall ?? 2} a call`}
              to={`${premium.hintsPerMonth} a month`}
            />
          </>
        )
      }
    >
      {isPremium ? (
        <View style={styles.statusCard}>
          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>Minutes</Text>
            <Text style={styles.statusValue}>Unlimited</Text>
          </View>
          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>Hints left</Text>
            <Text style={styles.statusValue}>{myPlan?.hints.total ?? 0}</Text>
          </View>
          {myPlan?.nextCharge?.date ? (
            <View style={styles.statusRow}>
              <Text style={styles.statusLabel}>Next payment</Text>
              <Text style={styles.statusValue}>
                {formatLkr(myPlan.nextCharge.amountLkr)} on {myPlan.nextCharge.date}
              </Text>
            </View>
          ) : null}
        </View>
      ) : (
        <PremiumPriceBlock myPlan={myPlan} />
      )}
      <BenefitList items={premiumBenefits(premium.hintsPerMonth)} isPhone={isPhone} />
      {isPremium ? (
        <MayaPrimaryButton label="Buy more hints" onPress={onBuyHints} showArrow={false} height={52} borderRadius={16} />
      ) : (
        <MayaPrimaryButton
          label={intro ? `Get Premium for ${formatLkr(priceNow)}` : 'Get Premium'}
          onPress={handleBuy}
          loading={busy}
          disabled={busy}
          showArrow={false}
          height={54}
          borderRadius={16}
        />
      )}
      <PlanPopupFooter closeLabel={isPremium ? 'Close' : 'Maybe later'} onClose={onClose} preview={preview} />
    </PlanSplitLayout>
  );
}

const styles = StyleSheet.create({
  hero: { overflow: 'hidden', justifyContent: 'flex-end' },
  bluePanel: { overflow: 'hidden', backgroundColor: '#1F3FDB' },
  halo: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.16)' },

  // Desktop / tablet: two panels
  split: { flexDirection: 'row', minHeight: 540 },
  splitCompact: { minHeight: 0 },
  left: { width: 340, justifyContent: 'space-between' },
  leftCompact: { width: 290 },
  leftText: { paddingHorizontal: 30, paddingTop: 34 },
  leftMaya: { alignItems: 'center', marginBottom: -26 },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 30, lineHeight: 35, color: '#FFFFFF', letterSpacing: -0.4 },
  subtitle: { ...fontStyle('inter', 'regular'), fontSize: 14.5, lineHeight: 21, color: 'rgba(255,255,255,0.86)', marginTop: 10 },
  changes: {
    marginTop: 22,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  // Label above the change, so long values ("LKR 8,640 per 3 months") never collide
  changeRow: { paddingVertical: 8, gap: 3 },
  changeLabel: { ...fontStyle('inter', 'medium'), fontSize: 12, color: 'rgba(255,255,255,0.7)' },
  changeValues: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6, rowGap: 2 },
  changeFrom: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: 'rgba(255,255,255,0.6)',
    textDecorationLine: 'line-through',
  },
  changeTo: { ...fontStyle('inter', 'bold'), fontSize: 13.5, color: '#FFFFFF' },
  changeRowLight: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#EEF2F8' },
  changeLabelLight: { color: '#64748B' },
  changeFromLight: { color: '#94A3B8' },
  changeToLight: { color: '#0C1B33' },
  right: { flex: 1, paddingHorizontal: 32, paddingTop: 34, paddingBottom: 22, justifyContent: 'center' },
  /** Clears the close button and lines the first box up with the title on the blue panel. */
  rightTop: { justifyContent: 'flex-start', paddingTop: 76 },
  rightCompact: { paddingTop: 60, paddingHorizontal: 28 },

  // Phone: header + body
  phoneHeader: { minHeight: 168, flexDirection: 'row', alignItems: 'flex-end' },
  phoneHeaderText: { flex: 1, paddingLeft: 20, paddingRight: 4, paddingTop: 30, paddingBottom: 20, alignSelf: 'center' },
  phoneTitle: { ...fontStyle('outfit', 'bold'), fontSize: 23, lineHeight: 27, color: '#FFFFFF', letterSpacing: -0.3 },
  phoneSubtitle: { ...fontStyle('inter', 'regular'), fontSize: 13, lineHeight: 18, color: 'rgba(255,255,255,0.86)', marginTop: 6 },
  phoneMaya: { width: 138, alignItems: 'center', marginBottom: -14, marginRight: 4 },
  phoneBody: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 18 },

  // Offer
  price: { marginBottom: 18 },
  priceTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  priceCaption: { ...fontStyle('inter', 'semiBold'), fontSize: 13, color: '#2F5BFF' },
  saveBadge: { backgroundColor: '#EC0B6B', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  saveBadgeText: { ...fontStyle('inter', 'bold'), color: '#FFFFFF', fontSize: 12 },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  priceMain: { ...fontStyle('outfit', 'extraBold'), fontSize: 40, color: '#0C1B33', letterSpacing: -0.8 },
  priceMainPhone: { fontSize: 32 },
  pricePeriod: { ...fontStyle('inter', 'medium'), fontSize: 14, color: '#64748B' },
  priceStrike: {
    ...fontStyle('inter', 'medium'),
    fontSize: 14,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
    marginLeft: 4,
  },
  priceNote: { ...fontStyle('inter', 'regular'), fontSize: 12.5, lineHeight: 18, color: '#64748B', marginTop: 2 },
  statusCard: {
    borderRadius: 16,
    backgroundColor: '#F3F6FF',
    padding: 16,
    gap: 10,
    marginBottom: 18,
  },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusLabel: { ...fontStyle('inter', 'medium'), fontSize: 14, color: '#64748B' },
  statusValue: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#0C1B33' },

  // Benefits
  benefits: { gap: 12, marginBottom: 22, paddingTop: 16, borderTopWidth: 1, borderTopColor: '#EEF2F8' },
  benefitsPhone: { flexDirection: 'row', flexWrap: 'wrap', gap: 0, rowGap: 10, marginBottom: 18, paddingTop: 14 },
  benefitsNoDivider: { borderTopWidth: 0, paddingTop: 10 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  benefitRowPhone: { width: '50%', gap: 8, paddingRight: 6 },
  benefitText: { flex: 1 },
  benefitTitle: { ...fontStyle('inter', 'semiBold'), fontSize: 14.5, color: '#0C1B33' },
  benefitTitlePhone: { fontSize: 13 },
  benefitSub: { ...fontStyle('inter', 'regular'), fontSize: 12.5, color: '#64748B', marginTop: 1 },

  // Actions
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingHorizontal: 2,
  },
  secondaryText: { ...fontStyle('inter', 'semiBold'), fontSize: 14, color: '#475569' },
  secureRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  secureText: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94A3B8' },
  previewNote: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11,
    color: '#D97706',
    textAlign: 'center',
    marginTop: 8,
  },
});
