import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Pressable,
  ScrollView,
  Platform,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';

const WAVE_ANIMATED = require('@/assets/images/wave-animated.webp');
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { Colors, Radii } from '@/theme/tokens';
import { Fonts, fontStyle } from '@/theme/fonts';
import {
  HistoryNavIcon,
  CrownSolidIcon,
  BannerCrownIcon,
  BannerRoadmapIcon,
  LockIcon,
} from '@/components/icons/nav-icons';
import { DesktopSidebar, DashboardTab } from '@/components/navigation/desktop-sidebar';
import { MobileTopBar } from '@/components/navigation/mobile-top-bar';
import { DesktopTopBar } from '@/components/navigation/desktop-top-bar';
import { MessageStrip } from '@/components/notifications/inbox/message-strip';
import { UrgentBar } from '@/components/notifications/inbox/urgent-bar';
import { ForYouCard, forYouItems } from '@/components/notifications/inbox/for-you-card';
import { PracticeIntent, useInbox } from '@/services/notifications/inbox-store';
import { stripItems } from '@/services/notifications/inbox-model';
import { CommonPopup, PopupPreset } from '@/components/ui/common-popup';
import { CreateSessionModal, CreateSessionConfig } from '@/components/call/create-session-modal';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import { Ionicons, Feather } from '@expo/vector-icons';
import { useOnboardingStore, OnboardingStore } from '@/services/store/onboarding-store';
import { CallSessionStore } from '@/services/store/call-session-store';
import { authService } from '@/services/auth/auth-service';
import { ReminderAsk } from '@/services/notifications/reminder-ask';
import { useUserStats } from '@/hooks/useUserStats';
import { UserLevelBadge } from '@/components/ui/user-level-badge';
import { useActiveConversation, ActiveConversationStore, isRoadmapOrIntroTopic, isValidConversationSummary } from '@/services/store/active-conversation-store';
import { fetchResumeCandidates } from '@/services/supabase';
import { Skeleton } from '@/components/ui/skeleton';
import { paymentApi } from '@/services/payment/payment-api';
import { mayaAlert } from '@/components/ui/alert-modal';
import { OutageApologyBanner } from '@/components/ui/OutageApologyBanner';
import { ProPassExpiredModal } from '@/components/modals/ProPassExpiredModal';
import { useXpCelebration, xpDockSignal } from '@/components/dashboard/xp-celebration';
import { useFirstVisitTour, useTourScrollContainer, useTourTarget } from '@/components/tour/tour-provider';
import { resolveTourLanguage } from '@/components/tour/tour-language';
import { DASHBOARD_WELCOME_TOUR } from '@/tours/dashboard-welcome';
import { promotionsApi } from '@/services/promotions/promotions-api';
import { AppStorage } from '@/services/storage/storage-adapter';
import { openPremiumSheet, openHintPacksSheet, usePremiumState } from '@/services/store/premium-store';

interface ScenarioItem {
  id: string;
  title: string;
  subtitle: string;
  iconBg: string;
  image: any;
}

const SCENARIOS: ScenarioItem[] = [
  {
    id: 'casual-chat',
    title: 'Casual Chat',
    subtitle: 'Chat about anything in everyday life',
    iconBg: '#E6F0FE',
    image: require('@/assets/images/maya-feat/casual-chat.png'),
  },
  {
    id: 'workplace',
    title: 'Workplace',
    subtitle: 'Improve your work communication',
    iconBg: '#DCF7E7',
    image: require('@/assets/images/maya-feat/workplace.png'),
  },
  {
    id: 'travel-english',
    title: 'Travel English',
    subtitle: 'Communicate while you travel',
    iconBg: '#DEF8FC',
    image: require('@/assets/images/maya-feat/travel-english.png'),
  },
  {
    id: 'role-play',
    title: 'Role Play',
    subtitle: 'Practice real-life scenarios',
    iconBg: '#F2E7FE',
    image: require('@/assets/images/maya-feat/roleplay.png'),
  },
  {
    id: 'job-interview',
    title: 'Job Interview',
    subtitle: 'Prepare for your next interview',
    iconBg: '#FEEEDC',
    image: require('@/assets/images/maya-feat/job-interveiw.png'),
  },
  {
    id: 'ielts-speaking',
    title: 'IELTS Speaking',
    subtitle: 'Improve your IELTS speaking score',
    iconBg: '#DEF2FE',
    image: require('@/assets/images/maya-feat/ielts.png'),
  },
];

function resolveScenarioFromTopic(topic?: string, scenarioId?: string): { id: string; title: string } | null {
  if (scenarioId) {
    const match = SCENARIOS.find((s) => s.id === scenarioId);
    if (match) return { id: match.id, title: match.title };
  }
  if (!topic) return null;
  if (isRoadmapOrIntroTopic(topic)) return null;

  const lower = topic.toLowerCase().trim();
  if (lower.includes('interview') || lower.includes('job interview') || lower.includes('hiring') || lower.includes('candidate')) {
    return { id: 'job-interview', title: 'Job Interview' };
  }
  if (lower.includes('work') || lower.includes('office') || lower.includes('business') || lower.includes('colleague')) {
    return { id: 'workplace', title: 'Workplace' };
  }
  if (lower.includes('travel') || lower.includes('flight') || lower.includes('vacation') || lower.includes('airport')) {
    return { id: 'travel-english', title: 'Travel English' };
  }
  if (lower.includes('ielts') || lower.includes('exam')) {
    return { id: 'ielts-speaking', title: 'IELTS Speaking' };
  }
  if (lower.includes('role play') || lower.includes('role-play') || lower.includes('roleplay')) {
    return { id: 'role-play', title: 'Role Play' };
  }
  if (
    lower === 'casual chat' ||
    lower === 'casual-chat' ||
    lower.includes('casual') ||
    lower.includes('everyday') ||
    lower.includes('chat') ||
    lower.includes('general') ||
    lower.includes('speaking practice') ||
    lower.includes('english practice')
  ) {
    return { id: 'casual-chat', title: 'Casual Chat' };
  }
  return null;
}

function getScenarioDetails(scenarioId?: string) {
  const match = SCENARIOS.find((s) => s.id === scenarioId);
  return match || SCENARIOS[0];
}

/** Deep links may carry ?popup=...; only open known, harmless popups. */
const ALLOWED_DEEPLINK_POPUPS: PopupPreset[] = [
  'unlock-premium',
  'daily-limit',
  'reactivate-plan',
  'practice-complete',
  'level-up',
];
function resolveInitialPopup(raw?: string): PopupPreset | null {
  return ALLOWED_DEEPLINK_POPUPS.find((p) => p === raw) ?? null;
}

/** Stored summaries are sent to the AI as "memory": strip quotes/newlines/control chars and cap length. */
function cleanForPrompt(value?: string | null, max = 400): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

type ScenarioTileProps = {
  item: ScenarioItem;
  isLocked: boolean;
  isDesktop: boolean;
  desktopMinHeight: number;
  desktopPaddingV: number;
  onPress: (item: ScenarioItem, isLocked: boolean) => void;
};

/**
 * One scenario. Memoised so the grid does not re-render on every stats/timer update.
 * Desktop keeps the original row card. On phones it is a vertical tile (icon on top, then
 * title and description) so the text gets the full tile width instead of ~80px.
 */
