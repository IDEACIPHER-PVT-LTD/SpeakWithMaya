import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Pressable,
  ScrollView,
  Platform,
  useWindowDimensions,
  Alert,
  ActivityIndicator,
  Animated,
  Easing,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Svg, { Path, Circle } from 'react-native-svg';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { Fonts, fontStyle } from '@/theme/fonts';
import { Radii } from '@/theme/tokens';
import { UserLevelBadge } from '@/components/ui/user-level-badge';
import { DesktopSidebar, DashboardTab } from '@/components/navigation/desktop-sidebar';
import { MobileTopBar } from '@/components/navigation/mobile-top-bar';
import { MayaPrimaryButton } from '@/components/ui/maya-primary-button';
import { Ionicons, Feather } from '@expo/vector-icons';
import { useUserStats } from '@/hooks/useUserStats';
import { paymentApi } from '@/services/payment/payment-api';
import { payHereGateway } from '@/services/payment/payhere-gateway';
import { mayaAlert } from '@/components/ui/alert-modal';
import {
  resolvePlanAnalyticsDetails,
  getPendingCheckoutContext,
  trackViewPlanSelection,
  trackViewAllPlans,
  trackSelectPlan,
  trackInitiateCheckout,
  trackBeginCheckout,
  trackVerifiedPurchase,
  trackPaymentFailed,
  trackPaymentCancelled,
} from '@/utils/analytics';

// ─── Plan Data ───────────────────────────────────────────────────────────────

interface PlanFeature {
  text: string;
}

interface PricingPlan {
  id: string;
  name: string;
  subtitle: string;
  price: string;
  period: string;
  features: PlanFeature[];
  ctaLabel: string;
  highlighted: boolean;
  badgeLabel?: string;
  iconColor: string;
  iconBg: string;
}

export const TIER_ORDER: Record<string, number> = {
  starter: 0,
  free: 0,
  basic: 1,
  pro: 2,
  premium: 3,
};

const PLANS: PricingPlan[] = [
  {
    id: 'basic',
    name: 'Basic',
    subtitle: 'Great for getting started',
    price: 'LKR 3,600',
    period: '/ month',
    features: [
      { text: '600 AI conversation minutes' },
      { text: '10-minute practice sessions' },
      { text: 'Grammar corrections' },
      { text: 'Session transcript' },
      { text: 'Voice captions' },
    ],
    ctaLabel: 'Choose Basic',
    highlighted: false,
    iconColor: '#0057FF',
    iconBg: '#EFF6FF',
  },
  {
    id: 'pro',
    name: 'Pro',
    subtitle: 'Best for consistent learners',
    price: 'LKR 5,400',
    period: '/ month',
    features: [
      { text: '900 AI conversation minutes' },
      { text: '15-minute practice sessions' },
      { text: 'Advanced pronunciation feedback' },
      { text: 'Rephrasing suggestions' },
      { text: 'Conversation history' },
      { text: 'Everything in Basic' },
    ],
    ctaLabel: 'Choose Pro',
    highlighted: false,
    iconColor: '#0057FF',
    iconBg: '#EFF6FF',
  },
  {
    id: 'premium',
    name: 'Premium',
    subtitle: 'For serious learners',
    price: 'LKR 7,200',
    period: '/ month',
    features: [
      { text: '1,200 AI conversation minutes' },
      { text: '30-minute practice sessions' },
      { text: 'Detailed speaking analytics' },
      { text: 'Personalized learning insights' },
      { text: 'Priority AI responses' },
      { text: 'Everything in Pro' },
    ],
    ctaLabel: 'Choose Premium',
    highlighted: false,
    iconColor: '#0057FF',
    iconBg: '#EFF6FF',
  },
];

// ─── Trust Badges ────────────────────────────────────────────────────────────

// ─── FAQ Data ────────────────────────────────────────────────────────────────

interface FAQItem {
  id: string;
  question: string;
  answer: string;
}

const UPGRADE_FAQS: FAQItem[] = [
  {
    id: 'what-is-maya',
    question: 'What is SpeakwithMaya?',
    answer:
      'SpeakwithMaya is an AI-powered English-speaking coach that helps you improve your speaking skills through real-time conversations, roleplays, and personalized feedback.',
  },
  {
    id: 'who-is-it-for',
    question: 'Who is SpeakwithMaya for?',
    answer:
      'SpeakwithMaya is for anyone who wants to improve their spoken English, build confidence, and speak more naturally, even if they already know English grammar but struggle to speak.',
  },
  {
    id: 'plan-differences',
    question: 'What is the difference between Basic, Pro, and Premium?',
    answer:
      'Basic is ideal for getting started. Pro offers more practice time and additional speaking feedback. Premium provides the most practice time and advanced learning features.',
  },
  {
    id: 'practice-minutes',
    question: 'How many minutes can I practice?',
    answer:
      'Your available AI conversation minutes depend on your selected plan. Check the pricing table to see the included minutes and session durations for each plan.',
  },
  {
    id: 'daily-limit-handling',
    question: 'What happens when I use all my daily practice time?',
    answer:
      "Once you use your included daily practice time, you may be able to continue practicing using your remaining monthly AI minutes, depending on your plan's limits.",
  },
  {
    id: 'correct-mistakes',
    question: 'Can Maya correct my English mistakes?',
    answer:
      'Yes! Maya can help you identify grammar mistakes, improve pronunciation, and find more natural ways to express yourself. Available feedback features depend on your plan.',
  },
  {
    id: 'cancel-subscription',
    question: 'Can I cancel my subscription?',
    answer:
      'You can manage or cancel your subscription through the subscription or billing options available for your account.',
  },
  {
    id: 'subscription-expires',
    question: 'What happens when my subscription expires?',
    answer:
      'When your subscription expires, you may lose access to paid-plan features. You can renew your subscription or choose another available plan to continue enjoying premium features.',
  },
];

interface TestimonialItem {
  id: string;
  quote: string;
  author: string;
  stars: string;
}

const UPGRADE_TESTIMONIALS: TestimonialItem[] = [
  {
    id: 'sanduni',
    quote: '"SpeakwithMaya has really helped me improve my confidence. The extra practice time in Pro is worth it!"',
    author: '- Sanduni, Sri Lanka',
    stars: '⭐⭐⭐⭐⭐',
  },
  {
    id: 'kasun',
    quote: '"I know English grammar, but speaking was difficult for me. Practicing with Maya helps me speak more naturally."',
    author: '- Kasun , Sri Lanka',
    stars: '⭐⭐⭐⭐⭐',
  },
  {
    id: 'amaya',
    quote: '"I love that I can practice speaking anytime. The corrections help me understand my mistakes and improve."',
    author: '- Amaya, Sri Lanka',
    stars: '⭐⭐⭐⭐⭐',
  },
  {
    id: 'dilshan',
    quote: '"The roleplay sessions are really useful. I can practice real-life situations like job interviews and everyday conversations."',
    author: '- Dilshan, Sri Lanka',
    stars: '⭐⭐⭐⭐⭐',
  },
  {
    id: 'nethmi',
    quote: '"Maya gives me a comfortable place to practice English. I am slowly overcoming my fear of making mistakes."',
    author: '- Nethmi, Sri Lanka',
    stars: '⭐⭐⭐⭐⭐',
  },
];

// ─── Trust Badges ────────────────────────────────────────────────────────────

interface TrustBadge {
  icon: 'shield' | 'bolt' | 'ai' | 'users';
  title: string;
  subtitle: string;
}

const TRUST_BADGES: TrustBadge[] = [
  { icon: 'shield', title: 'Secure Payment', subtitle: 'Your data is safe with us' },
  { icon: 'bolt', title: 'Instant Access', subtitle: 'Start using premium features immediately' },
  { icon: 'ai', title: 'AI Powered', subtitle: '24/7 speaking partner' },
  { icon: 'users', title: 'Join Thousands', subtitle: 'Building confidence every day' },
];

// ─── Inline SVG Icons ────────────────────────────────────────────────────────

