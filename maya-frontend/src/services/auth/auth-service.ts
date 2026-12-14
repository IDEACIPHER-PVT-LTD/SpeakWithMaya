import { Platform } from 'react-native';
import { OnboardingStore } from '../store/onboarding-store';
import { saveTrackingUserData } from '@/utils/analytics';
import { AppStorage } from '../storage/storage-adapter';
import { getBackendBaseUrl } from '@/utils/backend-url';
import { unregisterCurrentDevice } from '../notifications/push';
import { withTimeout } from '@/utils/with-timeout';

export interface SendOtpResponse {
  success: boolean;
  alreadyRegistered?: boolean;
  isExistingUser?: boolean;
  notRegistered?: boolean;
  phoneNumber?: string;
  cooldownSeconds?: number;
  expiresInSeconds?: number;
  message?: string;
  isTestAccount?: boolean;
  accessToken?: string;
  user?: any;
  lastActiveRoute?: string;
  isCompleted?: boolean;
}

export interface VerifyOtpResponse {
  success: boolean;
  accessToken: string;
  isNewUser: boolean;
  isCompleted?: boolean;
  lastActiveRoute?: string;
  user: {
    id: string;
    phoneNumber: string;
    displayName: string | null;
    planTier: 'starter' | 'basic' | 'pro' | 'premium';
    planStatus: string;
    monthlyMinutesAllowance: number;
    addOnMinutesBalance?: number;
    minutesBalance: number;
    minutesResetAt?: string;
    level?: string;
    nativeLanguage?: string;
    lastActiveStep?: string | null;
    isCompleted?: boolean;
  };
}

export interface PreferencesPayload {
  displayName?: string;
  phoneNumber?: string;
  email?: string;
  avatarUrl?: string | null;
  nativeLanguage?: string;
  level?: string;
  goal?: string;
  challenge?: string;
  employmentStatus?: string;
  dailyGoalMinutes?: number;
  baselineScores?: {
    overall?: number;
    fluency?: number;
    grammar?: number;
    pronunciation?: number;
  };
}

class AuthService {
  private baseUrl = getBackendBaseUrl();

  /**
   * Request OTP code to be sent to mobile number.
   */
  async sendOtp(
    phoneNumber: string,
    options?: { isLoginMode?: boolean },
  ): Promise<SendOtpResponse> {
    const res = await fetch(`${this.baseUrl}/v1/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber,
        isLoginMode: Boolean(options?.isLoginMode),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Failed to send verification code');
    }

    if (data.alreadyRegistered || data.notRegistered) {
      return data;
    }

    // If test account was authenticated directly without OTP, set the session immediately
    if (data.isTestAccount && data.accessToken && data.user) {
      OnboardingStore.setAuthSession(data.accessToken, {
        ...data.user,
        isTestAccount: true,
      });
      if (data.lastActiveRoute) {
        OnboardingStore.setLastActiveRoute(data.lastActiveRoute);
      }
      OnboardingStore.setOnboardingCompleted();
    }

    return data;
  }

  /**
   * Verify OTP and receive auth token with Starter Plan (10 min).
   * Persists database session so user never has to log in again.
   */
  async verifyOtp(
    phoneNumber: string,
    code: string,
    options?: { isLoginMode?: boolean; email?: string; displayName?: string },
  ): Promise<VerifyOtpResponse> {
    const currentState = OnboardingStore.getState();
    const displayName = options?.displayName || currentState.name;
    const email = options?.email || currentState.email;
    const res = await fetch(`${this.baseUrl}/v1/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber,
        code,
        displayName: displayName ? displayName.trim() : undefined,
        email: email ? email.trim().toLowerCase() : undefined,
        isLoginMode: options?.isLoginMode,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || 'Invalid verification code');
    }

    // Persist real auth session from database
    if (data.accessToken && data.user) {
      OnboardingStore.setAuthSession(data.accessToken, data.user);
      if (data.lastActiveRoute) {
        OnboardingStore.setLastActiveRoute(data.lastActiveRoute);
      }
      if (data.isCompleted || options?.isLoginMode) {
        OnboardingStore.setOnboardingCompleted();
      }

      // Persist customer information to tracking layer (GTM, Stape, Meta CAPI)
      saveTrackingUserData({
        user_id: data.user.id,
        first_name: data.user.displayName || displayName || undefined,
        email: data.user.email || email || currentState.email || undefined,
        phone: data.user.phoneNumber || phoneNumber,
      });
    }