const ScenarioTile = React.memo(function ScenarioTile({
  item,
  isLocked,
  isDesktop,
  desktopMinHeight,
  desktopPaddingV,
  onPress,
}: ScenarioTileProps) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.scenarioCard,
        isDesktop
          ? [styles.scenarioCardDesktop, { minHeight: desktopMinHeight, paddingVertical: desktopPaddingV }]
          : styles.scenarioCardMobile,
        pressed && styles.cardPressed,
      ]}
      onPress={() => onPress(item, isLocked)}
      android_ripple={isDesktop ? undefined : { color: 'rgba(0, 82, 255, 0.06)' }}
      accessibilityRole="button"
      accessibilityLabel={
        isLocked ? `${item.title} (Locked, upgrade to Pro to unlock)` : `Practice ${item.title}`
      }
    >
      <View
        style={[
          styles.scenarioIconBadge,
          isDesktop && styles.scenarioIconBadgeDesktop,
          { backgroundColor: isLocked ? '#F3F4F6' : item.iconBg },
        ]}
      >
        <Image
          source={item.image}
          style={[
            styles.scenarioImage,
            isDesktop && styles.scenarioImageDesktop,
            isLocked && styles.scenarioImageLocked,
          ]}
          resizeMode="contain"
          fadeDuration={0}
        />
      </View>

      <View style={isDesktop ? styles.scenarioContent : styles.scenarioContentMobile}>
        <Text
          maxFontSizeMultiplier={1.2}
          numberOfLines={2}
          style={[
            styles.scenarioTitle,
            isDesktop ? styles.scenarioTitleDesktop : styles.scenarioTitleMobile,
            isLocked && styles.scenarioTitleLocked,
          ]}
        >
          {item.title}
        </Text>
        <Text
          maxFontSizeMultiplier={1.2}
          numberOfLines={3}
          style={[
            styles.scenarioSubtitle,
            isDesktop ? styles.scenarioSubtitleDesktop : styles.scenarioSubtitleMobile,
            isLocked && styles.scenarioSubtitleLocked,
          ]}
        >
          {item.subtitle}
        </Text>
      </View>

      {isLocked ? (
        <View style={[styles.lockIconContainer, !isDesktop && styles.lockIconContainerMobile]}>
          <LockIcon color="#94A3B8" size={16} />
        </View>
      ) : isDesktop ? (
        <Text style={styles.scenarioArrow}>›</Text>
      ) : (
        <View style={styles.scenarioArrowMobile}>
          <Feather name="arrow-up-right" size={16} color="#94A3B8" />
        </View>
      )}
    </Pressable>
  );
});

function DashboardTourController({
  tourReadyBase,
  lang,
  name,
  onFinishPrimary,
}: {
  tourReadyBase: boolean;
  lang: ReturnType<typeof resolveTourLanguage>;
  name: string;
  onFinishPrimary: () => void;
}) {
  const isFocused = useIsFocused();
  useFirstVisitTour(DASHBOARD_WELCOME_TOUR, isFocused && tourReadyBase, {
    lang,
    vars: { name },
    onFinishPrimary,
  });
  return null;
}

