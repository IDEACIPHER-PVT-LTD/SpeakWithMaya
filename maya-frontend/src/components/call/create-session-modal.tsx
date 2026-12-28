import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  Platform,
  useWindowDimensions,
  Animated,
  Easing,
  ActivityIndicator,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Feather from '@expo/vector-icons/Feather';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { fontStyle } from '@/theme/fonts';
import { useOnboardingStore } from '@/services/store/onboarding-store';
import { TourHost, useFirstVisitTour, useTourTarget } from '@/components/tour/tour-provider';
import { resolveTourLanguage } from '@/components/tour/tour-language';
import { CREATE_SESSION_TOUR } from '@/tours/create-session';
import { CommonPopup } from '@/components/ui/common-popup';
import { PURCHASES_ENABLED } from '@/utils/platform-purchases';

export type SessionDurationMinutes = 3 | 5 | 10 | 15 | 30;
export type LanguageHelpMode = 'sinhala' | 'english';
export type SinhalaStyleMode = 'balanced' | 'deep_guidance';
export type AICorrectionsMode = 'end_review' | 'balanced' | 'instant';

export type LanguageHelpOption = 'english_only' | 'sinhala_support' | 'deep_guidance';
export type AICorrectionOption = 'let_me_speak' | 'keep_on_track' | 'correct_instantly';

export interface CreateSessionConfig {
  durationMinutes: SessionDurationMinutes;
  durationSeconds: number;
  languageMode: LanguageHelpMode;
  sinhalaStyle?: SinhalaStyleMode;
  aiSuggestions: boolean;
  aiCorrectionsMode?: AICorrectionsMode;
  topic: string;
  scenarioId?: string;
  scenarioTitle?: string;
}

export interface CreateSessionModalProps {
  visible: boolean;
  onClose: () => void;
  onStartSession: (config: CreateSessionConfig) => void;
  scenarioId?: string;
  scenarioTitle?: string;
  initialTopic?: string;
  isPro?: boolean;
  planTier?: 'starter' | 'basic' | 'pro' | 'premium';
  onUpgradePrompt?: () => void;
}

interface DurationOption {
  minutes: SessionDurationMinutes;
  tierLabel: string;
  requiresPremium: boolean;
}

interface LanguageOptionConfig {
  id: LanguageHelpOption;
  title: string;
  subtitle: string;
  iconName: any;
  iconColor: string;
  iconBg: string;
}

const LANGUAGE_OPTIONS: LanguageOptionConfig[] = [
  {
    id: 'english_only',
    title: 'English only',
    subtitle: 'Maya speaks in English only',
    iconName: 'globe-outline',
    iconColor: '#2B5BFF',
    iconBg: '#E0EDFF',
  },
  {
    id: 'sinhala_support',
    title: 'Sinhala Support',
    subtitle: 'Maya mixes Sinhala and English when you need help.',
    iconName: 'chatbubble-ellipses-outline',
    iconColor: '#9333EA',
    iconBg: '#F3E8FF',
  },
  {
    id: 'deep_guidance',
    title: 'Deep Guidance',
    subtitle: 'Maya uses both languages in every turn.',
    iconName: 'book-outline',
    iconColor: '#EA580C',
    iconBg: '#FFEDD5',
  },
];

interface CorrectionOptionConfig {
  id: AICorrectionOption;
  title: string;
  subtitle: string;
  iconType: 'sprout' | 'scale-balance' | 'flash-outline';
  iconColor: string;
  iconBg: string;
}

const CORRECTION_OPTIONS: CorrectionOptionConfig[] = [
  {
    id: 'let_me_speak',
    title: 'Let me speak',
    subtitle: 'No interruptions. Review at the end.',
    iconType: 'sprout',
    iconColor: '#059669',
    iconBg: '#E6F9F0',
  },
  {
    id: 'keep_on_track',
    title: 'Keep me on track',
    subtitle: 'Occasional corrections.',
    iconType: 'scale-balance',
    iconColor: '#2B5BFF',
    iconBg: '#E0EDFF',
  },
  {
    id: 'correct_instantly',
    title: 'Correct me instantly',
    subtitle: 'Every time I make a mistake.',
    iconType: 'flash-outline',
    iconColor: '#DB2777',
    iconBg: '#FCE7F3',
  },
];