    return data;
  }

  /**
   * Persist onboarding answers to user's profile.
   */
  async savePreferences(payload: PreferencesPayload): Promise<boolean> {
    const state = OnboardingStore.getState();
    const token = state.accessToken;
    const userId = state.user?.id;

    // Immediately update local store and per-user profile extra cache (avatarUrl & email)
    if (payload.displayName !== undefined) {
      OnboardingStore.updateField('name', payload.displayName);
    }
    if (payload.phoneNumber !== undefined) {
      OnboardingStore.updateField('phone', payload.phoneNumber);
    }
    if (payload.email !== undefined) {
      OnboardingStore.updateField('email', payload.email);
    }
    if (payload.avatarUrl !== undefined) {
      OnboardingStore.updateField('avatarUrl', payload.avatarUrl);
    }
    if (payload.level !== undefined) {
      OnboardingStore.updateField('level', payload.level);
    }
    if (userId) {
      try {
        const extraKey = `maya_user_profile_extra_${userId}`;
        const existingRaw = AppStorage.getSync(extraKey);
        const existing = existingRaw ? JSON.parse(existingRaw) : {};
        const merged = {
          ...existing,
          ...(payload.email !== undefined ? { email: payload.email } : {}),
          ...(payload.avatarUrl !== undefined ? { avatarUrl: payload.avatarUrl } : {}),
        };
        AppStorage.setItem(extraKey, JSON.stringify(merged));
      } catch {}
    }

    if (payload.displayName || payload.email || payload.phoneNumber || userId) {
      saveTrackingUserData({
        user_id: userId,
        first_name: payload.displayName,
        email: payload.email,
        phone: payload.phoneNumber,
      });
    }

    try {
      const res = await fetch(`${this.baseUrl}/v1/users/onboarding-preferences`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token || 'dev-token'}`,
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        // Immediately sync database updates to store and encrypted storage/cookie
        await this.fetchUserProfile();
      }
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Syncs the current onboarding step and accumulated preferences to the backend
   * so refreshing or logging in from another device resumes seamlessly.
   */
  async syncStep(step: string) {
    OnboardingStore.setLastActiveRoute(step);
    const state = OnboardingStore.getState();
    const token = state.accessToken;
    if (!token) return;
    try {
      await fetch(`${this.baseUrl}/v1/users/step`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          step,
          displayName: state.name ? state.name.trim() : undefined,
          nativeLanguage: state.nativeLanguage || undefined,
          level: state.level || undefined,
          goal: state.goal || undefined,
          challenge: state.challenge || undefined,
          employmentStatus: state.employment || undefined,
          dailyGoalMinutes: state.dailyGoalMinutes || undefined,
          aiCorrectionMode: state.aiCorrectionMode || undefined,
          languageMode: state.languageMode || undefined,
          markCompleted: state.isCompleted || undefined,
        }),
      });
    } catch {}
  }

  /**
   * Logs a user click, option choice, or funnel milestone during onboarding.
   * Persists to server (onboarding_events and profiles.onboarding_flow).
   */
  async logEvent(
    event: string,
    step: string,
    metadata?: Record<string, any>,
    action: string = 'click'
  ) {
    const state = OnboardingStore.getState();
    const token = state.accessToken;
    if (!token) return;

    try {
      await fetch(`${this.baseUrl}/v1/users/event`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          event,
          step,
          action,
          metadata: metadata || {},
        }),
      });
    } catch {}
  }

  /**
   * Refreshes user profile & minutes quota from backend.
   */
  /**
   * Concurrent callers share one in-flight /v1/auth/me request (the dashboard alone fired three
   * at once on mount: the screen, the Pro-pass check and useUserStats), each a cross-region
   * round trip. A call made after the previous one finished still fetches fresh data.
   */
  private profileInFlight: { token: string; promise: Promise<any> } | null = null;

  fetchUserProfile(): Promise<any> {
    const token = OnboardingStore.getState().accessToken;
    if (!token) return Promise.resolve(null);
    if (this.profileInFlight && this.profileInFlight.token === token) {
      return this.profileInFlight.promise;
    }
    const promise = this.fetchUserProfileUncached().finally(() => {
      if (this.profileInFlight?.promise === promise) this.profileInFlight = null;
    });
    this.profileInFlight = { token, promise };
    return promise;
  }

  private async fetchUserProfileUncached() {
    const token = OnboardingStore.getState().accessToken;
    if (!token) return null;

    try {
      const res = await fetch(`${this.baseUrl}/v1/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.profile) {
          let extraEmail: string | null = data.profile.email || null;
          let extraAvatar: string | null = data.profile.avatar_url || null;
          if (data.profile.id) {
            try {
              const rawExtra = AppStorage.getSync(`maya_user_profile_extra_${data.profile.id}`) || await AppStorage.getItem(`maya_user_profile_extra_${data.profile.id}`);
              if (rawExtra) {
                const parsedExtra = JSON.parse(rawExtra);
                if (!extraEmail && parsedExtra.email) extraEmail = parsedExtra.email;
                if (!extraAvatar && parsedExtra.avatarUrl) extraAvatar = parsedExtra.avatarUrl;
              }
            } catch {}
          }
          const user = {
            id: data.profile.id,
            phoneNumber: data.profile.phone_number,
            displayName: data.profile.display_name,
            email: extraEmail,
            avatarUrl: extraAvatar,
            planTier: data.profile.plan_tier,
            planStatus: data.profile.plan_status,
            monthlyMinutesAllowance: data.profile.monthly_minutes_allowance,
            addOnMinutesBalance: data.profile.add_on_minutes_balance ?? 0,
            minutesBalance: data.profile.minutes_balance,
            minutesResetAt: data.profile.minutes_reset_at,
            level: data.profile.level,
            nativeLanguage: data.profile.native_language,
            isTestAccount: data.profile.is_test_account === true,
            goal: data.profile.goal,
            challenge: data.profile.challenge,
            employmentStatus: data.profile.employment_status,
            dailyGoalMinutes: data.profile.daily_goal_minutes,
            aiCorrectionMode: data.profile.ai_correction_mode || 'keep_on_track',
            languageMode: data.profile.language_mode || 'english_only',
            lastActiveStep: data.profile.last_active_step,
            createdAt: data.profile.created_at,
            isCompleted: Boolean(data.profile.onboarding_completed_at),
            telcoProvider: data.profile.telco_provider || null,
            telcoStatus: data.profile.telco_status || null,
            hasTelcoSubscription: Boolean(data.profile.has_telco_subscription ?? data.profile.telco_subscriber_id),
            isSubscriptionLocked: Boolean(data.profile.is_subscription_locked),
            isGracePeriodActive: Boolean(data.profile.is_grace_period_active),
            gracePeriodEndDate: data.profile.grace_period_end || null,
            lastPaymentFailureReason: data.profile.last_payment_failure_reason || null,
            activePromoCode: data.profile.active_promo_code || null,
          };
          OnboardingStore.setAuthSession(token, user);

          // Update customer data in tracking layer across application
          saveTrackingUserData({
            user_id: user.id,
            first_name: user.displayName || undefined,
            email: user.email || undefined,
            phone: user.phoneNumber || undefined,
          });

          // Auto-heal legacy cached users: if local store has preferences/completion that were never synced to DB in older builds, backfill them now
          const latestLocal = OnboardingStore.getState();
          const needsDbBackfill =
            (latestLocal.name && !data.profile.display_name) ||
            (latestLocal.goal && !data.profile.goal) ||
            (latestLocal.isCompleted && !data.profile.onboarding_completed_at);

          if (needsDbBackfill) {
            this.syncStep(latestLocal.isCompleted ? '/(tabs)/dashboard' : (latestLocal.lastActiveRoute || '/onboarding/goal'));
          }

          return user;
        }
      } else if (res.status === 401 || res.status === 404) {
        // Account was deleted in backend/database or token revoked
        console.warn('[authService] Account was deleted or session invalidated. Resetting local session.');
        OnboardingStore.clear();
        return null;
      }
    } catch {}
    return OnboardingStore.getState().user;
  }

  /**
   * Revokes the current access token on the backend and purges all local session caches and cookies.
   */
  async logout(): Promise<void> {
    // Remove this device from the account first, while we still have the auth token.
    // At most 3 s, so a slow or offline network never holds up sign-out.
    await withTimeout(unregisterCurrentDevice(), 3000);
    const token = OnboardingStore.getState().accessToken;
    OnboardingStore.clear();
    if (token) {
      try {
        await fetch(`${this.baseUrl}/v1/auth/logout`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
      } catch {}
    }
  }

  /**
   * Submits a student complaint or feedback item to the database so it appears in the Admin Portal.
   */
  async submitComplaint(message: string): Promise<boolean> {
    const token = OnboardingStore.getState().accessToken;
    const authScheme = 'Bearer';
    try {
      const res = await fetch(`${this.baseUrl}/v1/users/complaints`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `${authScheme} ${token || 'dev-token'}`,
        },
        body: JSON.stringify({ message }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** The learner's own complaints with any admin reply, newest first. [] on error or signed out. */
  async getMyComplaints(): Promise<MyComplaint[]> {
    const token = OnboardingStore.getState().accessToken;
    if (!token) return [];
    try {
      const res = await fetch(`${this.baseUrl}/v1/users/complaints`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return [];
      const body = await res.json();
      return Array.isArray(body?.complaints) ? body.complaints : [];
    } catch {
      return [];
    }
  }

  /** The learner closed the reply popup, so it is not shown again. */
  async markComplaintReplySeen(complaintId: string): Promise<boolean> {
    const token = OnboardingStore.getState().accessToken;
    if (!token) return false;
    try {
      const res = await fetch(`${this.baseUrl}/v1/users/complaints/${encodeURIComponent(complaintId)}/reply-seen`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

export interface MyComplaint {
  id: string;
  message: string;
  status: 'open' | 'resolved';
  adminReply: string | null;
  resolvedAt: string | null;
  replySeenAt: string | null;
  createdAt: string;
}

/** The newest resolved complaint with a reply the learner hasn't seen yet (for the reply popup). */
export function pickUnseenComplaintReply(list: MyComplaint[]): MyComplaint | null {
  return list.find((c) => c.status === 'resolved' && !!c.adminReply && !c.replySeenAt) ?? null;
}

export const authService = new AuthService();
