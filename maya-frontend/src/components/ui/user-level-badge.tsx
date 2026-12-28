import React from 'react';
import { View, Text, Image, StyleSheet, Pressable, PressableProps, DimensionValue } from 'react-native';
import { Fonts, fontStyle } from '@/theme/fonts';
import { Radii } from '@/theme/tokens';
import { CrownSolidIcon } from '@/components/icons/nav-icons';
import { useOnboardingStore } from '@/services/store/onboarding-store';

import Ionicons from '@expo/vector-icons/Ionicons';
import { XpStarDock, type XpGainSignal } from '@/components/ui/xp-star-dock';
import { Skeleton } from '@/components/ui/skeleton';

export interface UserLevelBadgeProps {
  /** e.g. "Level 4" */
  levelLabel?: string;
  /** e.g. "420 / 800 XP" */
  xpLabel?: string;
  /** 0-1 progress fraction */
  progress?: number;
  /** Show the PRO badge? (legacy fallback) */
  isPro?: boolean;
  /** Specific active plan tier: 'starter' | 'basic' | 'pro' | 'premium' */
  planTier?: 'starter' | 'basic' | 'pro' | 'premium' | string;
  /** Whether the user subscription is currently inactive / locked */
  isInactive?: boolean;
  /** Whether the user is currently on a free Pro Pass / trial */
  isTrialing?: boolean;
  /** Avatar image source */
  avatarSource?: any;
  /** Called when the badge is pressed */
  onPress?: PressableProps['onPress'];
  /** Accessibility label */
  accessibilityLabel?: string;
  /** New XP: a ⭐ "+N" docks on the avatar while the XP number counts up. */
  xpGain?: XpGainSignal | null;
  /** Show skeleton placeholders while stats are still loading (avoids flashing Level 1 / 0 XP). */
  loading?: boolean;
}

/**
 * Shared user level / XP badge component used in the top bars
 * of dashboard, roadmap, and other screens.
 *
 * Source-of-truth styling matches the dashboard home screen.
 */
