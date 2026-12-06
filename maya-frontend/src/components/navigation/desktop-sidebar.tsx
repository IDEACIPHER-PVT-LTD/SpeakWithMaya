import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, useWindowDimensions, Platform, DimensionValue } from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { Radii } from '@/theme/tokens';
import { Fonts, fontStyle } from '@/theme/fonts';
import { useTourTarget } from '@/components/tour/tour-provider';
import {
  HomeNavIcon,
  RoadmapNavIcon,
  HistoryNavIcon,
  AccountNavIcon,
  CrownNavIcon,
  CrownSolidIcon,
} from '@/components/icons/nav-icons';
import { usePremiumState, openPremiumSheet, openHintPacksSheet } from '@/services/store/premium-store';

export type DashboardTab = 'home' | 'roadmap' | 'history' | 'account' | 'upgrade';

export interface DesktopSidebarProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  isPro?: boolean;
  isTrialing?: boolean;
  planTier?: string;
  isInactive?: boolean;
  usedMinutes?: number;
  totalMinutes?: number;
  resetsInText?: string;
  onUpgrade?: () => void;
  onReactivate?: () => void;
  onGetExtraTime?: () => void;
}

interface SidebarNavItemProps {
  label: string;
  icon: (active: boolean, isHovered: boolean) => React.ReactNode;
  isActive: boolean;
  isCompact?: boolean;
  onPress: () => void;
  badge?: React.ReactNode;
  isUpgrade?: boolean;
  /** Guided-tour target id (see src/tours/). */
  tourId?: string;
}

