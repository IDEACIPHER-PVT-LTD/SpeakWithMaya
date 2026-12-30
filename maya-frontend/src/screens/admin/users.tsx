import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  Modal,
  ActivityIndicator,
  Platform,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import Feather from '@expo/vector-icons/Feather';
import { fontStyle } from '@/theme/fonts';
import { paymentMethodLabel } from '@/utils/payment-method-label';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { getBackendBaseUrl } from '@/hooks/useLiveCall';
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { AdminTopBar } from '@/components/admin/AdminTopBar';
import { AdminTableSkeleton, Skeleton } from '@/components/ui/skeleton';
import { AdminSessionTranscriptAndPlayer } from '@/components/admin/AdminSessionTranscriptAndPlayer';
import { mayaAlert } from '@/components/ui/alert-modal';
import { AdminPagination } from '@/components/admin/AdminPagination';
import { useServerPaging } from '@/hooks/useServerPaging';
import { authService } from '@/services/auth/auth-service';

export interface TestAccountItem {
  id: string;
  name: string;
  phoneNumber: string;
  plan: 'starter' | 'basic' | 'pro' | 'premium' | 'unlimited';
  minutesBalance: number;
  hintsBalance?: number;
  createdAt?: string;
}

export interface AdminComplaintItem {
  id: string;
  userId?: string;
  displayName: string;
  phoneNumber: string;
  email?: string | null;
  avatarUrl?: string | null;
  planTier: string;
  level?: string;
  message: string;
  status: 'open' | 'resolved';
  createdAt: string;
  updatedAt?: string;
  /** Reply the learner sees in the app (complaint replies, migration 033). */
  adminReply?: string | null;
  resolvedAt?: string | null;
  replySeenAt?: string | null;
  smsStatus?: 'sent' | 'failed' | 'skipped' | null;
}

export interface UserSummaryItem {
  id: string;
  phoneNumber: string;
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
  level: string;
  goal: string;
  challenge: string;
  planTier: 'starter' | 'basic' | 'pro' | 'premium';
  planStatus: 'active' | 'trialing' | 'past_due' | 'canceled';
  billingCycle: string;
  minutesBalance: number;
  monthlyMinutesAllowance: number;
  addOnMinutesBalance: number;
  minutesResetAt?: string;
  nativeLanguage: string;
  employmentStatus?: string;
  dailyGoalMinutes: number;
  isTestAccount?: boolean;
  hasActiveTelcoSub?: boolean;
  telcoProvider?: 'ideamart' | 'mspace' | null;
  telcoOperatorName?: string | null;
  hasActivePayhereSub?: boolean;
  payherePlanTier?: string | null;
  payhereSubscriptionId?: string | null;
  activeSubscriptionType?: 'telco' | 'payhere' | 'none';
  baselineScores: {
    overall: number;
    fluency: number;
    grammar: number;
    pronunciation: number;
  };
  lastActiveStep?: string;
  onboardingCompletedAt?: string;
  onboardingCallStatus?: 'completed' | 'cut_short' | 'skipped' | 'attempted' | 'not_attempted';
  onboardingCallDuration?: number;
  createdAt: string;
  updatedAt: string;
  stats: {
    totalSessions: number;
    totalPracticedMinutes: number;
    totalTokens: number;
    totalCostLkr: number;
    totalCostUsd: number;
    avgScore: number;
    completedLevelsCount: number;
    lastSessionDate: string | null;
    subscriptionStatus: string;
  };
}

export interface UserPersonalizedDetail {
  profile: any;
  onboardingCallStatus?: 'completed' | 'cut_short' | 'skipped' | 'attempted' | 'not_attempted';
  onboardingCallDuration?: number;
  onboardingCallStatusLabel?: string;
  onboardingCallTracking?: {
    disconnectReason?: string;
    micPermission?: string;
    micMuted?: boolean;
    hasUserSpoken?: boolean;
    guideStatus?: string;
  };
  stats: {
    totalSessions: number;
    totalPracticeMinutes: number;
    totalTokens: number;
    totalCostLkr: number;
    totalCostUsd: number;
  };
  sessions: Array<{
    id: string;
    topic: string;
    duration_seconds: number;
    overall_score: number;
    fluency_score: number;
    grammar_score: number;
    pronunciation_score: number;
    status: string;
    created_at: string;
    user_rating?: number;
    user_feedback?: string;
    turns?: Array<{
      id?: string;
      role: 'user' | 'model';
      text: string;
      audioUrl?: string | null;
      timestamp?: string;
    }>;
    corrections?: Array<{
      id?: string;
      student_said?: string;
      more_natural?: string;
      explanation?: string;
    }>;
  }>;
  corrections: Array<{
    id: string;
    session_id: string;
    student_said: string;
    more_natural: string;
    explanation: string;
    highlight_words?: string[];
    created_at: string;
  }>;
  orders: Array<{
    id: string;
    order_type: string;
    plan_tier?: string;
    add_on_package_id?: string;
    amount_lkr: number;
    minutes_credited: number;
    status: string;
    created_at: string;
  }>;
  subscription: any | null;
  roadmapProgress: Array<{
    id: string;
    roadmap_level_id: string;
    level_number: number;
    status: string;
    score_percent: number;
    is_passed: boolean;
    xp_earned: number;
    completed_at: string;
  }>;
  onboardingEvents?: Array<{
    id?: string;
    event_name: string;
    step: string;
    action?: string;
    metadata?: Record<string, any>;
    created_at?: string;
    timestamp?: string;
  }>;
  onboardingFlow?: Array<{
    event: string;
    step: string;
    action?: string;
    metadata?: Record<string, any>;
    timestamp?: string;
  }>;
}


function formatStepBadge(step?: string): string {
  if (!step) return 'Started';
  const clean = step.toLowerCase();
  if (clean.includes('dashboard') || clean.includes('complete')) return 'Dashboard';
  if (clean.includes('personalized-plan')) return 'Plan';
  if (clean.includes('special-offer') || clean.includes('claim-discount')) return 'Offer';
  if (clean.includes('building-plan')) return 'Building Plan';
  if (clean.includes('call') || clean.includes('connecting')) return 'Intro Call';
  if (clean.includes('social-proof')) return 'Social Proof';
  if (clean.includes('daily-goal')) return 'Daily Goal';
  if (clean.includes('employment')) return 'Employment';
  if (clean.includes('language')) return 'Language';
  if (clean.includes('level')) return 'Level';
  if (clean.includes('challenge')) return 'Challenge';
  if (clean.includes('goal')) return 'Goal';
  if (clean.includes('phone') || clean.includes('otp')) return 'Auth';
  if (clean.includes('name')) return 'Name';
  return step.replace('/onboarding/', '');
}

function getEventIconAndColor(eventName: string): { icon: any; color: string; bg: string } {
  switch (eventName) {
    case 'select_goal':
      return { icon: 'target', color: '#2563eb', bg: '#dbeafe' };
    case 'select_challenge':
      return { icon: 'zap', color: '#ea580c', bg: '#ffedd5' };
    case 'select_level':
      return { icon: 'bar-chart-2', color: '#059669', bg: '#d1fae5' };
    case 'select_employment':
      return { icon: 'briefcase', color: '#7c3aed', bg: '#ede9fe' };
    case 'select_daily_goal':
      return { icon: 'clock', color: '#0891b2', bg: '#cffafe' };
    case 'select_language_mode':
      return { icon: 'globe', color: '#4f46e5', bg: '#e0e7ff' };
    case 'intro_call_started':
    case 'intro_call_ended':
      return { icon: 'phone-call', color: '#0d9488', bg: '#ccfbf1' };
    case 'building_plan_completed':
      return { icon: 'cpu', color: '#6366f1', bg: '#e0e7ff' };
    case 'spin_wheel_clicked':
    case 'discount_won':
      return { icon: 'gift', color: '#d97706', bg: '#fef3c7' };
    case 'claim_discount_clicked':
      return { icon: 'tag', color: '#16a34a', bg: '#dcfce7' };
    case 'view_all_plans_clicked':
    case 'select_plan_clicked':
      return { icon: 'layers', color: '#3b82f6', bg: '#eff6ff' };
    case 'upgrade_plan_clicked':
      return { icon: 'arrow-up-circle', color: '#2563eb', bg: '#dbeafe' };
    case 'continue_starter_clicked':
      return { icon: 'check-circle', color: '#64748b', bg: '#f1f5f9' };
    case 'arrive_dashboard':
      return { icon: 'home', color: '#16a34a', bg: '#dcfce7' };
    default:
      return { icon: 'activity', color: '#64748b', bg: '#f1f5f9' };
  }
}