function DashboardScreen() {
  // Practice-reminder ask left waiting by a finished call (shown a moment after the dashboard settles).
  const dashboardFocused = useIsFocused();
  useEffect(() => {
    if (!dashboardFocused) return;
    const t = setTimeout(() => ReminderAsk.showPendingAsk(), 1500);
    return () => clearTimeout(t);
  }, [dashboardFocused]);

  const params = useLocalSearchParams<{
    name?: string;
    pro?: string;
    popup?: string;
  }>();

  const store = useOnboardingStore();
  const stats = useUserStats();
  const premiumState = usePremiumState();
  const xpCelebration = useXpCelebration(stats.xpSnapshot, stats.refreshStats, true);
  const xpGainSignal = useMemo(() => xpDockSignal(xpCelebration), [xpCelebration.runId, xpCelebration.gain]);
  const user = store.user;
  const displayName = stats.displayName || params.name || '';
  const minutesBalance = stats.minutesBalance;
  const isTimeExpired = stats.isTimeExpired;
  const isSubscriptionLocked = stats.isSubscriptionLocked;
  const hasTelcoSubscription = stats.hasTelcoSubscription;
  const planTier = stats.planTier;
  const isPro = stats.isPro;
  const usedMinutes = stats.usedMinutes;
  const totalMinutes = stats.totalMinutes;
  const resetsInText = stats.resetsInText;

  const { isPhone, isDesktop: isWideDesktop } = useBreakpoint();
  const isDesktop = !isPhone;
  const inbox = useInbox();
  // Desktop (>= 1024) shows For-you beside the hero; phone and tablet show the strip instead.
  const showForYou = isWideDesktop && forYouItems(inbox.items, new Date()).length > 0;
  const showStrip = !isWideDesktop && stripItems(inbox.items, new Date()).length > 0;
  const { height: windowHeight } = useWindowDimensions();

  useEffect(() => {
    // Prefetch promotion eligibility immediately in parallel during initial load
    promotionsApi.checkEligibility('outage-comeback-nov26').then((res) => {
      setPromoEligibility(res);
    }).catch(() => {});
    authService.fetchUserProfile();
    promotionsApi.recordComebackPing('outage_recovery');
    authService.logEvent(
      'arrive_dashboard',
      '/(tabs)/dashboard',
      {
        planTier: OnboardingStore.getState().user?.planTier || (stats.isPro ? 'pro' : 'starter'),
        isCompleted: OnboardingStore.getState().isCompleted,
      },
      'navigation'
    );
  }, []);

  // Dynamically scale card & hero heights so they fill space on taller desktop screens,
  // while staying compact enough on laptop screens (≤768px height) to prevent any vertical scrolling:
  const desktopHeroMinHeight = isDesktop
    ? Math.min(325, Math.max(160, Math.round(windowHeight * 0.35)))
    : 220;

  const desktopHeroPaddingV = isDesktop
    ? Math.min(56, Math.max(16, Math.round(windowHeight * 0.055)))
    : 20;

  const desktopCardMinHeight = isDesktop
    ? Math.min(124, Math.max(86, Math.round(windowHeight * 0.135)))
    : 114;

  const desktopCardPaddingV = isDesktop
    ? Math.min(20, Math.max(12, Math.round(windowHeight * 0.02)))
    : 20;

  const desktopMayaImgHeight = isDesktop
    ? Math.min(340, Math.max(225, Math.round(windowHeight * 0.35)))
    : 206;

  // Scale margin-top from 10px on shorter laptop screens up to 40px on taller desktop monitors:
  const desktopHeroMarginTop = isDesktop
    ? Math.min(50, Math.max(10, Math.round((windowHeight - 620) * 0.10) + 10))
    : 16;

  // Bottom banner height & padding:
  const desktopBannerMinHeight = isDesktop
    ? Math.min(94, Math.max(74, Math.round(windowHeight * 0.198)))
    : 78;

  const desktopBannerPaddingV = isDesktop
    ? Math.min(22, Math.max(15, Math.round(windowHeight * 0.022)))
    : 16;

  const [activeTab, setActiveTab] = useState<DashboardTab>('home');
  const [activePopup, setActivePopup] = useState<PopupPreset | null>(() =>
    resolveInitialPopup(params.popup),
  );
  // Old links to the extra-minutes popup (?popup=get-extra-time) now open the hint packs.
  useEffect(() => {
    if (params.popup === 'get-extra-time') openHintPacksSheet('deeplink');
  }, [params.popup]);
  const [refreshing, setRefreshing] = useState(false);
  const [createSessionVisible, setCreateSessionVisible] = useState(false);
  const [selectedScenario, setSelectedScenario] = useState<{ id: string; title: string } | null>(null);
  const [isResumingSession, setIsResumingSession] = useState(false);
  const [showProPassExpired, setShowProPassExpired] = useState(false);
  const [promoEligibility, setPromoEligibility] = useState<{ available: boolean; alreadyClaimed?: boolean } | null>(null);

  // Check if 3-day Pro Pass has ended for trialing students.
  // NOTE: useLocalSearchParams() returns a NEW object on every render, so depending on
  // `params` re-ran this effect on every render; each run fetched /v1/auth/me, which
  // updated the store and re-rendered again (an infinite ~1 req/s loop). Depend on the
  // primitive values only, and fetch the profile at most once per mount.
  const anyParams = params as any;
  const testProPassExpiredParam = anyParams?.test_pro_pass_expired as string | undefined;
  const proPassExpiredParam = anyParams?.pro_pass_expired as string | undefined;
  const popupParam = anyParams?.popup as string | undefined;
  const proPassCheckDoneRef = useRef(false);

  useEffect(() => {
    (async () => {
      if (
        testProPassExpiredParam === '1' ||
        proPassExpiredParam === '1' ||
        popupParam === 'pro-pass-expired'
      ) {
        setShowProPassExpired(true);
        return;
      }

      if (proPassCheckDoneRef.current) return;
      proPassCheckDoneRef.current = true;

      const dismissed = await AppStorage.getItem('maya_pro_pass_expired_dismissed');
      if (dismissed === 'true') return;

      const profile = ((await authService.fetchUserProfile()) || OnboardingStore.getState().user) as any;
      if (profile) {
        // fetchUserProfile() returns camelCase fields; accept snake_case too for safety
        const planStatus = profile.planStatus ?? profile.plan_status;
        const resetAt = profile.minutesResetAt ?? profile.minutes_reset_at;
        const isTrialEnded =
          planStatus === 'expired' ||
          (planStatus === 'trialing' && resetAt && new Date(resetAt) <= new Date());

        if (isTrialEnded) {
          setShowProPassExpired(true);
        }
      }
    })();
  }, [testProPassExpiredParam, proPassExpiredParam, popupParam]);

  const activeConversation = useActiveConversation();

  // Proactively clear any roadmap sessions if activeConversation happens to hold one
  useEffect(() => {
    if (
      activeConversation &&
      isRoadmapOrIntroTopic(
        activeConversation.topic,
        activeConversation.scenarioTitle,
        activeConversation.scenarioId,
        (activeConversation as any).roadmapLevelId,
        activeConversation.summary
      )
    ) {
      ActiveConversationStore.clear();
    }
  }, [activeConversation]);

  // When user reaches dashboard, ensure database and store record this as their last active step
  useEffect(() => {
    OnboardingStore.setOnboardingCompleted();
    authService.syncStep('/(tabs)/dashboard');
  }, []);

  // Until the latest-session check finishes, a user with no locally cached conversation sees a
  // skeleton in the hero instead of "Start a conversation" that flips to "Resume" a moment later.
  const [resumeChecked, setResumeChecked] = useState(false);

  // Load authoritative latest practice session from database on mount & reconcile with active conversation
  useEffect(() => {
    let mounted = true;
    // Never leave the hero in its loading state for long if the request hangs
    const settleTimer = setTimeout(() => mounted && setResumeChecked(true), 4000);
    fetchResumeCandidates().then((sessions) => {
      if (!mounted) return;
      if (sessions && sessions.length > 0) {
        // Strictly ignore intro calls, onboarding calls, or ANY roadmap curriculum sessions so the resume banner is NEVER shown for them
        const isRoadmapOrIntroSession = (s: any) => {
          if (!s) return false;
          if (s.roadmap_level_id || s.roadmapLevelId || s.level_number || s.levelNumber || s.is_roadmap) return true;
          return isRoadmapOrIntroTopic(
            s.topic,
            s.scenario_title || s.scenarioTitle,
            s.scenario_id || s.scenarioId,
            s.roadmap_level_id || s.roadmapLevelId,
            s.summary
          );
        };

        const latest = sessions.find((s) => {
          if (!s) return false;
          if (isRoadmapOrIntroSession(s)) return false;
          const resolved = resolveScenarioFromTopic(s.topic, s.scenario_id || s.scenarioId);
          return resolved !== null;
        });

        if (latest) {
          const scenario = resolveScenarioFromTopic(latest.topic, latest.scenario_id || latest.scenarioId);
          if (scenario && !isRoadmapOrIntroTopic(latest.topic, scenario.title, scenario.id, null, latest.summary)) {
            const currentStore = ActiveConversationStore.getState();
            const isSameOrNewerLocal =
              currentStore &&
              (currentStore.sessionId === latest.id ||
                (currentStore.scenarioId === scenario.id && currentStore.summary));
            ActiveConversationStore.setActive({
              sessionId: latest.id,
              scenarioId: scenario.id,
              scenarioTitle: scenario.title,
              topic: latest.topic || currentStore?.topic || scenario.title,
              summary: latest.summary || (isSameOrNewerLocal ? currentStore?.summary : undefined),
              nextFollowup: isSameOrNewerLocal ? currentStore?.nextFollowup : undefined,
              lastPracticedAt: latest.start_time || currentStore?.lastPracticedAt || new Date().toISOString(),
              durationSeconds: latest.duration_seconds || currentStore?.durationSeconds,
            });
            return;
          }
        }
        // Only clear if local store holds a roadmap/intro session; preserve valid local dashboard chat state
        const currentStore = ActiveConversationStore.getState();
        if (
          currentStore &&
          isRoadmapOrIntroTopic(
            currentStore.topic,
            currentStore.scenarioTitle,
            currentStore.scenarioId,
            (currentStore as any).roadmapLevelId,
            currentStore.summary
          )
        ) {
          ActiveConversationStore.clear();
        }
      }
    }).finally(() => {
      clearTimeout(settleTimer);
      if (mounted) setResumeChecked(true);
    });
    return () => {
      mounted = false;
      clearTimeout(settleTimer);
    };
  }, []);

  /** Returns false (and shows the right popup) when the user cannot start a call right now. UX only: the server must enforce it too. */
  const ensureCanStart = (): boolean => {
    if (isSubscriptionLocked) {
      setActivePopup('reactivate-plan');
      return false;
    }
    if (isTimeExpired) {
      if (isPro) openPremiumSheet('dashboard', 'daily_limit');
      else setActivePopup('daily-limit');
      return false;
    }
    return true;
  };

  const handleOpenCreateSession = useCallback(
    (scenario?: { id: string; title: string }, resuming: boolean = false) => {
      if (isSubscriptionLocked) {
        setActivePopup('reactivate-plan');
        return;
      }
      setIsResumingSession(resuming);
      setSelectedScenario(scenario || null);
      setCreateSessionVisible(true);
    },
    [isSubscriptionLocked],
  );

  const handleStartSession = (config: CreateSessionConfig) => {
    setCreateSessionVisible(false);

    if (!ensureCanStart()) return;

    const effectiveScenarioId = config.scenarioId || activeConversation?.scenarioId || 'casual-chat';
    const effectiveScenarioTitle = config.scenarioTitle || activeConversation?.scenarioTitle || 'Casual Chat';
    const effectiveTopic = config.topic || effectiveScenarioTitle;

    let resumeMemory: string | undefined = undefined;
    if (isResumingSession && activeConversation) {
      const parts: string[] = [];
      if (activeConversation.summary) {
        parts.push(`Previous ${cleanForPrompt(activeConversation.scenarioTitle, 60)} session summary: "${cleanForPrompt(activeConversation.summary)}".`);
      }
      if (activeConversation.nextFollowup) {
        parts.push(`Suggested follow-up topic to continue with: "${cleanForPrompt(activeConversation.nextFollowup, 200)}".`);
      } else if (activeConversation.topic) {
        parts.push(`Previous topic practiced: "${cleanForPrompt(activeConversation.topic, 200)}".`);
      }
      if (parts.length > 0) {
        resumeMemory = parts.join(' ');
      }
    }

    ActiveConversationStore.setActive({
      scenarioId: effectiveScenarioId,
      scenarioTitle: effectiveScenarioTitle,
      topic: effectiveTopic,
      summary: isResumingSession ? activeConversation?.summary : undefined,
      nextFollowup: isResumingSession ? activeConversation?.nextFollowup : undefined,
    });

    requestAnimationFrame(() => {
      CallSessionStore.startCall({
        durationSeconds: config.durationSeconds,
        durationMinutes: config.durationMinutes,
        languageMode: config.languageMode,
        sinhalaStyle: config.sinhalaStyle || (config.languageMode === 'sinhala' ? 'balanced' : undefined),
        aiSuggestions: config.aiSuggestions,
        aiCorrectionMode: config.aiCorrectionsMode === 'instant'
          ? 'correct_instantly'
          : config.aiCorrectionsMode === 'end_review'
            ? 'let_me_speak'
            : 'keep_on_track',
        topic: effectiveTopic,
        scenarioId: effectiveScenarioId,
        scenarioTitle: effectiveScenarioTitle,
        memory: resumeMemory,
        userName: user?.displayName || store.name || 'Learner',
      });
    });
  };

  const handleStartTalking = () => {
    if (!ensureCanStart()) return;
    handleOpenCreateSession({ id: 'casual-chat', title: 'Casual Chat' }, false);
  };

  const handleResumeTalking = () => {
    if (!ensureCanStart()) return;
    if (activeConversation) {
      handleOpenCreateSession(
        {
          id: activeConversation.scenarioId || 'casual-chat',
          title: activeConversation.scenarioTitle || 'Casual Chat',
        },
        true
      );
    } else {
      handleStartTalking();
    }
  };

  // "Your week" asks to start or resume practice exactly like the hero's main button.
  const resumeRef = useRef(handleResumeTalking);
  useEffect(() => {
    resumeRef.current = handleResumeTalking;
  });
  useEffect(() => {
    if (!dashboardFocused) return;
    const run = () => {
      if (PracticeIntent.take()) resumeRef.current();
    };
    run();
    return PracticeIntent.subscribe(run);
  }, [dashboardFocused]);

  const handleSelectTab = (tab: DashboardTab) => {
    const navParams = params.name ? { name: params.name } : undefined;
    if (tab === 'roadmap') {
      router.navigate({ pathname: '/roadmap', params: navParams });
    } else if (tab === 'history') {
      router.navigate({ pathname: '/history', params: navParams });
    } else if (tab === 'account') {
      router.navigate({ pathname: '/account', params: navParams });
    } else {
      setActiveTab(tab);
    }
  };

  const handleScenarioPress = useCallback(
    (item: ScenarioItem, isLocked: boolean) => {
      if (isLocked) {
        setActivePopup('unlock-premium');
        return;
      }
      ActiveConversationStore.setActive({
        scenarioId: item.id,
        scenarioTitle: item.title,
        topic: item.title,
      });
      handleOpenCreateSession({ id: item.id, title: item.title });
    },
    [handleOpenCreateSession],
  );

  // First-visit guided tour: waits until the hero has loaded and no popup / XP fill is showing,
  // including the plan popups (Premium, hint packs, purchase success, announcement)
  const { attach: attachTourScroll, onScroll: onTourScroll } = useTourScrollContainer('dashboard');
  const startTourRef = useTourTarget('dashboard.start', { scrollKey: 'dashboard' });
  const scenariosTourRef = useTourTarget('dashboard.scenarios', { scrollKey: 'dashboard' });
  const talkTimeTourRef = useTourTarget('dashboard.talkTime', { scrollKey: 'dashboard', enabled: !isDesktop });
  const tourReady =
    resumeChecked &&
    Boolean(user) &&
    activePopup === null &&
    premiumState.sheet === null &&
    !createSessionVisible &&
    !showProPassExpired &&
    !isResumingSession &&
    xpCelebration.progress === undefined;

  // Pull to refresh (phones): re-sync minutes, plan and profile without leaving the screen
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.allSettled([
        Promise.resolve(stats.refreshStats?.()),
        Promise.resolve(authService.fetchUserProfile()),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [stats]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.layoutRoot}>
        {/* ==================================================================== */}
        {/* DESKTOP SIDEBAR NAVIGATION */}
        {/* ==================================================================== */}
        {isDesktop && (
          <DesktopSidebar
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            isPro={isPro}
            isTrialing={stats.isTrialing}
            planTier={stats.planTier}
            isInactive={stats.isSubscriptionLocked || stats.isTelcoUnsubscribed}
            usedMinutes={usedMinutes}
            totalMinutes={totalMinutes}
            resetsInText={resetsInText}
            onUpgrade={() => openPremiumSheet()}
            onReactivate={() => router.push('/(tabs)/account')}
            onGetExtraTime={() => openHintPacksSheet()}
          />
        )}

        {/* ==================================================================== */}
        {/* MAIN CONTAINER WITH FIXED MOBILE TOP BAR */}
        {/* ==================================================================== */}
        <DashboardTourController
          tourReadyBase={tourReady}
          lang={resolveTourLanguage(user?.nativeLanguage ?? store.nativeLanguage)}
          name={displayName}
          onFinishPrimary={handleStartTalking}
        />
        <View style={styles.mainContainer}>
          {/* MOBILE FIXED TOP BAR (PINNED) */}
          <MobileTopBar
            pinned
            isTrialing={stats.isTrialing}
            onLevelPress={() => setActivePopup('level-up')}
            xpLabel={xpCelebration.xpLabel ?? stats.xpLabel}
            progress={xpCelebration.progress ?? stats.progress}
            xpGain={xpGainSignal}
            loading={stats.isStatsLoading && !xpCelebration.xpLabel}
          />

          {/* DESKTOP FIXED TOP BAR (PINNED) */}
          <DesktopTopBar
            title={`Hello, ${displayName}! 👋`}
            subtitle="Ready to practice English today?"
            levelLabel={stats.levelLabel}
            xpLabel={xpCelebration.xpLabel ?? stats.xpLabel}
            progress={xpCelebration.progress ?? stats.progress}
            xpGain={xpGainSignal}
            isPro={isPro}
            isTrialing={stats.isTrialing}
            planTier={stats.planTier}
            isInactive={stats.isSubscriptionLocked || stats.isTelcoUnsubscribed}
            onLevelPress={() => setActivePopup('level-up')}
          />

          {/* DESKTOP URGENT MESSAGE (payment failed, maintenance): full width under the header */}
          {isWideDesktop && <UrgentBar />}

          {/* ==================================================================== */}
          {/* MAIN SCROLLABLE CONTENT */}
          {/* ==================================================================== */}
          <ScrollView
            ref={attachTourScroll}
            onScroll={onTourScroll}
            scrollEventThrottle={32}
            style={[styles.mainScroll, isDesktop && styles.mainScrollDesktop]}
            contentContainerStyle={[
              styles.mainScrollContent,
              isDesktop && styles.mainScrollContentDesktop,
            ]}
            showsVerticalScrollIndicator={false}
            scrollEnabled={!isDesktop || windowHeight < 520}
            refreshControl={
              !isDesktop ? (
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor="#0052FF"
                  colors={['#0052FF']}
                />
              ) : undefined
            }
          >
            {/* Outage Apology & Comeback Compensation Banner (Active students only) */}
            {!Boolean(stats.isSubscriptionLocked || stats.isTelcoUnsubscribed) && (
              <OutageApologyBanner
                userTier={planTier}
                isPaidUser={isPro}
                isInactive={Boolean(stats.isSubscriptionLocked || stats.isTelcoUnsubscribed)}
                initialEligibility={promoEligibility}
              />
            )}

            {/* TOP SECTION: Header + Hero Banner paired together on desktop */}
            <View style={isDesktop ? styles.desktopTopGroup : undefined}>
              {/* GREETING ON MOBILE */}
              {!isDesktop && (
                <View style={styles.mobileGreetingSection}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={styles.greetingTitleMobile}>
                      Hello, {displayName}!{' '}
                    </Text>
                    <ExpoImage source={WAVE_ANIMATED} style={{ width: 26, height: 26 }} contentFit="contain" autoplay />
                  </View>
                  <Text style={styles.greetingSubtitleMobile}>
                    Ready to practice English today?
                  </Text>
                </View>
              )}

              {/* PHONE / TABLET: in-app messages in one slim strip */}
              {showStrip && (
                <View style={styles.messageStrip}>
                  <MessageStrip />
                </View>
              )}

              {/* HERO BANNER: "Start a conversation" OR "Resume Practice" (with For you beside it on desktop) */}
              <View style={showForYou ? [styles.heroRow, { marginTop: desktopHeroMarginTop }] : undefined}>
              <View style={[
                styles.heroCard,
                isDesktop && [
                  styles.heroCardDesktop,
                  {
                    minHeight: desktopHeroMinHeight,
                    paddingVertical: desktopHeroPaddingV,
                    marginTop: desktopHeroMarginTop,
                  },
                  showForYou && styles.heroCardBesideForYou,
                ],
              ]}>
                <View style={[styles.heroLeft, isDesktop && styles.heroLeftDesktop]}>
                  {activeConversation &&
                    !isRoadmapOrIntroTopic(
                      activeConversation.topic,
                      activeConversation.scenarioTitle,
                      activeConversation.scenarioId,
                      (activeConversation as any).roadmapLevelId,
                      activeConversation.summary
                    ) ? (
                    <>
                      <Text maxFontSizeMultiplier={1.2} style={[
                        styles.heroTitle,
                        isDesktop && styles.heroTitleDesktop,
                        showForYou && styles.heroTitleBesideForYou,
                      ]}>
                        Start a{isDesktop ? ' ' : '\n'}
                        <Text style={styles.heroTitleHighlight}>conversation</Text>
                      </Text>
                      <Text
                        maxFontSizeMultiplier={1.2}
                        style={[
                          styles.heroSubtitle,
                          styles.resumeSummarySubtitle,
                          isDesktop && styles.heroSubtitleDesktop,
                        ]}
                        numberOfLines={isDesktop ? 4 : 3}
                      >
                        {isValidConversationSummary(activeConversation.summary)
                          ? `"${activeConversation.summary}"`
                          : activeConversation.topic
                            ? `Topic: ${activeConversation.topic}`
                            : 'Jump into a real-time conversation with your AI English partner.'}
                      </Text>

                      <View style={styles.resumeButtonRow}>
                        <Pressable
                          ref={startTourRef}
                          style={({ pressed }) => [
                            styles.startTalkingButton,
                            styles.resumeActionButton,
                            isDesktop && styles.startTalkingButtonDesktop,
                            pressed && styles.startTalkingPressed,
                          ]}
                          onPress={handleResumeTalking}
                          accessibilityRole="button"
                          accessibilityLabel={`Resume ${activeConversation.scenarioTitle} with Maya`}
                        >
                          <Text style={[styles.startTalkingText, isDesktop && styles.startTalkingTextDesktop]}>
                            Resume Practice
                          </Text>
                        </Pressable>

                        <Pressable
                          style={({ pressed }) => [
                            styles.resumeStartNewButton,
                            pressed && { opacity: 0.7 },
                          ]}
                          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                          onPress={handleStartTalking}
                          accessibilityRole="button"
                          accessibilityLabel="Start fresh conversation"
                        >
                          <Text style={styles.resumeStartNewText}>New Conversation</Text>
                        </Pressable>
                      </View>
                    </>
                  ) : !resumeChecked ? (
                    <View accessibilityLabel="Loading your last conversation">
                      <Skeleton width="70%" height={isDesktop ? 40 : 30} borderRadius={8} style={{ marginBottom: 12 }} />
                      <Skeleton width="90%" height={14} borderRadius={4} style={{ marginBottom: 8 }} />
                      <Skeleton width="60%" height={14} borderRadius={4} style={{ marginBottom: 20 }} />
                      <Skeleton width={160} height={44} borderRadius={22} />
                    </View>
                  ) : (
                    <>
                      <Text maxFontSizeMultiplier={1.2} style={[
                        styles.heroTitle,
                        isDesktop && styles.heroTitleDesktop,
                        showForYou && styles.heroTitleBesideForYou,
                      ]}>
                        Start a{' '}
                        <Text style={styles.heroTitleHighlight}>conversation</Text>
                      </Text>
                      <Text maxFontSizeMultiplier={1.2} style={[
                        styles.heroSubtitle,
                        isDesktop && styles.heroSubtitleDesktop,
                      ]}>
                        Jump into a real-time conversation with your AI English partner.
                      </Text>

                      <Pressable
                        ref={startTourRef}
                        style={({ pressed }) => [
                          styles.startTalkingButton,
                          isDesktop && styles.startTalkingButtonDesktop,
                          pressed && styles.startTalkingPressed,
                        ]}
                        onPress={handleStartTalking}
                        accessibilityRole="button"
                        accessibilityLabel="Start Talking with Maya"
                      >
                        <Text style={[styles.startTalkingText, isDesktop && styles.startTalkingTextDesktop]}>
                          Start Talking
                        </Text>
                      </Pressable>
                    </>
                  )}
                </View>

                {/* Maya Waving Avatar Illustration */}
                <View style={[styles.heroRight, isDesktop && styles.heroRightDesktop]}>
                  <Image
                    source={require('@/assets/images/maya-waving.png')}
                    style={[
                      styles.mayaWavingImg,
                      isDesktop && [
                        styles.mayaWavingImgDesktop,
                        {
                          height: showForYou ? Math.min(desktopMayaImgHeight, 200) : desktopMayaImgHeight,
                          width: Math.round((showForYou ? Math.min(desktopMayaImgHeight, 200) : desktopMayaImgHeight) * 1.18),
                        },
                      ],
                    ]}
                    resizeMode="contain"
                    fadeDuration={0}
                    accessibilityLabel="Maya waving"
                  />
                </View>
              </View>
              {showForYou && <ForYouCard style={styles.forYouCard} />}
              </View>
            </View>

            {/* LOWER SECTION: Scenarios + Bottom Banner grouped together on desktop */}
            <View style={isDesktop ? styles.desktopLowerGroup : undefined}>
              {/* SECTION: "Maya can help you with" */}
              <View ref={scenariosTourRef} collapsable={false} style={styles.scenariosSection}>
                <Text style={styles.sectionHeading}>
                  Maya can help you with
                </Text>
                <Text style={styles.sectionSubheading}>
                  Choose what you want to practice today
                </Text>

                {/* Grid of Scenarios */}
                <View
                  style={[
                    styles.scenariosGrid,
                    isDesktop ? styles.scenariosGridDesktop : styles.scenariosGridMobile,
                  ]}
                >
                  {SCENARIOS.map((item) => (
                    <ScenarioTile
                      key={item.id}
                      item={item}
                      isLocked={!isPro && item.id !== 'casual-chat'}
                      isDesktop={isDesktop}
                      desktopMinHeight={desktopCardMinHeight}
                      desktopPaddingV={desktopCardPaddingV}
                      onPress={handleScenarioPress}
                    />
                  ))}
                </View>
              </View>

              {/* MOBILE: Talk Time Card */}
              {!isDesktop && (() => {
                const isInactiveMobile = Boolean(stats.isSubscriptionLocked || stats.isTelcoUnsubscribed);
                const isEndedMobile = !isInactiveMobile && isTimeExpired;
                const isUnlimitedMobile = !isInactiveMobile && stats.isUnlimited;
                const lowThreshold = totalMinutes <= 5 ? 1 : Math.max(2, totalMinutes * 0.2);
                const isLowMobile =
                  !isInactiveMobile &&
                  !isEndedMobile &&
                  minutesBalance > 0 &&
                  minutesBalance <= lowThreshold;
                const fillColor = isEndedMobile ? '#EF4444' : isLowMobile ? '#F59E0B' : '#2B5BFF';
                return (
                  <View
                    ref={talkTimeTourRef}
                    collapsable={false}
                    style={[
                      styles.talkTimeCardMobile,
                      (isInactiveMobile || isEndedMobile) && styles.talkTimeCardMobileInactive,
                    ]}
                  >
                    <View style={styles.talkTimeHeader}>
                      <Text style={styles.talkTimeTitle}>Your Talk Time</Text>
                      {isUnlimitedMobile ? (
                        <View style={styles.premiumPillMobile}>
                          <Ionicons name="diamond" size={11} color="#2B5BFF" />
                          <Text style={styles.premiumPillTextMobile}>Premium</Text>
                        </View>
                      ) : isInactiveMobile ? (
                        <View style={styles.inactiveResetBadgeMobile}>
                          <View style={styles.inactiveResetDotMobile} />
                          <Text style={styles.inactiveResetTextMobile}>Inactive</Text>
                        </View>
                      ) : (
                        <Text
                          style={[
                            styles.talkTimeReset,
                            isEndedMobile && { color: '#DC2626' },
                            isLowMobile && { color: '#D97706' },
                          ]}
                        >
                          {resetsInText}
                        </Text>
                      )}
                    </View>

                    {isUnlimitedMobile ? (
                      // Premium: two small tiles instead of a big "Unlimited" and an always-full bar.
                      <View style={styles.unlimitedTilesMobile}>
                        <View style={styles.unlimitedTileMobile}>
                          <View style={styles.unlimitedTileIconMobile}>
                            <Ionicons name="infinite" size={18} color="#2B5BFF" />
                          </View>
                          <View style={{ flexShrink: 1 }}>
                            <Text style={styles.unlimitedTileValueMobile} numberOfLines={1}>Unlimited</Text>
                            <Text style={styles.unlimitedTileLabelMobile} numberOfLines={1}>talk time</Text>
                          </View>
                        </View>
                        <View style={styles.unlimitedTileMobile}>
                          <View style={[styles.unlimitedTileIconMobile, { backgroundColor: '#FEF3C7' }]}>
                            <Ionicons name="bulb-outline" size={17} color="#D97706" />
                          </View>
                          <View style={{ flexShrink: 1 }}>
                            <Text style={styles.unlimitedTileValueMobile} numberOfLines={1}>
                              {typeof premiumState.myPlan?.hints.total === 'number' ? premiumState.myPlan?.hints.total : '–'}
                            </Text>
                            <Text style={styles.unlimitedTileLabelMobile} numberOfLines={1}>hints left</Text>
                          </View>
                        </View>
                      </View>
                    ) : (
                      <>
                      <Text
                        style={[
                          styles.talkTimeMinutes,
                          (isInactiveMobile || isEndedMobile) && styles.talkTimeMinutesInactive,
                          isLowMobile && { color: '#B45309' },
                        ]}
                      >
                        {isUnlimitedMobile ? 'Unlimited' : isInactiveMobile ? '00' : String(usedMinutes).padStart(2, '0')}{' '}
                        <Text style={styles.talkTimeTotal}>
                          {isUnlimitedMobile
                            ? typeof premiumState.myPlan?.hints.total === 'number'
                              ? `· ${premiumState.myPlan.hints.total} hints left`
                              : '· Premium'
                            : `/ ${isInactiveMobile ? '0' : totalMinutes} minutes`}
                        </Text>
                      </Text>

                      <View style={styles.progressBarTrack}>
                        <View
                          style={[
                            styles.progressBarFill,
                            isInactiveMobile
                              ? { width: '0%', backgroundColor: '#CBD5E1' }
                              : isUnlimitedMobile
                              ? { width: '100%', backgroundColor: '#2B5BFF' }
                              : {
                                  width: `${Math.min(
                                    100,
                                    Math.round((usedMinutes / Math.max(1, totalMinutes)) * 100),
                                  )}%`,
                                  backgroundColor: fillColor,
                                },
                          ]}
                        />
                      </View>
                      </>
                    )}

                    <Pressable
                      style={[
                        styles.extraTimeButton,
                        isInactiveMobile && styles.extraTimeButtonInactiveMobile,
                      ]}
                      onPress={() => {
                        if (isInactiveMobile) {
                          router.push('/(tabs)/account');
                        } else if (isUnlimitedMobile) {
                          openHintPacksSheet('dashboard');
                        } else {
                          openPremiumSheet('dashboard', isTimeExpired ? 'daily_limit' : undefined);
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={
                        isInactiveMobile
                          ? 'Reactivate Maya'
                          : isUnlimitedMobile
                            ? 'Get more hints'
                            : 'Get Premium'
                      }
                    >
                      {isInactiveMobile ? (
                        <>
                          <Feather name="refresh-cw" size={15} color="#DC2626" />
                          <Text style={[styles.extraTimeButtonText, styles.extraTimeButtonTextInactiveMobile]}>
                            Reactivate Maya →
                          </Text>
                        </>
                      ) : isUnlimitedMobile ? (
                        <>
                          <HistoryNavIcon color="#2B5BFF" size={17} />
                          <Text style={styles.extraTimeButtonText}>
                            Get more hints →
                          </Text>
                        </>
                      ) : (
                        <>
                          <CrownSolidIcon color="#2B5BFF" size={18} />
                          <Text style={styles.extraTimeButtonText}>
                            Get unlimited with Premium →
                          </Text>
                        </>
                      )}
                    </Pressable>
                  </View>
                );
              })()}

              {/* Bottom Banner (Desktop & Mobile) */}
              <View style={[
                styles.roadmapBanner,
                isDesktop && [
                  styles.roadmapBannerDesktop,
                  {
                    minHeight: desktopBannerMinHeight,
                    paddingVertical: desktopBannerPaddingV,
                  },
                ],
                !isDesktop && styles.roadmapBannerMobile,
              ]}>
                <View style={[styles.roadmapLeft, !isDesktop && styles.roadmapLeftMobile]}>
                  <View style={styles.roadmapIconWrapper}>
                    {isPro ? (
                      <BannerRoadmapIcon width={28} height={28} color="#2B7FFF" />
                    ) : (
                      <BannerCrownIcon width={30} height={24} color="#0D4EFD" />
                    )}
                  </View>
                  <View style={styles.roadmapTextCol}>
                    {isPro ? (
                      <>
                        <Text style={styles.roadmapTitle}>Your Learning Roadmap</Text>
                        <Text style={styles.roadmapSubtitle}>
                          Follow a structured path, build your skills step by step and become fluent.
                        </Text>
                      </>
                    ) : (
                      <>
                        <Text style={styles.unlockProTitle}>Unlock All Conversation With Pro</Text>
                        <Text style={styles.unlockProSubtitle}>
                          More conversations, AI feedback, advanced lessons & more!
                        </Text>
                      </>
                    )}
                  </View>
                </View>

                <Pressable
                  style={({ pressed }) => [
                    styles.roadmapButton,
                    !isDesktop && styles.roadmapButtonMobile,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={() => {
                    if (isPro) {
                      router.navigate({ pathname: '/roadmap', params: params.name ? { name: params.name } : undefined });
                    } else {
                      openPremiumSheet();
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={isPro ? 'View Roadmap' : 'Get Premium'}
                >
                  <Text style={styles.roadmapButtonText}>
                    {isPro ? 'View Roadmap →' : 'Get Premium →'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>



        {/* ==================================================================== */}
        {/* COMMON POPUP (UNLOCK WITH PREMIUM / DAILY LIMIT / PRACTICE COMPLETE / LEVEL UP) */}
        {/* ==================================================================== */}
        <CommonPopup
          visible={activePopup !== null}
          preset={activePopup || 'custom'}
          levelNumber={stats.currentLevelNumber}
          title={
            activePopup === 'level-up'
              ? 'Your Level Progress'
              : undefined
          }
          subtitle={
            activePopup === 'level-up'
              ? `You are currently on ${stats.levelLabel} with ${stats.xpLabel}.\nKeep completing speaking lessons to reach Level ${stats.currentLevelNumber + 1}!`
              : undefined
          }
          primaryButtonText={
            activePopup === 'level-up'
              ? 'View Learning Roadmap'
              : undefined
          }
          primaryButtonIcon={
            activePopup === 'level-up' ? 'arrow' : undefined
          }
          showPrimaryArrow={activePopup === 'level-up' ? true : undefined}
          onClose={() => setActivePopup(null)}
          isPastDue={stats.isPastDue}
          pastDueReason={stats.lastPaymentFailureReason}
          onPrimaryPress={async () => {
              const currentPop = activePopup;
              setActivePopup(null);
              if (currentPop === 'level-up') {
                router.push('/(tabs)/roadmap');
              } else if (currentPop === 'reactivate-plan' && stats.isPastDue) {
                try {
                  const res = await paymentApi.retryMySubscription();
                  await stats.refreshStats();
                  await mayaAlert.success(res.msg || 'Payment succeeded! Your account is now active.', 'Payment Successful');
                } catch (err: any) {
                  await mayaAlert.error(err?.message || 'Automatic card charge failed. Please update your card on your Account page.', 'Payment Failed');
                  router.push('/(tabs)/account');
                }
              } else if (currentPop === 'reactivate-plan' || currentPop === 'unlock-premium' || currentPop === 'daily-limit') {
                openPremiumSheet();
              } else if (currentPop === 'practice-complete') {
                handleStartTalking();
              }
            }}
            onFooterButtonPress={async () => {
              const currentPop = activePopup;
              setActivePopup(null);

              if (currentPop === 'reactivate-plan') {
                if (stats.isPastDue) {
                  router.push('/(tabs)/account');
                  return;
                }
                if (hasTelcoSubscription) {
                try {
                  const res = await paymentApi.reactivateTelcoSubscription();
                  await stats.refreshStats();
                  if (res.requiresPin) {
                    router.push('/(tabs)/account?reactivatePin=1' as any);
                  } else {
                    await mayaAlert.success(
                      res.message || 'Your mobile airtime subscription has been reactivated successfully!',
                      'Subscription Active'
                    );
                  }
                } catch (err: any) {
                  await mayaAlert.error(err.message || 'Failed to reactivate subscription.', 'Reactivation Error');
                }
              } else {
                router.push('/(tabs)/account?reactivate=1' as any);
              }
              return;
            }

            openPremiumSheet();
          }}
        />

        {/* CREATE NEW SESSION MODAL */}
        <CreateSessionModal
          visible={createSessionVisible}
          onClose={() => setCreateSessionVisible(false)}
          onStartSession={handleStartSession}
          scenarioId={selectedScenario?.id}
          scenarioTitle={selectedScenario?.title}
          initialTopic={
            isResumingSession && activeConversation
              ? activeConversation.nextFollowup || activeConversation.topic || activeConversation.scenarioTitle
              : undefined
          }
          isPro={isPro}
          planTier={stats.planTier}
          onUpgradePrompt={() => {
            setCreateSessionVisible(false);
            setActivePopup('unlock-premium');
          }}
        />

        {/* PRO PASS EXPIRED MODAL (Triggered when 3-day trialing Pro Pass has ended) */}
        <ProPassExpiredModal
          visible={showProPassExpired}
          onClose={async () => {
            setShowProPassExpired(false);
            await AppStorage.setItem('maya_pro_pass_expired_dismissed', 'true');
          }}
          onContinueStarter={async () => {
            setShowProPassExpired(false);
            await AppStorage.setItem('maya_pro_pass_expired_dismissed', 'true');
          }}
        />
      </View>

      {/* New XP since last visit: the top bar counts up and a ⭐ "+N" docks on the avatar (all devices) */}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  layoutRoot: {
    flex: 1,
    flexDirection: 'row',
  },
  mainContainer: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  /* Desktop Sidebar */
  brandAccent: {
    color: '#0085db',
  },
  talkTimeCardMobile: {
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    borderRadius: 20,
    padding: 18,
    marginTop: 24,
    marginBottom: 16,
  },
  talkTimeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  talkTimeTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13,
    color: '#0f172a',
  },
  talkTimeReset: {
    fontFamily: Fonts.inter.regular,
    fontSize: 11,
    color: '#94a3b8',
  },
  talkTimeMinutes: {
    ...fontStyle('inter', 'extraBold'),
    fontSize: 26,
    color: '#0f172a',
    marginTop: 8,
  },
  premiumPillMobile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#EEF2FF',
  },
  premiumPillTextMobile: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11,
    color: '#2B5BFF',
  },
  unlimitedTilesMobile: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  unlimitedTileMobile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#EEF2F7',
  },
  unlimitedTileIconMobile: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EEF2FF',
  },
  unlimitedTileValueMobile: {
    ...fontStyle('inter', 'bold'),
    fontSize: 15,
    color: '#0f172a',
  },
  unlimitedTileLabelMobile: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 1,
  },
  talkTimeTotal: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#94a3b8',
  },
  progressBarTrack: {
    width: '100%',
    height: 7,
    backgroundColor: '#f1f5f9',
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 10,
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
  extraTimeButtonText: {
    ...fontStyle('inter', 'bold'),
    color: '#2B5BFF',
    fontSize: 13.5,
  },
  talkTimeCardMobileInactive: {
    backgroundColor: '#FFF8F8',
    borderColor: '#FECACA',
  },
  inactiveResetBadgeMobile: {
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
  inactiveResetDotMobile: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#EF4444',
  },
  inactiveResetTextMobile: {
    ...fontStyle('inter', 'bold'),
    color: '#DC2626',
    fontSize: 10.5,
  },
  talkTimeMinutesInactive: {
    color: '#64748B',
  },
  extraTimeButtonInactiveMobile: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
  },
  extraTimeButtonTextInactiveMobile: {
    color: '#DC2626',
  },
  /* Main Content Area */
  mainScroll: {
    flex: 1,
  },
  mainScrollDesktop: {
    height: '100%',
  },
  mainScrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 90, // room for mobile tabs
  },
  mainScrollContentDesktop: {
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 24,
    maxWidth: 1600,
    alignSelf: 'center',
    width: '100%',
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  messageStrip: {
    marginBottom: 16,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 20,
  },
  heroCardBesideForYou: {
    flex: 2,
    marginTop: 0,
  },
  heroTitleBesideForYou: {
    fontSize: 27,
  },
  forYouCard: {
    flex: 1,
    maxWidth: 380,
  },
  desktopTopGroup: {
    gap: 0,
  },
  desktopLowerGroup: {
    gap: 16,
  },
  /* Mobile Header */
  mobileTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 2,
    borderBottomWidth: 1,
    borderBottomColor: '#f8fafc',
  },
  brandTitleMobile: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 18,
    color: '#0f172a',
    letterSpacing: -0.4,
  },
  brandTaglineMobile: {
    fontFamily: Fonts.outfit.medium,
    fontSize: 9.5,
    color: '#64748b',
    marginTop: 2,
  },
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
  proBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#D97706',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: Radii.pill,
  },
  proBadgeText: {
    ...fontStyle('inter', 'extraBold'),
    color: '#ffffff',
    fontSize: 9.5,
    letterSpacing: 0.5,
  },
  levelName: {
    ...fontStyle('inter', 'bold'),
    fontSize: 12.5,
    color: '#0f172a',
  },
  xpText: {
    fontFamily: Fonts.inter.medium,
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
    backgroundColor: '#0085db',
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
  userAvatarImage: {
    width: '100%',
    height: '100%',
  },
  /* Desktop Top Header */
  desktopTopHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 0,
  },
  greetingTitle: {
    ...fontStyle('outfit', 'medium'),
    fontSize: 20,
    color: '#1D293D',
    lineHeight: 30,
    letterSpacing: 0,
  },
  greetingSubtitle: {
    fontFamily: Fonts.outfit.regular,
    fontSize: 14,
    color: '#64748b',
    marginTop: 3,
  },
  mobileGreetingSection: {
    marginTop: 18,
    marginBottom: 16,
  },
  greetingTitleMobile: {
    ...fontStyle('outfit', 'medium'),
    fontSize: 20,
    color: '#1D293D',
    lineHeight: 30,
    letterSpacing: 0,
  },
  greetingSubtitleMobile: {
    fontFamily: Fonts.outfit.regular,
    fontSize: 13.5,
    color: '#64748b',
    marginTop: 4,
  },
  /* Hero Banner */
  heroCard: {
    backgroundColor: '#EFF6FF',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#E0EDFE',
    paddingHorizontal: 20,
    paddingVertical: 20,
    overflow: 'hidden',
    position: 'relative',
    minHeight: 220,
    justifyContent: 'center',
    marginTop: 16,
  },
  heroCardDesktop: {
    paddingHorizontal: 36,
    minHeight: 220,
    marginTop: 0,
  },
  heroLeft: {
    zIndex: 2,
    width: '100%',
  },
  heroLeftDesktop: {
    maxWidth: 540,
  },
  heroTitle: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 22,
    color: '#090D14',
    letterSpacing: -0.4,
  },
  heroTitleDesktop: {
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.5,
  },
  heroTitleHighlight: {
    fontFamily: Fonts.outfit.bold,
    color: '#0052FF',
  },
  heroSubtitle: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#334155',
    marginTop: 6,
    lineHeight: 18,
    maxWidth: 220,
  },
  heroSubtitleDesktop: {
    fontSize: 13.5,
    color: '#334155',
    marginTop: 8,
    lineHeight: 23,
    maxWidth: 460,
  },
  startTalkingButton: {
    backgroundColor: '#0052FF',
    paddingHorizontal: 20,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginTop: 16,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0px 3px 10px rgba(0, 82, 255, 0.28)' } as any)
      : {
        shadowColor: '#0052FF',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.28,
        shadowRadius: 8,
        elevation: 3,
      }),
  },
  startTalkingButtonDesktop: {
    paddingHorizontal: 32,
    minWidth: 180,
    height: 46,
    borderRadius: 14,
    marginTop: 18,
  },
  startTalkingPressed: {
    backgroundColor: '#0043D6',
    transform: [{ scale: 0.98 }],
  },
  startTalkingText: {
    ...fontStyle('outfit', 'semiBold'),
    color: '#ffffff',
    fontSize: 13.5,
    letterSpacing: 0.2,
  },
  startTalkingTextDesktop: {
    fontSize: 14.5,
  },
  heroSocialRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
  },
  overlappingAvatars: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#ffffff',
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
  },
  avatarPhoto: {
    width: '100%',
    height: '100%',
  },
  heroSocialText: {
    ...fontStyle('outfit', 'medium'),
    fontSize: 11,
    color: '#64748b',
    marginLeft: 2,
  },
  heroSocialTextDesktop: {
    fontSize: 12,
  },
  heroRight: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    zIndex: 1,
  },
  heroRightDesktop: {
    right: 18,
    bottom: 0,
  },
  mayaWavingImg: {
    width: 245,
    height: 206,
    opacity: 0.15,
  },
  mayaWavingImgDesktop: {
    width: 260,
    height: 220,
    opacity: 1
  },
  /* Scenarios Section */
  scenariosSection: {
    marginTop: 6,

  },
  sectionHeading: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 18,
    color: '#0f172a',
    letterSpacing: -0.3,
  },
  sectionSubheading: {
    fontFamily: Fonts.outfit.regular,
    fontSize: 12.5,
    color: '#64748b',
    marginTop: 2,
    marginBottom: 8,
  },
  scenariosGrid: {
    width: '100%',
  },
  scenariosGridMobile: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  scenariosGridDesktop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  scenarioCard: {
    width: '48%',
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: '#ECEEF5',
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 20,
    minHeight: 114,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0px 2px 6px rgba(0, 0, 0, 0.02)' } as any)
      : {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.02,
        shadowRadius: 6,
        elevation: 1,
      }),
  },
  // Phone tile: icon on top, text below (full tile width), arrow top-right
  scenarioCardMobile: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    minHeight: 128,
    borderRadius: 20,
  },
  scenarioCardDesktop: {
    ...Platform.select({
      web: {
        width: 'calc((100% - 24px) / 3)',
      } as any,
      default: {
        width: '31.8%',
      },
    }),
    flexGrow: 0,
    flexShrink: 0,
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 84,
    gap: 12,
    borderRadius: 18,
    marginBottom: 0,
  },
  scenarioIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scenarioIconBadgeDesktop: {
    width: 48,
    height: 48,
    borderRadius: 16,
  },
  scenarioImage: {
    width: 34,
    height: 34,
  },
  scenarioImageDesktop: {
    width: 38,
    height: 38,
  },
  scenarioContent: {
    flex: 1,
    minWidth: 0,
  },
  scenarioContentMobile: {
    alignSelf: 'stretch',
  },
  scenarioTitleMobile: {
    fontSize: 14.5,
    lineHeight: 19,
  },
  scenarioSubtitleMobile: {
    fontSize: 11.5,
    lineHeight: 15.5,
    marginTop: 3,
  },
  scenarioArrowMobile: {
    position: 'absolute',
    top: 14,
    right: 12,
  },
  scenarioTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13,
    color: '#0f172a',
    lineHeight: 16,
  },
  scenarioTitleDesktop: {
    fontSize: 14.5,
    lineHeight: 19,
  },
  scenarioSubtitle: {
    fontFamily: Fonts.inter.regular,
    fontSize: 10,
    color: '#64748b',
    marginTop: 2,
    lineHeight: 13.5,
  },
  scenarioSubtitleDesktop: {
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 15,
  },
  scenarioArrow: {
    ...fontStyle('inter', 'regular'),
    fontSize: 16,
    color: '#CBD5E1',
    marginLeft: 'auto',
  },
  scenarioImageLocked: {
    opacity: 0.35,
    ...Platform.select({
      web: {
        filter: 'grayscale(100%)',
      } as any,
    }),
  },
  scenarioTitleLocked: {
    color: '#475569',
  },
  scenarioSubtitleLocked: {
    color: '#94a3b8',
  },
  lockIconContainer: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
  lockIconContainerMobile: {
    top: 14,
    right: 12,
  },
  /* Roadmap / Pro Banner */
  roadmapBanner: {
    backgroundColor: '#0057FF',
    borderRadius: 18,
    paddingHorizontal: 26,
    paddingVertical: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  roadmapBannerDesktop: {
    borderRadius: 20,
    paddingHorizontal: 30,
  },
  roadmapLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    flex: 1,
  },
  roadmapIconWrapper: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roadmapTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#ffffff',
    letterSpacing: -0.2,
  },
  roadmapSubtitle: {
    fontFamily: Fonts.outfit.medium,
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.88)',
    marginTop: 3,
  },
  unlockProTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 18,
    color: '#ffffff',
    letterSpacing: -0.2,
  },
  unlockProSubtitle: {
    fontFamily: Fonts.inter.regular,
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.88)',
    marginTop: 3,
  },
  roadmapBannerMobile: {
    flexDirection: 'column',
    alignItems: 'stretch',
    padding: 18,
    gap: 16,
    marginTop: 18,
  },
  roadmapLeftMobile: {
    width: '100%',
  },
  roadmapTextCol: {
    flex: 1,
  },
  roadmapButton: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 24,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roadmapButtonMobile: {
    width: '100%',
    alignSelf: 'stretch',
    marginTop: 6,
  },
  roadmapButtonText: {
    ...fontStyle('outfit', 'bold'),
    color: '#0057FF',
    fontSize: 15,
    textAlign: 'center',
  },

  cardPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  buttonPressed: {
    opacity: 0.85,
  },
  minutesQuotaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 6,
    marginBottom: 14,
  },
  minutesQuotaPillExpired: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  minutesQuotaText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#0284C7',
  },
  resumePillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  resumeScenarioPill: {
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
  },
  resumeScenarioPillText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 11.5,
    color: '#0F172A',
  },
  resumeLiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  resumeLastActiveText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#64748B',
  },
  resumeSummarySubtitle: {
    color: '#334155',
    maxWidth: 270,
    lineHeight: 19,
  },
  resumeButtonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 16,
    flexWrap: 'nowrap',
  },
  resumeActionButton: {
    marginTop: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    height: 44,
    borderRadius: 12,
  },
  resumeStartNewButton: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  resumeStartNewText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#0052FF',
  },
});

export default React.memo(DashboardScreen);