export function CreateSessionModal({
  visible,
  onClose,
  onStartSession,
  scenarioId,
  scenarioTitle,
  initialTopic = '',
  isPro = false,
  planTier: propPlanTier,
  onUpgradePrompt,
}: CreateSessionModalProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isDesktop = windowWidth >= 768;
  const store = useOnboardingStore();

  const effectivePlanTier: 'starter' | 'basic' | 'pro' | 'premium' =
    propPlanTier ||
    ((store.user?.planTier?.toLowerCase() as any) || (isPro ? 'premium' : 'starter'));
  // Basic and Pro were folded into Premium; any paid tier unlocks all Premium durations & features.
  const isPaidUser = effectivePlanTier !== 'starter';
  const starterMinutes: SessionDurationMinutes = isPaidUser ? 5 : 3;

  const durationOptions: DurationOption[] = isPaidUser
    ? [
      { minutes: 5, tierLabel: 'Quick', requiresPremium: false },
      { minutes: 10, tierLabel: 'Standard', requiresPremium: true },
      { minutes: 15, tierLabel: 'Focused', requiresPremium: true },
      { minutes: 30, tierLabel: 'Deep', requiresPremium: true },
    ]
    : [
      { minutes: 3, tierLabel: 'Free', requiresPremium: false },
      { minutes: 10, tierLabel: 'Premium', requiresPremium: true },
      { minutes: 15, tierLabel: 'Premium', requiresPremium: true },
      { minutes: 30, tierLabel: 'Premium', requiresPremium: true },
    ];

  const userDefaultCorrection: AICorrectionOption =
    (store.aiCorrectionMode as AICorrectionOption) ||
    ((store.user as any)?.ai_correction_mode as AICorrectionOption) ||
    'keep_on_track';

  const userDefaultLanguageHelp: LanguageHelpOption =
    (store.languageMode as LanguageHelpOption) ||
    ((store.user as any)?.language_mode as LanguageHelpOption) ||
    'english_only';

  // Selected State (Defaults match user preference)
  const [selectedMinutes, setSelectedMinutes] = useState<SessionDurationMinutes>(starterMinutes);
  const [languageHelp, setLanguageHelp] = useState<LanguageHelpOption>(userDefaultLanguageHelp);
  const [aiCorrections, setAiCorrections] = useState<AICorrectionOption>(userDefaultCorrection);
  const [pickerModal, setPickerModal] = useState<'language' | 'corrections' | null>(null);
  const [showUnlockPopup, setShowUnlockPopup] = useState(false);

  // First-open guided tour explaining each setting (drawn by the <TourHost> inside this Modal)
  const timeTourRef = useTourTarget('session.time');
  const languageTourRef = useTourTarget('session.language');
  const correctionsTourRef = useTourTarget('session.corrections');
  const startTourRef = useTourTarget('session.start');
  useFirstVisitTour(CREATE_SESSION_TOUR, visible && pickerModal === null, {
    lang: resolveTourLanguage(store.user?.nativeLanguage ?? store.nativeLanguage),
  });

  // Smooth Entry / Exit Animations
  const modalAnim = useRef(new Animated.Value(0)).current;
  const pickerAnim = useRef(new Animated.Value(0)).current;
  const [isStarting, setIsStarting] = useState(false);

  useEffect(() => {
    if (visible) {
      setIsStarting(false);
      setSelectedMinutes(starterMinutes);
      setLanguageHelp(userDefaultLanguageHelp);
      setAiCorrections(userDefaultCorrection);
      setPickerModal(null);
      setShowUnlockPopup(false);
      modalAnim.setValue(0);
      Animated.spring(modalAnim, {
        toValue: 1,
        tension: 65,
        friction: 11,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [visible, starterMinutes]);

  const handleClose = () => {
    if (showUnlockPopup) {
      setShowUnlockPopup(false);
      return;
    }
    if (pickerModal) {
      closePicker();
      return;
    }
    Animated.timing(modalAnim, {
      toValue: 0,
      duration: 230,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      onClose();
    });
  };

  const openPicker = (type: 'language' | 'corrections') => {
    setPickerModal(type);
    pickerAnim.setValue(0);
    Animated.spring(pickerAnim, {
      toValue: 1,
      tension: 70,
      friction: 12,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const closePicker = (callback?: () => void) => {
    Animated.timing(pickerAnim, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      setPickerModal(null);
      setShowUnlockPopup(false);
      if (callback) callback();
    });
  };

  const isDurationLocked = (opt: DurationOption): boolean => {
    return opt.requiresPremium && !isPaidUser;
  };

  const isLanguageOptionLocked = (optId: LanguageHelpOption): boolean => {
    // Deep Guidance unlocks for Premium (including legacy Basic/Pro rows)
    if (optId === 'deep_guidance') {
      return !isPaidUser;
    }
    return false;
  };

  const handleSelectDuration = (opt: DurationOption) => {
    if (isDurationLocked(opt)) {
      setShowUnlockPopup(true);
      return;
    }
    setSelectedMinutes(opt.minutes);
  };

  const handleSelectLanguageHelp = (optId: LanguageHelpOption) => {
    if (isLanguageOptionLocked(optId)) {
      setShowUnlockPopup(true);
      return;
    }
    setLanguageHelp(optId);
  };

  const handleStart = () => {
    if (isStarting) return;
    setIsStarting(true);
    let langMode: LanguageHelpMode = 'english';
    let sStyle: SinhalaStyleMode | undefined = undefined;

    if (languageHelp === 'english_only') {
      langMode = 'english';
      sStyle = undefined;
    } else if (languageHelp === 'sinhala_support') {
      langMode = 'sinhala';
      sStyle = 'balanced';
    } else if (languageHelp === 'deep_guidance') {
      langMode = 'sinhala';
      sStyle = 'deep_guidance';
    }

    const aiSuggestions = aiCorrections !== 'let_me_speak';
    const aiCorrectionsMode: AICorrectionsMode =
      aiCorrections === 'let_me_speak'
        ? 'end_review'
        : aiCorrections === 'correct_instantly'
          ? 'instant'
          : 'balanced';

    const finalTopic = initialTopic?.trim() || (scenarioTitle ? `${scenarioTitle} practice` : 'General Spoken English Practice');

    // Let the "Starting..." spinner paint on frame 1 before closing & pushing /call
    requestAnimationFrame(() => {
      onStartSession({
        durationMinutes: selectedMinutes,
        durationSeconds: selectedMinutes * 60,
        languageMode: langMode,
        sinhalaStyle: sStyle,
        aiSuggestions,
        aiCorrectionsMode,
        topic: finalTopic,
        scenarioId,
        scenarioTitle,
      });
    });
  };

  const currentLangOpt =
    LANGUAGE_OPTIONS.find((o) => o.id === languageHelp) || LANGUAGE_OPTIONS[0];

  const currentCorrectionOpt =
    CORRECTION_OPTIONS.find((o) => o.id === aiCorrections) || CORRECTION_OPTIONS[1];

  return (
    <Modal
      transparent
      statusBarTranslucent
      visible={visible}
      animationType="none"
      onRequestClose={handleClose}
    >
      <View style={[styles.backdrop, !isDesktop && styles.backdropMobile]}>
        {/* Animated Backdrop touch to dismiss */}
        <Animated.View
          style={[
            styles.backdropTouchArea,
            {
              opacity: modalAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 1],
                extrapolate: 'clamp',
              }),
            },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleClose}
            accessibilityLabel="Close modal"
            accessibilityRole="button"
          />
        </Animated.View>

        <View
          pointerEvents="box-none"
          style={[styles.modalContainer, !isDesktop && styles.modalContainerMobile]}
        >
          <Animated.View
            style={[
              styles.card,
              isDesktop ? styles.cardDesktop : styles.cardMobile,
              !isDesktop && {
                maxHeight: windowHeight * 0.9,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
                transform: [
                  {
                    translateY: modalAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [Math.max(windowHeight, 850), 0],
                    }),
                  },
                ],
              },
              isDesktop && {
                opacity: modalAnim,
                transform: [
                  {
                    scale: modalAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.94, 1],
                    }),
                  },
                ],
              },
            ]}
          >
            {/* Mobile Drag Handle */}
            {!isDesktop && <View style={styles.sheetHandle} />}

            {/* Header */}
            <View style={[styles.headerRow, !isDesktop && styles.headerRowMobile]}>
              <View style={styles.headerLeft}>
                {/* Speaking Session Mic Badge */}
                <View style={[styles.avatarCircle, !isDesktop && styles.avatarCircleMobile]}>
                  <Ionicons name="mic-outline" size={isDesktop ? 19 : 21} color="#0D4EFD" />
                </View>
                <View style={styles.headerTextGroup}>
                  <Text style={[styles.headerTitle, !isDesktop && styles.headerTitleMobile]}>
                    Create New <Text style={styles.headerHighlight}>Session</Text>
                  </Text>
                  {isDesktop && (
                    <Text style={styles.headerSubtitle}>
                      Choose your settings and let's start talking!
                    </Text>
                  )}
                </View>
              </View>

              {/* Close Button */}
              <Pressable
                style={({ pressed }) => [styles.closeBtn, !isDesktop && styles.closeBtnMobile, pressed && styles.btnPressed]}
                onPress={handleClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={8}
              >
                <Ionicons name="close" size={isDesktop ? 20 : 22} color="#64748B" />
              </Pressable>
            </View>

            {/* Content Area (Scrollable on Mobile so it never clips) */}
            <ScrollView
              style={[styles.scrollArea, !isDesktop && styles.scrollAreaMobile]}
              contentContainerStyle={[styles.scrollContent, !isDesktop && styles.scrollContentMobile]}
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              {/* SECTION 1: Practice Time */}
              <View ref={timeTourRef} collapsable={false} style={[styles.sectionContainer, !isDesktop && styles.sectionContainerMobile]}>
                {isDesktop ? (
                  <View style={styles.sectionHeader}>
                    <View style={[styles.sectionIconBadge, { backgroundColor: '#E0EDFF' }]}>
                      <Ionicons name="time-outline" size={20} color="#2B5BFF" />
                    </View>
                    <View style={styles.sectionTextGroup}>
                      <Text style={styles.sectionTitle}>Practice time</Text>
                      <Text style={styles.sectionSubtitle}>How long do you want to practice?</Text>
                    </View>
                  </View>
                ) : (
                  <Text style={styles.mobileSectionLabel}>Practice time</Text>
                )}

                {/* 4 Duration Cards Grid (Figma Spec) */}
                <View style={[styles.durationRow, !isDesktop && styles.durationRowMobile]}>
                  {durationOptions.map((opt) => {
                    const locked = isDurationLocked(opt);
                    const isSelected = !locked && selectedMinutes === opt.minutes;

                    if (locked) {
                      return (
                        <Pressable
                          key={opt.minutes}
                          style={({ pressed }) => [
                            styles.durationCard,
                            !isDesktop && styles.durationCardMobile,
                            styles.durationCardLocked,
                            pressed && styles.btnPressed,
                          ]}
                          onPress={() => handleSelectDuration(opt)}
                          accessibilityRole="button"
                          accessibilityLabel={`${opt.minutes} minutes ${opt.tierLabel} locked. Tap to upgrade.`}
                        >
                          {/* Top-Right Lock Icon */}
                          <View style={styles.cardTopRightIndicator}>
                            <Ionicons name="lock-closed" size={14} color="#475569" />
                          </View>

                          {/* Middle Row: Gray Clock Circle + Minutes & Crown Tier */}
                          <View style={[styles.durationCardMainRow, !isDesktop && styles.durationCardMainRowMobile]}>
                            <View style={[styles.durationClockCircleLocked, !isDesktop && styles.durationClockCircleMobile]}>
                              <Ionicons name="time-outline" size={isDesktop ? 18 : 19} color="#475569" />
                            </View>
                            <View style={styles.durationTextCol}>
                              <Text style={[styles.durationMinutesTextLocked, !isDesktop && styles.durationMinutesTextMobile]}>
                                {opt.minutes} min
                              </Text>
                              <View style={styles.durationTierCrownRow}>
                                <SmallCrownSvg color="#D97706" size={12} />
                                <Text style={[styles.durationTierTextLocked, !isDesktop && styles.durationTierTextMobile]}>
                                  {opt.tierLabel}
                                </Text>
                              </View>
                            </View>
                          </View>

                          {/* Bottom Upgrade Pill Button */}
                          {PURCHASES_ENABLED && (
                            <View style={[styles.cardUpgradePill, !isDesktop && styles.cardUpgradePillMobile]}>
                              <Text style={[styles.cardUpgradePillText, !isDesktop && styles.cardUpgradePillTextMobile]}>Upgrade</Text>
                            </View>
                          )}
                        </Pressable>
                      );
                    }

                    return (
                      <Pressable
                        key={opt.minutes}
                        style={({ pressed }) => [
                          styles.durationCard,
                          !isDesktop && styles.durationCardMobile,
                          styles.durationCardUnlocked,
                          isSelected && styles.durationCardSelected,
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() => handleSelectDuration(opt)}
                        accessibilityRole="button"
                        accessibilityLabel={`${opt.minutes} minutes ${opt.tierLabel}`}
                      >
                        {/* Top-Right Radio Indicator */}
                        <View style={styles.cardTopRightIndicator}>
                          <RadioIndicator selected={isSelected} />
                        </View>

                        {/* Middle Row: Blue Clock Circle + Minutes & Tier */}
                        <View style={[styles.durationCardMainRow, !isDesktop && styles.durationCardMainRowMobile]}>
                          <View
                            style={[
                              styles.durationClockCircleUnlocked,
                              !isDesktop && styles.durationClockCircleMobile,
                              isSelected && styles.durationClockCircleSelected,
                            ]}
                          >
                            <Ionicons
                              name="time-outline"
                              size={isDesktop ? 19 : 20}
                              color={isSelected ? '#0D4EFD' : '#64748B'}
                            />
                          </View>
                          <View style={styles.durationTextCol}>
                            <Text
                              style={[
                                styles.durationMinutesText,
                                !isDesktop && styles.durationMinutesTextMobile,
                                isSelected && styles.durationMinutesTextSelected,
                              ]}
                            >
                              {opt.minutes} min
                            </Text>
                            <Text
                              style={[
                                styles.durationTierText,
                                !isDesktop && styles.durationTierTextMobile,
                                isSelected && styles.durationTierSelected,
                              ]}
                            >
                              {opt.tierLabel}
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* SECTION 2: Language Help */}
              <View ref={languageTourRef} collapsable={false} style={[styles.sectionContainer, !isDesktop && styles.sectionContainerMobile]}>
                {isDesktop && (
                  <View style={styles.sectionHeader}>
                    <View style={[styles.sectionIconBadge, { backgroundColor: '#E6F9F0' }]}>
                      <Ionicons name="language-outline" size={20} color="#059669" />
                    </View>
                    <View style={styles.sectionTextGroup}>
                      <Text style={styles.sectionTitle}>Language help</Text>
                      <Text style={styles.sectionSubtitle}>
                        Practise with friendly Sinhala coaching whenever you need help.
                      </Text>
                    </View>
                  </View>
                )}

                {isDesktop ? (
                  <View style={styles.threeColRow}>
                    {LANGUAGE_OPTIONS.map((opt) => {
                      const locked = isLanguageOptionLocked(opt.id);
                      const isSelected = !locked && languageHelp === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          style={({ pressed }) => [
                            styles.choiceCard,
                            locked && styles.choiceCardLocked,
                            isSelected && styles.choiceCardSelected,
                            pressed && styles.btnPressed,
                          ]}
                          onPress={() => handleSelectLanguageHelp(opt.id)}
                          accessibilityRole="button"
                        >
                          {/* Top-Right Radio or Lock */}
                          <View style={styles.cardTopRightIndicator}>
                            {locked ? (
                              <Ionicons name="lock-closed" size={14} color="#475569" />
                            ) : (
                              <RadioIndicator selected={isSelected} />
                            )}
                          </View>

                          <View style={styles.choiceTopRow}>
                            <View style={[styles.choiceIconCircle, { backgroundColor: opt.iconBg }]}>
                              <Ionicons name={opt.iconName} size={18} color={opt.iconColor} />
                            </View>
                            <View style={styles.choiceTextCol}>
                              <Text
                                style={[
                                  styles.choiceTitle,
                                  locked && styles.choiceTitleLocked,
                                  isSelected && styles.choiceTitleSelected,
                                ]}
                              >
                                {opt.title}
                              </Text>
                              <Text style={styles.choiceSubtitle}>{opt.subtitle}</Text>
                            </View>
                          </View>

                          {locked && PURCHASES_ENABLED && (
                            <View style={[styles.cardUpgradePill, { marginTop: 8, width: '78%', alignSelf: 'center' }]}>
                              <Text style={styles.cardUpgradePillText}>Upgrade</Text>
                            </View>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  /* Mobile Compact Setting Row */
                  <Pressable
                    style={({ pressed }) => [styles.summaryCard, pressed && styles.btnPressed]}
                    onPress={() => openPicker('language')}
                    accessibilityRole="button"
                    accessibilityLabel={`Language help: ${currentLangOpt.title}. Tap to change.`}
                  >
                    <View style={[styles.summaryIconCircle, { backgroundColor: currentLangOpt.iconBg }]}>
                      <Ionicons name={currentLangOpt.iconName} size={20} color={currentLangOpt.iconColor} />
                    </View>
                    <View style={styles.summaryTextCol}>
                      <Text style={styles.summaryLabel}>Language help</Text>
                      <Text style={styles.summaryTitle} numberOfLines={1}>
                        {currentLangOpt.title}
                      </Text>
                    </View>
                    <View style={styles.changeActionRow}>
                      <Text style={styles.changeText}>Change</Text>
                      <Ionicons name="chevron-forward" size={16} color="#0D4EFD" />
                    </View>
                  </Pressable>
                )}
              </View>

              {/* SECTION 3: AI corrections */}
              <View ref={correctionsTourRef} collapsable={false} style={[styles.sectionContainer, !isDesktop && styles.sectionContainerMobile]}>
                {isDesktop && (
                  <View style={styles.sectionHeader}>
                    <View style={[styles.sectionIconBadge, { backgroundColor: '#FDE8EE' }]}>
                      <Ionicons name="chatbubbles-outline" size={20} color="#E11D48" />
                    </View>
                    <View style={styles.sectionTextGroup}>
                      <Text style={styles.sectionTitle}>AI corrections</Text>
                      <Text style={styles.sectionSubtitle}>
                        Choose when Maya should correct your mistakes.
                      </Text>
                    </View>
                  </View>
                )}

                {isDesktop ? (
                  <View style={styles.threeColRow}>
                    {CORRECTION_OPTIONS.map((opt) => {
                      const isSelected = aiCorrections === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          style={({ pressed }) => [
                            styles.choiceCard,
                            isSelected && styles.choiceCardSelected,
                            pressed && styles.btnPressed,
                          ]}
                          onPress={() => setAiCorrections(opt.id)}
                          accessibilityRole="button"
                        >
                          {/* Top-Right Radio Indicator */}
                          <View style={styles.cardTopRightIndicator}>
                            <RadioIndicator selected={isSelected} />
                          </View>

                          <View style={styles.choiceTopRow}>
                            <View style={[styles.choiceIconCircle, { backgroundColor: opt.iconBg }]}>
                              {opt.iconType === 'scale-balance' ? (
                                <Ionicons name="options-outline" size={19} color={opt.iconColor} />
                              ) : opt.iconType === 'sprout' ? (
                                <Ionicons name="leaf-outline" size={19} color={opt.iconColor} />
                              ) : (
                                <Ionicons name="flash-outline" size={18} color={opt.iconColor} />
                              )}
                            </View>
                            <View style={styles.choiceTextCol}>
                              <Text
                                style={[
                                  styles.choiceTitle,
                                  isSelected && styles.choiceTitleSelected,
                                ]}
                              >
                                {opt.title}
                              </Text>
                              <Text style={styles.choiceSubtitle}>{opt.subtitle}</Text>
                            </View>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  /* Mobile Compact Setting Row */
                  <Pressable
                    style={({ pressed }) => [styles.summaryCard, pressed && styles.btnPressed]}
                    onPress={() => openPicker('corrections')}
                    accessibilityRole="button"
                    accessibilityLabel={`AI corrections: ${currentCorrectionOpt.title}. Tap to change.`}
                  >
                    <View style={[styles.summaryIconCircle, { backgroundColor: currentCorrectionOpt.iconBg }]}>
                      {currentCorrectionOpt.iconType === 'scale-balance' ? (
                        <Ionicons name="options-outline" size={20} color={currentCorrectionOpt.iconColor} />
                      ) : currentCorrectionOpt.iconType === 'sprout' ? (
                        <Ionicons name="leaf-outline" size={20} color={currentCorrectionOpt.iconColor} />
                      ) : (
                        <Ionicons name="flash-outline" size={20} color={currentCorrectionOpt.iconColor} />
                      )}
                    </View>
                    <View style={styles.summaryTextCol}>
                      <Text style={styles.summaryLabel}>AI corrections</Text>
                      <Text style={styles.summaryTitle} numberOfLines={1}>
                        {currentCorrectionOpt.title}
                      </Text>
                    </View>
                    <View style={styles.changeActionRow}>
                      <Text style={styles.changeText}>Change</Text>
                      <Ionicons name="chevron-forward" size={16} color="#0D4EFD" />
                    </View>
                  </Pressable>
                )}
              </View>
            </ScrollView>

            {/* Bottom Actions Bar */}
            <View style={[styles.footerRow, !isDesktop && styles.footerRowMobile]}>
              <Pressable
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.btnPressed]}
                onPress={handleClose}
                accessibilityRole="button"
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>

              <Pressable
                ref={startTourRef}
                style={({ pressed }) => [styles.startBtn, (pressed || isStarting) && styles.startBtnPressed]}
                onPress={handleStart}
                disabled={isStarting}
                accessibilityRole="button"
                accessibilityState={{ disabled: isStarting, busy: isStarting }}
              >
                {isStarting ? (
                  <>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <Text style={styles.startBtnText}>Starting...</Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.startBtnText}>Start Session</Text>
                    <Feather name="arrow-right" size={17} color="#FFFFFF" />
                  </>
                )}
              </Pressable>
            </View>

            {/* SUB-PICKER POPUP / BOTTOM SHEET OVERLAY */}
            {pickerModal && (
              <View style={styles.pickerOverlay}>
                <Animated.View
                  style={[
                    styles.pickerBackdropTouch,
                    {
                      opacity: pickerAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, 1],
                      }),
                    },
                  ]}
                >
                  <Pressable
                    style={StyleSheet.absoluteFill}
                    onPress={() => closePicker()}
                    accessibilityRole="button"
                    accessibilityLabel="Close picker"
                  />
                </Animated.View>
                <Animated.View
                  style={[
                    styles.pickerSheet,
                    {
                      paddingBottom: Math.max(insets.bottom, 20) + 12,
                      transform: [
                        {
                          translateY: pickerAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [500, 0],
                          }),
                        },
                      ],
                    },
                  ]}
                >
                  {/* Sheet Handle */}
                  <View style={styles.sheetHandle} />

                  {/* Header */}
                  <View style={styles.pickerHeaderRow}>
                    <View style={styles.pickerHeaderLeft}>
                      <View
                        style={[
                          styles.sectionIconBadge,
                          {
                            backgroundColor:
                              pickerModal === 'language' ? '#E6F9F0' : '#FDE8EE',
                          },
                        ]}
                      >
                        {pickerModal === 'language' ? (
                          <Ionicons name="language-outline" size={18} color="#059669" />
                        ) : (
                          <Ionicons name="chatbubbles-outline" size={18} color="#E11D48" />
                        )}
                      </View>
                      <View style={styles.sectionTextGroup}>
                        <Text style={styles.pickerHeaderTitle}>
                          {pickerModal === 'language' ? 'Language help' : 'AI corrections'}
                        </Text>
                        <Text style={styles.pickerHeaderSubtitle}>
                          {pickerModal === 'language'
                            ? "Choose how much Sinhala support you'd like"
                            : 'Choose when Maya should correct your mistakes'}
                        </Text>
                      </View>
                    </View>
                    <Pressable
                      style={({ pressed }) => [styles.closeBtn, pressed && styles.btnPressed]}
                      onPress={() => closePicker()}
                      hitSlop={8}
                    >
                      <Ionicons name="close" size={18} color="#64748B" />
                    </Pressable>
                  </View>

                  {/* Option Cards */}
                  <View style={styles.pickerOptionsList}>
                    {pickerModal === 'language'
                      ? LANGUAGE_OPTIONS.map((opt) => {
                        const locked = isLanguageOptionLocked(opt.id);
                        const isSelected = !locked && languageHelp === opt.id;
                        return (
                          <Pressable
                            key={opt.id}
                            style={({ pressed }) => [
                              styles.pickerItemCard,
                              locked && styles.choiceCardLocked,
                              isSelected && styles.pickerItemCardSelected,
                              pressed && styles.btnPressed,
                            ]}
                            onPress={() => {
                              if (locked) {
                                closePicker(() => {
                                  setShowUnlockPopup(true);
                                });
                                return;
                              }
                              setLanguageHelp(opt.id);
                              closePicker();
                            }}
                            accessibilityRole="button"
                          >
                            <View style={[styles.summaryIconCircle, { backgroundColor: opt.iconBg }]}>
                              <Ionicons name={opt.iconName} size={20} color={opt.iconColor} />
                            </View>
                            <View style={styles.choiceTextCol}>
                              <Text
                                style={[
                                  styles.pickerItemTitle,
                                  locked && styles.choiceTitleLocked,
                                  isSelected && styles.choiceTitleSelected,
                                ]}
                              >
                                {opt.title}
                              </Text>
                              <Text style={styles.pickerItemSubtitle}>{opt.subtitle}</Text>
                            </View>
                            {locked ? (
                              <View style={{ alignItems: 'flex-end', gap: 5 }}>
                                <Ionicons name="lock-closed" size={14} color="#475569" />
                                {PURCHASES_ENABLED && (
                                  <View style={[styles.cardUpgradePill, { paddingHorizontal: 10, height: 24 }]}>
                                    <Text style={styles.cardUpgradePillText}>Upgrade</Text>
                                  </View>
                                )}
                              </View>
                            ) : (
                              <RadioIndicator selected={isSelected} />
                            )}
                          </Pressable>
                        );
                      })
                      : CORRECTION_OPTIONS.map((opt) => {
                        const isSelected = aiCorrections === opt.id;
                        return (
                          <Pressable
                            key={opt.id}
                            style={({ pressed }) => [
                              styles.pickerItemCard,
                              isSelected && styles.pickerItemCardSelected,
                              pressed && styles.btnPressed,
                            ]}
                            onPress={() => {
                              setAiCorrections(opt.id);
                              closePicker();
                            }}
                            accessibilityRole="button"
                          >
                            <View style={[styles.summaryIconCircle, { backgroundColor: opt.iconBg }]}>
                              {opt.iconType === 'scale-balance' ? (
                                <Ionicons name="options-outline" size={20} color={opt.iconColor} />
                              ) : opt.iconType === 'sprout' ? (
                                <Ionicons name="leaf-outline" size={20} color={opt.iconColor} />
                              ) : (
                                <Ionicons name="flash-outline" size={20} color={opt.iconColor} />
                              )}
                            </View>
                            <View style={styles.choiceTextCol}>
                              <Text
                                style={[
                                  styles.pickerItemTitle,
                                  isSelected && styles.choiceTitleSelected,
                                ]}
                              >
                                {opt.title}
                              </Text>
                              <Text style={styles.pickerItemSubtitle}>{opt.subtitle}</Text>
                            </View>
                            {isSelected ? (
                              <Ionicons name="checkmark-circle" size={22} color="#2B5BFF" />
                            ) : (
                              <View style={styles.radioUnchecked} />
                            )}
                          </Pressable>
                        );
                      })}
                  </View>
                </Animated.View>
              </View>
            )}
          </Animated.View>
        </View>

        {/* Guided tour overlay for this modal (a Modal draws above the app-level tour layer) */}
        <TourHost name="create-session" />

        {/* In-Modal Unlock with Premium popup so Create Session drawer stays open behind it */}
        <CommonPopup
          inline
          visible={showUnlockPopup}
          preset="unlock-premium"
          showCloseButton
          onClose={() => setShowUnlockPopup(false)}
          onPrimaryPress={() => {
            setShowUnlockPopup(false);
            onUpgradePrompt?.();
          }}
        />
      </View>
    </Modal>
  );
}

function RadioIndicator({ selected }: { selected: boolean }) {
  return (
    <View style={[styles.radioCircleOuter, selected && styles.radioCircleOuterSelected]}>
      {selected && <View style={styles.radioCircleInnerDot} />}
    </View>
  );
}

function SmallCrownSvg({ color = '#D97706', size = 12 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <Path
        d="M2 12.5L3.2 5.5L6.2 8.2L8 3.5L9.8 8.2L12.8 5.5L14 12.5H2Z"
        stroke={color}
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  backdropMobile: {
    justifyContent: 'flex-end',
    padding: 0,
  },
  backdropTouchArea: {
    ...(StyleSheet.absoluteFill as any),
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
  },
  modalContainer: {
    width: '100%',
    maxWidth: 670,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalContainerMobile: {
    maxWidth: '100%',
    width: '100%',
    height: '100%',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    width: '100%',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 14,
    ...(Platform.OS === 'web'
      ? ({
        boxShadow: '0 22px 55px -12px rgba(15, 23, 42, 0.26), 0 0 1px rgba(15, 23, 42, 0.1)',
      } as any)
      : {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 14 },
        shadowOpacity: 0.2,
        shadowRadius: 24,
        elevation: 14,
      }),
  },
  cardDesktop: {
    maxWidth: 600,
  },
  cardMobile: {
    maxWidth: '100%',
    width: '100%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 26 : 16,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: 'none' } as any)
      : {
          shadowOpacity: 0,
          shadowRadius: 0,
          elevation: 0,
        }),
  },

  /* Header */
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  headerRowMobile: {
    marginBottom: 16,
    paddingTop: 4,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  avatarCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E0EDFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarCircleMobile: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  headerTextGroup: {
    flex: 1,
  },
  headerTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 17.5,
    color: '#0F172A',
    letterSpacing: -0.3,
  },
  headerTitleMobile: {
    fontSize: 20,
    lineHeight: 26,
  },
  headerHighlight: {
    color: '#0D4EFD',
  },
  headerSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748B',
    marginTop: 0.5,
  },
  headerSubtitleMobile: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 10,
  },
  closeBtnMobile: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },

  /* Content Area */
  scrollArea: {
    flexShrink: 1,
  },
  scrollAreaMobile: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    gap: 7,
    paddingBottom: 0,
  },
  scrollContentMobile: {
    gap: 12,
    paddingBottom: 4,
  },

  /* Section Containers */
  sectionContainer: {
    width: '100%',
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    alignSelf: 'center',
    ...(Platform.OS === 'web'
      ? ({
        boxShadow:
          '0px 1px 2px rgba(15, 23, 42, 0.05)',
      } as any)
      : {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
        elevation: 1,
      }),
  },
  sectionContainerMobile: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: 'none' } as any)
      : {
        shadowOpacity: 0,
        shadowRadius: 0,
        elevation: 0,
      }),
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  sectionHeaderMobile: {
    gap: 10,
    marginBottom: 10,
  },
  sectionIconBadge: {
    width: 27,
    height: 27,
    borderRadius: 13.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sectionIconBadgeMobile: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  sectionTextGroup: {
    flex: 1,
  },
  sectionTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13,
    color: '#0F172A',
  },
  sectionTitleMobile: {
    fontSize: 15,
    lineHeight: 20,
  },
  sectionSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10.8,
    color: '#64748B',
    marginTop: 0.5,
  },
  sectionSubtitleMobile: {
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 1,
  },
  mobileSectionLabel: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#64748B',
    marginBottom: 8,
  },

  /* Duration Options (Section 1 - Figma Spec, Compact) */
  durationRow: {
    flexDirection: 'row',
    gap: 7,
  },
  durationRowMobile: {
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
  },
  durationCard: {
    flex: 1,
    minWidth: 105,
    minHeight: 64,
    borderRadius: 11,
    borderWidth: 1.4,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 7,
    justifyContent: 'space-between',
    position: 'relative',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  durationCardMobile: {
    flexBasis: '48%',
    minWidth: '47%',
    maxWidth: '49%',
    minHeight: 82,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 11,
  },
  durationCardUnlocked: {
    justifyContent: 'center',
  },
  durationCardSelected: {
    borderColor: '#0D4EFD',
    backgroundColor: '#F5F9FF',
    ...(Platform.OS === 'web'
      ? ({
        boxShadow: '0 2px 10px rgba(13, 78, 253, 0.08)',
      } as any)
      : {
        shadowColor: '#0D4EFD',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.12,
        shadowRadius: 4,
        elevation: 2,
      }),
  },
  durationCardLocked: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderWidth: 1,
  },
  cardTopRightIndicator: {
    position: 'absolute',
    top: 5,
    right: 5,
    zIndex: 2,
  },
  radioCircleOuter: {
    width: 13,
    height: 13,
    borderRadius: 6.5,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  radioCircleOuterSelected: {
    borderColor: '#0D4EFD',
  },
  radioCircleInnerDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.25,
    backgroundColor: '#0D4EFD',
  },
  durationCardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 1,
  },
  durationCardMainRowMobile: {
    gap: 9,
  },
  durationClockCircleUnlocked: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  durationClockCircleMobile: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  durationClockCircleSelected: {
    backgroundColor: '#DCEBFF',
  },
  durationClockCircleLocked: {
    width: 25,
    height: 25,
    borderRadius: 12.5,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  durationTextCol: {
    flex: 1,
  },
  durationMinutesText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13,
    color: '#0F172A',
  },
  durationMinutesTextMobile: {
    fontSize: 14.5,
  },
  durationMinutesTextSelected: {
    color: '#0D4EFD',
  },
  durationMinutesTextLocked: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13,
    color: '#475569',
  },
  durationTierCrownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 0.5,
  },
  durationTierText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 10,
    color: '#64748B',
    marginTop: 0.5,
  },
  durationTierTextMobile: {
    fontSize: 11.5,
    marginTop: 1,
  },
  durationTierSelected: {
    color: '#0D4EFD',
  },
  durationTierTextLocked: {
    ...fontStyle('inter', 'medium'),
    fontSize: 10,
    color: '#64748B',
  },
  cardUpgradePill: {
    marginTop: 5,
    height: 20,
    borderRadius: 999,
    backgroundColor: '#FDEBD0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  cardUpgradePillMobile: {
    marginTop: 8,
    height: 24,
  },
  cardUpgradePillText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    color: '#B45309',
  },
  cardUpgradePillTextMobile: {
    fontSize: 11,
  },

  /* 3-Column Choice Row (Sections 2 & 3, Compact) */
  threeColRow: {
    flexDirection: 'row',
    gap: 7,
  },
  threeColRowMobile: {
    flexDirection: 'column',
    gap: 6,
  },
  choiceCard: {
    flex: 1,
    minHeight: 58,
    borderRadius: 11,
    borderWidth: 1.4,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 7,
    justifyContent: 'center',
    position: 'relative',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  choiceCardLocked: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
    borderWidth: 1,
  },
  choiceCardSelected: {
    borderColor: '#0D4EFD',
    backgroundColor: '#F5F9FF',
    ...(Platform.OS === 'web'
      ? ({
        boxShadow: '0 2px 10px rgba(13, 78, 253, 0.08)',
      } as any)
      : {
        shadowColor: '#0D4EFD',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.12,
        shadowRadius: 4,
        elevation: 2,
      }),
  },
  choiceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 10,
  },
  choiceIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
  },
  choiceTextCol: {
    flex: 1,
  },
  choiceTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 11.5,
    color: '#0F172A',
  },
  choiceTitleLocked: {
    color: '#475569',
  },
  choiceTitleSelected: {
    color: '#0D4EFD',
  },
  choiceSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 9.8,
    color: '#64748B',
    lineHeight: 12.5,
    marginTop: 1,
  },

  /* Bottom Actions Bar */
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  footerRowMobile: {
    marginTop: 16,
    paddingTop: 14,
    paddingBottom: 0,
    gap: 12,
  },
  cancelBtn: {
    flex: 1,
    height: 52,
    borderRadius: 16,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  cancelBtnText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 15,
    color: '#0F172A',
  },
  startBtn: {
    flex: 2,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#0D4EFD',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    ...(Platform.OS === 'web'
      ? ({
        cursor: 'pointer',
        boxShadow: '0 6px 16px rgba(13, 78, 253, 0.28)',
      } as any)
      : {
        shadowColor: '#0D4EFD',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.28,
        shadowRadius: 8,
        elevation: 5,
      }),
  },
  startBtnText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 15,
    color: '#FFFFFF',
  },
  startBtnPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
  btnPressed: {
    opacity: 0.8,
  },

  /* Mobile Summary Card */
  summaryCard: {
    width: '100%',
    minHeight: 62,
    borderRadius: 16,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  summaryIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  summaryTextCol: {
    flex: 1,
    justifyContent: 'center',
  },
  summaryLabel: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#64748B',
    marginBottom: 2,
  },
  summaryTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 15,
    color: '#0F172A',
  },
  summarySubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 17,
    marginTop: 2,
  },
  changeActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingLeft: 6,
  },
  changeText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13.5,
    color: '#2B5BFF',
  },

  /* Sub-Picker Popup Overlay */
  pickerOverlay: {
    ...(StyleSheet.absoluteFill as any),
    zIndex: 9999,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  pickerBackdropTouch: {
    ...(StyleSheet.absoluteFill as any),
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  pickerSheet: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 36 : 22,
    gap: 16,
  },
  sheetHandle: {
    width: 40,
    height: 4.5,
    borderRadius: 999,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 8,
  },
  pickerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickerHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  pickerHeaderTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#0F172A',
  },
  pickerHeaderSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
  },
  pickerOptionsList: {
    gap: 12,
  },
  pickerItemCard: {
    width: '100%',
    minHeight: 72,
    borderRadius: 16,
    borderWidth: 1.4,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  pickerItemCardSelected: {
    borderColor: '#2B5BFF',
    backgroundColor: '#F8FBFF',
  },
  pickerItemTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 15,
    color: '#0F172A',
  },
  pickerItemSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 17,
    marginTop: 2,
  },
  radioUnchecked: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
  },
});