export function UserLevelBadge({
  levelLabel = 'Level 1',
  xpLabel = '0 / 180 XP',
  progress = 0,
  isPro = false,
  isTrialing = false,
  planTier,
  isInactive = false,
  avatarSource,
  onPress,
  accessibilityLabel = 'View level progress',
  xpGain = null,
  loading = false,
}: UserLevelBadgeProps) {
  const progressWidth = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` as DimensionValue;

  const resolvedTier = (planTier || (isPro ? 'pro' : 'starter')).toLowerCase();

  const getTierBadgeConfig = () => {
    if (isTrialing) {
      return {
        show: true,
        label: 'PRO TRIAL',
        bgColor: '#7C3AED',
        icon: <CrownSolidIcon color="#ffffff" size={9} />,
      };
    }
    switch (resolvedTier) {
      case 'premium':
        return {
          show: true,
          label: 'PREMIUM',
          bgColor: '#D97706',
          icon: <CrownSolidIcon color="#ffffff" size={9} />,
        };
      case 'pro':
        return {
          show: true,
          label: 'PRO',
          bgColor: '#D97706',
          icon: <CrownSolidIcon color="#ffffff" size={9} />,
        };
      case 'basic':
        return {
          show: true,
          label: 'BASIC',
          bgColor: '#D97706',
          icon: <CrownSolidIcon color="#ffffff" size={9} />,
        };
      default:
        return {
          show: false,
          label: '',
          bgColor: 'transparent',
          icon: null,
        };
    }
  };

  const badgeConfig = getTierBadgeConfig();
  const store = useOnboardingStore();

  const uploadedPhotoUri =
    store.avatarUrl ||
    store.user?.avatarUrl ||
    (avatarSource && typeof avatarSource === 'object' && typeof avatarSource.uri === 'string'
      ? avatarSource.uri
      : null);

  const rawUserName = (store.user?.displayName || store.name || '').trim();
  const fallbackFirstLetter = rawUserName ? rawUserName.charAt(0).toUpperCase() : 'U';

  return (
    <Pressable
      style={styles.userBadgeRow}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={badgeConfig.show && !isInactive ? `${accessibilityLabel}, ${badgeConfig.label.toLowerCase()} plan` : accessibilityLabel}
    >
      <View style={styles.levelProgressCol}>
        {loading ? (
          <>
            <Skeleton width={68} height={13} borderRadius={6} style={{ marginBottom: 4 }} />
            <Skeleton width={76} height={10} borderRadius={5} style={{ marginBottom: 4 }} />
            <Skeleton width={82} height={4} borderRadius={2} />
          </>
        ) : (
          <>
            <View style={styles.levelNameRow}>
              <Text style={styles.levelName}>{levelLabel}</Text>
              {isInactive ? (
                <View style={styles.inactiveBadge}>
                  <View style={styles.inactiveDot} />
                  <Text style={styles.inactiveBadgeText}>INACTIVE</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.xpText, isInactive && styles.xpTextInactive]}>{xpLabel}</Text>
            <View style={styles.miniProgressTrack}>
              <View style={[styles.miniProgressFill, { width: progressWidth }]} />
            </View>
          </>
        )}
      </View>
      <View>
      {uploadedPhotoUri ? (
        <View style={[styles.userAvatarWrapper, isInactive && styles.userAvatarWrapperInactive]}>
          <Image
            source={{ uri: uploadedPhotoUri }}
            style={styles.userAvatarImage}
            resizeMode="cover"
          />
        </View>
      ) : (
        <View
          style={[
            styles.userAvatarFallbackCircle,
            isInactive && styles.userAvatarWrapperInactive,
          ]}
        >
          <Text style={styles.userAvatarFallbackLetter}>{fallbackFirstLetter}</Text>
        </View>
      )}
      {/* Plan mark sits on the avatar, so a long plan name never widens the row and moves the bell. */}
      {!isInactive && badgeConfig.show ? (
        <View
          style={[styles.planMark, { backgroundColor: badgeConfig.bgColor }]}
          accessibilityLabel={badgeConfig.label}
        >
          {badgeConfig.icon}
        </View>
      ) : null}
      <XpStarDock gain={xpGain} top={-12} right={-10} />
      </View>
    </Pressable>
  );
}

/**
 * Canonical styles - aligned to the dashboard home screen.
 * Every screen that uses this component will get identical
 * font families, sizes, colours, and spacing.
 */
const styles = StyleSheet.create({
  userBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  levelProgressCol: {
    alignItems: 'flex-end',
  },
  levelNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  levelName: {
    ...fontStyle('inter', 'bold'),
    fontSize: 12.5,
    color: '#0f172a',
  },
  planMark: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inactiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: Radii.pill,
  },
  inactiveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#EF4444',
  },
  inactiveBadgeText: {
    ...fontStyle('inter', 'extraBold'),
    color: '#DC2626',
    fontSize: 9,
    letterSpacing: 0.5,
  },
  xpTextInactive: {
    color: '#94a3b8',
  },
  xpText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 10.5,
    color: '#64748b',
    marginTop: 1,
  },
  miniProgressTrack: {
    width: 68,
    height: 4,
    backgroundColor: '#e2e8f0',
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 4,
  },
  miniProgressFill: {
    height: '100%',
    backgroundColor: '#0D4EFD',
    borderRadius: 2,
  },
  userAvatarWrapper: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
  },
  userAvatarFallbackCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#0D4EFD',
    borderWidth: 2,
    borderColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userAvatarFallbackLetter: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 16,
    color: '#FFFFFF',
  },
  userAvatarWrapperInactive: {
    borderColor: '#FECACA',
  },
  userAvatarImage: {
    width: '100%',
    height: '100%',
  },
});