function SidebarNavItem({
  label,
  icon,
  isActive,
  isCompact,
  onPress,
  badge,
  isUpgrade,
  tourId,
}: SidebarNavItemProps) {
  const [isHovered, setIsHovered] = useState(false);
  const tourRef = useTourTarget(tourId ?? 'nav.unknown', { enabled: Boolean(tourId) });

  return (
    <Pressable
      ref={tourRef}
      style={({ pressed }) => [
        styles.navItem,
        isUpgrade && styles.upgradeNavItem,
        isCompact && styles.navItemCompact,
        isCompact && isUpgrade && styles.upgradeNavItemCompact,
        isHovered && !isActive && (isUpgrade ? styles.upgradeItemHovered : styles.navItemHovered),
        isActive && styles.navItemActive,
        pressed && !isActive && styles.navItemPressed,
      ]}
      onPress={onPress}
      onHoverIn={() => setIsHovered(true)}
      onHoverOut={() => setIsHovered(false)}
      accessibilityRole="tab"
      accessibilityState={{ selected: isActive }}
    >
      {icon(isActive, isHovered)}

      <Text
        style={[
          styles.navLabel,
          isCompact && styles.navLabelCompact,
          isHovered && !isActive && styles.navLabelHovered,
          isUpgrade && styles.upgradeLabel,
          isActive && styles.navLabelActive,
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>

      {badge}
    </Pressable>
  );
}

export function DesktopSidebar({
  activeTab,
  onSelectTab,
  isPro = false,
  isTrialing = false,
  planTier,
  isInactive = false,
  usedMinutes,
  totalMinutes,
  resetsInText,
  onUpgrade,
  onReactivate,
  onGetExtraTime,
}: DesktopSidebarProps) {
  const { height: windowHeight } = useWindowDimensions();
  const isCompact = windowHeight < 900;
  const isVeryCompact = windowHeight < 740;
  const talkTimeTourRef = useTourTarget('dashboard.talkTime');

  const resolvedTier = (planTier || (isPro ? 'pro' : 'starter')).toLowerCase();
  const isPaid = resolvedTier !== 'starter';
  // Every paid tier is Premium now (unlimited minutes). Trials keep the minutes bar.
  const isPremium = isPaid && !isTrialing;
  const isProTier = false;
  const premiumState = usePremiumState();
  const hintsLeft = premiumState.myPlan?.hints.total;
  const showUnlimited = isPremium && !isInactive;
  const openUpgrade = () => (onUpgrade ? onUpgrade() : openPremiumSheet('sidebar'));
  const openExtra = () => (onGetExtraTime ? onGetExtraTime() : openHintPacksSheet('sidebar'));

  const currentUsed = usedMinutes ?? (isPaid ? 320 : 0);
  const currentTotal = totalMinutes ?? (resolvedTier === 'premium' ? 1200 : resolvedTier === 'pro' ? 600 : resolvedTier === 'basic' ? 450 : 5);
  const currentResetsIn = isTrialing
    ? (resetsInText ? (resetsInText.toLowerCase().includes('resets') ? resetsInText.replace(/resets in /i, 'Trial: ') : resetsInText) : 'Trial: 3 days')
    : (resetsInText ?? (isPaid ? 'Resets in 30 days' : 'Resets daily'));
  const percentFilled = Math.min(100, Math.round((currentUsed / currentTotal) * 100));
  const displayMinutes = isPaid ? String(currentUsed) : String(currentUsed).padStart(2, '0');

  // Usage States matching design: Normal (In Progress), Near Limit (>=80%), Exceeded Limit (>=100%)
  const isExceeded = !isInactive && currentTotal > 0 && currentUsed >= currentTotal;
  const isNearLimit = !isInactive && !isExceeded && percentFilled >= 80;

  const buttonBorderColor = isInactive
    ? '#FCA5A5'
    : isExceeded
    ? '#EF4444'
    : isNearLimit
    ? '#F59E0B'
    : '#2B5BFF';

  const buttonTextColor = isInactive
    ? '#DC2626'
    : isExceeded
    ? '#EF4444'
    : isNearLimit
    ? '#D97706'
    : '#2B5BFF';

  const progressFillWidth: DimensionValue = isInactive ? '0%' : isExceeded ? '100%' : `${percentFilled}%`;
  const progressFillColor = isInactive
    ? '#CBD5E1'
    : isExceeded
    ? '#EF4444'
    : isNearLimit
    ? '#F59E0B'
    : '#2B5BFF';

  const progressTrackColor = isExceeded
    ? '#FEE2E2'
    : isNearLimit
    ? '#FEF3C7'
    : '#f1f5f9';

  return (
    <View style={[
      styles.desktopSidebar,
      isCompact && styles.desktopSidebarCompact,
      isVeryCompact && styles.desktopSidebarVeryCompact,
    ]}>
      <View>
        {/* Logo Header */}
        <View style={[styles.sidebarLogoSection, isCompact && styles.sidebarLogoSectionCompact]}>
          <Text style={[styles.brandTitle, isCompact && styles.brandTitleCompact]}>
            Speakwith<Text style={styles.brandAccent}>Maya</Text>
          </Text>
          <Text style={styles.brandTagline}>
            Practice · improve · Be Confident
          </Text>
        </View>

        {/* Navigation Menu */}
        <View style={[styles.sidebarNav, isCompact && styles.sidebarNavCompact]}>
          {/* Home */}
          <SidebarNavItem
            label="Home"
            icon={(active) => <HomeNavIcon active={active} size={isCompact ? 18 : 20} />}
            isActive={activeTab === 'home'}
            isCompact={isCompact}
            onPress={() => onSelectTab('home')}
            tourId="nav.home"
          />

          {/* Roleplays */}
          <SidebarNavItem
            label="Roleplays"
            icon={(active) => <RoadmapNavIcon active={active} size={isCompact ? 18 : 20} />}
            isActive={activeTab === 'roadmap'}
            isCompact={isCompact}
            onPress={() => onSelectTab('roadmap')}
            tourId="nav.roadmap"
          />

          {/* History */}
          <SidebarNavItem
            label="History"
            icon={(active) => <HistoryNavIcon active={active} size={isCompact ? 18 : 20} />}
            isActive={activeTab === 'history'}
            isCompact={isCompact}
            onPress={() => onSelectTab('history')}
            tourId="nav.history"
          />

          {/* Account */}
          <SidebarNavItem
            label="Account"
            icon={(active) => <AccountNavIcon active={active} size={isCompact ? 18 : 20} />}
            isActive={activeTab === 'account'}
            isCompact={isCompact}
            onPress={() => onSelectTab('account')}
            tourId="nav.account"
          />

          {/* Upgrade button (hidden when user is on Premium) */}
          {!isPremium && (
            <>
              <View style={[styles.sidebarDivider, isCompact && styles.sidebarDividerCompact]} />

              <SidebarNavItem
                label="Get Premium"
                icon={(active, hovered) => (
                  <CrownNavIcon
                    color={active ? '#2B5BFF' : isTrialing ? '#7C3AED' : isProTier ? '#7C3AED' : hovered ? '#F59E0B' : '#D97706'}
                    width={isCompact ? 18 : 20}
                    height={isCompact ? 18 : 20}
                  />
                )}
                isActive={activeTab === 'upgrade'}
                isCompact={isCompact}
                isUpgrade
                onPress={openUpgrade}
                badge={
                  <View style={styles.discountBadge}>
                    <Text style={styles.discountBadgeText}>20% off</Text>
                  </View>
                }
              />
            </>
          )}
        </View>
      </View>

      {/* Premium: unlimited talk time + hints left */}
      {showUnlimited ? (
        <View ref={talkTimeTourRef} collapsable={false} style={[styles.talkTimeCard, isCompact && styles.talkTimeCardCompact]}>
          <View style={styles.talkTimeHeader}>
            <Text style={[styles.talkTimeTitle, isCompact && styles.talkTimeTitleCompact]}>Your Talk Time</Text>
            <Text style={[styles.talkTimeReset, isCompact && styles.talkTimeResetCompact]}>Premium</Text>
          </View>
          <Text style={[styles.talkTimeMinutes, isCompact && styles.talkTimeMinutesCompact]}>
            Unlimited
          </Text>
          <Text style={[styles.talkTimeTotal, { marginBottom: 10 }]}>
            {typeof hintsLeft === 'number' ? `${hintsLeft} hints left` : 'Practise as much as you want'}
          </Text>
          <Pressable
            style={[styles.extraTimeButton, { borderColor: '#C7D4FF' }, isCompact && styles.extraTimeButtonCompact]}
            onPress={openExtra}
            accessibilityRole="button"
          >
            <Text style={[styles.extraTimeButtonText, { color: '#2B5BFF' }, isCompact && styles.extraTimeButtonTextCompact]}>
              Get more hints →
            </Text>
          </Pressable>
        </View>
      ) : (
      <View ref={talkTimeTourRef} collapsable={false} style={[
        styles.talkTimeCard,
        isInactive && styles.talkTimeCardInactive,
        isNearLimit && styles.talkTimeCardNearLimit,
        isExceeded && styles.talkTimeCardExceeded,
        isCompact && styles.talkTimeCardCompact,
      ]}>
        <View style={styles.talkTimeHeader}>
          <Text style={[styles.talkTimeTitle, isCompact && styles.talkTimeTitleCompact]}>Your Talk Time</Text>
          {isInactive ? (
            <View style={[styles.inactiveResetBadge, isCompact && styles.inactiveResetBadgeCompact]}>
              <View style={styles.inactiveResetDot} />
              <Text style={styles.inactiveResetText}>Inactive</Text>
            </View>
          ) : (
            <Text style={[styles.talkTimeReset, isCompact && styles.talkTimeResetCompact]}>{currentResetsIn}</Text>
          )}
        </View>

        <Text style={[
          styles.talkTimeMinutes,
          isInactive && styles.talkTimeMinutesInactive,
          isExceeded && styles.talkTimeMinutesExceeded,
          isCompact && styles.talkTimeMinutesCompact,
        ]}>
          {isInactive ? '00' : displayMinutes}{' '}
          <Text style={[styles.talkTimeTotal, isCompact && styles.talkTimeTotalCompact]}>
            / {isInactive ? '0' : currentTotal} minutes
          </Text>
        </Text>

        <View style={[
          styles.progressBarTrack,
          { backgroundColor: progressTrackColor },
          isCompact && styles.progressBarTrackCompact,
        ]}>
          <View style={[
            styles.progressBarFill,
            { width: progressFillWidth, backgroundColor: progressFillColor },
          ]} />
        </View>

        <Pressable
          style={[
            styles.extraTimeButton,
            { borderColor: buttonBorderColor },
            isInactive && styles.extraTimeButtonInactive,
            isCompact && styles.extraTimeButtonCompact,
          ]}
          onPress={isInactive ? (onReactivate || openUpgrade) : openUpgrade}
          accessibilityRole="button"
        >
          {isInactive ? (
            <>
              <Feather name="refresh-cw" size={isCompact ? 13 : 15} color="#DC2626" />
              <Text style={[
                styles.extraTimeButtonText,
                styles.extraTimeButtonTextInactive,
                isCompact && styles.extraTimeButtonTextCompact,
              ]}>
                Reactivate Maya →
              </Text>
            </>
          ) : (
            <>
              <CrownSolidIcon color={buttonTextColor} size={isCompact ? 16 : 18} />
              <Text style={[
                styles.extraTimeButtonText,
                { color: buttonTextColor },
                isCompact && styles.extraTimeButtonTextCompact,
              ]}>
                Get unlimited with Premium →
              </Text>
            </>
          )}
        </Pressable>

        {/* Exceeded limit alert notice */}
        {isExceeded && (
          <View style={[styles.exceededAlertBox, isCompact && styles.exceededAlertBoxCompact]}>
            <Ionicons name="alert-circle" size={isCompact ? 16 : 18} color="#EF4444" style={styles.alertIcon} />
            <View style={styles.alertTextCol}>
              <Text style={[styles.alertTitle, isCompact && styles.alertTitleCompact]}>
                {isTrialing ? "You've used your trial minutes." : "You've used today's free minutes."}
              </Text>
              <Text style={[styles.alertSubtitle, isCompact && styles.alertSubtitleCompact]}>
                Get Premium for unlimited practice.
              </Text>
            </View>
          </View>
        )}
      </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  desktopSidebar: {
    width: 280,
    backgroundColor: '#F6F7FC',
    borderRightWidth: 1,
    borderRightColor: '#ECEEF5',
    paddingLeft: 14,
    paddingRight: 0,
    paddingVertical: 24,
    justifyContent: 'space-between',
    minHeight: '100%',
  },
  sidebarLogoSection: {
    marginBottom: 34,
    paddingLeft: 4,
    paddingRight: 14,
  },
  brandTitle: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 22,
    color: '#0f172a',
    letterSpacing: -0.5,
  },
  brandAccent: {
    fontFamily: Fonts.outfit.extraBold,
    color: '#0052FF',
  },
  brandTagline: {
    fontFamily: Fonts.outfit.regular,
    fontSize: 11,
    color: '#64748b',
    marginTop: 4,
  },
  sidebarNav: {
    gap: 4,
  },

  /* Nav items: flat rounded rows. Active = solid tint + blue text.
     No sliding, scaling or springy transitions. */
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    marginRight: 14,
    borderRadius: 12,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 0.15s ease',
        } as any)
      : {}),
  },
  upgradeNavItem: {
    gap: 8,
    paddingRight: 12,
  },
  upgradeNavItemCompact: {
    gap: 6,
    paddingRight: 10,
  },
  navItemActive: {
    backgroundColor: '#E6EDFF',
  },
  navItemHovered: {
    backgroundColor: '#EBEEF5',
  },
  upgradeItemHovered: {
    backgroundColor: '#FEF3C7',
  },
  navItemPressed: {
    backgroundColor: '#E2E7F1',
  },
  navLabel: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 15.5,
    color: '#64748b',
    ...(Platform.OS === 'web'
      ? ({ transition: 'color 0.15s ease' } as any)
      : {}),
  },
  navLabelHovered: {
    color: '#0F172A',
  },
  navLabelActive: {
    ...fontStyle('outfit', 'bold'),
    color: '#2B5BFF',
  },
  sidebarDivider: {
    height: 1,
    backgroundColor: '#ECEEF5',
    marginVertical: 12,
    marginRight: 14,
    marginLeft: 4,
  },
  upgradeLabel: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 14.5,
    lineHeight: 18,
    letterSpacing: -0.2,
    color: '#000036',
    flexShrink: 1,
  },
  discountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: Radii.pill,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  discountBadgeText: {
    ...fontStyle('outfit', 'bold'),
    color: '#ffffff',
    fontSize: 10.5,
    lineHeight: 14,
  },
  /* Talk Time Card */
  talkTimeCard: {
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 20,
    padding: 18,
    marginTop: 18,
    marginRight: 14,
  },
  talkTimeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  talkTimeTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13.5,
    color: '#1e293b',
  },
  talkTimeReset: {
    fontFamily: Fonts.inter.regular,
    fontSize: 12,
    color: '#94a3b8',
  },
  talkTimeMinutes: {
    ...fontStyle('inter', 'extraBold'),
    fontSize: 28,
    color: '#0f172a',
    marginTop: 8,
  },
  talkTimeTotal: {
    ...fontStyle('inter', 'medium'),
    fontSize: 14,
    color: '#94a3b8',
  },
  progressBarTrack: {
    width: '100%',
    height: 8,
    backgroundColor: '#f1f5f9',
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 12,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#2B5BFF',
    borderRadius: 4,
  },
  extraTimeButton: {
    marginTop: 16,
    borderWidth: 1.5,
    borderColor: '#2B5BFF',
    borderRadius: 14,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#ffffff',
  },
  extraTimeButtonCompact: {
    marginTop: 10,
    height: 36,
    borderRadius: 12,
  },
  extraTimeButtonText: {
    ...fontStyle('inter', 'bold'),
    color: '#2B5BFF',
    fontSize: 13.5,
  },
  extraTimeButtonTextCompact: {
    fontSize: 12.5,
  },
  talkTimeCardInactive: {
    backgroundColor: '#FFF8F8',
    borderColor: '#FECACA',
  },
  inactiveResetBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: Radii.pill,
  },
  inactiveResetBadgeCompact: {
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  inactiveResetDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#EF4444',
  },
  inactiveResetText: {
    ...fontStyle('inter', 'bold'),
    color: '#DC2626',
    fontSize: 10.5,
  },
  talkTimeMinutesInactive: {
    color: '#64748B',
  },
  extraTimeButtonInactive: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  extraTimeButtonTextInactive: {
    color: '#DC2626',
  },
  talkTimeCardNearLimit: {
    borderColor: '#F59E0B',
    backgroundColor: '#ffffff',
  },
  talkTimeCardExceeded: {
    borderColor: '#FECACA',
    backgroundColor: '#FFF8F8',
  },
  talkTimeMinutesExceeded: {
    color: '#EF4444',
  },
  exceededAlertBox: {
    marginTop: 14,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FEE2E2',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  exceededAlertBoxCompact: {
    marginTop: 8,
    padding: 9,
    gap: 6,
    borderRadius: 10,
  },
  alertIcon: {
    marginTop: 1,
  },
  alertTextCol: {
    flex: 1,
  },
  alertTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 12,
    color: '#B91C1C',
    lineHeight: 16,
  },
  alertTitleCompact: {
    fontSize: 11,
    lineHeight: 14,
  },
  alertSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#DC2626',
    marginTop: 3,
    lineHeight: 15,
  },
  alertSubtitleCompact: {
    fontSize: 10,
    lineHeight: 13,
    marginTop: 2,
  },
  /* Compact & Very Compact Height Overrides */
  desktopSidebarCompact: {
    paddingVertical: 14,
  },
  desktopSidebarVeryCompact: {
    paddingVertical: 10,
  },
  sidebarLogoSectionCompact: {
    marginBottom: 22,
  },
  brandTitleCompact: {
    fontSize: 20,
  },
  sidebarNavCompact: {
    gap: 4,
  },
  navItemCompact: {
    paddingVertical: 8,
    gap: 10,
  },
  navLabelCompact: {
    fontSize: 14,
  },
  sidebarDividerCompact: {
    marginVertical: 6,
  },
  talkTimeCardCompact: {
    padding: 12,
    marginTop: 8,
    borderRadius: 16,
  },
  talkTimeTitleCompact: {
    fontSize: 12.5,
  },
  talkTimeResetCompact: {
    fontSize: 11,
  },
  talkTimeMinutesCompact: {
    fontSize: 22,
    marginTop: 4,
  },
  talkTimeTotalCompact: {
    fontSize: 12.5,
  },
  progressBarTrackCompact: {
    marginTop: 8,
    height: 6,
  },
});