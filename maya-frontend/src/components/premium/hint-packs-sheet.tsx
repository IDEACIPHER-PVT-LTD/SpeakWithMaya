import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator, Image } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { fontStyle } from '@/theme/fonts';
import { PlanModalFrame } from './plan-modal-frame';
import { MAYA_ART } from './premium-sheet';
import { formatLkr, type HintPack, type MyPlan } from '@/services/payment/billing-api';
import { purchase, type PurchaseOutcome } from '@/services/payment/purchase';

/** Width of the thinking Maya above the title. */
const MAYA_WIDTH = 120;

const PACK_COLORS = [
  { bg: '#E0F2FE', fg: '#0284C7' },
  { bg: '#EDE9FE', fg: '#6366F1' },
  { bg: '#FCE7F3', fg: '#DB2777' },
  { bg: '#DCFCE7', fg: '#16A34A' },
];

function BulbIcon({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path
        d="M9 18h6m-5 3h4M12 3a6 6 0 00-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0012 3z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function HintPacksSheet({
  visible,
  onClose,
  myPlan,
  reason,
  preview,
  onPurchased,
  onSeePremium,
}: {
  visible: boolean;
  onClose: () => void;
  myPlan: MyPlan | null;
  reason?: 'hint_limit';
  preview?: boolean;
  onPurchased: (outcome: PurchaseOutcome, pack: HintPack) => void;
  onSeePremium: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const packs = myPlan?.hintPacks ?? [];
  const isPremium = Boolean(myPlan?.plan.isPremium);
  // The pack with the best price per hint gets the "Best value" tag.
  const bestId = packs.length > 1
    ? packs.reduce((best, p) => (p.priceLkr / p.hints < best.priceLkr / best.hints ? p : best), packs[0]).id
    : null;

  const buy = async (pack: HintPack) => {
    if (preview) {
      onPurchased('success', pack);
      return;
    }
    setBusyId(pack.id);
    try {
      const outcome = await purchase({
        id: pack.id,
        kind: 'hints',
        label: `${pack.name} (${pack.hints} hints)`,
        amountLkr: pack.priceLkr,
      });
      onPurchased(outcome, pack);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PlanModalFrame visible={visible} onClose={onClose} maxWidth={520}>
      <View style={styles.body}>
        <Image
          source={MAYA_ART.thinking.source}
          style={[styles.maya, { height: MAYA_WIDTH * MAYA_ART.thinking.ratio }]}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
          accessible={false}
        />
        <Text style={styles.kicker}>{reason === 'hint_limit' ? 'OUT OF HINTS' : 'EXTRA HINTS'}</Text>
        <Text style={styles.title}>
          Never get <Text style={styles.highlight}>stuck</Text> again
        </Text>
        <Text style={styles.subtitle}>
          Hints show you what to say next, in English and Sinhala. Bought hints never expire.
        </Text>

        <View style={styles.balance}>
          <Text style={styles.balanceLabel}>Your hints</Text>
          <Text style={styles.balanceValue}>
            {myPlan?.hints.total ?? 0}
            {isPremium ? (
              <Text style={styles.balanceSub}>
                {'  '}({myPlan?.hints.monthly ?? 0} monthly + {myPlan?.hints.bought ?? 0} bought)
              </Text>
            ) : null}
          </Text>
        </View>

        {packs.length === 0 ? (
          <Text style={styles.empty}>No hint packs are on sale right now.</Text>
        ) : (
          <View style={styles.packs}>
            {packs.map((pack, i) => {
              const c = PACK_COLORS[i % PACK_COLORS.length];
              const isBest = pack.id === bestId;
              return (
                <View key={pack.id} style={[styles.pack, isBest && styles.packBest]}>
                  {isBest && (
                    <View style={styles.bestTag}>
                      <Text style={styles.bestTagText}>Best value</Text>
                    </View>
                  )}
                  <View style={[styles.packIcon, { backgroundColor: c.bg }]}>
                    <BulbIcon color={c.fg} />
                  </View>
                  <Text style={styles.packHints}>+{pack.hints}</Text>
                  <Text style={styles.packName}>{pack.name}</Text>
                  <Text style={styles.packPrice}>{formatLkr(pack.priceLkr)}</Text>
                  <Pressable
                    disabled={busyId !== null}
                    onPress={() => buy(pack)}
                    style={({ pressed }) => [
                      styles.packBtn,
                      isBest && styles.packBtnBest,
                      pressed && { opacity: 0.8 },
                      busyId !== null && busyId !== pack.id && { opacity: 0.5 },
                    ]}
                  >
                    {busyId === pack.id ? (
                      <ActivityIndicator size="small" color={isBest ? '#FFFFFF' : '#2F5BFF'} />
                    ) : (
                      <Text style={[styles.packBtnText, isBest && styles.packBtnTextBest]}>Buy</Text>
                    )}
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}

        {!isPremium && (
          <Pressable onPress={onSeePremium} style={({ pressed }) => [styles.upsell, pressed && { opacity: 0.8 }]}>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Circle cx={12} cy={12} r={11} fill="#EEF2FF" />
              <Path d="M6.5 10l3 2.6L12 8l2.5 4.6 3-2.6-1.2 6.5H7.7L6.5 10z" fill="#4F46E5" />
            </Svg>
            <Text style={styles.upsellText}>
              Premium includes <Text style={styles.upsellStrong}>{myPlan?.premium.hintsPerMonth ?? 50} hints every month</Text>{' '}
              + unlimited minutes
            </Text>
            <Text style={styles.upsellArrow}>›</Text>
          </Pressable>
        )}

        <Text style={styles.secure}>Secure payment powered by PayHere</Text>
        {preview && <Text style={styles.previewNote}>Preview mode: no payment will be made.</Text>}
      </View>
    </PlanModalFrame>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 30, paddingBottom: 22 },
  maya: { width: MAYA_WIDTH, alignSelf: 'center', marginBottom: 6 },
  kicker: { ...fontStyle('inter', 'bold'), fontSize: 11, letterSpacing: 1.4, color: '#6366F1', textAlign: 'center' },
  title: { ...fontStyle('outfit', 'bold'), fontSize: 25, color: '#0C1B33', textAlign: 'center', marginTop: 6 },
  highlight: { color: '#2F5BFF' },
  subtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    lineHeight: 20,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 16,
  },
  balance: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 18,
  },
  balanceLabel: { ...fontStyle('inter', 'medium'), fontSize: 13.5, color: '#64748B' },
  balanceValue: { ...fontStyle('inter', 'bold'), fontSize: 15, color: '#0C1B33' },
  balanceSub: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94A3B8' },
  empty: { ...fontStyle('inter', 'regular'), fontSize: 14, color: '#94A3B8', textAlign: 'center', marginBottom: 16 },
  packs: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  pack: {
    flex: 1,
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingTop: 18,
    paddingBottom: 12,
    backgroundColor: '#FFFFFF',
  },
  packBest: { borderColor: '#2F5BFF', backgroundColor: '#F5F8FF' },
  bestTag: {
    position: 'absolute',
    top: -11,
    backgroundColor: '#2F5BFF',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  bestTagText: { ...fontStyle('inter', 'bold'), fontSize: 10.5, color: '#FFFFFF' },
  packIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  packHints: { ...fontStyle('outfit', 'extraBold'), fontSize: 22, color: '#0C1B33' },
  packName: { ...fontStyle('inter', 'medium'), fontSize: 12, color: '#64748B', marginTop: 1, textAlign: 'center' },
  packPrice: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#0C1B33', marginTop: 8, marginBottom: 10 },
  packBtn: {
    alignSelf: 'stretch',
    height: 38,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#2F5BFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  packBtnBest: { backgroundColor: '#2F5BFF' },
  packBtnText: { ...fontStyle('inter', 'bold'), fontSize: 14, color: '#2F5BFF' },
  packBtnTextBest: { color: '#FFFFFF' },
  upsell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 14,
  },
  upsellText: { flex: 1, ...fontStyle('inter', 'regular'), fontSize: 13, color: '#3730A3' },
  upsellStrong: { ...fontStyle('inter', 'bold') },
  upsellArrow: { ...fontStyle('inter', 'bold'), fontSize: 20, color: '#4F46E5' },
  secure: { ...fontStyle('inter', 'regular'), fontSize: 12, color: '#94A3B8', textAlign: 'center' },
  previewNote: { ...fontStyle('inter', 'semiBold'), fontSize: 11, color: '#D97706', textAlign: 'center', marginTop: 8 },
});