function ShieldIcon({ color = '#0057FF', size = 18 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm-1 14.5l-4-4 1.41-1.41L11 13.67l6.59-6.59L19 8.5l-8 8z"
        fill={color}
      />
    </Svg>
  );
}

function BoltIcon({ color = '#0057FF', size = 18 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M11 21h-1l1-7H7.5c-.88 0-.33-.75-.31-.78C8.48 10.94 10.42 7.54 13.01 3h1l-1 7h3.51c.4 0 .62.19.4.66C12.97 17.55 11 21 11 21z" fill={color} />
    </Svg>
  );
}

function AIIcon({ color = '#0057FF', size = 18 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M20 3H4a2 2 0 00-2 2v10a2 2 0 002 2h6l-2 3v1h8v-1l-2-3h6a2 2 0 002-2V5a2 2 0 00-2-2zm0 12H4V5h16v10z"
        fill={color}
      />
      <Circle cx="8" cy="10" r="1.5" fill={color} />
      <Circle cx="12" cy="10" r="1.5" fill={color} />
      <Circle cx="16" cy="10" r="1.5" fill={color} />
    </Svg>
  );
}

function UsersIcon({ color = '#0057FF', size = 18 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"
        fill={color}
      />
    </Svg>
  );
}

function MapPinIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"
        fill={color}
      />
    </Svg>
  );
}

function CrownIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm0 2h14v2H5v-2z" fill={color} />
    </Svg>
  );
}

function BarChartIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 18h2v-4H4v4zm5 0h2v-8H9v8zm5 0h2V6h-2v12zm5 0h2v-14h-2v14z" fill={color} />
    </Svg>
  );
}

function PlanIcon({ planId, color }: { planId: string; color: string }) {
  const size = 18;
  if (planId === 'basic') return <MapPinIcon color={color} size={size} />;
  if (planId === 'pro') return <CrownIcon color={color} size={size} />;
  return <BarChartIcon color={color} size={size} />;
}