function formatEventName(eventName: string): string {
  switch (eventName) {
    case 'select_goal':
      return 'Goal Selected';
    case 'select_challenge':
      return 'Challenge Selected';
    case 'select_level':
      return 'English Level Picked';
    case 'select_employment':
      return 'Employment Picked';
    case 'select_daily_goal':
      return 'Daily Goal Set';
    case 'select_language_mode':
      return 'Language Coaching Mode';
    case 'intro_call_started':
      return 'Intro Voice Call Started';
    case 'intro_call_ended':
      return 'Intro Voice Call Concluded';
    case 'building_plan_completed':
      return 'Personalized Plan Generated';
    case 'spin_wheel_clicked':
      return 'Spun Discount Wheel';
    case 'discount_won':
      return 'Exclusive Discount Won';
    case 'claim_discount_clicked':
      return 'Discount Voucher Claimed';
    case 'view_all_plans_clicked':
      return 'Expanded All Available Plans';
    case 'select_plan_clicked':
      return 'Plan Option Picked';
    case 'upgrade_plan_clicked':
      return 'Clicked Upgrade / Checkout';
    case 'continue_starter_clicked':
      return 'Selected Continue with Starter Plan';
    case 'arrive_dashboard':
      return 'Arrived on Student Dashboard';
    default:
      return eventName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function formatEndReasonLabel(reason?: string): string {
  if (!reason) return '';
  if (reason === 'user_ended_call') return 'User Clicked End Call';
  if (reason === 'user_force_ended') return 'User Force Ended';
  if (reason === 'timer_farewell') return 'Full Session Timer Complete';
  if (reason === 'browser_tab_closed') return 'Browser Tab / App Closed Early';
  if (reason === 'network_dropped') return 'Network Dropped / Offline';
  if (reason.startsWith('closed_code_1001')) return 'Browser Tab Closed (1001)';
  if (reason.startsWith('closed_code_1006')) return 'Abnormal Drop / Connection Lost';
  return reason.replace(/_/g, ' ');
}

function getEndReasonColor(reason?: string): string {
  if (reason === 'user_ended_call') return '#2563eb';
  if (reason === 'timer_farewell') return '#10b981';
  if (reason === 'browser_tab_closed') return '#f59e0b';
  if (reason === 'network_dropped' || reason?.includes('1006')) return '#ef4444';
  if (reason === 'user_force_ended') return '#ea580c';
  return '#64748b';
}

function formatMicStatusLabel(tracking?: { micPermission?: string; micMuted?: boolean; hasUserSpoken?: boolean }): string {
  if (!tracking) return 'Unknown';
  if (tracking.micPermission === 'denied') return 'Permission Denied by User';
  if (tracking.micMuted) return 'Hardware / System Mic Muted';
  if (tracking.hasUserSpoken) return 'Active & User Spoke';
  return 'Granted but Kept Silent';
}

function getMicStatusColor(tracking?: { micPermission?: string; micMuted?: boolean; hasUserSpoken?: boolean }): string {
  if (!tracking) return '#64748b';
  if (tracking.micPermission === 'denied') return '#ef4444';
  if (tracking.micMuted) return '#f59e0b';
  if (tracking.hasUserSpoken) return '#10b981';
  return '#64748b';
}

function formatGuideStatusLabel(status?: string): string {
  if (!status) return 'Not recorded';
  if (status === 'completed') return 'Guide Completed (All Steps)';
  if (status === 'skipped') return 'Guide Skipped';
  if (status.startsWith('step_')) {
    const stepNum = Number(status.replace('step_', '')) + 1;
    return `Stuck on Tip #${stepNum}`;
  }
  return status;
}

function getGuideStatusColor(status?: string): string {
  if (status === 'completed') return '#10b981';
  if (status === 'skipped') return '#64748b';
  if (status?.startsWith('step_')) return '#f59e0b';
  return '#94a3b8';
}

export default function AdminUsersScreen() {
  const { isPhone } = useBreakpoint();
  const [sidebarOpen, setSidebarOpen] = useState(!isPhone);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTier, setSelectedTier] = useState<string>('ALL');
  const [selectedLevel, setSelectedLevel] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);

  // Active filter count
  const activeFiltersCount = (selectedTier !== 'ALL' ? 1 : 0) + (selectedStatus !== 'ALL' ? 1 : 0);

  // Loading & Data
  const [isLoading, setIsLoading] = useState(true);
  // KPI cards show skeletons until the first stats response (instead of 0)
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [users, setUsers] = useState<UserSummaryItem[]>([]);
  const [stats, setStats] = useState({
    totalUsers: 0,
    activePaidCount: 0,
    starterCount: 0,
    testAccountsCount: 0,
    totalMinutesConsumed: 0,
    todayRegisteredCount: 0,
    todaySessionsCount: 0,
    registrationTrend: [] as Array<{ date: string; label: string; count: number }>,
    sessionTrend: [] as Array<{ date: string; label: string; count: number }>,
    filteredCount: 0,
  });

  // Modal: User Detail Inspection
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<UserPersonalizedDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'onboarding' | 'sessions' | 'corrections' | 'roadmap' | 'orders'>('overview');
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);

  // Complaints & Feedback
  const [complaints, setComplaints] = useState<AdminComplaintItem[]>([]);
  const [complaintsStats, setComplaintsStats] = useState({ total: 0, open: 0, resolved: 0 });

  const complaintsPaging = useServerPaging('');
  // Loading is derived (requested key !== loaded key), so effects never set state synchronously
  const [complaintsReload, setComplaintsReload] = useState(0);
  const complaintsKey = `${complaintsPaging.page}|${complaintsPaging.pageSize}|${complaintsReload}`;
  const [complaintsLoadedKey, setComplaintsLoadedKey] = useState('');
  const isLoadingComplaints = complaintsLoadedKey !== complaintsKey;
  const fetchComplaints = () => setComplaintsReload((n) => n + 1);
  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({
      page: String(complaintsPaging.page),
      pageSize: String(complaintsPaging.pageSize),
    });
    fetch(`${getBackendBaseUrl()}/v1/admin/complaints?${qs.toString()}`)
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setComplaints(Array.isArray(data.complaints) ? data.complaints : []);
        complaintsPaging.applyMeta(data.pagination);
        if (data.stats) setComplaintsStats(data.stats);
      })
      .catch((err) => console.warn('[AdminUsers] Failed to fetch complaints:', err))
      .finally(() => {
        if (!cancelled) setComplaintsLoadedKey(complaintsKey);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [complaintsKey]);

  const handleToggleComplaintStatus = async (item: AdminComplaintItem) => {
    const nextStatus = item.status === 'resolved' ? 'open' : 'resolved';
    try {
      const baseUrl = getBackendBaseUrl();
      const res = await fetch(`${baseUrl}/v1/admin/complaints/${item.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        fetchComplaints();
      }
    } catch { }
  };

  const handleDeleteComplaint = async (item: AdminComplaintItem) => {
    const confirmed = await mayaAlert.confirm({
      title: 'Delete Complaint',
      message: `Remove complaint from ${item.displayName}?`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      type: 'warning',
      isDestructive: true,
    });
    if (!confirmed) return;
    try {
      const baseUrl = getBackendBaseUrl();
      const res = await fetch(`${baseUrl}/v1/admin/complaints/${item.id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        fetchComplaints();
      }
    } catch { }
  };

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // Server-side pagination: the backend returns one page at a time.
  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);

  // Modal: Test Accounts (Zero OTP Bypass)
  const [testAccounts, setTestAccounts] = useState<TestAccountItem[]>([]);
  const [isTestAccountsModalOpen, setIsTestAccountsModalOpen] = useState(false);
  const [newTestName, setNewTestName] = useState('');
  const [newTestPhone, setNewTestPhone] = useState('+94');
  const [newTestPlan, setNewTestPlan] = useState<'starter' | 'premium'>('premium');
  const [newTestMinutes, setNewTestMinutes] = useState('9999');
  const [newTestHints, setNewTestHints] = useState('50');
  const [isCreatingTestAccount, setIsCreatingTestAccount] = useState(false);
  const [deletingTestAccountId, setDeletingTestAccountId] = useState<string | null>(null);

  const testAccountsPaging = useServerPaging('');
  const [testAccountsReload, setTestAccountsReload] = useState(0);
  const testAccountsKey = `${testAccountsPaging.page}|${testAccountsPaging.pageSize}|${testAccountsReload}`;
  const [testAccountsLoadedKey, setTestAccountsLoadedKey] = useState('');
  const isLoadingTestAccounts = testAccountsLoadedKey !== testAccountsKey;
  const fetchTestAccounts = () => setTestAccountsReload((n) => n + 1);
  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({
      page: String(testAccountsPaging.page),
      pageSize: String(testAccountsPaging.pageSize),
    });
    fetch(`${getBackendBaseUrl()}/v1/admin/test-accounts?${qs.toString()}`)
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        // Paged response { items, pagination }; older backends return a plain array
        if (Array.isArray(json)) {
          setTestAccounts(json);
          testAccountsPaging.applyMeta({ page: 1, pageSize: json.length || 10, total: json.length, totalPages: 1 });
        } else {
          setTestAccounts(Array.isArray(json.items) ? json.items : []);
          testAccountsPaging.applyMeta(json.pagination);
        }
      })
      .catch((err) => console.warn('Failed to load test accounts:', err))
      .finally(() => {
        if (!cancelled) setTestAccountsLoadedKey(testAccountsKey);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testAccountsKey]);

  const handleSelectTestPlan = (p: 'starter' | 'premium') => {
    setNewTestPlan(p);
    if (p === 'starter') {
      setNewTestMinutes('15');
      setNewTestHints('0');
    } else {
      setNewTestMinutes('9999');
      setNewTestHints('50');
    }
  };

  const handleCreateTestAccount = async () => {
    if (!newTestName.trim()) {
      await mayaAlert.error('Please enter a display name for the test account.', 'Missing Name');
      return;
    }
    const cleanDigits = newTestPhone.replace(/\D/g, '');
    if (!newTestPhone.trim() || cleanDigits.length < 9) {
      await mayaAlert.error('Please enter a valid phone number with country code (e.g. +94771234567).', 'Invalid Phone');
      return;
    }

    const alreadyExists = testAccounts.some(
      (t) => (t.phoneNumber || '').replace(/\D/g, '') === cleanDigits,
    );
    if (alreadyExists) {
      await mayaAlert.error(
        `A test account with phone number ${newTestPhone.trim()} already exists.`,
        'Duplicate Account',
      );
      return;
    }

    setIsCreatingTestAccount(true);
    try {
      const baseUrl = getBackendBaseUrl();
      const res = await fetch(`${baseUrl}/v1/admin/test-accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newTestName.trim(),
          phoneNumber: newTestPhone.trim(),
          plan: newTestPlan,
          minutesBalance: parseInt(newTestMinutes, 10) || (newTestPlan === 'premium' ? 9999 : 15),
          hintsBalance: Number.isFinite(parseInt(newTestHints, 10))
            ? parseInt(newTestHints, 10)
            : (newTestPlan === 'premium' ? 50 : 0),
        }),
      });

      if (res.ok) {
        await mayaAlert.success(
          `Test account "${newTestName.trim()}" created! They will now automatically enter the dashboard with 0 OTP prompts.`,
          'Test Account Created',
        );
        setNewTestName('');
        setNewTestPhone('+94');
        setNewTestPlan('premium');
        setNewTestMinutes('9999');
        setNewTestHints('50');
        fetchTestAccounts();
        fetchUsers();
        fetchStats();
      } else {
        const errJson = await res.json().catch(() => ({}));
        await mayaAlert.error(errJson.message || 'Failed to create test account.', 'Error');
      }
    } catch (err: any) {
      await mayaAlert.error(err.message || 'Network error creating test account.', 'Error');
    } finally {
      setIsCreatingTestAccount(false);
    }
  };

  const handleDeleteTestAccount = async (account: TestAccountItem) => {
    const confirmed = await mayaAlert.confirm({
      title: 'Remove Test Account',
      message: `Remove test account "${account.name}" (${account.phoneNumber})? They will revert to normal SMS OTP login.`,
      confirmText: 'Remove',
      cancelText: 'Cancel',
      isDestructive: true,
    });
    if (!confirmed) return;

    setDeletingTestAccountId(account.id);
    try {
      const baseUrl = getBackendBaseUrl();
      const res = await fetch(`${baseUrl}/v1/admin/test-accounts/${account.id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await mayaAlert.success(`Test account "${account.name}" removed.`, 'Removed');
        fetchTestAccounts();
        fetchUsers();
        fetchStats();
      } else {
        const errJson = await res.json().catch(() => ({}));
        await mayaAlert.error(errJson.message || 'Failed to remove test account.', 'Error');
      }
    } catch (err: any) {
      await mayaAlert.error(err.message || 'Network error deleting test account.', 'Error');
    } finally {
      setDeletingTestAccountId(null);
    }
  };

  const isTestAccount = (phone: string) => {
    if (!phone) return false;
    const cleanDigits = phone.replace(/\D/g, '');
    return testAccounts.some((t) => (t.phoneNumber || '').replace(/\D/g, '') === cleanDigits);
  };

  const handleDeleteUser = async (u: UserSummaryItem) => {
    const isTest = Boolean(u.isTestAccount || isTestAccount(u.phoneNumber));
    const studentName = u.displayName || 'Student';
    const studentRef = u.phoneNumber || u.id;

    let confirmTitle = 'Delete Student Profile';
    let confirmMessage = `Permanently delete student "${studentName}" (${studentRef}) and all their practice data? This cannot be undone.`;
    let confirmButtonText = 'Delete Permanently';

    if (!isTest) {
      const hasPayhere = Boolean(
        u.hasActivePayhereSub || (u.planTier && u.planTier !== 'starter' && u.planStatus === 'active')
      );
      const hasTelco = Boolean(
        u.hasActiveTelcoSub || (!hasPayhere && u.planTier === 'starter' && u.planStatus === 'active')
      );
      const paidTierLabel = (u.payherePlanTier || u.planTier || 'PRO').toUpperCase();
      const telcoLabel = u.telcoOperatorName || 'Mobile Carrier (Dialog / Mobitel / Hutch)';

      if (hasPayhere && hasTelco) {
        confirmTitle = 'Active Paid & Telco Subscriptions Detected';
        confirmMessage =
          `Permanently delete "${studentName}" (${studentRef})?\n\n` +
          `• Subscription Status: Active ${paidTierLabel} (PayHere Paid) + Starter Telco (${telcoLabel})\n` +
          `• Auto-Unsubscribe: Confirming deletion will automatically unsubscribe both their PayHere ${paidTierLabel} subscription and Starter Telco subscription before deleting the account.\n\n` +
          `This action cannot be undone.`;
        confirmButtonText = 'Unsubscribe & Delete';
      } else if (hasPayhere) {
        confirmTitle = `Active ${paidTierLabel} (PayHere) Subscription Detected`;
        confirmMessage =
          `Permanently delete "${studentName}" (${studentRef})?\n\n` +
          `• Subscription Status: Active ${paidTierLabel} Plan (PayHere Paid Subscription)\n` +
          `• Auto-Unsubscribe: Confirming deletion will automatically cancel/unsubscribe their active PayHere ${paidTierLabel} subscription so no future charges occur.\n\n` +
          `This action cannot be undone.`;
        confirmButtonText = 'Unsubscribe & Delete';
      } else if (hasTelco) {
        confirmTitle = 'Active Starter Telco Subscription Detected';
        confirmMessage =
          `Permanently delete "${studentName}" (${studentRef})?\n\n` +
          `• Subscription Status: Active Starter Telco Subscription (${telcoLabel})\n` +
          `• Auto-Unsubscribe: Confirming deletion will automatically unsubscribe their Starter Telco daily subscription so mobile balance deductions stop immediately.\n\n` +
          `This action cannot be undone.`;
        confirmButtonText = 'Unsubscribe & Delete';
      } else {
        confirmMessage =
          `Permanently delete "${studentName}" (${studentRef})?\n\n` +
          `• Subscription Status: No active Starter Telco or Pro (PayHere) subscription available.\n\n` +
          `All practice data and account history will be permanently removed. This cannot be undone.`;
      }
    }

    const confirmed = await mayaAlert.confirm({
      title: confirmTitle,
      message: confirmMessage,
      confirmText: confirmButtonText,
      cancelText: 'Cancel',
      isDestructive: true,
    });
    if (!confirmed) return;

    try {
      const baseUrl = getBackendBaseUrl();
      const res = await fetch(`${baseUrl}/v1/admin/users/${u.id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const resJson = await res.json().catch(() => ({}));
        await mayaAlert.success(
          resJson.message || 'Student profile deleted successfully.',
          'Deleted'
        );
        if (selectedUserId === u.id) {
          closeUserDetail();
        }
        fetchUsers();
        fetchStats();
        fetchTestAccounts();
        fetchComplaints();
      } else {
        const errJson = await res.json().catch(() => ({}));
        await mayaAlert.error(errJson.message || 'Failed to delete user profile.', 'Error');
      }
    } catch (err: any) {
      await mayaAlert.error(err.message || 'Network error deleting user.', 'Error');
    }
  };

  const fetchUsers = async (page: number = currentPage) => {
    try {
      setIsLoading(true);
      const baseUrl = getBackendBaseUrl();
      const params = new URLSearchParams({
        search: searchQuery,
        tier: selectedTier,
        level: selectedLevel,
        status: selectedStatus,
        page: String(page),
        pageSize: String(pageSize),
      });

      const res = await fetch(`${baseUrl}/v1/admin/users?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users || []);
        if (data.pagination) {
          setServerTotal(data.pagination.total || 0);
          setServerTotalPages(data.pagination.totalPages || 1);
          if (data.pagination.page && data.pagination.page !== page) {
            setCurrentPage(data.pagination.page);
          }
        }
        // KPI banner comes from /admin/users/stats; the list only reports filteredCount
        if (data.stats && data.stats.totalUsers !== undefined) {
          setStats(data.stats);
          setStatsLoaded(true);
        }
      }
    } catch (err) {
      console.warn('[AdminUsers] Error loading users:', err);
    } finally {
      setIsLoading(false);
    }
  };

  // KPI banner (one aggregate query on the server)
  const fetchStats = async () => {
    try {
      const res = await fetch(`${getBackendBaseUrl()}/v1/admin/users/stats`);
      if (res.ok) {
        const data = await res.json();
        if (data.stats) {
          setStats((prev: any) => ({ ...prev, ...data.stats }));
          setStatsLoaded(true);
        }
      }
    } catch (err) {
      console.warn('[AdminUsers] Error loading stats:', err);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch(`${getBackendBaseUrl()}/v1/admin/users/stats`)
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data.stats) {
          setStats((prev: any) => ({ ...prev, ...data.stats }));
          setStatsLoaded(true);
        }
      })
      .catch((err) => console.warn('[AdminUsers] Error loading stats:', err));
    return () => {
      cancelled = true;
    };
  }, []);


  useEffect(() => {
    fetchUsers(1);
  }, [selectedTier, selectedLevel, selectedStatus]);

  // Fetch the requested page from the server when the page changes
  const isFirstPageRender = useRef(true);
  useEffect(() => {
    if (isFirstPageRender.current) {
      isFirstPageRender.current = false;
      return;
    }
    fetchUsers(currentPage);
  }, [currentPage, pageSize]);

  // Debounced search trigger
  useEffect(() => {
    const handler = setTimeout(() => {
      fetchUsers(1);
    }, 350);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Detail Modal Fetch
  const openUserDetail = async (userId: string) => {
    setSelectedUserId(userId);
    setDetailTab('overview');
    setIsLoadingDetail(true);
    try {
      const baseUrl = getBackendBaseUrl();
      const res = await fetch(`${baseUrl}/v1/admin/users/${userId}`);
      if (res.ok) {
        const json = await res.json();
        setUserDetail(json);
      } else {
        await mayaAlert.error('Could not load user personalized profile.', 'Error');
        setSelectedUserId(null);
      }
    } catch (err: any) {
      await mayaAlert.error(err.message || 'Network error fetching user profile.', 'Error');
      setSelectedUserId(null);
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const closeUserDetail = () => {
    setSelectedUserId(null);
    setUserDetail(null);
    setExpandedSessionId(null);
  };

  // Pagination calculation
  const totalPages = Math.max(1, serverTotalPages);
  const paginatedUsers = users;

  const getTierColor = (tier: string) => {
    switch (tier?.toLowerCase()) {
      case 'premium':
        return { bg: '#faf5ff', text: '#9333ea', border: '#e9d5ff' };
      case 'pro':
        return { bg: '#eff6ff', text: '#2563eb', border: '#bfdbfe' };
      case 'basic':
        return { bg: '#f0fdf4', text: '#16a34a', border: '#bbf7d0' };
      default:
        return { bg: '#f1f5f9', text: '#475569', border: '#cbd5e1' };
    }
  };

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'active':
        return { bg: '#f0fdf4', text: '#16a34a' };
      case 'past_due':
        return { bg: '#fffbeb', text: '#d97706' };
      case 'canceled':
      case 'cancelled':
        return { bg: '#fef2f2', text: '#dc2626' };
      default:
        return { bg: '#f8fafc', text: '#64748b' };
    }
  };

  const getInitials = (name?: string, phone?: string) => {
    if (name && name.trim().length > 0) {
      const parts = name.trim().split(' ');
      if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
      return name.slice(0, 2).toUpperCase();
    }
    if (phone && phone.length > 2) {
      return phone.slice(-2);
    }
    return 'ST';
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <View style={styles.mainLayout}>
        {/* Sidebar */}
        <AdminSidebar
          activeRoute="/admin/users"
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        {/* Content Area */}
        <View style={styles.contentArea}>
          <AdminTopBar
            title="User Management & Personalized Data"
            subtitle="View student profiles, personalized goals, speech diagnostics, and learning progress."
            badgeText={`${stats.totalUsers} registered`}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            rightElement={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Pressable
                  onPress={() => setIsTestAccountsModalOpen(true)}
                  style={({ pressed }) => [styles.testAccountBtn, pressed && { opacity: 0.8 }]}
                >
                  <Text style={{ fontSize: 13 }}>🧪</Text>
                  <Text style={styles.testAccountBtnText}>Test Accounts ({testAccountsPaging.meta.total})</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    fetchUsers();
                    fetchStats();
                    fetchTestAccounts();
                    fetchComplaints();
                  }}
                  style={({ pressed }) => [styles.refreshBtn, pressed && { opacity: 0.8 }]}
                >
                  <Feather name="refresh-cw" size={14} color="#0d9488" />
                  <Text style={styles.refreshBtnText}>Refresh</Text>
                </Pressable>
              </View>
            }
          />

          <ScrollView style={styles.scrollBody} contentContainerStyle={styles.scrollBodyContent}>
            {/* KPI Metric Cards */}
            <View style={styles.metricCardsGrid}>
              <View style={styles.metricCard}>
                <View style={styles.metricIconWrap}>
                  <Feather name="users" size={18} color="#0d9488" />
                </View>
                <View>
                  <Text style={styles.metricLabel}>Total Students</Text>
                  {statsLoaded ? (
                    <Text style={styles.metricValue}>{stats.totalUsers}</Text>
                  ) : (
                    <Skeleton width="55%" height={26} borderRadius={6} style={{ marginVertical: 4 }} />
                  )}
                  {statsLoaded ? (
                    <Text style={styles.metricSub}>{stats.activePaidCount} Paid Subscribers</Text>
                  ) : (
                    <Skeleton width="75%" height={12} borderRadius={4} style={{ marginTop: 4 }} />
                  )}
                </View>
              </View>

              <View style={styles.metricCard}>
                <View style={[styles.metricIconWrap, { backgroundColor: '#f0fdf4' }]}>
                  <Feather name="user-plus" size={18} color="#16a34a" />
                </View>
                <View>
                  <Text style={styles.metricLabel}>Registered Today</Text>
                  {statsLoaded ? (
                    <Text style={[styles.metricValue, { color: '#16a34a' }]}>
                      +{stats.todayRegisteredCount ?? 0}
                    </Text>
                  ) : (
                    <Skeleton width="55%" height={26} borderRadius={6} style={{ marginVertical: 4 }} />
                  )}
                  {statsLoaded ? (
                    <Text style={styles.metricSub}>New Student Signups</Text>
                  ) : (
                    <Skeleton width="75%" height={12} borderRadius={4} style={{ marginTop: 4 }} />
                  )}
                </View>
              </View>

              <View style={styles.metricCard}>
                <View style={[styles.metricIconWrap, { backgroundColor: '#faf5ff' }]}>
                  <Feather name="activity" size={18} color="#9333ea" />
                </View>
                <View>
                  <Text style={styles.metricLabel}>Today's Sessions</Text>
                  {statsLoaded ? (
                    <Text style={[styles.metricValue, { color: '#9333ea' }]}>
                      {stats.todaySessionsCount ?? 0}
                    </Text>
                  ) : (
                    <Skeleton width="55%" height={26} borderRadius={6} style={{ marginVertical: 4 }} />
                  )}
                  {statsLoaded ? (
                    <Text style={styles.metricSub}>Live Practice Calls Today</Text>
                  ) : (
                    <Skeleton width="75%" height={12} borderRadius={4} style={{ marginTop: 4 }} />
                  )}
                </View>
              </View>

              <View style={styles.metricCard}>
                <View style={[styles.metricIconWrap, { backgroundColor: '#eff6ff' }]}>
                  <Feather name="clock" size={18} color="#2563eb" />
                </View>
                <View>
                  <Text style={styles.metricLabel}>Total Practiced</Text>
                  {statsLoaded ? (
                    <Text style={[styles.metricValue, { color: '#2563eb' }]}>{stats.totalMinutesConsumed}m</Text>
                  ) : (
                    <Skeleton width="55%" height={26} borderRadius={6} style={{ marginVertical: 4 }} />
                  )}
                  {statsLoaded ? (
                    <Text style={styles.metricSub}>
                      {stats.activePaidCount} Paid · {stats.starterCount} Starter
                    </Text>
                  ) : (
                    <Skeleton width="75%" height={12} borderRadius={4} style={{ marginTop: 4 }} />
                  )}
                </View>
              </View>
            </View>

            {/* Visual Activity & Growth Trends Chart Card */}
            <View style={styles.trendChartsCard}>
              <View style={[styles.trendHeaderRow, isPhone && styles.trendHeaderRowPhone]}>
                <View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Feather name="trending-up" size={18} color="#0d9488" />
                    <Text style={styles.trendCardTitle}>Daily Registrations & Practice Sessions</Text>
                  </View>
                  <Text style={styles.trendCardSub}>
                    7-day comparative activity and student engagement breakdown
                  </Text>
                </View>

                <View style={styles.trendSummaryPills}>
                  <View style={styles.trendPillGreen}>
                    <View style={styles.trendPillDotGreen} />
                    <Text style={styles.trendPillTextGreen}>
                      +{stats.todayRegisteredCount ?? 0} Registered Today
                    </Text>
                  </View>
                  <View style={styles.trendPillPurple}>
                    <View style={styles.trendPillDotPurple} />
                    <Text style={styles.trendPillTextPurple}>
                      {stats.todaySessionsCount ?? 0} Sessions Today
                    </Text>
                  </View>
                </View>
              </View>

              <View style={[styles.trendChartsColumns, isPhone && styles.trendChartsColumnsPhone]}>
                {/* 1. Registrations Bar Chart */}
                <View style={styles.trendSubChart}>
                  <View style={styles.trendSubChartHeader}>
                    <Feather name="user-plus" size={14} color="#16a34a" />
                    <Text style={styles.trendSubChartTitle}>New Student Signups (7 Days)</Text>
                  </View>
                  <View style={styles.barChartContainer}>
                    {(stats.registrationTrend?.length ? stats.registrationTrend : [
                      { label: '6d ago', count: 0 },
                      { label: '5d ago', count: 0 },
                      { label: '4d ago', count: 0 },
                      { label: '3d ago', count: 0 },
                      { label: '2d ago', count: 0 },
                      { label: 'Yesterday', count: 0 },
                      { label: 'Today', count: stats.todayRegisteredCount ?? 0 },
                    ]).map((item, idx) => {
                      const trendCounts = (stats.registrationTrend?.map((t) => t.count) || [item.count]);
                      const maxVal = Math.max(1, ...trendCounts);
                      const barHeight = Math.max(8, Math.round((item.count / maxVal) * 75));
                      const isToday = idx === (stats.registrationTrend?.length ? stats.registrationTrend.length - 1 : 6);

                      return (
                        <View key={idx} style={styles.barCol}>
                          <Text style={[styles.barValText, isToday && styles.barValTextHighlightGreen]}>
                            {item.count}
                          </Text>
                          <View style={styles.barTrack}>
                            <View
                              style={[
                                styles.barFillGreen,
                                { height: barHeight },
                                isToday && styles.barFillTodayGreen,
                              ]}
                            />
                          </View>
                          <Text style={[styles.barLabelText, isToday && styles.barLabelTextToday]}>
                            {item.label}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>

                {/* 2. Practice Sessions Bar Chart */}
                <View style={styles.trendSubChart}>
                  <View style={styles.trendSubChartHeader}>
                    <Feather name="phone-call" size={14} color="#9333ea" />
                    <Text style={styles.trendSubChartTitle}>Completed Practice Sessions (7 Days)</Text>
                  </View>
                  <View style={styles.barChartContainer}>
                    {(stats.sessionTrend?.length ? stats.sessionTrend : [
                      { label: '6d ago', count: 0 },
                      { label: '5d ago', count: 0 },
                      { label: '4d ago', count: 0 },
                      { label: '3d ago', count: 0 },
                      { label: '2d ago', count: 0 },
                      { label: 'Yesterday', count: 0 },
                      { label: 'Today', count: stats.todaySessionsCount ?? 0 },
                    ]).map((item, idx) => {
                      const trendCounts = (stats.sessionTrend?.map((t) => t.count) || [item.count]);
                      const maxVal = Math.max(1, ...trendCounts);
                      const barHeight = Math.max(8, Math.round((item.count / maxVal) * 75));
                      const isToday = idx === (stats.sessionTrend?.length ? stats.sessionTrend.length - 1 : 6);

                      return (
                        <View key={idx} style={styles.barCol}>
                          <Text style={[styles.barValText, isToday && styles.barValTextHighlightPurple]}>
                            {item.count}
                          </Text>
                          <View style={styles.barTrack}>
                            <View
                              style={[
                                styles.barFillPurple,
                                { height: barHeight },
                                isToday && styles.barFillTodayPurple,
                              ]}
                            />
                          </View>
                          <Text style={[styles.barLabelText, isToday && styles.barLabelTextToday]}>
                            {item.label}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              </View>
            </View>

            {/* Search & Filter Bar */}
            <View style={styles.filterBar}>
              <View style={styles.searchAndActionRow}>
                <View style={styles.searchBox}>
                  <Feather name="search" size={16} color="#94a3b8" />
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Search student by name, phone, or goal..."
                    placeholderTextColor="#94a3b8"
                    value={searchQuery}
                    onChangeText={(text) => {
                      setSearchQuery(text);
                      setCurrentPage(1);
                    }}
                  />
                  {searchQuery.length > 0 && (
                    <Pressable onPress={() => setSearchQuery('')} hitSlop={6}>
                      <Feather name="x" size={16} color="#94a3b8" />
                    </Pressable>
                  )}
                </View>

                {/* Filters Toggle Button */}
                <Pressable
                  onPress={() => setIsFilterMenuOpen((prev) => !prev)}
                  style={({ pressed }) => [
                    styles.filtersToggleBtn,
                    isFilterMenuOpen && styles.filtersToggleBtnOpen,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Feather
                    name="filter"
                    size={15}
                    color={isFilterMenuOpen || activeFiltersCount > 0 ? '#0d9488' : '#475569'}
                  />
                  <Text
                    style={[
                      styles.filtersToggleBtnText,
                      (isFilterMenuOpen || activeFiltersCount > 0) && styles.filtersToggleBtnTextActive,
                    ]}
                  >
                    Filters
                  </Text>
                  {activeFiltersCount > 0 && (
                    <View style={styles.filtersBadge}>
                      <Text style={styles.filtersBadgeText}>{activeFiltersCount}</Text>
                    </View>
                  )}
                  <Feather
                    name={isFilterMenuOpen ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={isFilterMenuOpen || activeFiltersCount > 0 ? '#0d9488' : '#64748b'}
                  />
                </Pressable>
              </View>

              {/* Collapsible Filters Menu Container */}
              {isFilterMenuOpen && (
                <View style={styles.filterMenuDropdown}>
                  {/* Tier Filter */}
                  <View style={styles.filterPillGroup}>
                    <Text style={styles.filterLabel}>Tier:</Text>
                    {(['ALL', 'starter', 'basic', 'pro', 'premium'] as const).map((tier) => (
                      <Pressable
                        key={tier}
                        onPress={() => {
                          setSelectedTier(tier);
                          setCurrentPage(1);
                        }}
                        style={[styles.filterPill, selectedTier === tier && styles.filterPillActive]}
                      >
                        <Text
                          style={[styles.filterPillText, selectedTier === tier && styles.filterPillTextActive]}
                        >
                          {tier === 'ALL' ? 'All Tiers' : tier.toUpperCase()}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  {/* Status Filter */}
                  <View style={styles.filterPillGroup}>
                    <Text style={styles.filterLabel}>Status:</Text>
                    {(['ALL', 'active', 'past_due', 'canceled'] as const).map((st) => (
                      <Pressable
                        key={st}
                        onPress={() => {
                          setSelectedStatus(st);
                          setCurrentPage(1);
                        }}
                        style={[styles.filterPill, selectedStatus === st && styles.filterPillActive]}
                      >
                        <Text
                          style={[styles.filterPillText, selectedStatus === st && styles.filterPillTextActive]}
                        >
                          {st === 'ALL' ? 'All' : st === 'past_due' ? 'Past Due' : st.toUpperCase()}
                        </Text>
                      </Pressable>
                    ))}
                  </View>

                  {/* Reset Filters Link */}
                  {activeFiltersCount > 0 && (
                    <View style={styles.resetFiltersRow}>
                      <Pressable
                        onPress={() => {
                          setSelectedTier('ALL');
                          setSelectedStatus('ALL');
                          setCurrentPage(1);
                        }}
                      >
                        <Text style={styles.resetFiltersText}>Reset filters</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              )}
            </View>

            {/* Users Table / Grid Card */}
            <View style={styles.tableCard}>
              <View style={styles.tableCardHeader}>
                <Text style={styles.tableTitle}>Student Directory & Usage Ledger</Text>
                <Text style={styles.tableSubtitle}>
                  Showing {paginatedUsers.length} of {serverTotal} students
                </Text>
              </View>

              {isLoading ? (
                <AdminTableSkeleton rows={6} />
              ) : paginatedUsers.length === 0 ? (
                <View style={styles.emptyState}>
                  <Feather name="user-x" size={36} color="#94a3b8" />
                  <Text style={styles.emptyTitle}>No students found</Text>
                  <Text style={styles.emptySubtitle}>
                    Try tweaking your search term or clearing filters.
                  </Text>
                </View>
              ) : (
                <View style={styles.table}>
                  {/* Table Header */}
                  <View style={styles.tableHeaderRow}>
                    <Text style={[styles.tableColHeader, { flex: 1.8 }]}>STUDENT</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.1 }]}>LEVEL & GOAL</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.0 }]}>PLAN & TIER</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.0 }]}>PRACTICE BAL.</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.4 }]}>ONBOARDING & CALL</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.1 }]}>SESSIONS / MINS</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.0, textAlign: 'right' }]}>ACTIONS</Text>
                  </View>

                  {/* Table Rows */}
                  {paginatedUsers.map((u) => {
                    const tierStyle = getTierColor(u.planTier);
                    const statusStyle = getStatusColor(u.planStatus);
                    return (
                      <View key={u.id} style={styles.tableRow}>
                        {/* Student Name & Phone */}
                        <View style={[styles.tableCol, { flex: 2, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
                          <View style={styles.userAvatar}>
                            {u.avatarUrl ? (
                              <Image
                                source={{ uri: u.avatarUrl }}
                                style={styles.userAvatarImage}
                                resizeMode="cover"
                              />
                            ) : (
                              <Text style={styles.avatarText}>{getInitials(u.displayName, u.phoneNumber)}</Text>
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={styles.userName} numberOfLines={1}>
                                {u.displayName || 'Anonymous Student'}
                              </Text>
                              {isTestAccount(u.phoneNumber) && (
                                <View style={styles.testBadgePill}>
                                  <Text style={styles.testBadgeText}>🧪 TEST</Text>
                                </View>
                              )}
                            </View>
                            <Text style={styles.userPhone} numberOfLines={1}>
                              {u.phoneNumber || 'No phone'}
                              {u.email ? ` • ${u.email}` : ''}
                            </Text>
                          </View>
                        </View>

                        {/* Level & Goal */}
                        <View style={[styles.tableCol, { flex: 1.2 }]}>
                          <Text style={styles.levelBadgeText}>{u.level || 'Intermediate'}</Text>
                          <Text style={styles.goalSubText} numberOfLines={1}>
                            {u.goal || 'General Fluency'}
                          </Text>
                        </View>

                        {/* Plan & Tier */}
                        <View style={[styles.tableCol, { flex: 1.1 }]}>
                          <View
                            style={[
                              styles.planBadge,
                              { backgroundColor: tierStyle.bg, borderColor: tierStyle.border },
                            ]}
                          >
                            <Text style={[styles.planBadgeText, { color: tierStyle.text }]}>
                              {u.planTier?.toUpperCase()}
                            </Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 4 }}>
                            <View
                              style={[styles.statusDot, { backgroundColor: statusStyle.text }]}
                            />
                            <Text style={[styles.statusSubText, { color: statusStyle.text }]}>
                              {u.planStatus?.toUpperCase()}
                            </Text>
                          </View>
                        </View>

                        {/* Practice Balance */}
                        <View style={[styles.tableCol, { flex: 1 }]}>
                          <Text style={styles.balanceMinutes}>{u.minutesBalance} min</Text>
                          <Text style={styles.allowanceSubText}>
                            Alloc: {u.monthlyMinutesAllowance}m | Add-on: {u.addOnMinutesBalance}m
                          </Text>
                        </View>

                        {/* Onboarding & Call Status */}
                        <View style={[styles.tableCol, { flex: 1.4 }]}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                            <View
                              style={[
                                styles.statusDot,
                                {
                                  backgroundColor:
                                    u.onboardingCallStatus === 'completed'
                                      ? '#10b981'
                                      : u.onboardingCallStatus === 'cut_short'
                                        ? '#f59e0b'
                                        : u.onboardingCallStatus === 'skipped'
                                          ? '#64748b'
                                          : u.onboardingCallStatus === 'attempted'
                                            ? '#3b82f6'
                                            : u.onboardingCompletedAt
                                              ? '#10b981'
                                              : '#94a3b8',
                                },
                              ]}
                            />
                            <Text
                              style={[
                                styles.onboardingStatusBadgeText,
                                {
                                  color:
                                    u.onboardingCallStatus === 'completed'
                                      ? '#0f766e'
                                      : u.onboardingCallStatus === 'cut_short'
                                        ? '#b45309'
                                        : u.onboardingCallStatus === 'skipped'
                                          ? '#475569'
                                          : u.onboardingCallStatus === 'attempted'
                                            ? '#1d4ed8'
                                            : u.onboardingCompletedAt
                                              ? '#0f766e'
                                              : '#64748b',
                                },
                              ]}
                              numberOfLines={1}
                            >
                              {u.onboardingCallStatus === 'completed'
                                ? `Call Done (${Math.round((u.onboardingCallDuration || 0) / 60) || 1}m)`
                                : u.onboardingCallStatus === 'cut_short'
                                  ? `Call Cut (${u.onboardingCallDuration || 0}s)`
                                  : u.onboardingCallStatus === 'skipped'
                                    ? 'Call Skipped'
                                    : u.onboardingCallStatus === 'attempted'
                                      ? 'Call Attempted'
                                      : u.onboardingCompletedAt
                                        ? 'Completed'
                                        : 'In Progress'}
                            </Text>
                          </View>
                          <Text style={styles.onboardingStepSubText} numberOfLines={1}>
                            {u.onboardingCompletedAt ? 'Onboarding Done' : `Step: ${formatStepBadge(u.lastActiveStep)}`}
                          </Text>
                        </View>

                        {/* Sessions & Minutes */}
                        <View style={[styles.tableCol, { flex: 1.2 }]}>
                          <Text style={styles.sessionsCountText}>
                            {u.stats.totalSessions} sessions
                          </Text>
                          <Text style={styles.practicedMinutesText}>
                            {u.stats.totalPracticedMinutes} min practiced
                          </Text>
                        </View>

                        {/* Action Buttons */}
                        <View
                          style={[
                            styles.tableCol,
                            { flex: 1.2, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 },
                          ]}
                        >
                          <Pressable
                            onPress={() => openUserDetail(u.id)}
                            style={({ pressed }) => [styles.actionBtn, styles.viewBtn, pressed && { opacity: 0.8 }]}
                          >
                            <Feather name="eye" size={13} color="#0d9488" />
                            <Text style={styles.viewBtnText}>View</Text>
                          </Pressable>

                          <Pressable
                            onPress={() => handleDeleteUser(u)}
                            style={({ pressed }) => [
                              styles.actionBtn,
                              styles.deleteUserRowBtn,
                              pressed && { opacity: 0.8 },
                            ]}
                          >
                            <Feather name="trash-2" size={13} color="#ef4444" />
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Pagination Controls (server-side) */}
              <AdminPagination
                page={currentPage}
                pageSize={pageSize}
                total={serverTotal}
                totalPages={totalPages}
                label="students"
                disabled={isLoading}
                onPageChange={setCurrentPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setCurrentPage(1);
                }}
              />
            </View>

            {/* Student Complaints & Feedback Table Card */}
            <View style={[styles.tableCard, { marginTop: 22 }]}>
              <View style={[styles.tableCardHeader, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
                <View>
                  <Text style={styles.tableTitle}>Student Complaints & Feedback</Text>
                  <Text style={styles.tableSubtitle}>
                    {complaintsStats.total} total submissions ({complaintsStats.open} open, {complaintsStats.resolved} resolved)
                  </Text>
                </View>
                <Pressable
                  onPress={() => fetchComplaints()}
                  style={({ pressed }) => [styles.refreshBtn, pressed && { opacity: 0.8 }]}
                >
                  <Feather name="refresh-cw" size={13} color="#0d9488" />
                  <Text style={styles.refreshBtnText}>Refresh</Text>
                </Pressable>
              </View>

              {isLoadingComplaints ? (
                <AdminTableSkeleton rows={3} />
              ) : complaints.length === 0 ? (
                <View style={styles.emptyState}>
                  <Feather name="message-square" size={32} color="#94a3b8" />
                  <Text style={styles.emptyTitle}>No complaints submitted yet</Text>
                  <Text style={styles.emptySubtitle}>
                    Complaints and feedback submitted by students from the Account screen will appear here.
                  </Text>
                </View>
              ) : (
                <View style={styles.table}>
                  <View style={styles.tableHeaderRow}>
                    <Text style={[styles.tableColHeader, { flex: 1.8 }]}>STUDENT</Text>
                    <Text style={[styles.tableColHeader, { flex: 0.9 }]}>PLAN</Text>
                    <Text style={[styles.tableColHeader, { flex: 2.8 }]}>COMPLAINT / FEEDBACK MESSAGE</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.1 }]}>SUBMITTED</Text>
                    <Text style={[styles.tableColHeader, { flex: 0.9 }]}>STATUS</Text>
                    <Text style={[styles.tableColHeader, { flex: 1.2, textAlign: 'right' }]}>ACTIONS</Text>
                  </View>

                  {complaints.map((c) => {
                    const tierStyle = getTierColor(c.planTier);
                    const isResolved = c.status === 'resolved';
                    return (
                      <View key={c.id} style={styles.tableRow}>
                        {/* Student */}
                        <View style={[styles.tableCol, { flex: 1.8, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
                          <View style={styles.userAvatar}>
                            {c.avatarUrl ? (
                              <Image
                                source={{ uri: c.avatarUrl }}
                                style={styles.userAvatarImage}
                                resizeMode="cover"
                              />
                            ) : (
                              <Text style={styles.avatarText}>{getInitials(c.displayName, c.phoneNumber)}</Text>
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.userName} numberOfLines={1}>
                              {c.displayName || 'Anonymous Student'}
                            </Text>
                            <Text style={styles.userPhone} numberOfLines={1}>
                              {c.phoneNumber || 'No phone'}
                              {c.email ? ` • ${c.email}` : ''}
                            </Text>
                          </View>
                        </View>

                        {/* Plan */}
                        <View style={[styles.tableCol, { flex: 0.9 }]}>
                          <View
                            style={[
                              styles.planBadge,
                              { backgroundColor: tierStyle.bg, borderColor: tierStyle.border },
                            ]}
                          >
                            <Text style={[styles.planBadgeText, { color: tierStyle.text }]}>
                              {(c.planTier || 'starter').toUpperCase()}
                            </Text>
                          </View>
                        </View>

                        {/* Complaint Message */}
                        <View style={[styles.tableCol, { flex: 2.8, paddingRight: 12 }]}>
                          <Text style={[styles.userName, { fontWeight: '400', lineHeight: 19 }]}>
                            {c.message}
                          </Text>
                        </View>

                        {/* Submitted Date */}
                        <View style={[styles.tableCol, { flex: 1.1 }]}>
                          <Text style={styles.practicedMinutesText}>
                            {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '-'}
                          </Text>
                          <Text style={styles.allowanceSubText}>
                            {c.createdAt ? new Date(c.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                          </Text>
                        </View>

                        {/* Status */}
                        <View style={[styles.tableCol, { flex: 0.9 }]}>
                          <View
                            style={[
                              styles.planBadge,
                              {
                                backgroundColor: isResolved ? '#f0fdf4' : '#fef2f2',
                                borderColor: isResolved ? '#bbf7d0' : '#fecaca',
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.planBadgeText,
                                { color: isResolved ? '#16a34a' : '#dc2626' },
                              ]}
                            >
                              {isResolved ? 'RESOLVED' : 'OPEN'}
                            </Text>
                          </View>
                        </View>

                        {/* Actions */}
                        <View
                          style={[
                            styles.tableCol,
                            { flex: 1.2, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 },
                          ]}
                        >
                          <Pressable
                            onPress={() => handleToggleComplaintStatus(c)}
                            style={({ pressed }) => [
                              styles.actionBtn,
                              isResolved ? styles.editBtn : styles.viewBtn,
                              pressed && { opacity: 0.8 },
                            ]}
                          >
                            <Feather
                              name={isResolved ? 'rotate-ccw' : 'check'}
                              size={13}
                              color={isResolved ? '#475569' : '#0d9488'}
                            />
                            <Text style={isResolved ? styles.editBtnText : styles.viewBtnText}>
                              {isResolved ? 'Reopen' : 'Resolve'}
                            </Text>
                          </Pressable>

                          <Pressable
                            onPress={() => handleDeleteComplaint(c)}
                            style={({ pressed }) => [
                              styles.actionBtn,
                              styles.deleteUserRowBtn,
                              pressed && { opacity: 0.8 },
                            ]}
                          >
                            <Feather name="trash-2" size={13} color="#ef4444" />
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
              <AdminPagination
                page={complaintsPaging.page}
                pageSize={complaintsPaging.pageSize}
                total={complaintsPaging.meta.total}
                totalPages={complaintsPaging.meta.totalPages}
                label="complaints"
                disabled={isLoadingComplaints}
                onPageChange={complaintsPaging.setPage}
                onPageSizeChange={complaintsPaging.setPageSize}
              />
            </View>
          </ScrollView>
        </View>
      </View>

      {/* 1. USER PERSONALIZED DETAIL MODAL */}
      <Modal
        visible={Boolean(selectedUserId)}
        animationType="fade"
        transparent
        onRequestClose={closeUserDetail}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.detailModalContainer}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={styles.modalAvatar}>
                  {userDetail?.profile?.avatar_url || userDetail?.profile?.avatarUrl ? (
                    <Image
                      source={{ uri: userDetail.profile.avatar_url || userDetail.profile.avatarUrl }}
                      style={styles.modalAvatarImage}
                      resizeMode="cover"
                    />
                  ) : (
                    <Text style={styles.modalAvatarText}>
                      {getInitials(userDetail?.profile?.display_name, userDetail?.profile?.phone_number)}
                    </Text>
                  )}
                </View>
                <View>
                  <Text style={styles.modalTitle}>
                    {userDetail?.profile?.display_name || 'Student Profile'}
                  </Text>
                  <Text style={styles.modalSubtitle}>
                    {userDetail?.profile?.phone_number || ''}
                    {userDetail?.profile?.email ? ` • ${userDetail.profile.email}` : ''} • Joined{' '}
                    {userDetail?.profile?.created_at
                      ? new Date(userDetail.profile.created_at).toLocaleDateString()
                      : ''}
                  </Text>
                </View>
              </View>

              <Pressable onPress={closeUserDetail} style={styles.modalCloseBtn}>
                <Feather name="x" size={20} color="#64748b" />
              </Pressable>
            </View>

            {isLoadingDetail || !userDetail ? (
              <View style={styles.modalLoading}>
                <ActivityIndicator size="large" color="#0d9488" />
                <Text style={styles.modalLoadingText}>Loading personalized learning metrics...</Text>
              </View>
            ) : (
              <View style={styles.modalBody}>
                {/* Modal Tab Switcher */}
                <View style={styles.detailTabBar}>
                  {[
                    { id: 'overview', label: 'Overview & Goals', icon: 'user' },
                    {
                      id: 'onboarding',
                      label: `Onboarding (${(userDetail.onboardingEvents?.length || userDetail.onboardingFlow?.length || 0)})`,
                      icon: 'navigation',
                    },
                    { id: 'sessions', label: `Sessions (${userDetail.sessions.length})`, icon: 'phone-call' },
                    { id: 'corrections', label: `Corrections (${userDetail.corrections.length})`, icon: 'message-circle' },
                    { id: 'roadmap', label: `Curriculum (${userDetail.roadmapProgress.length})`, icon: 'map' },
                    { id: 'orders', label: `Billing & Orders (${userDetail.orders.length})`, icon: 'credit-card' },
                  ].map((tab) => {
                    const isActive = detailTab === tab.id;
                    return (
                      <Pressable
                        key={tab.id}
                        onPress={() => setDetailTab(tab.id as any)}
                        style={[styles.detailTabItem, isActive && styles.detailTabItemActive]}
                      >
                        <Feather
                          name={tab.icon as any}
                          size={14}
                          color={isActive ? '#0d9488' : '#64748b'}
                        />
                        <Text style={[styles.detailTabText, isActive && styles.detailTabTextActive]}>
                          {tab.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Tab 1: Overview & Goals */}
                {detailTab === 'overview' && (
                  <ScrollView style={styles.modalTabScroll} contentContainerStyle={{ padding: 20 }}>
                    {/* Top KPI Cards in Modal */}
                    <View style={styles.modalKpiGrid}>
                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>Practice Balance</Text>
                        <Text style={[styles.modalKpiValue, { color: '#0d9488' }]}>
                          {userDetail.profile.minutes_balance ?? 0}m
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          Monthly: {userDetail.profile.monthly_minutes_allowance ?? 10}m
                        </Text>
                      </View>

                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>Total Practice Time</Text>
                        <Text style={[styles.modalKpiValue, { color: '#2563eb' }]}>
                          {userDetail.stats.totalPracticeMinutes}m
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          Across {userDetail.stats.totalSessions} sessions
                        </Text>
                      </View>

                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>AI Usage Cost</Text>
                        <Text style={[styles.modalKpiValue, { color: '#7c3aed' }]}>
                          LKR {userDetail.stats.totalCostLkr.toFixed(2)}
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          Tokens: {userDetail.stats.totalTokens.toLocaleString()}
                        </Text>
                      </View>

                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>Subscription</Text>
                        <Text style={[styles.modalKpiValue, { color: '#d97706' }]}>
                          {(userDetail.subscription?.plan_tier || userDetail.profile.plan_tier || 'STARTER').toUpperCase()}
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          Status: {(userDetail.subscription?.status || userDetail.profile.plan_status || 'ACTIVE').toUpperCase()}
                        </Text>
                      </View>
                    </View>

                    {/* Active Subscription & Recurring Billing Card */}
                    <View style={styles.sectionCard}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                        <Text style={styles.sectionTitle}>Active Subscription Details</Text>
                        <View
                          style={[
                            styles.planBadge,
                            {
                              backgroundColor: (userDetail.subscription?.status === 'ACTIVE' || userDetail.profile.plan_status === 'active') ? '#f0fdf4' : '#fffbeb',
                              borderColor: (userDetail.subscription?.status === 'ACTIVE' || userDetail.profile.plan_status === 'active') ? '#bbf7d0' : '#fde68a',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.planBadgeText,
                              {
                                color: (userDetail.subscription?.status === 'ACTIVE' || userDetail.profile.plan_status === 'active') ? '#16a34a' : '#d97706',
                              },
                            ]}
                          >
                            {(userDetail.subscription?.status || userDetail.profile.plan_status || 'FREE').toUpperCase()}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.attributesGrid}>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Current Plan Tier</Text>
                          <Text style={styles.attrValue}>
                            {(userDetail.subscription?.plan_tier || userDetail.profile.plan_tier || 'STARTER').toUpperCase()}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Billing Cycle</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.subscription?.billing_cycle || userDetail.profile.billing_cycle || 'Monthly'}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Amount (LKR)</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.subscription?.amount_lkr ? `LKR ${Number(userDetail.subscription.amount_lkr).toFixed(2)}` : 'LKR 0.00 (Free)'}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Next Renewal / Reset Date</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.subscription?.next_billing_date
                              ? new Date(userDetail.subscription.next_billing_date).toLocaleDateString()
                              : userDetail.profile.minutes_reset_at
                                ? new Date(userDetail.profile.minutes_reset_at).toLocaleDateString()
                                : 'None'}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Pre-approved Payment Method</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.subscription
                              ? [
                                  userDetail.subscription.card_holder_name,
                                  paymentMethodLabel(userDetail.subscription.payment_method, userDetail.subscription.card_masked),
                                ].filter(Boolean).join(' · ')
                              : 'None'}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Installments Paid</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.subscription?.installments_paid ?? 0} cycles
                          </Text>
                        </View>
                      </View>
                    </View>

                    {/* Onboarding & First Call Journey Card */}
                    <View style={styles.sectionCard}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                        <Text style={styles.sectionTitle}>Onboarding & Initial Call Journey</Text>
                        <View
                          style={[
                            styles.planBadge,
                            {
                              backgroundColor: userDetail.profile.onboarding_completed_at ? '#f0fdf4' : '#fffbeb',
                              borderColor: userDetail.profile.onboarding_completed_at ? '#bbf7d0' : '#fde68a',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.planBadgeText,
                              {
                                color: userDetail.profile.onboarding_completed_at ? '#16a34a' : '#d97706',
                              },
                            ]}
                          >
                            {userDetail.profile.onboarding_completed_at ? 'ONBOARDING COMPLETED' : 'IN PROGRESS'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.attributesGrid}>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Last Active Screen</Text>
                          <Text style={styles.attrValue}>
                            {formatStepBadge(userDetail.profile.last_active_step)} ({userDetail.profile.last_active_step || '/'})
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Completion Date</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.profile.onboarding_completed_at
                              ? new Date(userDetail.profile.onboarding_completed_at).toLocaleString()
                              : 'Not completed yet'}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Intro Call Status</Text>
                          <Text
                            style={[
                              styles.attrValue,
                              {
                                color: userDetail.onboardingCallStatus === 'completed'
                                  ? '#0f766e'
                                  : userDetail.onboardingCallStatus === 'cut_short'
                                    ? '#b45309'
                                    : userDetail.onboardingCallStatus === 'skipped'
                                      ? '#64748b'
                                      : '#1d4ed8',
                              },
                            ]}
                          >
                            {userDetail.onboardingCallStatusLabel || 'Not attempted'}
                          </Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Intro Call Talk Time</Text>
                          <Text style={styles.attrValue}>
                            {userDetail.onboardingCallDuration
                              ? `${Math.floor(userDetail.onboardingCallDuration / 60)}m ${userDetail.onboardingCallDuration % 60}s (${userDetail.onboardingCallDuration} seconds)`
                              : '0 seconds'}
                          </Text>
                        </View>
                        {userDetail.onboardingCallTracking && (
                          <>
                            {Boolean(userDetail.onboardingCallTracking.disconnectReason) && (
                              <View style={styles.attributeItem}>
                                <Text style={styles.attrLabel}>Call End Trigger</Text>
                                <Text
                                  style={[
                                    styles.attrValue,
                                    { color: getEndReasonColor(userDetail.onboardingCallTracking.disconnectReason) },
                                  ]}
                                >
                                  {formatEndReasonLabel(userDetail.onboardingCallTracking.disconnectReason)}
                                </Text>
                              </View>
                            )}
                            {(Boolean(userDetail.onboardingCallTracking.micPermission) ||
                              typeof userDetail.onboardingCallTracking.micMuted === 'boolean' ||
                              typeof userDetail.onboardingCallTracking.hasUserSpoken === 'boolean') && (
                                <View style={styles.attributeItem}>
                                  <Text style={styles.attrLabel}>Microphone State</Text>
                                  <Text
                                    style={[
                                      styles.attrValue,
                                      { color: getMicStatusColor(userDetail.onboardingCallTracking) },
                                    ]}
                                  >
                                    {formatMicStatusLabel(userDetail.onboardingCallTracking)}
                                  </Text>
                                </View>
                              )}
                            {Boolean(userDetail.onboardingCallTracking.guideStatus) && (
                              <View style={styles.attributeItem}>
                                <Text style={styles.attrLabel}>Intro Guide Progress</Text>
                                <Text
                                  style={[
                                    styles.attrValue,
                                    { color: getGuideStatusColor(userDetail.onboardingCallTracking.guideStatus) },
                                  ]}
                                >
                                  {formatGuideStatusLabel(userDetail.onboardingCallTracking.guideStatus)}
                                </Text>
                              </View>
                            )}
                          </>
                        )}
                      </View>
                    </View>

                    {/* Personalized Learning Profile Details */}
                    <View style={styles.sectionCard}>
                      <Text style={styles.sectionTitle}>Personalized Learning Attributes</Text>
                      <View style={styles.attributesGrid}>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Full Name</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.display_name || 'Anonymous Student'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Mobile Number</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.phone_number || 'Not provided'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Email Address</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.email || 'Not provided'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Current English Level</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.level || 'Intermediate'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Primary Goal</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.goal || 'General Fluency'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Main Challenge</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.challenge || 'Hesitation & Confidence'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Native Language</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.native_language || 'Sinhala'}</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Daily Practice Target</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.daily_goal_minutes || 10} minutes/day</Text>
                        </View>
                        <View style={styles.attributeItem}>
                          <Text style={styles.attrLabel}>Employment / Profession</Text>
                          <Text style={styles.attrValue}>{userDetail.profile.employment_status || 'Not specified'}</Text>
                        </View>
                      </View>
                    </View>

                  </ScrollView>
                )}

                {/* Tab: Onboarding Journey & Funnel Telemetry */}
                {detailTab === 'onboarding' && (
                  <ScrollView style={styles.modalTabScroll} contentContainerStyle={{ padding: 20 }}>
                    {/* Top Funnel KPI Grid */}
                    <View style={styles.modalKpiGrid}>
                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>Funnel Progress</Text>
                        <Text
                          style={[
                            styles.modalKpiValue,
                            { color: userDetail.profile.onboarding_completed_at ? '#16a34a' : '#d97706' },
                          ]}
                        >
                          {userDetail.profile.onboarding_completed_at ? 'Completed' : 'In Progress'}
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          {userDetail.profile.last_active_step || '/'}
                        </Text>
                      </View>

                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>Intro Call Status</Text>
                        <Text
                          style={[
                            styles.modalKpiValue,
                            {
                              color:
                                userDetail.onboardingCallStatus === 'completed'
                                  ? '#0f766e'
                                  : userDetail.onboardingCallStatus === 'cut_short'
                                    ? '#b45309'
                                    : '#1d4ed8',
                            },
                          ]}
                        >
                          {userDetail.onboardingCallStatusLabel || 'Not attempted'}
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          {userDetail.onboardingCallDuration ? `${userDetail.onboardingCallDuration}s total duration` : 'No call duration recorded'}
                        </Text>
                      </View>

                      <View style={styles.modalKpiCard}>
                        <Text style={styles.modalKpiLabel}>Plan Decision</Text>
                        <Text
                          style={[
                            styles.modalKpiValue,
                            { color: userDetail.profile.plan_tier === 'pro' || userDetail.profile.plan_tier === 'premium' ? '#2563eb' : '#475569' },
                          ]}
                        >
                          {userDetail.profile.plan_tier ? `${userDetail.profile.plan_tier.toUpperCase()} PLAN` : 'STARTER PLAN'}
                        </Text>
                        <Text style={styles.modalKpiSub}>
                          {userDetail.subscription?.plan_tier ? `Subscribed (${userDetail.subscription.plan_tier})` : 'Using Starter Plan'}
                        </Text>
                      </View>
                    </View>

                    {/* Step-by-Step Funnel Timeline */}
                    <View style={[styles.sectionCard, { marginTop: 8 }]}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                        <Feather name="navigation" size={16} color="#0d9488" />
                        <Text style={styles.sectionTitle}>Step-by-Step Click & Milestone Log</Text>
                      </View>

                      {(!userDetail.onboardingEvents || userDetail.onboardingEvents.length === 0) &&
                        (!userDetail.onboardingFlow || userDetail.onboardingFlow.length === 0) ? (
                        <View style={styles.timelineContainer}>
                          {/* Fallback to profile baseline milestones if no events logged yet */}
                          {[
                            {
                              name: 'Select Goal',
                              step: '/onboarding/goal',
                              detail: userDetail.profile.goal || 'Not selected',
                              icon: 'target',
                              color: '#2563eb',
                              bg: '#dbeafe',
                            },
                            {
                              name: 'Select Challenge',
                              step: '/onboarding/challenge',
                              detail: userDetail.profile.challenge || 'Not selected',
                              icon: 'zap',
                              color: '#ea580c',
                              bg: '#ffedd5',
                            },
                            {
                              name: 'Select Level',
                              step: '/onboarding/level',
                              detail: userDetail.profile.level || 'Intermediate',
                              icon: 'bar-chart-2',
                              color: '#059669',
                              bg: '#d1fae5',
                            },
                            {
                              name: 'Intro Voice Call',
                              step: '/onboarding/call',
                              detail: userDetail.onboardingCallStatusLabel || 'Not attempted',
                              icon: 'phone-call',
                              color: '#0d9488',
                              bg: '#ccfbf1',
                            },
                            {
                              name: 'Plan Selection',
                              step: '/onboarding/personalized-plan',
                              detail: userDetail.profile.plan_tier ? `${userDetail.profile.plan_tier} Plan` : 'Starter Plan',
                              icon: 'layers',
                              color: '#3b82f6',
                              bg: '#eff6ff',
                            },
                          ].map((item, idx, arr) => (
                            <View key={idx} style={styles.timelineItem}>
                              <View style={styles.timelineIconCol}>
                                <View style={[styles.timelineIconCircle, { backgroundColor: item.bg }]}>
                                  <Feather name={item.icon as any} size={15} color={item.color} />
                                </View>
                                {idx < arr.length - 1 && <View style={styles.timelineConnector} />}
                              </View>
                              <View style={styles.timelineCard}>
                                <View style={styles.timelineCardHeader}>
                                  <Text style={styles.timelineCardTitle}>{item.name}</Text>
                                </View>
                                <Text style={styles.timelineCardStep}>{item.step}</Text>
                                <View style={styles.timelineBadgesRow}>
                                  <View style={styles.timelineBadge}>
                                    <Text style={styles.timelineBadgeText}>{item.detail}</Text>
                                  </View>
                                </View>
                              </View>
                            </View>
                          ))}
                        </View>
                      ) : (
                        <View style={styles.timelineContainer}>
                          {(userDetail.onboardingEvents && userDetail.onboardingEvents.length > 0
                            ? userDetail.onboardingEvents
                            : (userDetail.onboardingFlow || []).map((f, i) => ({
                              id: `flow-${i}`,
                              event_name: f.event,
                              step: f.step,
                              action: f.action || 'click',
                              metadata: f.metadata || {},
                              created_at: f.timestamp,
                            }))
                          ).map((ev: any, idx: number, arr: any[]) => {
                            const eventKey = ev.event_name || ev.event || 'unknown';
                            const styleConfig = getEventIconAndColor(eventKey);
                            const formattedTitle = formatEventName(eventKey);
                            const timeStr = ev.created_at || ev.timestamp
                              ? new Date(ev.created_at || ev.timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })
                              : '';
                            const metaObj = ev.metadata || {};
                            const metaEntries = Object.entries(metaObj);

                            return (
                              <View key={ev.id || idx} style={styles.timelineItem}>
                                <View style={styles.timelineIconCol}>
                                  <View style={[styles.timelineIconCircle, { backgroundColor: styleConfig.bg }]}>
                                    <Feather name={styleConfig.icon as any} size={15} color={styleConfig.color} />
                                  </View>
                                  {idx < arr.length - 1 && <View style={styles.timelineConnector} />}
                                </View>

                                <View style={styles.timelineCard}>
                                  <View style={styles.timelineCardHeader}>
                                    <Text style={styles.timelineCardTitle}>{formattedTitle}</Text>
                                    {timeStr ? <Text style={styles.timelineCardTime}>{timeStr}</Text> : null}
                                  </View>
                                  <Text style={styles.timelineCardStep}>
                                    {ev.step || '/'} • Action: {ev.action || 'click'}
                                  </Text>

                                  {metaEntries.length > 0 && (
                                    <View style={styles.timelineBadgesRow}>
                                      {metaEntries.map(([k, v]) => (
                                        <View key={k} style={styles.timelineBadge}>
                                          <Text style={styles.timelineBadgeText}>
                                            {k}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                                          </Text>
                                        </View>
                                      ))}
                                    </View>
                                  )}
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  </ScrollView>
                )}

                {/* Tab 2: Sessions */}
                {detailTab === 'sessions' && (
                  <ScrollView style={styles.modalTabScroll} contentContainerStyle={{ padding: 20 }}>
                    {userDetail.sessions.length === 0 ? (
                      <View style={styles.emptyState}>
                        <Feather name="phone-off" size={32} color="#94a3b8" />
                        <Text style={styles.emptyTitle}>No sessions recorded yet</Text>
                        <Text style={styles.emptySubtitle}>Student has not completed any practice calls yet.</Text>
                      </View>
                    ) : (
                      <View style={styles.sessionsList}>
                        {userDetail.sessions.map((sess, idx) => (
                          <View key={sess.id || idx} style={styles.sessionItemCard}>
                            <View style={styles.sessionItemHeader}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <View style={styles.sessionBadgeIcon}>
                                  <Feather name="mic" size={14} color="#0d9488" />
                                </View>
                                <View>
                                  <Text style={styles.sessionTopicText}>{sess.topic || 'General Practice'}</Text>
                                  <Text style={styles.sessionDateText}>
                                    {sess.created_at ? new Date(sess.created_at).toLocaleString() : 'Recent'}
                                  </Text>
                                </View>
                              </View>

                              <View style={{ alignItems: 'flex-end' }}>
                                <Text style={styles.sessionDurationText}>
                                  {Math.round((sess.duration_seconds || 0) / 60)} min ({sess.duration_seconds || 0}s)
                                </Text>
                                <Text style={[styles.sessionStatusPill, { color: '#16a34a' }]}>
                                  {sess.status?.toUpperCase() || 'COMPLETED'}
                                </Text>
                              </View>
                            </View>

                            <View style={styles.sessionScoresRow}>
                              <View style={styles.miniScoreBox}>
                                <Text style={styles.miniScoreLabel}>Overall</Text>
                                <Text style={styles.miniScoreVal}>{sess.overall_score || 0}%</Text>
                              </View>
                              <View style={styles.miniScoreBox}>
                                <Text style={styles.miniScoreLabel}>Fluency</Text>
                                <Text style={styles.miniScoreVal}>{sess.fluency_score || 0}%</Text>
                              </View>
                              <View style={styles.miniScoreBox}>
                                <Text style={styles.miniScoreLabel}>Grammar</Text>
                                <Text style={styles.miniScoreVal}>{sess.grammar_score || 0}%</Text>
                              </View>
                              <View style={styles.miniScoreBox}>
                                <Text style={styles.miniScoreLabel}>Pronunciation</Text>
                                <Text style={styles.miniScoreVal}>{sess.pronunciation_score || 0}%</Text>
                              </View>
                            </View>

                            {/* Dedicated Student Rating & Comments Section */}
                            <View style={styles.reviewSectionCard}>
                              <View style={styles.reviewHeaderRow}>
                                <View style={styles.reviewTitleGroup}>
                                  <Ionicons name="star" size={14} color="#f59e0b" />
                                  <Text style={styles.reviewSectionHeading}>Student Rating & Comments</Text>
                                </View>

                                {typeof sess.user_rating === 'number' && sess.user_rating > 0 ? (
                                  <View style={styles.ratingBadge}>
                                    <View style={styles.starsRow}>
                                      {[1, 2, 3, 4, 5].map((star) => (
                                        <Ionicons
                                          key={star}
                                          name={star <= sess.user_rating! ? 'star' : 'star-outline'}
                                          size={12}
                                          color={star <= sess.user_rating! ? '#f59e0b' : '#cbd5e1'}
                                        />
                                      ))}
                                    </View>
                                    <Text style={styles.ratingBadgeScoreText}>{sess.user_rating}.0</Text>
                                  </View>
                                ) : (
                                  <View style={styles.noRatingBadge}>
                                    <Text style={styles.noRatingBadgeText}>No Rating Submitted</Text>
                                  </View>
                                )}
                              </View>

                              {sess.user_feedback && sess.user_feedback.trim().length > 0 ? (
                                <View style={styles.reviewCommentBox}>
                                  <Feather name="message-square" size={13} color="#0d9488" style={{ marginTop: 2 }} />
                                  <Text style={styles.reviewCommentText}>
                                    "{sess.user_feedback.trim()}"
                                  </Text>
                                </View>
                              ) : (
                                <Text style={styles.noCommentText}>No written comment left by student</Text>
                              )}
                            </View>

                            {/* Toggle Transcript & Audio Recording Button */}
                            <View style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                              <Text style={{ fontSize: 11.5, color: '#64748b' }}>
                                {sess.turns?.length ? `${sess.turns.length} transcript turns` : 'Audio & transcript available'}
                              </Text>
                              <Pressable
                                onPress={() =>
                                  setExpandedSessionId((prev) => (prev === sess.id ? null : sess.id))
                                }
                                style={({ pressed }) => [
                                  styles.actionBtn,
                                  styles.viewBtn,
                                  pressed && { opacity: 0.8 },
                                ]}
                              >
                                <Feather
                                  name={expandedSessionId === sess.id ? 'chevron-up' : 'headphones'}
                                  size={13}
                                  color="#0d9488"
                                />
                                <Text style={styles.viewBtnText}>
                                  {expandedSessionId === sess.id
                                    ? 'Hide Transcript & Audio'
                                    : 'Transcript & Audio Recording'}
                                </Text>
                              </Pressable>
                            </View>

                            {expandedSessionId === sess.id && (
                              <View style={{ marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: '#e2e8f0' }}>
                                <AdminSessionTranscriptAndPlayer
                                  sessionId={sess.id}
                                  studentName={userDetail.profile.display_name || 'Student'}
                                  durationSeconds={sess.duration_seconds}
                                  initialTurns={sess.turns}
                                  initialCorrections={sess.corrections}
                                />
                              </View>
                            )}
                          </View>
                        ))}
                      </View>
                    )}
                  </ScrollView>
                )}

                {/* Tab 3: Grammar Corrections */}
                {detailTab === 'corrections' && (
                  <ScrollView style={styles.modalTabScroll} contentContainerStyle={{ padding: 20 }}>
                    {userDetail.corrections.length === 0 ? (
                      <View style={styles.emptyState}>
                        <Feather name="check" size={32} color="#16a34a" />
                        <Text style={styles.emptyTitle}>No corrections recorded</Text>
                        <Text style={styles.emptySubtitle}>No grammar corrections stored for this student.</Text>
                      </View>
                    ) : (
                      <View style={{ gap: 12 }}>
                        {userDetail.corrections.map((corr, idx) => (
                          <View key={corr.id || idx} style={styles.correctionCard}>
                            <View style={styles.corrRow}>
                              <Text style={styles.corrStudentLabel}>STUDENT SAID:</Text>
                              <Text style={styles.corrStudentSaid}>"{corr.student_said}"</Text>
                            </View>
                            <View style={styles.corrRow}>
                              <Text style={styles.corrNaturalLabel}>NATURAL PHRASING:</Text>
                              <Text style={styles.corrMoreNatural}>"{corr.more_natural}"</Text>
                            </View>
                            {corr.explanation && (
                              <Text style={styles.corrExplanation}>💡 {corr.explanation}</Text>
                            )}
                          </View>
                        ))}
                      </View>
                    )}
                  </ScrollView>
                )}

                {/* Tab 4: Curriculum / Roadmap */}
                {detailTab === 'roadmap' && (
                  <ScrollView style={styles.modalTabScroll} contentContainerStyle={{ padding: 20 }}>
                    {userDetail.roadmapProgress.length === 0 ? (
                      <View style={styles.emptyState}>
                        <Feather name="map-pin" size={32} color="#94a3b8" />
                        <Text style={styles.emptyTitle}>Curriculum progress empty</Text>
                        <Text style={styles.emptySubtitle}>Student has not completed any roadmap levels yet.</Text>
                      </View>
                    ) : (
                      <View style={{ gap: 10 }}>
                        {userDetail.roadmapProgress.map((prog, idx) => (
                          <View key={prog.id || idx} style={styles.progressRowCard}>
                            <View style={styles.progNumberCircle}>
                              <Text style={styles.progNumberText}>L{prog.level_number}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.progTitleText}>Level {prog.level_number}: {prog.roadmap_level_id}</Text>
                              <Text style={styles.progStatusSub}>
                                Status: {prog.status?.toUpperCase()} • {prog.xp_earned || 0} XP
                              </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                              <Text style={[styles.progScoreText, { color: prog.is_passed ? '#16a34a' : '#d97706' }]}>
                                {prog.score_percent || 0}%
                              </Text>
                              <Text style={styles.progPassedSub}>{prog.is_passed ? 'PASSED' : 'ATTEMPTED'}</Text>
                            </View>
                          </View>
                        ))}
                      </View>
                    )}
                  </ScrollView>
                )}

                {/* Tab 5: Billing & Orders */}
                {detailTab === 'orders' && (
                  <ScrollView style={styles.modalTabScroll} contentContainerStyle={{ padding: 20 }}>
                    {/* Active Recurring Subscription Banner */}
                    <View style={[styles.sectionCard, { marginBottom: 16 }]}>
                      <Text style={styles.sectionTitle}>Recurring Subscription</Text>
                      {userDetail.subscription ? (
                        <View style={{ gap: 6 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Text style={styles.userName}>
                              {userDetail.subscription.plan_tier?.toUpperCase()} Plan ({userDetail.subscription.billing_cycle || 'Monthly'})
                            </Text>
                            <Text style={[styles.planBadgeText, { color: userDetail.subscription.status === 'ACTIVE' ? '#16a34a' : '#d97706' }]}>
                              {userDetail.subscription.status?.toUpperCase()}
                            </Text>
                          </View>
                          <Text style={styles.goalSubText}>
                            PayHere Sub ID: {userDetail.subscription.payhere_subscription_id || 'N/A'} • Next Billing: {userDetail.subscription.next_billing_date || 'N/A'}
                          </Text>
                          <Text style={styles.goalSubText}>
                            Payment Method: {paymentMethodLabel(userDetail.subscription.payment_method, userDetail.subscription.card_masked)}
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.emptySubtitle}>
                          No recurring PayHere subscription on file (User is on {userDetail.profile.plan_tier?.toUpperCase() || 'STARTER'} plan).
                        </Text>
                      )}
                    </View>

                    <Text style={[styles.sectionTitle, { marginBottom: 12 }]}>Order History</Text>
                    {userDetail.orders.length === 0 ? (
                      <View style={styles.emptyState}>
                        <Feather name="credit-card" size={32} color="#94a3b8" />
                        <Text style={styles.emptyTitle}>No transaction orders found</Text>
                        <Text style={styles.emptySubtitle}>User is on free starter tier with no purchase orders.</Text>
                      </View>
                    ) : (
                      <View style={{ gap: 10 }}>
                        {userDetail.orders.map((ord, idx) => (
                          <View key={ord.id || idx} style={styles.orderItemCard}>
                            <View>
                              <Text style={styles.orderTypeText}>
                                {ord.order_type === 'add_on_topup'
                                  ? `Talk Time Top-Up (+${ord.minutes_credited} min)`
                                  : `Subscription (${ord.plan_tier?.toUpperCase() || 'PLAN'})`}
                              </Text>
                              <Text style={styles.orderDateText}>
                                {ord.created_at ? new Date(ord.created_at).toLocaleString() : ''}
                              </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                              <Text style={styles.orderAmountText}>LKR {Number(ord.amount_lkr || 0).toFixed(2)}</Text>
                              <Text style={[styles.orderStatusPill, { color: ord.status === 'completed' ? '#16a34a' : '#dc2626' }]}>
                                {ord.status?.toUpperCase()}
                              </Text>
                            </View>
                          </View>
                        ))}
                      </View>
                    )}
                  </ScrollView>
                )}
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* Test Accounts Management Modal */}
      <Modal
        visible={isTestAccountsModalOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsTestAccountsModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.editModalContainer, { maxWidth: 680, maxHeight: '90%' }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={[styles.metricIconWrap, { backgroundColor: '#fef3c7', width: 38, height: 38 }]}>
                  <Text style={{ fontSize: 18 }}>🧪</Text>
                </View>
                <View>
                  <Text style={styles.modalTitle}>Test Accounts (Zero-OTP Bypass)</Text>
                  <Text style={styles.modalSubtitle}>
                    Numbers that skip SMS OTP verification and enter the dashboard instantly.
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => setIsTestAccountsModalOpen(false)}
                style={({ pressed }) => [styles.modalCloseBtn, pressed && { opacity: 0.7 }]}
              >
                <Feather name="x" size={18} color="#64748b" />
              </Pressable>
            </View>

            <ScrollView style={styles.modalBody} contentContainerStyle={{ padding: 20, gap: 16 }}>
              {/* Form to Create Test Account */}
              <View style={styles.testFormCard}>
                <Text style={styles.testFormTitle}>Create New Test Account</Text>
                <Text style={styles.testFormSubtitle}>
                  This user will skip SMS verification on phone entry and immediately reach the dashboard.
                </Text>

                <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
                  <View style={[styles.formGroup, { flex: 1, minWidth: 200, marginBottom: 0 }]}>
                    <Text style={styles.formLabel}>User Name / Label *</Text>
                    <TextInput
                      style={styles.formInput}
                      value={newTestName}
                      onChangeText={setNewTestName}
                      placeholder="e.g. QA Tester 1, Apple Reviewer"
                      placeholderTextColor="#94a3b8"
                    />
                  </View>

                  <View style={[styles.formGroup, { flex: 1, minWidth: 200, marginBottom: 0 }]}>
                    <Text style={styles.formLabel}>Mobile Number (with country code) *</Text>
                    <TextInput
                      style={styles.formInput}
                      value={newTestPhone}
                      onChangeText={setNewTestPhone}
                      placeholder="+94770000001"
                      placeholderTextColor="#94a3b8"
                      keyboardType="phone-pad"
                    />
                  </View>
                </View>

                {/* Plan Selection */}
                <View style={{ marginTop: 12 }}>
                  <Text style={styles.formLabel}>Assigned Plan Tier</Text>
                  <View style={styles.tierSelectRow}>
                    {(['starter', 'premium'] as const).map((p) => {
                      const isActive = newTestPlan === p;
                      return (
                        <Pressable
                          key={p}
                          onPress={() => handleSelectTestPlan(p)}
                          style={[styles.tierOption, isActive && styles.tierOptionActive]}
                        >
                          <Text style={[styles.tierOptionText, isActive && styles.tierOptionTextActive]}>
                            {p.toUpperCase()}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* Minutes & Hints Allowance */}
                <View style={{ marginTop: 12, flexDirection: 'row', gap: 16, flexWrap: 'wrap' }}>
                  <View style={{ flex: 1, minWidth: 160 }}>
                    <Text style={styles.formLabel}>Practice Minutes Balance</Text>
                    <TextInput
                      style={[styles.formInput, { maxWidth: 200 }]}
                      value={newTestMinutes}
                      onChangeText={setNewTestMinutes}
                      keyboardType="number-pad"
                      placeholder="9999"
                      placeholderTextColor="#94a3b8"
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 160 }}>
                    <Text style={styles.formLabel}>Hints Balance</Text>
                    <TextInput
                      style={[styles.formInput, { maxWidth: 200 }]}
                      value={newTestHints}
                      onChangeText={setNewTestHints}
                      keyboardType="number-pad"
                      placeholder="50"
                      placeholderTextColor="#94a3b8"
                    />
                  </View>
                </View>
                <Text style={styles.formHint}>Premium defaults to unlimited mins and 50 hints (customize to any amount). Starter gets 15 mins/day and 2 free hints/call.</Text>

                <View style={{ alignItems: 'flex-end', marginTop: 14 }}>
                  <Pressable
                    onPress={handleCreateTestAccount}
                    disabled={isCreatingTestAccount}
                    style={({ pressed }) => [
                      styles.saveBtn,
                      pressed && { opacity: 0.8 },
                      isCreatingTestAccount && { opacity: 0.6 },
                    ]}
                  >
                    {isCreatingTestAccount ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <>
                        <Feather name="plus" size={16} color="#ffffff" />
                        <Text style={styles.saveBtnText}>Add Test Account</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              </View>

              {/* List of Registered Test Accounts */}
              <View style={styles.sectionCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <Text style={styles.sectionTitle}>Registered Test Accounts ({testAccountsPaging.meta.total})</Text>
                  {isLoadingTestAccounts && <ActivityIndicator size="small" color="#0d9488" />}
                </View>

                {testAccounts.length === 0 ? (
                  <View style={{ padding: 24, alignItems: 'center' }}>
                    <Text style={{ ...fontStyle('inter', 'regular'), fontSize: 13, color: '#94a3b8' }}>
                      No test accounts registered yet. Use the form above to add one.
                    </Text>
                  </View>
                ) : (
                  <View style={{ gap: 10 }}>
                    {testAccounts.map((t) => (
                      <View key={t.id} style={styles.testAccountCardItem}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={styles.testAccountName}>{t.name}</Text>
                            <View style={[styles.planBadge, { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0' }]}>
                              <Text style={[styles.planBadgeText, { color: '#16a34a' }]}>
                                {t.plan.toUpperCase()}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.testAccountPhone}>{t.phoneNumber}</Text>
                          <Text style={styles.testAccountMins}>
                            {t.minutesBalance.toLocaleString()} mins · {(t.hintsBalance ?? (t.plan === 'starter' ? 0 : 50)).toLocaleString()} hints
                          </Text>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Pressable
                            onPress={async () => {
                              try {
                                const res = await authService.sendOtp(t.phoneNumber, { isLoginMode: true });
                                if (res.isTestAccount) {
                                  setIsTestAccountsModalOpen(false);
                                  router.push('/onboarding/goal' as any);
                                }
                              } catch (err: any) {
                                mayaAlert.alert('Demo Login Error', err?.message || 'Could not launch onboarding');
                              }
                            }}
                            style={({ pressed }) => [styles.launchDemoBtn, pressed && { opacity: 0.8 }]}
                          >
                            <Feather name="play-circle" size={13} color="#0d9488" />
                            <Text style={styles.launchDemoBtnText}>Demo Onboarding</Text>
                          </Pressable>

                          <Pressable
                            onPress={() => handleDeleteTestAccount(t)}
                            disabled={deletingTestAccountId === t.id}
                            style={({ pressed }) => [
                              styles.deleteTestBtn,
                              pressed && { opacity: 0.8 },
                              deletingTestAccountId === t.id && { opacity: 0.5 },
                            ]}
                          >
                            {deletingTestAccountId === t.id ? (
                              <ActivityIndicator size="small" color="#ef4444" />
                            ) : (
                              <>
                                <Feather name="trash-2" size={14} color="#ef4444" />
                                <Text style={styles.deleteTestBtnText}>Remove</Text>
                              </>
                            )}
                          </Pressable>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
                <AdminPagination
                  page={testAccountsPaging.page}
                  pageSize={testAccountsPaging.pageSize}
                  total={testAccountsPaging.meta.total}
                  totalPages={testAccountsPaging.meta.totalPages}
                  label="test accounts"
                  disabled={isLoadingTestAccounts}
                  onPageChange={testAccountsPaging.setPage}
                  onPageSizeChange={testAccountsPaging.setPageSize}
                />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  mainLayout: {
    flex: 1,
    flexDirection: 'row',
  },
  contentArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f0fdfa',
    borderWidth: 1,
    borderColor: '#ccfbf1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  refreshBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#0d9488',
  },
  scrollBody: {
    flex: 1,
  },
  scrollBodyContent: {
    padding: 24,
    gap: 20,
  },
  // Metric Cards
  metricCardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  metricCard: {
    flex: 1,
    minWidth: 200,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    ...Platform.select({
      web: { boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
    }),
  },
  metricIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#f0fdfa',
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricLabel: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  metricValue: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 24,
    color: '#0f172a',
    marginTop: 2,
  },
  metricSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 1,
  },
  // Filter Bar
  filterBar: {
    backgroundColor: '#ffffff',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 12,
  },
  searchAndActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    ...fontStyle('inter', 'regular'),
    fontSize: 13,
    color: '#0f172a',
  },
  filtersToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  filtersToggleBtnOpen: {
    borderColor: '#0d9488',
    backgroundColor: '#f0fdfa',
  },
  filtersToggleBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#334155',
  },
  filtersToggleBtnTextActive: {
    color: '#0d9488',
    ...fontStyle('inter', 'semiBold'),
  },
  filtersBadge: {
    backgroundColor: '#0d9488',
    borderRadius: 10,
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filtersBadgeText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    color: '#ffffff',
  },
  filterMenuDropdown: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    padding: 14,
    gap: 12,
    marginTop: 2,
  },
  resetFiltersRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 4,
  },
  resetFiltersText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#0d9488',
    textDecorationLine: 'underline',
  },
  filterPillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterLabel: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#64748b',
    marginRight: 4,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 20,
    backgroundColor: '#f1f5f9',
  },
  filterPillActive: {
    backgroundColor: '#0d9488',
  },
  filterPillText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#64748b',
  },
  filterPillTextActive: {
    color: '#ffffff',
  },
  // Table Card
  tableCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
  },
  tableCardHeader: {
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tableTitle: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 16,
    color: '#0f172a',
  },
  tableSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  table: {
    width: '100%',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#f8fafc',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  tableColHeader: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11,
    color: '#64748b',
    letterSpacing: 0.5,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  tableCol: {
    justifyContent: 'center',
  },
  userAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#e0f2fe',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  userAvatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 18,
  },
  avatarText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#0284c7',
  },
  userName: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
  },
  userPhone: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
    marginTop: 1,
  },
  levelBadgeText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#334155',
  },
  goalSubText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 2,
  },
  planBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  planBadgeText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    letterSpacing: 0.5,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusSubText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 10,
  },
  balanceMinutes: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 14,
    color: '#0f172a',
  },
  allowanceSubText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 2,
  },
  onboardingStatusBadgeText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11.5,
  },
  onboardingStepSubText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10.5,
    color: '#64748b',
    marginTop: 2,
  },
  sessionsCountText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#334155',
  },
  practicedMinutesText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
    marginTop: 1,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  scoreText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#b45309',
  },
  levelsCompletedSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 2,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  viewBtn: {
    backgroundColor: '#f0fdfa',
    borderWidth: 1,
    borderColor: '#ccfbf1',
  },
  viewBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#0d9488',
  },
  editBtn: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  editBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#475569',
  },
  // Pagination
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  pageIndicatorText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748b',
  },
  paginationBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  pageBtn: {
    width: 32,
    height: 32,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageBtnDisabled: {
    backgroundColor: '#f8fafc',
    borderColor: '#f1f5f9',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 48,
    gap: 8,
  },
  emptyTitle: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 16,
    color: '#334155',
    marginTop: 8,
  },
  emptySubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 13,
    color: '#94a3b8',
  },
  // Modal Overlays
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  detailModalContainer: {
    width: '100%',
    maxWidth: 920,
    maxHeight: '90%',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    overflow: 'hidden',
    ...Platform.select({
      web: { boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)' },
    }),
  },
  editModalContainer: {
    width: '100%',
    maxWidth: 540,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
  },
  modalAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#ccfbf1',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  modalAvatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 22,
  },
  modalAvatarText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 16,
    color: '#0f766e',
  },
  modalTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 18,
    color: '#0f172a',
  },
  modalSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  modalLoading: {
    padding: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  modalLoadingText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#64748b',
  },
  modalBody: {
    flex: 1,
  },
  detailTabBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  detailTabItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  detailTabItemActive: {
    borderBottomColor: '#0d9488',
  },
  detailTabText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#64748b',
  },
  detailTabTextActive: {
    color: '#0d9488',
    ...fontStyle('inter', 'semiBold'),
  },
  modalTabScroll: {
    maxHeight: 520,
  },
  modalKpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 20,
  },
  modalKpiCard: {
    flex: 1,
    minWidth: 180,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  modalKpiLabel: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#64748b',
    textTransform: 'uppercase',
  },
  modalKpiValue: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 20,
    marginTop: 4,
  },
  modalKpiSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 2,
  },
  sectionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 16,
  },
  sectionTitle: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 15,
    color: '#0f172a',
    marginBottom: 14,
  },
  attributesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  attributeItem: {
    width: '48%',
    minWidth: 220,
  },
  attrLabel: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#64748b',
  },
  attrValue: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
    marginTop: 2,
  },
  scoreBarsGrid: {
    gap: 12,
  },
  scoreBarItem: {
    gap: 4,
  },
  scoreBarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  scoreBarLabel: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#334155',
  },
  scoreBarVal: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#0f172a',
  },
  scoreBarTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#f1f5f9',
    overflow: 'hidden',
  },
  scoreBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  // Sessions in Modal
  sessionsList: {
    gap: 12,
  },
  sessionItemCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  sessionItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sessionBadgeIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#ccfbf1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionTopicText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
  },
  sessionDateText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
  },
  sessionDurationText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#0f172a',
  },
  sessionStatusPill: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    marginTop: 2,
  },
  sessionScoresRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  miniScoreBox: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 8,
    padding: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  miniScoreLabel: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10,
    color: '#64748b',
  },
  miniScoreVal: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#0f172a',
    marginTop: 2,
  },
  feedbackBox: {
    backgroundColor: '#ffffff',
    borderRadius: 8,
    padding: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  feedbackLabel: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 11,
    color: '#64748b',
  },
  feedbackText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#334155',
    marginTop: 2,
  },
  // Dedicated Student Rating & Comments in Session List
  reviewSectionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 12,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  reviewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  reviewTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reviewSectionHeading: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#0f172a',
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fffbeb',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#fef3c7',
  },
  starsRow: {
    flexDirection: 'row',
    gap: 2,
    alignItems: 'center',
  },
  ratingBadgeScoreText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 12,
    color: '#b45309',
  },
  noRatingBadge: {
    backgroundColor: '#f1f5f9',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  noRatingBadgeText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10.5,
    color: '#94a3b8',
  },
  reviewCommentBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#f8fafc',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  reviewCommentText: {
    flex: 1,
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    color: '#334155',
    lineHeight: 18,
    fontStyle: 'italic',
  },
  noCommentText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94a3b8',
    fontStyle: 'italic',
  },
  // Visual Growth & Activity Trends Card
  trendChartsCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 20,
    ...Platform.select({
      web: { boxShadow: '0 1px 3px rgba(0,0,0,0.04)' } as any,
      default: { elevation: 1 },
    }),
  },
  trendHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    flexWrap: 'wrap',
    gap: 12,
  },
  trendHeaderRowPhone: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  trendCardTitle: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 16,
    color: '#0f172a',
  },
  trendCardSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12.5,
    color: '#64748b',
    marginTop: 2,
  },
  trendSummaryPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  trendPillGreen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f0fdf4',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#dcfce7',
  },
  trendPillDotGreen: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#16a34a',
  },
  trendPillTextGreen: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#166534',
  },
  trendPillPurple: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#faf5ff',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#f3e8ff',
  },
  trendPillDotPurple: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#9333ea',
  },
  trendPillTextPurple: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#7e22ce',
  },
  trendChartsColumns: {
    flexDirection: 'row',
    gap: 20,
  },
  trendChartsColumnsPhone: {
    flexDirection: 'column',
  },
  trendSubChart: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  trendSubChartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 14,
  },
  trendSubChartTitle: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#334155',
  },
  barChartContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 120,
    paddingTop: 10,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    height: '100%',
  },
  barValText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 10.5,
    color: '#64748b',
    marginBottom: 4,
  },
  barValTextHighlightGreen: {
    ...fontStyle('outfit', 'bold'),
    color: '#16a34a',
    fontSize: 11.5,
  },
  barValTextHighlightPurple: {
    ...fontStyle('outfit', 'bold'),
    color: '#9333ea',
    fontSize: 11.5,
  },
  barTrack: {
    width: 18,
    height: 80,
    backgroundColor: '#e2e8f0',
    borderRadius: 6,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFillGreen: {
    width: '100%',
    backgroundColor: '#4ade80',
    borderRadius: 6,
  },
  barFillTodayGreen: {
    backgroundColor: '#16a34a',
  },
  barFillPurple: {
    width: '100%',
    backgroundColor: '#c084fc',
    borderRadius: 6,
  },
  barFillTodayPurple: {
    backgroundColor: '#9333ea',
  },
  barLabelText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 10.5,
    color: '#64748b',
    marginTop: 6,
  },
  barLabelTextToday: {
    ...fontStyle('inter', 'semiBold'),
    color: '#0f172a',
  },
  // Corrections in Modal
  correctionCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 6,
  },
  corrRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  corrStudentLabel: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    color: '#dc2626',
  },
  corrStudentSaid: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#991b1b',
  },
  corrNaturalLabel: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    color: '#16a34a',
  },
  corrMoreNatural: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#15803d',
  },
  corrExplanation: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
    marginTop: 4,
  },
  // Progress Rows
  progressRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  progNumberCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progNumberText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 13,
    color: '#2563eb',
  },
  progTitleText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
  },
  progStatusSub: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  progScoreText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 15,
  },
  progPassedSub: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 1,
  },
  // Order Rows
  orderItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  orderTypeText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
  },
  orderDateText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  orderAmountText: {
    ...fontStyle('outfit', 'bold'),
    fontSize: 14,
    color: '#0f172a',
  },
  orderStatusPill: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    marginTop: 2,
  },
  // Form Groups
  formGroup: {
    marginBottom: 16,
  },
  formLabel: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 12,
    color: '#334155',
    marginBottom: 6,
  },
  formInput: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...fontStyle('inter', 'regular'),
    fontSize: 13,
    color: '#0f172a',
  },
  formHint: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 4,
  },
  tierSelectRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  tierOption: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  tierOptionActive: {
    backgroundColor: '#f0fdfa',
    borderColor: '#0d9488',
  },
  tierOptionText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#64748b',
  },
  tierOptionTextActive: {
    color: '#0d9488',
    ...fontStyle('inter', 'semiBold'),
  },
  editActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 10,
    marginBottom: 20,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  cancelBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#64748b',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#0d9488',
  },
  saveBtnText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#ffffff',
  },
  // Test Account UI Styles
  testAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  testAccountBtnText: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#b45309',
  },
  testBadgePill: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  testBadgeText: {
    ...fontStyle('inter', 'bold'),
    fontSize: 10,
    color: '#b45309',
    letterSpacing: 0.5,
  },
  testFormCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  testFormTitle: {
    ...fontStyle('outfit', 'semiBold'),
    fontSize: 15,
    color: '#0f172a',
  },
  testFormSubtitle: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  testAccountCardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ffffff',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  testAccountName: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
  },
  testAccountPhone: {
    ...fontStyle('inter', 'regular'),
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  testAccountMins: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#0d9488',
    marginTop: 2,
  },
  launchDemoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#f0fdfa',
    borderWidth: 1,
    borderColor: '#ccfbf1',
  },
  launchDemoBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11.5,
    color: '#0d9488',
  },
  deleteTestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  deleteTestBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 12,
    color: '#ef4444',
  },
  deleteUserRowBtn: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  deleteModalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  deleteModalBtnText: {
    ...fontStyle('inter', 'medium'),
    fontSize: 13,
    color: '#ef4444',
  },
  timelineContainer: {
    gap: 4,
  },
  timelineItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  timelineIconCol: {
    alignItems: 'center',
    width: 32,
  },
  timelineIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineConnector: {
    width: 2,
    height: 24,
    backgroundColor: '#e2e8f0',
    marginVertical: 2,
  },
  timelineCard: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 10,
  },
  timelineCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  timelineCardTitle: {
    ...fontStyle('inter', 'semiBold'),
    fontSize: 13,
    color: '#0f172a',
  },
  timelineCardTime: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#94a3b8',
  },
  timelineCardStep: {
    ...fontStyle('inter', 'medium'),
    fontSize: 11,
    color: '#64748b',
    marginBottom: 6,
  },
  timelineBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  timelineBadge: {
    backgroundColor: '#ffffff',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  timelineBadgeText: {
    ...fontStyle('inter', 'regular'),
    fontSize: 11,
    color: '#475569',
  },
});