function CheckIcon({ color = '#0057FF', size = 16 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="12" fill={color} />
      <Path d="M7 12.5l3 3 7-7" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function CheckOutlineIcon({ size = 16 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" fill="#94a3b8" />
    </Svg>
  );
}

function BackArrowIcon({ size = 24 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" fill="#0f172a" />
    </Svg>
  );
}

const TRUST_ICON_MAP = {
  shield: ShieldIcon,
  bolt: BoltIcon,
  ai: AIIcon,
  users: UsersIcon,
};

// ─── Screen ──────────────────────────────────────────────────────────────────

export default function UpgradeScreen() {
  const stats = useUserStats();
  const searchParams = useLocalSearchParams<{ payment?: string; order_id?: string }>();
  const { isPhone } = useBreakpoint();
  const isDesktop = !isPhone;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [activeTab, setActiveTab] = useState<DashboardTab>('upgrade');

  // Handle PayHere Preapproval redirect return
  useEffect(() => {
    const rawPayment = searchParams.payment;
    const rawOrderId = searchParams.order_id;

    // Handle array or comma-separated query parameters safely
    let paymentStatus = Array.isArray(rawPayment) ? rawPayment[0] : rawPayment;
    let orderId = Array.isArray(rawOrderId)
      ? rawOrderId[0]
      : typeof rawOrderId === 'string'
        ? rawOrderId.split(',')[0].trim()
        : rawOrderId;

    // Web fallback: Read from window.location.search if external redirect didn't hydrate expo params yet
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location.search) {
      const q = new URLSearchParams(window.location.search);
      if (!paymentStatus) paymentStatus = q.get('payment') || undefined;
      if (!orderId) {
        const qOrderId = q.get('order_id');
        orderId = qOrderId ? (qOrderId.includes(',') ? qOrderId.split(',')[0].trim() : qOrderId) : undefined;
      }
    }

    if (!paymentStatus) {
      trackViewPlanSelection();
      return;
    }

    // Clean URL query on web immediately to avoid repeat triggers on page reload
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const handleReturn = async () => {
      const pendingCtx = getPendingCheckoutContext();
      const rawEffectiveId = orderId || pendingCtx?.transaction_id;
      const effectiveOrderId = typeof rawEffectiveId === 'string'
        ? rawEffectiveId.split(',')[0].trim()
        : rawEffectiveId;

      if (paymentStatus === 'success') {
        if (!effectiveOrderId) {
          mayaAlert.error(
            'Unable to verify payment reference. Please check your account status or try again.',
            'Verification Required'
          );
          return;
        }

        const verifyRes = await paymentApi.verifyOrderWithRetry(effectiveOrderId);
        if (verifyRes.verified && verifyRes.transaction) {
          if (verifyRes.firstVerifiedForAnalytics !== false) {
            trackVerifiedPurchase({
              transaction_id: verifyRes.transaction.transactionId,
              event_id: verifyRes.transaction.eventId,
              plan_name: verifyRes.transaction.planName,
              billing_period: verifyRes.transaction.billingPeriod,
              value: verifyRes.transaction.value,
              currency: 'LKR',
            });
          }
          await stats.refreshStats();
          mayaAlert.success(
            'Your subscription has been processed successfully! Enjoy your practice time.',
            'Payment Successful'
          );
        } else if (verifyRes.status === 'PAYMENT_FAILED') {
          trackPaymentFailed(
            verifyRes.transaction
              ? {
                  plan_name: verifyRes.transaction.planName,
                  billing_period: verifyRes.transaction.billingPeriod,
                  value: verifyRes.transaction.value,
                  currency: 'LKR',
                  transaction_id: verifyRes.transaction.transactionId,
                }
              : { transaction_id: effectiveOrderId }
          );
          mayaAlert.error(
            verifyRes.message || 'Your payment could not be completed. Please try again.',
            'Payment Failed'
          );
        } else {
          mayaAlert.alert(
            'Your payment is still being verified by the payment gateway. Please check your account shortly.',
            'Verification Pending',
            'info'
          );
        }
      } else if (paymentStatus === 'cancelled') {
        trackPaymentCancelled({
          ...(pendingCtx || {}),
          ...(effectiveOrderId ? { transaction_id: effectiveOrderId } : {}),
        });
        mayaAlert.alert('Subscription checkout was cancelled.', 'Cancelled', 'info');
      }
    };

    const timer = setTimeout(() => {
      handleReturn();
    }, 350);

    return () => clearTimeout(timer);
  }, [searchParams.payment, searchParams.order_id]);

  // Dynamic scaling so the desktop upgrade page fills available height naturally
  // (pricing cards and trust badges expand to fill screen space without any vertical scrolling):
  const isCompact = isDesktop && windowHeight < 800;

  // Header bottom margin
  const desktopHeaderMarginBottom = isDesktop
    ? Math.min(22, Math.max(10, Math.round(windowHeight * 0.018)))
    : 24;

  // Pricing cards padding and spacing - generous to fill the space
  const desktopCardPaddingV = isDesktop
    ? Math.min(28, Math.max(16, Math.round(windowHeight * 0.026)))
    : 22;
  const desktopCardPaddingH = isDesktop
    ? Math.min(22, Math.max(14, Math.round(windowWidth * 0.014)))
    : 20;

  const desktopCardsMarginBottom = isDesktop
    ? Math.min(18, Math.max(10, Math.round(windowHeight * 0.016)))
    : 24;

  const desktopCardHeaderMarginBottom = isDesktop
    ? Math.min(18, Math.max(10, Math.round(windowHeight * 0.016)))
    : 16;

  const desktopPriceMarginBottom = isDesktop
    ? Math.min(16, Math.max(8, Math.round(windowHeight * 0.014)))
    : 14;

  const desktopDividerMarginBottom = isDesktop
    ? Math.min(16, Math.max(8, Math.round(windowHeight * 0.014)))
    : 14;

  const desktopFeatureGap = isDesktop
    ? Math.min(14, Math.max(8, Math.round(windowHeight * 0.013)))
    : 10;

  const desktopFeatureMarginBottom = isDesktop
    ? Math.min(22, Math.max(12, Math.round(windowHeight * 0.018)))
    : 20;

  const desktopCtaHeight = isDesktop
    ? Math.min(50, Math.max(42, Math.round(windowHeight * 0.048)))
    : 46;

  // Trust badges row padding & margin - give more height as requested
  const desktopTrustPaddingV = isDesktop
    ? Math.min(20, Math.max(14, Math.round(windowHeight * 0.02)))
    : 14;
  const desktopTrustMarginBottom = isDesktop
    ? Math.min(16, Math.max(10, Math.round(windowHeight * 0.014)))
    : 16;

  // Testimonial card padding
  const desktopTestimonialPaddingV = isDesktop
    ? Math.min(16, Math.max(12, Math.round(windowHeight * 0.016)))
    : 16;

  const [loadingPlanId, setLoadingPlanId] = useState<string | null>(null);
  const [showOtherPlans, setShowOtherPlans] = useState<boolean>(false);
  const [openFaq, setOpenFaq] = useState<string | null>(null);

  const isTrialing =
    stats.isTrialing ||
    (stats.planTier === 'pro' && (stats.monthlyMinutesAllowance ?? 0) <= 120);
  const currentTier = (stats.planTier || (stats.isPro ? 'pro' : 'starter')).toLowerCase();
  const currentWeight = isTrialing ? 0 : (TIER_ORDER[currentTier] ?? 0);
  const isPaidUser = currentWeight > 0 && !isTrialing;
  const isStarter = currentTier === 'starter' && !isTrialing;

  const pageTitleText = isTrialing
    ? 'Keep Maya Pro with Special Offer'
    : isPaidUser
    ? 'Manage Your Plan'
    : 'Upgrade to Pro';

  const pageSubtitleText = isTrialing
    ? 'You are currently enjoying a free 3-Day Pro Trial! Upgrade to keep full Pro access and 20% savings.'
    : isPaidUser
    ? 'Switch between plans or manage your practice time and features.'
    : 'Unlock more practice time and powerful features to improve your English faster.';

  const [activeTestimonialIdx, setActiveTestimonialIdx] = useState<number>(0);
  const testimonialFadeAnim = useRef(new Animated.Value(1)).current;
  const testimonialSlideAnim = useRef(new Animated.Value(0)).current;
  const chevronBounce = useRef(new Animated.Value(0)).current;

  // Subtle vertical attention animation for "See more Plans" chevron
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const styleId = 'maya-smooth-chevron-keyframes';
      let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = styleId;
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = `
        @keyframes mayaChevronFloat {
          0%, 100% { transform: translate3d(0, 0px, 0); }
          50% { transform: translate3d(0, 1.8px, 0); }
        }
      `;
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(chevronBounce, {
          toValue: 1.8,
          duration: 850,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(chevronBounce, {
          toValue: 0,
          duration: 850,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [chevronBounce]);

  // Auto-rotate testimonials horizontally every 4.5 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      // Animate out to the left
      Animated.parallel([
        Animated.timing(testimonialFadeAnim, {
          toValue: 0,
          duration: 250,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(testimonialSlideAnim, {
          toValue: -15,
          duration: 250,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start(() => {
        setActiveTestimonialIdx((prev) => (prev + 1) % UPGRADE_TESTIMONIALS.length);
        testimonialSlideAnim.setValue(15);
        // Animate in from the right
        Animated.parallel([
          Animated.timing(testimonialFadeAnim, {
            toValue: 1,
            duration: 300,
            useNativeDriver: Platform.OS !== 'web',
          }),
          Animated.timing(testimonialSlideAnim, {
            toValue: 0,
            duration: 300,
            useNativeDriver: Platform.OS !== 'web',
          }),
        ]).start();
      });
    }, 4500);

    return () => clearInterval(interval);
  }, [testimonialFadeAnim, testimonialSlideAnim]);

  const toggleFaq = (faqId: string) => {
    setOpenFaq((prev) => (prev === faqId ? null : faqId));
  };

  const handleSelectPlan = async (planId: string) => {
    const normalizedTier = planId === '3-months-pro' ? 'pro' : planId;
    const planWeight = TIER_ORDER[normalizedTier] ?? 0;
    const isDowngrade = planId !== '3-months-pro' && planWeight < currentWeight;

    const targetPlan = PLANS.find((p) => p.id === planId);
    const planName =
      planId === '3-months-pro'
        ? '3 Months Pro'
        : targetPlan?.name || planId.toUpperCase();
    const chargeDescription =
      planId === '3-months-pro'
        ? 'LKR 8,640 every 3 months'
        : `${targetPlan?.price || 'LKR 5,400'}${targetPlan?.period || ' / month'}`;

    const planAnalytics = resolvePlanAnalyticsDetails({
      planId,
      planName: targetPlan?.name || planName,
      priceText: planId === '3-months-pro' ? 'LKR 8,640' : targetPlan?.price,
    });

    trackSelectPlan(planAnalytics);

    if (isDowngrade) {
      const confirmed = await mayaAlert.confirm({
        title: 'Confirm Plan Switch',
        message: `Switch to the ${planName} plan (${chargeDescription}) starting on your next billing date? You will keep all of your current plan minutes until your current billing period ends.`,
        confirmText: 'Switch Plan',
        cancelText: 'Cancel',
        type: 'warning',
      });
      if (!confirmed) return;
    }

    setLoadingPlanId(planId);
    try {
      // 1. Check if user already has a pre-approved token on file for 1-click upgrade or scheduled switch
      const sub = await paymentApi.getMySubscription();
      if (sub?.can_auto_charge && sub?.customer_token) {
        if (isDowngrade) {
          const res = await paymentApi.chargeSavedCard({ planTier: planId as any });
          await stats.refreshStats();
          await mayaAlert.success(res.message || `Scheduled switch to ${planName}!`, 'Plan Switch Scheduled');
          router.replace('/(tabs)/account');
          return;
        }

        const cardDisplay = sub.card_masked ? `card ending in ${sub.card_masked.slice(-4)}` : 'your saved card';
        const confirmed = await mayaAlert.confirm({
          title: '1-Click Upgrade',
          message: `Deduct ${chargeDescription} from ${cardDisplay} and activate ${planName} immediately?`,
          confirmText: 'Confirm & Upgrade',
          cancelText: 'Cancel',
          type: 'info',
        });

        if (confirmed) {
          trackBeginCheckout(planAnalytics);
          try {
            const res = await paymentApi.chargeSavedCard({ planTier: planId as any });
            if (res.verified && res.transaction && res.firstVerifiedForAnalytics !== false) {
              trackVerifiedPurchase({
                transaction_id: res.transaction.transactionId,
                event_id: res.transaction.eventId,
                plan_name: res.transaction.planName,
                billing_period: res.transaction.billingPeriod,
                value: res.transaction.value,
                currency: 'LKR',
              });
            }
            await stats.refreshStats();
            await mayaAlert.success(res.message || `Upgraded to ${planName}!`, 'Plan Updated');
            router.replace('/(tabs)/account');
            return;
          } catch (chargeErr: any) {
            trackPaymentFailed(planAnalytics);
            throw chargeErr;
          }
        } else {
          return;
        }
      }

      // 2. Fallback to standard PayHere payment gateway checkout if no card saved yet
      const params = await paymentApi.getCheckoutParams(planId as any);
      const checkoutAnalytics = resolvePlanAnalyticsDetails({
        planId,
        planName: targetPlan?.name || planName,
        amount: params.amount,
        priceText: planId === '3-months-pro' ? 'LKR 8,640' : targetPlan?.price,
      });

      trackBeginCheckout({
        ...checkoutAnalytics,
        transaction_id: params.order_id,
      });

      const result = await payHereGateway.startPayment(params);

      if (result.status === 'completed') {
        const txOrderId = result.orderId || params.order_id;
        const verifyRes = await paymentApi.verifyOrderWithRetry(txOrderId);
        if (verifyRes.verified && verifyRes.transaction) {
          if (verifyRes.firstVerifiedForAnalytics !== false) {
            trackVerifiedPurchase({
              transaction_id: verifyRes.transaction.transactionId,
              event_id: verifyRes.transaction.eventId,
              plan_name: verifyRes.transaction.planName,
              billing_period: verifyRes.transaction.billingPeriod,
              value: verifyRes.transaction.value,
              currency: 'LKR',
            });
          }
          await stats.refreshStats();
          await mayaAlert.success(`You are now subscribed to the ${planId.toUpperCase()} plan!`, 'Payment Successful');
          router.replace('/(tabs)/account');
        } else {
          trackPaymentFailed({
            ...checkoutAnalytics,
            transaction_id: txOrderId,
          });
          await mayaAlert.error(
            verifyRes.message || 'Payment could not be verified. Please try again.',
            'Payment Error'
          );
        }
      } else if (result.status === 'dismissed') {
        trackPaymentCancelled({
          ...checkoutAnalytics,
          transaction_id: params.order_id,
        });
      } else if (result.status === 'error') {
        trackPaymentFailed({
          ...checkoutAnalytics,
          transaction_id: params.order_id,
        });
        const errorMsg = result.error || 'Payment was not completed. Please try again.';
        await mayaAlert.error(errorMsg, 'Payment Error');
      }
    } catch (err: any) {
      const errorMsg = err.message || 'Failed to process upgrade.';
      await mayaAlert.error(errorMsg, 'Checkout Error');
    } finally {
      setLoadingPlanId(null);
    }
  };


  const handleSelectTab = (tab: DashboardTab) => {
    if (tab === 'home') {
      router.replace('/(tabs)/dashboard');
    } else if (tab === 'roadmap') {
      router.replace('/(tabs)/roadmap');
    } else if (tab === 'history') {
      router.replace('/(tabs)/history');
    } else if (tab === 'account') {
      router.replace('/(tabs)/account');
    } else {
      setActiveTab(tab);
    }
  };

  // Mobile bottom nav tab data
  const MOBILE_TABS: { id: DashboardTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { id: 'home', label: 'Home', icon: 'home-outline' },
    { id: 'roadmap', label: 'Roadmap', icon: 'map-outline' },
    { id: 'history', label: 'History', icon: 'time-outline' },
    { id: 'account', label: 'Account', icon: 'person-outline' },
  ];

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.layoutRoot}>
        {/* ──────────── DESKTOP SIDEBAR ──────────── */}
        {isDesktop && (
          <DesktopSidebar
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            isPro={stats.isPro}
            isTrialing={isTrialing}
            planTier={stats.planTier}
            isInactive={stats.isSubscriptionLocked || stats.isTelcoUnsubscribed}
            usedMinutes={stats.usedMinutes}
            totalMinutes={stats.totalMinutes}
            resetsInText={stats.resetsInText}
            onUpgrade={() => {}}
            onReactivate={() => router.push('/(tabs)/account')}
            onGetExtraTime={() => {}}
          />
        )}

        {/* ──────────── MAIN CONTAINER WITH FIXED MOBILE TOP BAR ──────────── */}
        <View style={styles.mainContainer}>
          {/* MOBILE FIXED TOP BAR (PINNED) */}
          <MobileTopBar
            pinned
            showBackButton={false}
            isTrialing={isTrialing}
          />

          {/* ──────────── MAIN CONTENT ──────────── */}
          <ScrollView
            style={[styles.scroll, isDesktop && styles.scrollDesktop]}
            contentContainerStyle={[
              styles.scrollContent,
              isDesktop && styles.scrollContentDesktop,
            ]}
            showsVerticalScrollIndicator={true}
            scrollEnabled={true}
          >
            {/* ──────────── HEADER ──────────── */}
            {isDesktop ? (
              <View
                style={[
                  styles.headerDesktop,
                  { marginBottom: desktopHeaderMarginBottom },
                ]}
              >
                <View>
                  <Text style={[styles.pageTitle, styles.pageTitleDesktop]}>
                    {pageTitleText}
                  </Text>
                  <Text style={[styles.pageSubtitle, styles.pageSubtitleDesktop]}>
                    {pageSubtitleText}
                  </Text>
                </View>
                <UserLevelBadge
                  levelLabel={stats.levelLabel}
                  xpLabel={stats.xpLabel}
                  progress={stats.progress}
                  isPro={stats.isPro}
                  isTrialing={isTrialing}
                  planTier={stats.planTier}
                  isInactive={stats.isSubscriptionLocked || stats.isTelcoUnsubscribed}
                />
              </View>
            ) : (
              <View style={styles.mobileHeadingSection}>
                <Text style={styles.pageTitle}>
                  {pageTitleText}
                </Text>
                <Text style={styles.pageSubtitle}>
                  {pageSubtitleText}
                </Text>
              </View>
            )}

          {/* ──────────── 3 MONTHS PRO SPECIAL OFFER CARD (For starter and trialing users) ──────────── */}
          {(isStarter || isTrialing) && (
            <View style={styles.specialOfferContainer}>
              <View style={styles.specialOfferCard}>
                {/* Header ribbon / badge row (Matches Figma Pasted Image) */}
                <View style={styles.specialOfferHeaderRow}>
                  <View style={styles.specialOfferBadgeLeft}>
                    <Ionicons name={isTrialing ? 'gift' : 'lock-closed'} size={14} color="#0D4EFD" />
                    <Text style={styles.specialOfferBadgeLeftText}>
                      {isTrialing
                        ? 'Special Pro Trial Offer Reserved for You'
                        : 'Your special offer is reserved for you'}
                    </Text>
                  </View>
                  <View style={styles.saveBadgePill}>
                    <Text style={styles.saveBadgePillText}>Save 20%</Text>
                  </View>
                </View>

                {/* Offer content: responsive between Desktop and Mobile */}
                {isDesktop ? (
                  <View style={styles.specialOfferMainRow}>
                    {/* Left Column: Title & Total Price & Minutes */}
                    <View style={styles.specialOfferLeftCol}>
                      <Text style={styles.specialOfferTitle}>3 Months Pro</Text>
                      <Text style={styles.specialOfferTotalSubtitle}>LKR 8,640 every 3 months</Text>

                      <View style={styles.specialOfferMinutesRow}>
                        <View style={styles.specialOfferClockCircle}>
                          <Ionicons name="time-outline" size={18} color="#0D4EFD" />
                        </View>
                        <View>
                          <Text style={styles.specialOfferMinutesText}>1,800 AI conversation minutes</Text>
                          <Text style={styles.specialOfferPeriodSub}>every 3 months</Text>
                        </View>
                      </View>
                    </View>

                    {/* Vertical divider on desktop */}
                    <View style={styles.specialOfferDividerV} />

                    {/* Middle Column: Price per month */}
                    <View style={styles.specialOfferPriceCol}>
                      <Text style={styles.specialOfferMonthlyPrice}>
                        LKR 2,880 <Text style={styles.specialOfferPerMonthText}>/ month</Text>
                      </Text>
                      <Text style={styles.specialOfferOriginalPrice}>LKR 3,600 / month</Text>
                    </View>

                    {/* Right Column: Prominent Special Offer CTA Button */}
                    <View style={styles.specialOfferCtaCol}>
                      <Pressable
                        style={({ pressed }) => [
                          styles.specialOfferButton,
                          pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] },
                          loadingPlanId === '3-months-pro' && { opacity: 0.7 },
                        ]}
                        onPress={() => handleSelectPlan('3-months-pro')}
                        disabled={loadingPlanId !== null}
                        accessibilityRole="button"
                        accessibilityLabel="Get This Offer"
                      >
                        {loadingPlanId === '3-months-pro' ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <View style={styles.specialOfferButtonContent}>
                            <Text style={styles.specialOfferButtonText}>Get This Offer</Text>
                            <Feather name="arrow-right" size={17} color="#FFFFFF" style={{ marginLeft: 8 }} />
                          </View>
                        )}
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  /* Mobile: Prominent Special Offer CTA Button */
                  <View style={styles.specialOfferMobileBody}>
                    <View style={styles.specialOfferMobileTopRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.specialOfferTitle}>3 Months Pro</Text>
                        <Text style={styles.specialOfferTotalSubtitle}>LKR 8,640 every 3 months</Text>
                      </View>
                      <View style={styles.specialOfferMobilePriceRight}>
                        <Text style={styles.specialOfferOriginalPrice}>LKR 3,600 / month</Text>
                        <Text style={styles.specialOfferMonthlyPrice}>
                          LKR 2,880<Text style={styles.specialOfferPerMonthText}> / month</Text>
                        </Text>
                      </View>
                    </View>

                    <View style={styles.specialOfferMinutesRow}>
                      <View style={styles.specialOfferClockCircle}>
                        <Ionicons name="time-outline" size={18} color="#0D4EFD" />
                      </View>
                      <Text style={styles.specialOfferMinutesText}>1,800 AI conversation minutes</Text>
                    </View>

                    <View style={{ marginTop: 14, width: '100%' }}>
                      <Pressable
                        style={({ pressed }) => [
                          styles.specialOfferButtonMobile,
                          pressed && { opacity: 0.9, transform: [{ scale: 0.98 }] },
                          loadingPlanId === '3-months-pro' && { opacity: 0.7 },
                        ]}
                        onPress={() => handleSelectPlan('3-months-pro')}
                        disabled={loadingPlanId !== null}
                        accessibilityRole="button"
                        accessibilityLabel="Get This Offer"
                      >
                        {loadingPlanId === '3-months-pro' ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <View style={styles.specialOfferButtonContent}>
                            <Text style={styles.specialOfferButtonText}>Get This Offer</Text>
                            <Feather name="arrow-right" size={17} color="#FFFFFF" style={{ marginLeft: 8 }} />
                          </View>
                        )}
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>

              {/* See more plans toggle line */}
              {isTrialing ? (
                <View style={styles.seeOtherPlansWrap}>
                  <View style={styles.seeOtherPlansLine} />
                  <View style={styles.trialMonthlyDividerBadge}>
                    <Text style={styles.trialMonthlyDividerText}>Or choose a monthly subscription:</Text>
                  </View>
                  <View style={styles.seeOtherPlansLine} />
                </View>
              ) : (
                <View style={styles.seeOtherPlansWrap}>
                  <View style={styles.seeOtherPlansLine} />
                  <Pressable
                    style={styles.seeOtherPlansButton}
                    onPress={() =>
                      setShowOtherPlans((prev) => {
                        const next = !prev;
                        if (next) {
                          trackViewAllPlans();
                        }
                        return next;
                      })
                    }
                  >
                    <Text style={styles.seeOtherPlansText}>
                      {showOtherPlans ? 'Show fewer plans' : 'See more Plans'}
                    </Text>
                    <Animated.View
                      style={
                        Platform.OS === 'web'
                          ? ({
                              marginLeft: 5,
                              display: 'inline-flex',
                              willChange: 'transform',
                              animation: showOtherPlans
                                ? 'none'
                                : 'mayaChevronFloat 1.6s ease-in-out infinite',
                            } as any)
                          : {
                              marginLeft: 5,
                              transform: [{ translateY: showOtherPlans ? 0 : chevronBounce }],
                            }
                      }
                    >
                      <Ionicons
                        name={showOtherPlans ? 'chevron-up' : 'chevron-down'}
                        size={16}
                        color="#0D4EFD"
                      />
                    </Animated.View>
                  </Pressable>
                  <View style={styles.seeOtherPlansLine} />
                </View>
              )}
            </View>
          )}

          {/* ──────────── PRICING CARDS (Shown if not starter or if showOtherPlans is true or trialing) ──────────── */}
          {(!isStarter || showOtherPlans || isTrialing) && (
            <View
              style={[
                styles.cardsRow,
                isDesktop && [
                  styles.cardsRowDesktop,
                  { marginBottom: desktopCardsMarginBottom },
                ],
              ]}
            >
              {PLANS.map((plan) => {
                const planWeight = TIER_ORDER[plan.id] ?? 0;
                const isCurrentPlan = !isTrialing && currentTier === plan.id;
                const isTrialPlan = isTrialing && plan.id === 'pro';
                const isUpgrade = isTrialing ? planWeight >= 2 : planWeight > currentWeight;
                const isDowngrade = !isTrialing && planWeight < currentWeight;

                let ctaText = plan.ctaLabel;
                if (isCurrentPlan) {
                  ctaText = 'Active Plan';
                } else if (isTrialPlan) {
                  ctaText = 'Keep Pro Monthly';
                } else if (isUpgrade && isPaidUser) {
                  ctaText = `Upgrade to ${plan.name}`;
                } else if (isDowngrade) {
                  ctaText = `Downgrade to ${plan.name}`;
                } else {
                  ctaText = `Choose ${plan.name}`;
                }

                return (
                  <View
                    key={plan.id}
                    style={[
                      styles.card,
                      isDesktop && [
                        styles.cardDesktop,
                        {
                          paddingVertical: desktopCardPaddingV,
                          paddingHorizontal: desktopCardPaddingH,
                        },
                      ],
                      plan.id === 'pro' && !isCurrentPlan && styles.cardProGradient,
                      plan.highlighted && !isCurrentPlan && styles.cardHighlighted,
                      isCurrentPlan && styles.cardCurrentPlan,
                    ]}
                  >
                    {/* "Active Plan", "3-Day Trial Active", or "Most Popular" badge */}
                    {isCurrentPlan ? (
                      <View style={styles.activePlanBadge}>
                        <Ionicons name="checkmark-circle" size={13} color="#ffffff" style={{ marginRight: 4 }} />
                        <Text style={styles.activePlanBadgeText}>Active Plan</Text>
                      </View>
                    ) : isTrialPlan ? (
                      <View style={[styles.activePlanBadge, styles.trialPlanBadge]}>
                        <Ionicons name="gift" size={13} color="#ffffff" style={{ marginRight: 4 }} />
                        <Text style={styles.activePlanBadgeText}>3-Day Trial Active</Text>
                      </View>
                    ) : plan.badgeLabel ? (
                      <View style={styles.popularBadge}>
                        <Text style={styles.popularBadgeText}>{plan.badgeLabel}</Text>
                      </View>
                    ) : null}

                    <View style={[styles.cardTopContent, isDesktop && styles.cardTopContentDesktop]}>
                      {/* Responsive Plan Header: On Mobile, icon+title on left, price on right! On Desktop, stacked */}
                      {isDesktop ? (
                        <>
                          {/* Desktop Plan Header */}
                          <View
                            style={[
                              styles.cardHeader,
                              { marginBottom: desktopCardHeaderMarginBottom },
                            ]}
                          >
                            <View style={[
                              styles.planIconWrap,
                              styles.planIconWrapDesktop,
                              { backgroundColor: isCurrentPlan ? '#E0F2FE' : plan.iconBg },
                            ]}>
                              <PlanIcon planId={plan.id} color={isCurrentPlan ? '#0284C7' : plan.iconColor} />
                            </View>
                            <View style={styles.planNameCol}>
                              <Text
                                style={[
                                  styles.planName,
                                  styles.planNameDesktop,
                                  (plan.highlighted || isCurrentPlan) && styles.planNameHighlighted,
                                ]}
                              >
                                {plan.name}
                              </Text>
                              <Text
                                style={[
                                  styles.planSubtitle,
                                  styles.planSubtitleDesktop,
                                  (plan.highlighted || isCurrentPlan) && styles.planSubtitleHighlighted,
                                ]}
                              >
                                {plan.subtitle}
                              </Text>
                            </View>
                          </View>

                          {/* Desktop Price */}
                          <View
                            style={[
                              styles.priceRow,
                              { marginBottom: desktopPriceMarginBottom },
                            ]}
                          >
                            <Text
                              style={[
                                styles.priceText,
                                styles.priceTextDesktop,
                                isCompact && styles.priceTextCompact,
                                (plan.highlighted || isCurrentPlan) && styles.priceTextHighlighted,
                              ]}
                            >
                              {plan.price}
                            </Text>
                            <Text
                              style={[
                                styles.pricePeriod,
                                styles.pricePeriodDesktop,
                                (plan.highlighted || isCurrentPlan) && styles.pricePeriodHighlighted,
                              ]}
                            >
                              {plan.period}
                            </Text>
                          </View>

                          {/* Divider */}
                          <View
                            style={[
                              styles.divider,
                              { marginBottom: desktopDividerMarginBottom },
                              plan.highlighted && styles.dividerHighlighted,
                              isCurrentPlan && styles.dividerCurrentPlan,
                            ]}
                          />
                        </>
                      ) : (
                        /* Mobile Plan Header: Icon + Name on Left, Price on Right */
                        <View style={styles.cardHeaderMobile}>
                          <View style={styles.cardHeaderMobileLeft}>
                            <View style={[
                              styles.planIconWrap,
                              { backgroundColor: isCurrentPlan ? '#E0F2FE' : plan.iconBg },
                            ]}>
                              <PlanIcon planId={plan.id} color={isCurrentPlan ? '#0284C7' : plan.iconColor} />
                            </View>
                            <View style={styles.planNameCol}>
                              <Text
                                style={[
                                  styles.planName,
                                  (plan.highlighted || isCurrentPlan) && styles.planNameHighlighted,
                                ]}
                              >
                                {plan.name}
                              </Text>
                              <Text
                                style={[
                                  styles.planSubtitle,
                                  (plan.highlighted || isCurrentPlan) && styles.planSubtitleHighlighted,
                                ]}
                              >
                                {plan.subtitle}
                              </Text>
                            </View>
                          </View>

                          <View style={styles.priceRowMobile}>
                            <Text
                              style={[
                                styles.priceTextMobile,
                                (plan.highlighted || isCurrentPlan) && styles.priceTextHighlighted,
                              ]}
                            >
                              {plan.price}
                            </Text>
                            <Text
                              style={[
                                styles.pricePeriodMobile,
                                (plan.highlighted || isCurrentPlan) && styles.pricePeriodHighlighted,
                              ]}
                            >
                              {plan.period}
                            </Text>
                          </View>
                        </View>
                      )}

                      {/* Features list */}
                      <View
                        style={[
                          styles.featuresList,
                          isDesktop && [
                            styles.featuresListDesktop,
                            {
                              gap: desktopFeatureGap,
                              marginBottom: desktopFeatureMarginBottom,
                            },
                          ],
                        ]}
                      >
                        {plan.features.map((feat, idx) => (
                          <View key={idx} style={styles.featureRow}>
                            <Ionicons name="checkmark-circle" size={isDesktop ? 18 : 16} color="#0057FF" />
                            <Text
                              style={[
                                styles.featureText,
                                isDesktop && styles.featureTextDesktop,
                                (plan.highlighted || isCurrentPlan) && styles.featureTextHighlighted,
                              ]}
                            >
                              {feat.text}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>

                    {/* CTA button */}
                    {plan.id === 'pro' && !isCurrentPlan ? (
                      <MayaPrimaryButton
                        label={ctaText}
                        onPress={() => handleSelectPlan(plan.id)}
                        loading={loadingPlanId === plan.id}
                        disabled={loadingPlanId !== null}
                        height={isDesktop ? desktopCtaHeight : 46}
                        borderRadius={12}
                        showArrow={false}
                      />
                    ) : (
                      <Pressable
                        style={({ pressed }) => [
                          styles.ctaButton,
                          isDesktop && { height: desktopCtaHeight },
                          isCurrentPlan
                            ? styles.ctaButtonCurrentPlan
                            : styles.ctaButtonOutline,
                          (pressed || loadingPlanId === plan.id) && !isCurrentPlan && styles.ctaButtonPressed,
                        ]}
                        onPress={() => !isCurrentPlan && handleSelectPlan(plan.id)}
                        disabled={isCurrentPlan || loadingPlanId !== null}
                        accessibilityRole="button"
                        accessibilityLabel={ctaText}
                      >
                        {loadingPlanId === plan.id ? (
                          <ActivityIndicator
                            size="small"
                            color="#0057FF"
                          />
                        ) : (
                          <View style={styles.ctaButtonContent}>
                            {isCurrentPlan && (
                              <Ionicons name="checkmark-circle" size={16} color="#059669" style={{ marginRight: 6 }} />
                            )}
                            <Text
                              style={[
                                styles.ctaButtonText,
                                isCurrentPlan
                                  ? styles.ctaButtonTextCurrentPlan
                                  : isDowngrade
                                  ? styles.ctaButtonTextDowngrade
                                  : null,
                              ]}
                            >
                              {ctaText}
                            </Text>
                          </View>
                        )}
                      </Pressable>
                    )}

                  </View>
                );
              })}
            </View>
          )}

          {/* ──────────── TRUST BADGES ──────────── */}
          <View
            style={[
              styles.trustRow,
              isDesktop && [
                styles.trustRowDesktop,
                {
                  paddingVertical: desktopTrustPaddingV,
                  marginBottom: desktopTrustMarginBottom,
                },
              ],
            ]}
          >
            {TRUST_BADGES.map((badge, idx) => {
              const Icon = TRUST_ICON_MAP[badge.icon];
              const isLast = idx === TRUST_BADGES.length - 1;
              return (
                <View
                  key={badge.icon}
                  style={[
                    styles.trustBadge,
                    isDesktop && styles.trustBadgeDesktop,
                    isDesktop && isLast && { borderRightWidth: 0 },
                  ]}
                >
                  <View style={[styles.trustIconWrap, isDesktop && styles.trustIconWrapDesktop]}>
                    <Icon color="#0057FF" size={isDesktop ? 20 : 17} />
                  </View>
                  <View style={styles.trustTextCol}>
                    <Text style={[styles.trustTitle, isDesktop && styles.trustTitleDesktop]}>
                      {badge.title}
                    </Text>
                    <Text
                      style={[styles.trustSubtitle, isDesktop && styles.trustSubtitleDesktop]}
                      numberOfLines={1}
                    >
                      {badge.subtitle}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>

          {/* ──────────── AUTOMATIC HORIZONTAL TESTIMONIAL CAROUSEL ──────────── */}
          <View style={styles.testimonialCarouselWrap}>
            <Animated.View
              style={[
                styles.testimonialCard,
                isDesktop && [
                  styles.testimonialCardDesktop,
                  { paddingVertical: desktopTestimonialPaddingV },
                ],
                {
                  opacity: testimonialFadeAnim,
                  transform: [{ translateX: testimonialSlideAnim }],
                },
              ]}
            >
              <View style={styles.testimonialQuoteRow}>
                <Ionicons name="chatbubble-ellipses-outline" size={24} color="#93C5FD" style={{ marginTop: 2 }} />
                <View style={{ flex: 1, justifyContent: 'center' }}>
                  <Text
                    style={[
                      styles.testimonialText,
                      isDesktop && styles.testimonialTextDesktop,
                    ]}
                  >
                    {UPGRADE_TESTIMONIALS[activeTestimonialIdx].quote}
                  </Text>
                  <View style={styles.testimonialMetaCol}>
                    <Text style={styles.testimonialAuthor}>
                      {UPGRADE_TESTIMONIALS[activeTestimonialIdx].author}
                    </Text>
                    <View style={styles.starsRow}>
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Ionicons key={s} name="star" size={14} color="#FBBF24" style={{ marginRight: 2 }} />
                      ))}
                    </View>
                  </View>
                </View>
              </View>
            </Animated.View>

            {/* Horizontal indicators / dots */}
            <View style={styles.testimonialDotsRow}>
              {UPGRADE_TESTIMONIALS.map((_, idx) => (
                <Pressable
                  key={idx}
                  onPress={() => setActiveTestimonialIdx(idx)}
                  hitSlop={8}
                >
                  <View
                    style={[
                      styles.testimonialDot,
                      idx === activeTestimonialIdx && styles.testimonialDotActive,
                    ]}
                  />
                </Pressable>
              ))}
            </View>
          </View>

          {/* ──────────── FREQUENTLY ASKED QUESTIONS SECTION ──────────── */}
          <View style={styles.faqSectionContainer}>
            <View style={styles.faqHeaderRow}>
              <Text style={styles.faqSectionTitle}>Frequently Asked Questions</Text>
              <Pressable onPress={() => setOpenFaq(openFaq ? null : UPGRADE_FAQS[0].id)}>
                <Text style={styles.faqViewAllLink}>View all</Text>
              </Pressable>
            </View>

            <View style={styles.faqListContainer}>
              {UPGRADE_FAQS.map((faq) => {
                const isOpen = openFaq === faq.id;
                return (
                  <Pressable
                    key={faq.id}
                    onPress={() => toggleFaq(faq.id)}
                    style={[styles.faqAccordionCard, isOpen && styles.faqAccordionCardOpen]}
                  >
                    <View style={styles.faqAccordionQuestionRow}>
                      <Text style={styles.faqAccordionQuestionText}>{faq.question}</Text>
                      <Ionicons
                        name={isOpen ? 'chevron-up' : 'chevron-down'}
                        size={18}
                        color="#64748B"
                      />
                    </View>
                    {isOpen && (
                      <Text style={styles.faqAccordionAnswerText}>{faq.answer}</Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Room for mobile tabs on phone */}
          {!isDesktop && <View style={{ height: 100 }} />}
        </ScrollView>
      </View>
    </View>

      {/* ──────────── MOBILE BOTTOM NAV ──────────── */}
      {!isDesktop && (
        <View style={styles.mobileBottomTabs}>
          {MOBILE_TABS.map((tab) => (
            <Pressable
              key={tab.id}
              style={({ pressed }) => [
                styles.mobileTabItem,
                pressed && { opacity: 0.7 },
              ]}
              android_ripple={{ color: 'rgba(43, 91, 255, 0.12)', borderless: true, radius: 28 }}
              onPress={() => handleSelectTab(tab.id)}
              accessibilityRole="button"
              accessibilityLabel={tab.label}
            >
              <Ionicons
                name={tab.icon}
                size={22}
                color="#94a3b8"
              />
              <Text style={styles.mobileTabLabel}>
                {tab.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </SafeAreaView>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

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
  },
  mobileFixedTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 0,
    borderBottomWidth: 1,
    borderBottomColor: '#f8fafc',
    backgroundColor: '#ffffff',
    zIndex: 10,
  },
  mobileBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  brandTitleMobile: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 18,
    color: '#0f172a',
    letterSpacing: -0.4,
  },
  brandAccent: {
    color: '#0057FF',
  },
  brandTaglineMobile: {
    ...fontStyle('outfit', 'regular'),
    fontSize: 10.5,
    color: '#94a3b8',
    marginTop: 2,
  },
  mobileHeadingSection: {
    marginTop: 18,
    marginBottom: 20,
  },
  scroll: {
    flex: 1,
  },
  scrollDesktop: {
    height: '100%',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 40,
  },
  scrollContentDesktop: {
    paddingHorizontal: 38,
    paddingTop: 16,
    paddingBottom: 48,
    maxWidth: 1600,
    alignSelf: 'center',
    width: '100%',
    flexGrow: 1,
  },

  /* ── Header ── */
  header: {
    marginBottom: 20,
  },
  headerDesktop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginTop: 2,
    ...Platform.select({
      web: {
        cursor: 'pointer',
      } as any,
    }),
  },
  pageTitle: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 24,
    color: '#0f172a',
    letterSpacing: -0.5,
  },
  pageTitleDesktop: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 28,
    color: '#0f172a',
    letterSpacing: -0.5,
  },
  pageSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 13.5,
    color: '#64748b',
    marginTop: 4,
    lineHeight: 19,
  },
  pageSubtitleDesktop: {
    ...fontStyle('inter', 'regular'),
    fontSize: 14,
    color: '#64748b',
    marginTop: 4,
    lineHeight: 20,
  },

  /* ── Cards Row ── */
  cardsRow: {
    gap: 16,
    marginBottom: 20,
  },
  cardsRowDesktop: {
    flexDirection: 'row',
    gap: 16,
    flex: 1,
    marginBottom: 16,
  },

  /* ── Card ── */
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    padding: 20,
    position: 'relative',
  },
  cardDesktop: {
    flex: 1,
    justifyContent: 'space-between',
  },
  cardProGradient: {
    borderColor: '#93C5FD',
    ...Platform.select({
      web: {
        backgroundImage: 'linear-gradient(180deg, #F4F8FF 0%, #FFFFFF 42%)',
        boxShadow: '0px 4px 16px rgba(15, 23, 42, 0.02)',
      } as any,
      default: {
        elevation: 2,
        shadowColor: '#1A3669',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.02,
        shadowRadius: 12,
      },
    }),
  },
  cardHighlighted: {
    borderColor: '#0057FF',
    borderWidth: 2,
    shadowColor: '#0057FF',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 20,
    elevation: 6,
  },
  cardCurrentPlan: {
    borderColor: '#059669',
    borderWidth: 2,
    backgroundColor: '#ffffff',
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 18,
    elevation: 5,
  },
  cardTopContent: {
    width: '100%',
  },
  cardTopContentDesktop: {
    flex: 1,
    justifyContent: 'flex-start',
  },

  /* "Most Popular" pill */
  popularBadge: {
    position: 'absolute',
    top: -12,
    alignSelf: 'center',
    backgroundColor: '#0057FF',
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    zIndex: 1,
    left: '50%',
    ...Platform.select({
      web: {
        transform: [{ translateX: '-50%' }],
      } as any,
      default: {},
    }),
  },
  popularBadgeText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11.5,
    color: '#ffffff',
    letterSpacing: 0.3,
  },

  /* "Active Plan" pill */
  activePlanBadge: {
    position: 'absolute',
    top: -12,
    alignSelf: 'center',
    backgroundColor: '#059669',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 1,
    left: '50%',
    ...Platform.select({
      web: {
        transform: [{ translateX: '-50%' }],
      } as any,
      default: {},
    }),
  },
  activePlanBadgeText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 11.5,
    color: '#ffffff',
    letterSpacing: 0.3,
  },
  trialPlanBadge: {
    backgroundColor: '#7C3AED',
  },

  /* Plan header */
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  cardHeaderMobile: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  cardHeaderMobileLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  priceRowMobile: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  priceTextMobile: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 16,
    color: '#0f172a',
    letterSpacing: -0.2,
  },
  pricePeriodMobile: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11.5,
    color: '#64748b',
    marginTop: 1,
  },
  planIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planIconWrapDesktop: {
    width: 40,
    height: 40,
    borderRadius: 12,
  },
  planNameCol: {
    flex: 1,
  },
  planName: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 17,
    color: '#0f172a',
  },
  planNameDesktop: {
    fontSize: 18.5,
  },
  planNameHighlighted: {
    color: '#0f172a',
  },
  planSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 1,
  },
  planSubtitleDesktop: {
    fontSize: 12.5,
  },
  planSubtitleHighlighted: {
    color: '#64748b',
  },

  /* Price */
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    marginBottom: 12,
  },
  priceText: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 26,
    color: '#0f172a',
    letterSpacing: -0.5,
  },
  priceTextCompact: {
    fontSize: 24,
  },
  priceTextDesktop: {
    fontSize: 29,
  },
  priceTextHighlighted: {
    fontSize: 28,
    color: '#0f172a',
  },
  pricePeriod: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12.5,
    color: '#94a3b8',
  },
  pricePeriodDesktop: {
    fontSize: 13,
  },
  pricePeriodHighlighted: {
    color: '#64748b',
  },

  /* Divider */
  divider: {
    height: 1,
    backgroundColor: '#f1f5f9',
    marginBottom: 12,
  },
  dividerHighlighted: {
    backgroundColor: '#e0e7ff',
  },
  dividerCurrentPlan: {
    backgroundColor: '#d1fae5',
  },

  /* Features */
  featuresList: {
    gap: 8,
    marginBottom: 16,
  },
  featuresListDesktop: {
    flex: 1,
    justifyContent: 'flex-start',
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  featureText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12.5,
    color: '#475569',
    flex: 1,
  },
  featureTextDesktop: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  featureTextHighlighted: {
    color: '#1e293b',
  },

  /* CTA Button */
  ctaButton: {
    width: '100%',
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaButtonOutline: {
    backgroundColor: '#ffffff',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
  },
  ctaButtonHighlighted: {
    backgroundColor: '#0057FF',
    borderWidth: 0,
    shadowColor: '#0057FF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 4,
  },
  ctaButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaButtonCurrentPlan: {
    backgroundColor: '#ecfdf5',
    borderWidth: 1.5,
    borderColor: '#a7f3d0',
    ...Platform.select({
      web: {
        cursor: 'default',
      } as any,
    }),
  },
  ctaButtonTextCurrentPlan: {
    color: '#047857',
    ...fontStyle('inter', 'bold'),
  },
  ctaButtonDowngrade: {
    backgroundColor: '#f8fafc',
    borderWidth: 1.5,
    borderColor: '#cbd5e1',
  },
  ctaButtonTextDowngrade: {
    color: '#475569',
    ...fontStyle('inter', 'semiBold'),
  },
  ctaButtonPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  ctaButtonText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 14,
    color: '#0f172a',
  },
  ctaButtonTextHighlighted: {
    color: '#ffffff',
  },

  /* ── Trust Badges ── */
  trustRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 16,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  trustRowDesktop: {
    flexWrap: 'nowrap',
    gap: 0,
    paddingHorizontal: 20,
    minHeight: 100,
    alignItems: 'center',
    marginBottom: 14,
  },
  trustBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '48%',
    paddingVertical: 4,
  },
  trustBadgeDesktop: {
    flex: 1,
    width: 'auto',
    paddingVertical: 4,
    paddingHorizontal: 14,
    borderRightWidth: 1,
    borderRightColor: '#f1f5f9',
  },
  trustIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trustIconWrapDesktop: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
  trustTextCol: {
    flex: 1,
  },
  trustTitle: {
    ...fontStyle('inter', 'bold'),
    fontSize: 12.5,
    color: '#0f172a',
  },
  trustTitleDesktop: {
    fontSize: 13,
  },
  trustSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10.5,
    color: '#64748b',
    marginTop: 1,
  },
  trustSubtitleDesktop: {
    fontSize: 11,
    marginTop: 2,
  },

  /* ── Testimonials ── */
  testimonialCarouselWrap: {
    marginBottom: 20,
  },
  testimonialDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  testimonialDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#CBD5E1',
    transitionDuration: '200ms',
  } as any,
  testimonialDotActive: {
    width: 22,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#0057FF',
  },
  testimonialsStack: {
    gap: 14,
    marginBottom: 20,
  },
  testimonialCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 18,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 16,
    ...Platform.select({
      web: {
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.03)',
      } as any,
    }),
  },
  testimonialCardDesktop: {
    paddingVertical: 18,
    paddingHorizontal: 24,
    minHeight: 90,
  },
  testimonialQuoteRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  testimonialQuoteMark: {
    ...fontStyle('outfit', 'extraBold'),
    fontSize: 34,
    lineHeight: 34,
    color: '#93c5fd',
    marginTop: -4,
  },
  testimonialText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12.5,
    color: '#334155',
    lineHeight: 18,
    fontStyle: 'italic',
  },
  testimonialTextDesktop: {
    fontSize: 13,
    lineHeight: 19,
  },
  testimonialMetaCol: {
    marginTop: 4,
  },
  testimonialAuthor: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  testimonialStars: {
    fontSize: 11,
    marginTop: 2,
    letterSpacing: 1,
  },
  testimonialAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },

  /* ── Mobile Bottom Navigation ── */
  mobileBottomTabs: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 68,
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingBottom: 8,
  },
  mobileTabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    minWidth: 60,
  },
  mobileTabLabel: {
    ...fontStyle('outfit', 'medium'),
    fontSize: 11,
    color: '#64748b',
    marginTop: 3,
  },

  /* ── 3 Months Pro Special Offer Card ── */
  specialOfferContainer: {
    marginBottom: 24,
  },
  specialOfferCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#60A5FA',
    borderRadius: 16,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(59, 130, 246, 0.08)',
      } as any,
      default: {
        elevation: 2,
      },
    }),
  },
  specialOfferHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EDF4FF',
    paddingVertical: 10,
    paddingHorizontal: 16,
    gap: 12,
  },
  specialOfferBadgeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  specialOfferBadgeLeftText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13.5,
    color: '#0D4EFD',
  },
  saveBadgePill: {
    backgroundColor: '#F41F68',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
  },
  saveBadgePillText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 12,
    color: '#FFFFFF',
  },
  specialOfferMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    padding: 22,
  },
  specialOfferMainRowMobile: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 16,
  },
  specialOfferLeftCol: {
    flex: 1.2,
  },
  specialOfferTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 26,
    color: '#0057FF',
    lineHeight: 30,
  },
  specialOfferTotalSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 13,
    color: '#64748B',
    marginTop: 3,
    marginBottom: 12,
  },
  specialOfferMinutesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  specialOfferClockCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  specialOfferMinutesText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13.5,
    color: '#0F172A',
  },
  specialOfferPeriodSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11.5,
    color: '#64748B',
  },
  specialOfferDividerV: {
    width: 1,
    height: 60,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 16,
  },
  specialOfferPriceCol: {
    flex: 1,
  },
  specialOfferMonthlyPrice: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 24,
    color: '#0057FF',
  },
  specialOfferPerMonthText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 13,
    color: '#64748B',
  },
  specialOfferOriginalPrice: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
    marginTop: 3,
  },
  specialOfferCtaCol: {
    alignItems: 'flex-end',
  },
  specialOfferButton: {
    backgroundColor: '#0D4EFD',
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      web: {
        backgroundImage: 'linear-gradient(180deg, #1E88FF 0%, #0D4EFD 60%, #0044E0 100%)',
        boxShadow: '0 4px 14px rgba(13, 78, 253, 0.35)',
        cursor: 'pointer',
        userSelect: 'none',
      } as any,
      default: {
        shadowColor: '#0D4EFD',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.35,
        shadowRadius: 8,
        elevation: 4,
      },
    }),
  },
  specialOfferMobileBody: {
    gap: 14,
    padding: 18,
  },
  specialOfferMobileTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  specialOfferMobilePriceRight: {
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
  },
  specialOfferButtonMobile: {
    backgroundColor: '#0D4EFD',
    width: '100%',
    paddingVertical: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    ...Platform.select({
      web: {
        backgroundImage: 'linear-gradient(180deg, #1E88FF 0%, #0D4EFD 60%, #0044E0 100%)',
        boxShadow: '0 4px 14px rgba(13, 78, 253, 0.35)',
        cursor: 'pointer',
        userSelect: 'none',
      } as any,
      default: {
        shadowColor: '#0D4EFD',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.35,
        shadowRadius: 8,
        elevation: 4,
      },
    }),
  },
  specialOfferButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  specialOfferButtonText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 15,
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },

  /* ── See Other Plans Toggle ── */
  seeOtherPlansWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 18,
    gap: 12,
  },
  seeOtherPlansLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#E2E8F0',
  },
  seeOtherPlansButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  seeOtherPlansText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 13.5,
    color: '#0D4EFD',
  },
  trialMonthlyDividerBadge: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    backgroundColor: '#F3E8FF',
    borderWidth: 1,
    borderColor: '#E9D5FF',
  },
  trialMonthlyDividerText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12.5,
    color: '#7C3AED',
  },

  /* ── Frequently Asked Questions ── */
  faqSectionContainer: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 20,
    marginTop: 20,
    marginBottom: 20,
  },
  faqHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  faqSectionTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#0F172A',
  },
  faqViewAllLink: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0057FF',
  },
  faqListContainer: {
    gap: 10,
  },
  faqAccordionCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  faqAccordionCardOpen: {
    borderColor: '#93C5FD',
    backgroundColor: '#F8FAFC',
  },
  faqAccordionQuestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  faqAccordionQuestionText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 15,
    color: '#0F172A',
    flex: 1,
  },
  faqAccordionAnswerText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 13.5,
    color: '#475569',
    lineHeight: 20,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
});
