import {
  Injectable,
  Optional,
  Logger,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  NotFoundException,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../email/email.service.js';
import { SESSION_RECORDINGS_BUCKET, removeSessionRecordings } from '../storage/session-recordings.js';
import {
  EMAIL_INVALID_MESSAGE,
  EMAIL_REQUIRED_MESSAGE,
  EMAIL_TAKEN_MESSAGE,
  UNIQUE_VIOLATION,
  escapeLike,
  isNewAddress,
  isTakenBy,
  isValidEmail,
  normalizeEmail,
} from './email-address-change.js';
import { DASHBOARD_ROUTE, isOnboardingStep, onboardingStatus, resolveResumeRoute } from './onboarding-flow.js';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as crypto from 'crypto';
import { renderSmsTemplate } from './sms/sms-template.js';
import { listMyComplaints, markComplaintReplySeen, resolveComplaintWithReply } from './complaint-replies.js';
import { hasActivePaidSubscription, trialEndStatus } from '../payments/paid-status.js';
import { formatPaymentFailureReason } from '../payments/payment-failure.util.js';
import {
  SendOtpDto,
  VerifyOtpDto,
  SavePreferencesDto,
  UpgradePlanDto,
  AddOnTopUpDto,
  UpdateStepDto,
  LogOnboardingEventDto,
  AdminUsersQueryDto,
  AdminUpdateUserDto,
  CreateTestAccountDto,
  SubmitComplaintDto,
  ClaimPromotionDto,
  ComebackPingDto,
  AdminPromotionClaimsQueryDto,
  CreatePromotionCampaignDto,
  UpdatePromotionCampaignDto,
  UpdateCampaignStatusDto,
} from './dto/auth.dto.js';
import { SmsApiLkProvider } from './sms/smsapi-lk.provider.js';
import { IdeamartSmsProvider } from './sms/ideamart-sms.provider.js';
import { TelcoSubscriptionService } from './sms/telco-subscription.service.js';
import type { UpdateAppConfigDto } from './dto/auth.dto.js';
import { isMissingFunctionError } from '../common/supabase-rpc.js';
import { hasValidTokenSignature, signTokenParts, tokenSecret } from '../common/token-signature.js';
import { checkAdminCredentials, isValidAdminToken } from './admin-credentials.js';
import { paginateArray, pageWindow, readPage, type PageRequest } from '../common/pagination.js';
import { computeXpByUser, levelForXp, practiceXp, XP_RULES } from '../common/xp-calculator.js';
import { EventsService } from '../realtime/events.service.js';
import { addTourSeen, normalizeToursSeen } from './tours-seen.js';
import { PlanCatalogService } from '../billing/plan-catalog.service.js';
import { STARTER_HINTS_PER_CALL } from '../billing/plan-rules.js';
import { INTRO_OFFER, hasUsedOffer, promoOffer, readOfferMarkerSecret, recordUsedOffers } from '../billing/offer-markers.js';

export interface UserProfileData {
  id: string;
  phone_number: string;
  display_name: string | null;
  email?: string | null;
  avatar_url?: string | null;
  level: string;
  goal: string | null;
  challenge: string | null;
  plan_tier: 'starter' | 'basic' | 'pro' | 'premium';
  plan_status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired';
  billing_cycle: 'daily' | 'monthly' | 'quarterly' | 'yearly';
  monthly_minutes_allowance: number;
  add_on_minutes_balance: number;
  minutes_balance: number;
  minutes_reset_at: string;
  native_language: string;
  employment_status: string | null;
  daily_goal_minutes: number;
  ai_correction_mode?: string | null;
  call_settings?: Record<string, any> | null;
  language_mode?: string | null;
  baseline_fluency_score: number;
  baseline_grammar_score: number;
  baseline_pronunciation_score: number;
  last_active_step: string | null;
  onboarding_completed_at: string | null;
  onboarding_call_status?: string | null;
  onboarding_call_duration_seconds?: number | null;
  created_at: string;
  updated_at: string;
  telco_provider?: 'ideamart' | 'mspace' | null;
  telco_subscriber_id?: string | null;
  telco_reference_no?: string | null;
  telco_status?: 'ACTIVE' | 'UNSUBSCRIBED' | null;
  has_telco_subscription?: boolean;
  is_subscription_locked?: boolean;
  is_grace_period_active?: boolean;
  grace_period_end?: string | null;
  last_payment_failure_reason?: string | null;
}

/** Mixed into OTP hashes. No built-in value: the old one was readable in the source. */
const otpSalt = () => process.env.OTP_SALT || tokenSecret();

export interface TestAccountItem {
  id: string;
  name: string;
  phoneNumber: string;
  plan: 'starter' | 'basic' | 'pro' | 'premium' | 'unlimited';
  minutesBalance: number;
  hintsBalance?: number;
  createdAt: string;
}

export interface AppConfigData {
  smsGateway: 'smsapi' | 'ideamart' | 'mspace';
  pricingNotice: string;
  termsDisclaimer: string;
  smsTemplate: string;
  ideamartPricingNotice: string;
  ideamartTermsDisclaimer: string;
  ideamartSmsTemplate: string;
  ideamartEnabled: boolean;
  ideamartAppId: string;
  ideamartPassword: string;
  ideamartAppCode: string;
  ideamartAppHash: string;
  ideamartBaseUrl: string;
  mspaceEnabled: boolean;
  mspaceAppId: string;
  mspacePassword: string;
  mspaceAppCode: string;
  mspaceAppHash: string;
  mspaceBaseUrl: string;
  telcoUnsubButtonEnabled: boolean;
  onboardingAudiosEnabled?: boolean;
  proactiveAudioEnabled?: boolean;
  telcoDailyPriceLkr?: number;
  telcoRateHistory?: Array<{ rateLkr: number; effectiveFrom: string }>;
  testAccounts?: TestAccountItem[];
  maintenanceMode?: {
    enabled: boolean;
    title?: string;
    message?: string;
    estimatedEndTime?: string;
  };
}

const DEFAULT_APP_CONFIG: AppConfigData = {
  smsGateway: 'smsapi',
  pricingNotice: '',
  termsDisclaimer: '',
  smsTemplate: 'Your Maya AI English Coach verification code is: {CODE}. Valid for 5 minutes. Do not share this code.',
  ideamartPricingNotice: 'Dialog / Mobitel / Hutch: LKR 12 + tax /day. Airtime billing.',
  ideamartTermsDisclaimer: 'By subscribing, LKR 12 + taxes per day will be deducted from your Dialog, Mobitel, or Hutch mobile balance.',
  ideamartSmsTemplate: 'Maya AI: Your OTP is {CODE}. Valid for 5 min. Do not share this code.',
  ideamartEnabled: true,
  ideamartAppId: 'APP_000001',
  ideamartPassword: '',
  ideamartAppCode: '77000',
  ideamartAppHash: '',
  ideamartBaseUrl: 'https://api.dialog.lk',
  mspaceEnabled: true,
  mspaceAppId: 'MSPACE_000001',
  mspacePassword: '',
  mspaceAppCode: '1234',
  mspaceAppHash: '',
  mspaceBaseUrl: 'https://api.mspace.lk',
  telcoUnsubButtonEnabled: true,
  onboardingAudiosEnabled: false,
  proactiveAudioEnabled: false,
  telcoDailyPriceLkr: 12,
  telcoRateHistory: [{ rateLkr: 12, effectiveFrom: '2026-01-01T00:00:00.000Z' }],
  testAccounts: [],
  maintenanceMode: {
    enabled: false,
    title: 'Maya is Tuning Up!',
    message: 'We are currently conducting scheduled improvements to ensure your English speaking coach is smoother, faster, and always reliable. We will be back online shortly!',
    estimatedEndTime: '',
  },
};


// Built once: toLocaleDateString({ timeZone }) / new Intl.DateTimeFormat cost ~80-100us per call.
const SL_DATE_KEY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' });

/** Raw dashboard counts (real learners only), from SQL or the legacy Node path. */
interface AnalyticsCounts {
  totalUsers: number;
  level: Record<string, number>;
  goal: Record<string, number>;
  tier: Record<string, number>;
  status: Record<string, number>;
  daily: Record<string, number>;
  employment: Record<string, number>;
  lang: Record<string, number>;
  sessions: number;
  seconds: number;
  tokens: number;
  lkr: number;
  usd: number;
  regsByDay: Record<string, number>;
  sessionsByDay: Record<string, number>;
}

interface UserActivityTotals {
  sessions: number;
  seconds: number;
  avgScore: number | null;
  lastAt: string | null;
  intro: { topic: string; duration_seconds: number; status: string } | null;
  tokens: number;
  costLkr: number;
  costUsd: number;
  completed: number;
}

interface AdminUserActivity {
  byUser: Map<string, UserActivityTotals>;
  totalSeconds: number;
  /** Sessions per Sri Lanka day key (YYYY-MM-DD) */
  sessionsByDay: Map<string, number>;
}

const EMPTY_USER_ACTIVITY: UserActivityTotals = Object.freeze({
  sessions: 0, seconds: 0, avgScore: null, lastAt: null, intro: null,
  tokens: 0, costLkr: 0, costUsd: 0, completed: 0,
}) as UserActivityTotals;

export interface BroadcastSmsJob {
  jobId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  totalTargeted: number;
  totalSent: number;
  totalFailed: number;
  failedNumbers: string[];
  createdAt: string;
  completedAt?: string;
  message?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly supabase: SupabaseClient;
  private readonly smsBroadcastJobs = new Map<string, BroadcastSmsJob>();
  private profileLanguageModeMissing = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly smsProvider: SmsApiLkProvider,
    private readonly ideamartProvider: IdeamartSmsProvider,
    private readonly telcoService: TelcoSubscriptionService,
    /** Real-time change hints (/events). Optional so unit tests can construct the service. */
    @Optional() private readonly events?: EventsService,
    @Optional() private readonly planCatalog?: PlanCatalogService,
    /** Welcome / confirm email when an address is added or changed. Optional for unit tests. */
    @Optional() private readonly email?: EmailService,
  ) {
    const supabaseUrl =
      this.configService.get<string>('SUPABASE_URL') ||
      process.env.SUPABASE_URL;
    const supabaseKey =
      this.configService.get<string>('SUPABASE_SECRET_KEY') ||
      this.configService.get<string>('SUPABASE_SERVICE_ROLE_KEY') ||
      this.configService.get<string>('SUPABASE_SERVICE_KEY') ||
      this.configService.get<string>('SUPABASE_ANON_KEY') ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      throw new Error(
        'Database configuration missing. SUPABASE_URL and SUPABASE_SECRET_KEY are required.',
      );
    }

    this.supabase = createClient(supabaseUrl, supabaseKey);
    this.logger.log('AuthService: Connected strictly to Supabase database.');
  }

  /** The stored address; undefined when it could not be read (then no welcome email is triggered). */
  private async storedEmail(userId: string): Promise<string | null | undefined> {
    const { data, error } = await this.supabase.from('profiles').select('email').eq('id', userId).maybeSingle();
    return error ? undefined : ((data as { email?: string | null } | null)?.email ?? null);
  }

  /**
   * Refuses (409) an address that belongs to another account. `self` is the learner's own account
   * (by id, or by phone before the account exists). If the lookup itself fails the address is
   * allowed: the database's unique index (migration 047) still stops a duplicate.
   */
  async assertEmailAvailable(email: string, self: { userId?: string; phones?: string[] }): Promise<void> {
    const clean = normalizeEmail(email);
    const { data, error } = await this.supabase
      .from('profiles')
      .select('id, email, phone_number')
      .ilike('email', escapeLike(clean))
      .limit(10);
    if (error) {
      this.logger.warn(`Email availability check failed: ${error.message}`);
      return;
    }
    if (isTakenBy((data as any[]) ?? [], clean, self)) {
      throw new ConflictException(EMAIL_TAKEN_MESSAGE);
    }
  }

  /**
   * An address the learner typed into a form: blank means "no change" (accounts made before email
   * was required can still save the rest of their profile); anything else must be a valid address
   * no other account uses. Returns the stored form, or undefined for no change.
   */
  private async checkedEmailInput(email: string | undefined, userId: string): Promise<string | undefined> {
    if (email === undefined || !email.trim()) return undefined;
    if (!isValidEmail(email)) throw new BadRequestException(EMAIL_INVALID_MESSAGE);
    const clean = normalizeEmail(email);
    await this.assertEmailAvailable(clean, { userId });
    return clean;
  }

  /**
   * A new or changed address starts confirmation again: the email service resets it. The welcome
   * email goes now only if onboarding is finished; otherwise completeOnboarding() sends it.
   */
  private async noteAddress(
    userId: string,
    before: string | null | undefined,
    after: string | null | undefined,
    onboardingDone: boolean,
  ): Promise<void> {
    if (!this.email || !isNewAddress(before, after)) return;
    await this.email.addressChanged(userId, after!.trim(), { sendWelcome: onboardingDone });
  }

  /**
   * Cleans and normalizes phone numbers into E.164 format.
   * Special handling for Sri Lankan numbers: +9477XXXXXXX.
   */
  normalizePhoneNumber(raw: string): string {
    if (!raw) return '';
    let digits = raw.replace(/[^0-9+]/g, '');

    // If starts with 0 (e.g. 0771234567), strip 0 and prepend +94
    if (digits.startsWith('0') && digits.length === 10) {
      digits = '+94' + digits.substring(1);
    } else if (digits.startsWith('94') && !digits.startsWith('+94')) {
      digits = '+' + digits;
    } else if (!digits.startsWith('+')) {
      digits = '+94' + digits;
    }

    return digits;
  }

  private hashOtp(code: string, phone: string): string {
    return crypto
      .createHash('sha256')
      .update(`${phone}:${code}:${otpSalt()}`)
      .digest('hex');
  }

  /**
   * Request an OTP to be sent to a phone number.
   * Strictly writes to public.phone_verifications in Supabase.
   */
  async sendOtp(dto: SendOtpDto) {
    const phone = this.normalizePhoneNumber(dto.phoneNumber);
    if (!phone || phone.length < 10) {
      throw new BadRequestException('Please enter a valid mobile number.');
    }

    // Check if phone belongs to an authorized Admin Test Account (Bypass OTP verification directly into dashboard)
    const config = await this.getAppConfig();
    const cleanPhoneDigits = phone.replace(/\D/g, '');
    const testAccount = (config.testAccounts || []).find((t) => {
      const tDigits = (t.phoneNumber || '').replace(/\D/g, '');
      return tDigits === cleanPhoneDigits;
    });

    if (testAccount) {
      this.logger.log(`[Test Account] Instant dashboard bypass for test user "${testAccount.name}" (${phone})`);
      const userProfile = await this.findOrCreateProfileByPhone(phone);
      const planTier = (testAccount.plan === 'starter' ? 'starter' : 'premium') as any;
      const isPaidTier = planTier !== 'starter';
      const mins = testAccount.minutesBalance || (isPaidTier ? 9999 : 15);
      const hintsAllowance = testAccount.hintsBalance ?? (isPaidTier ? 50 : 0);
      const resetIntervalMs = isPaidTier ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
      const targetResetIso = new Date(Date.now() + resetIntervalMs).toISOString();

      const { error: updateErr } = await this.supabase
        .from('profiles')
        .update({
          display_name: testAccount.name || userProfile.display_name,
          plan_tier: planTier,
          plan_status: 'active',
          billing_cycle: isPaidTier ? 'monthly' : 'daily',
          minutes_balance: Math.max(userProfile.minutes_balance || 0, mins),
          monthly_minutes_allowance: Math.max(userProfile.monthly_minutes_allowance || 0, mins),
          hints_balance: isPaidTier ? Math.max((userProfile as any).hints_balance || 0, hintsAllowance) : hintsAllowance,
          minutes_reset_at: targetResetIso,
          onboarding_completed_at: userProfile.onboarding_completed_at || new Date().toISOString(),
          last_active_step: '/(tabs)/dashboard',
          updated_at: new Date().toISOString(),
        })
        .eq('id', userProfile.id);
      if (updateErr) {
        this.logger.warn(`[Test Account] Failed to sync test profile on sendOtp (${phone}): ${updateErr.message}`);
      }

      userProfile.display_name = testAccount.name || userProfile.display_name;
      userProfile.plan_tier = planTier;
      userProfile.plan_status = 'active';
      userProfile.billing_cycle = isPaidTier ? 'monthly' : 'daily';
      userProfile.minutes_balance = Math.max(userProfile.minutes_balance || 0, mins);
      userProfile.monthly_minutes_allowance = Math.max(userProfile.monthly_minutes_allowance || 0, mins);
      userProfile.minutes_reset_at = targetResetIso;
      userProfile.last_active_step = '/(tabs)/dashboard';
      userProfile.onboarding_completed_at = userProfile.onboarding_completed_at || new Date().toISOString();

      const accessToken = this.generateTokenForUser(userProfile);
      return {
        success: true,
        isTestAccount: true,
        accessToken,
        lastActiveRoute: '/(tabs)/dashboard',
        isCompleted: true,
        user: {
          id: userProfile.id,
          phoneNumber: userProfile.phone_number,
          displayName: testAccount.name || userProfile.display_name,
          planTier: userProfile.plan_tier,
          planStatus: 'active',
          monthlyMinutesAllowance: userProfile.monthly_minutes_allowance,
          minutesBalance: userProfile.minutes_balance,
          lastActiveStep: '/(tabs)/dashboard',
          isCompleted: true,
        },
        message: 'Test account authenticated directly without OTP verification.',
      };
    }

    const now = Date.now();
    const isLoginMode = Boolean(dto.isLoginMode);
    const rawPhone = phone.replace('+', '');
    const { data: existingProfile } = await this.supabase
      .from('profiles')
      .select('id, phone_number')
      .or(`phone_number.eq.${phone},phone_number.eq.${rawPhone}`)
      .limit(1)
      .maybeSingle();

    const isAlreadyRegistered = Boolean(existingProfile);
    const effectiveIsLogin = isLoginMode || isAlreadyRegistered;

    // If user is on the Register page but is already registered, automatically treat as seamless login and dispatch SMS OTP
    if (!isLoginMode && isAlreadyRegistered) {
      this.logger.log(`[sendOtp] Phone ${phone} is already registered in profiles -> auto-routing to Login OTP flow with SMS dispatch.`);
    }

    // If user is in Login mode (isLoginMode), require an existing registered profile before sending an OTP
    if (isLoginMode && !existingProfile) {
      this.logger.log(`[sendOtp] Phone ${phone} has no registered profile in Login mode -> rejecting OTP send.`);
      return {
        success: false,
        notRegistered: true,
        phoneNumber: phone,
        message: 'No account found with this phone number. Please create an account first.',
      };
    }

    // A new sign-up's email must be free: refused here, before an SMS is paid for (checked again at verify)
    if (!isLoginMode && !isAlreadyRegistered && dto.email !== undefined) {
      if (!isValidEmail(dto.email)) throw new BadRequestException(EMAIL_INVALID_MESSAGE);
      await this.assertEmailAvailable(dto.email, { phones: [phone, rawPhone] });
    }

    // 1. Check cooldown (60 seconds) strictly against database
    const { data: recent, error: checkError } = await this.supabase
      .from('phone_verifications')
      .select('created_at, is_verified')
      .eq('phone_number', phone)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (checkError) {
      this.logger.error(`Database query error in phone_verifications: ${checkError.message}`);
      throw new InternalServerErrorException('Database check failed. Please try again.');
    }

    if (recent) {
      const lastCreatedAt = new Date(recent.created_at).getTime();
      const elapsedSec = Math.floor((now - lastCreatedAt) / 1000);
      if (elapsedSec < 60) {
        const waitTime = 60 - elapsedSec;
        throw new HttpException(
          `Please wait ${waitTime} seconds before requesting another code.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    // 2. Dispatch via Active Configured SMS Gateway Provider
    // IMPORTANT: For existing users or in Login mode (effectiveIsLogin === true), ALWAYS use normal SMS OTP (smsProvider) without Telco!
    const gateway = config.smsGateway;
    const isTelco = !effectiveIsLogin && (gateway === 'ideamart' || gateway === 'mspace');
    const expiresAt = new Date(now + 5 * 60 * 1000).toISOString(); // 5 minutes

    if (isTelco) {
      // Dispatch OTP request to IdeaMart (Dialog) or mSpace (Mobitel)
      const pinResult = await this.telcoService.requestPin(phone, config);

      if (pinResult?.status === 'ALREADY_REGISTERED') {
        this.logger.log(`[sendOtp] Telco reported ${phone} is ALREADY_REGISTERED -> dispatching standard SMS login OTP directly.`);
        const code = crypto.randomInt(100000, 999999).toString();
        const otpHash = this.hashOtp(code, phone);
        await this.supabase.from('phone_verifications').insert({
          phone_number: phone,
          otp_hash: otpHash,
          attempts: 0,
          max_attempts: 3,
          is_verified: false,
          expires_at: expiresAt,
        });
        await this.smsProvider.sendOtp(phone, code, config.smsTemplate);
        return {
          success: true,
          alreadyRegistered: true,
          isExistingUser: true,
          cooldownSeconds: 60,
          expiresInSeconds: 300,
          message: 'Welcome back! Your login code has been sent via SMS.',
        };
      }

      const referenceNo = pinResult?.referenceNo;
      if (!referenceNo) {
        throw new HttpException(
          'Mobile operator verification service did not return a valid session. Please try again.',
          HttpStatus.BAD_GATEWAY,
        );
      }

      // Store in otp_hash with TELCO: prefix to ensure it works even if migration 011 columns are not yet present in Supabase
      const telcoOtpHash = `TELCO:${pinResult.provider}:${referenceNo}`;

      // Try inserting with reference_no & telco_provider columns first (if migration 011 has been executed)
      const { error: insertWithColsError } = await this.supabase
        .from('phone_verifications')
        .insert({
          phone_number: phone,
          otp_hash: telcoOtpHash,
          reference_no: referenceNo,
          telco_provider: pinResult.provider,
          attempts: 0,
          max_attempts: 3,
          is_verified: false,
          expires_at: expiresAt,
        });

      if (insertWithColsError) {
        // Fallback: If reference_no column does not exist in schema cache, insert without extra columns
        const { error: fallbackInsertError } = await this.supabase
          .from('phone_verifications')
          .insert({
            phone_number: phone,
            otp_hash: telcoOtpHash,
            attempts: 0,
            max_attempts: 3,
            is_verified: false,
            expires_at: expiresAt,
          });

        if (fallbackInsertError) {
          this.logger.error(`Failed to insert into phone_verifications: ${fallbackInsertError.message}`);
          throw new InternalServerErrorException('Failed to generate verification session in database.');
        }
      }
    } else {
      // Standard SMSAPI flow: generate local cryptographically secure OTP
      const code = crypto.randomInt(100000, 999999).toString();
      const otpHash = this.hashOtp(code, phone);

      const { error: insertError } = await this.supabase
        .from('phone_verifications')
        .insert({
          phone_number: phone,
          otp_hash: otpHash,
          attempts: 0,
          max_attempts: 3,
          is_verified: false,
          expires_at: expiresAt,
        });

      if (insertError) {
        this.logger.error(`Failed to insert into phone_verifications: ${insertError.message}`);
        throw new InternalServerErrorException('Failed to generate verification session in database.');
      }

      await this.smsProvider.sendOtp(phone, code, config.smsTemplate);
    }

    return {
      success: true,
      alreadyRegistered: !isLoginMode && isAlreadyRegistered,
      isExistingUser: isAlreadyRegistered,
      cooldownSeconds: 60,
      expiresInSeconds: 300,
      message: (!isLoginMode && isAlreadyRegistered)
        ? 'Welcome back! We found your account. Your login code has been sent via SMS.'
        : 'Verification code sent successfully.',
    };
  }

  /**
   * Verify an OTP and provision / log-in the user with Starter Plan.
   * Strictly verifies against public.phone_verifications and public.profiles.
   */
  async verifyOtp(dto: VerifyOtpDto) {
    const phone = this.normalizePhoneNumber(dto.phoneNumber);
    const code = (dto.code || '').trim();
    const now = Date.now();

    // Test account fast-path: allow instant verification
    const config = await this.getAppConfig();
    const cleanPhoneDigits = phone.replace(/\D/g, '');
    const testAccount = (config.testAccounts || []).find((t) => {
      const tDigits = (t.phoneNumber || '').replace(/\D/g, '');
      return tDigits === cleanPhoneDigits;
    });

    if (testAccount) {
      const userProfile = await this.findOrCreateProfileByPhone(phone);
      const planTier = (testAccount.plan === 'unlimited' ? 'pro' : testAccount.plan) as any;
      const mins = testAccount.minutesBalance || (testAccount.plan === 'unlimited' ? 9999 : 120);
      const isPaidTier = planTier !== 'starter';
      const resetIntervalMs = isPaidTier ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
      const targetResetIso = new Date(Date.now() + resetIntervalMs).toISOString();

      await this.supabase
        .from('profiles')
        .update({
          display_name: testAccount.name || userProfile.display_name,
          plan_tier: planTier,
          plan_status: 'active',
          billing_cycle: isPaidTier ? 'monthly' : 'daily',
          minutes_balance: Math.max(userProfile.minutes_balance || 0, mins),
          monthly_minutes_allowance: Math.max(userProfile.monthly_minutes_allowance || 0, mins),
          minutes_reset_at: targetResetIso,
          onboarding_completed_at: userProfile.onboarding_completed_at || new Date().toISOString(),
          last_active_step: '/(tabs)/dashboard',
          updated_at: new Date().toISOString(),
        })
        .eq('id', userProfile.id);

      userProfile.display_name = testAccount.name || userProfile.display_name;
      userProfile.plan_tier = planTier;
      userProfile.plan_status = 'active';
      userProfile.billing_cycle = isPaidTier ? 'monthly' : 'daily';
      userProfile.minutes_balance = Math.max(userProfile.minutes_balance || 0, mins);
      userProfile.monthly_minutes_allowance = Math.max(userProfile.monthly_minutes_allowance || 0, mins);
      userProfile.minutes_reset_at = targetResetIso;

      const accessToken = this.generateTokenForUser(userProfile);
      return {
        success: true,
        accessToken,
        isNewUser: false,
        isCompleted: true,
        lastActiveRoute: '/(tabs)/dashboard',
        user: {
          id: userProfile.id,
          phoneNumber: userProfile.phone_number,
          displayName: testAccount.name || userProfile.display_name,
          planTier: planTier,
          planStatus: 'active',
          monthlyMinutesAllowance: userProfile.monthly_minutes_allowance,
          minutesBalance: userProfile.minutes_balance,
          lastActiveStep: '/(tabs)/dashboard',
          isCompleted: true,
        },
      };
    }

    // A new account needs an email no other account uses. Checked before the code is used up, so
    // the learner can fix the address and verify with the same code.
    if (!dto.isLoginMode) {
      const rawPhone = phone.replace('+', '');
      const { data: own } = await this.supabase
        .from('profiles')
        .select('id, email')
        .or(`phone_number.eq.${phone},phone_number.eq.${rawPhone}`)
        .limit(1)
        .maybeSingle();
      if (!(own as { email?: string | null } | null)?.email) {
        if (!dto.email?.trim()) throw new BadRequestException(EMAIL_REQUIRED_MESSAGE);
        if (!isValidEmail(dto.email)) throw new BadRequestException(EMAIL_INVALID_MESSAGE);
        await this.assertEmailAvailable(dto.email, { userId: (own as { id?: string } | null)?.id, phones: [phone, rawPhone] });
      }
    }

    // 1. Fetch latest pending verification record strictly from database
    const { data: record, error: fetchError } = await this.supabase
      .from('phone_verifications')
      .select('*')
      .eq('phone_number', phone)
      .eq('is_verified', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fetchError) {
      this.logger.error(`Database error fetching verification: ${fetchError.message}`);
      throw new InternalServerErrorException('Database verification lookup failed.');
    }

    if (!record) {
      throw new BadRequestException(
        'No active verification request found. Please request a new code.',
      );
    }

    // 2. Check expiration
    const expiryTimestamp = new Date(record.expires_at).getTime();
    if (now > expiryTimestamp) {
      throw new BadRequestException(
        'Verification code has expired. Please request a new one.',
      );
    }

    // 3. Check attempts lockout
    const attempts = record.attempts || 0;
    const maxAttempts = record.max_attempts || 3;
    if (attempts >= maxAttempts) {
      throw new HttpException(
        'Too many failed attempts. For your security, this code is no longer valid. Please request a new code.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Use up one attempt before checking the code. The update only matches if nobody else used this
    // attempt first, so guesses sent at the same time cannot share one.
    const { data: attemptRows, error: attemptError } = await this.supabase
      .from('phone_verifications')
      .update({ attempts: attempts + 1, updated_at: new Date().toISOString() })
      .eq('id', record.id)
      .eq('attempts', attempts)
      .select('id');
    if (attemptError) {
      this.logger.error(`Could not record the OTP attempt: ${attemptError.message}`);
      throw new InternalServerErrorException('Database verification lookup failed.');
    }
    if (!attemptRows || attemptRows.length === 0) {
      throw new HttpException('Please wait a moment and try the code again.', HttpStatus.TOO_MANY_REQUESTS);
    }

    // 4. Verify code via Telco Gateway or local hash
    let rawSubscriberId: string | null = null;
    let telcoProvider: 'ideamart' | 'mspace' | null = null;
    let telcoReferenceNo: string | null = record.reference_no || null;

    if (record.otp_hash?.startsWith('TELCO:')) {
      const parts = record.otp_hash.split(':');
      telcoProvider = (parts[1] as any) || (record.telco_provider as any) || this.telcoService.detectProvider(phone);
      telcoReferenceNo = parts.slice(2).join(':') || record.reference_no;
    } else if (record.reference_no) {
      telcoProvider = (record.telco_provider as any) || this.telcoService.detectProvider(phone);
      telcoReferenceNo = record.reference_no;
    }

    if (telcoReferenceNo) {
      telcoProvider = telcoProvider || this.telcoService.detectProvider(phone);
      const telcoVerify = await this.telcoService.verifyPin(
        telcoProvider!,
        code,
        telcoReferenceNo,
        phone,
        config,
      );
      rawSubscriberId = telcoVerify.subscriberId;
    } else {
      // Verify code hash match for SMSAPI
      const computedHash = this.hashOtp(code, phone);
      if (computedHash !== record.otp_hash) {
        const remaining = maxAttempts - (attempts + 1);

        if (remaining <= 0) {
          throw new HttpException(
            'Too many failed attempts. Please request a new code.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        throw new BadRequestException(
          `Incorrect code. You have ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`,
        );
      }
    }

    // 5. Mark as verified in database
    const { error: verifyUpdateError } = await this.supabase
      .from('phone_verifications')
      .update({
        is_verified: true,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', record.id);

    if (verifyUpdateError) {
      this.logger.error(`Failed to mark OTP as verified in database: ${verifyUpdateError.message}`);
      throw new InternalServerErrorException('Failed to update verification status.');
    }

    // 6. In Login mode, strictly require an existing account and NEVER auto-create a profile
    if (dto.isLoginMode) {
      const rawPhone = phone.replace('+', '');
      const { data: existingLoginProfile } = await this.supabase
        .from('profiles')
        .select('id')
        .or(`phone_number.eq.${phone},phone_number.eq.${rawPhone}`)
        .limit(1)
        .maybeSingle();

      if (!existingLoginProfile) {
        throw new NotFoundException(
          'No account found with this phone number. Please create an account first.',
        );
      }
    }

    // Find or Provision User Profile with Starter Plan (10 min / mo) in database
    const userProfile = await this.findOrCreateProfileByPhone(phone);

    // If Telco carrier billing was verified, save the raw unformatted subscriberId
    if (rawSubscriberId) {
      const { error: profileUpdateError } = await this.supabase
        .from('profiles')
        .update({
          telco_provider: telcoProvider,
          telco_subscriber_id: rawSubscriberId,
          telco_reference_no: telcoReferenceNo,
          plan_status: 'active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', userProfile.id);

      if (profileUpdateError) {
        // Fallback: If migration 011 columns are not yet present in Supabase, update plan_status only
        await this.supabase
          .from('profiles')
          .update({
            plan_status: 'active',
            updated_at: new Date().toISOString(),
          })
          .eq('id', userProfile.id);
      }

      userProfile.telco_provider = telcoProvider as any;
      userProfile.telco_subscriber_id = rawSubscriberId;
      userProfile.telco_status = 'ACTIVE';
      userProfile.plan_status = 'active';
    }

    // 7. Generate bearer access token
    const accessToken = this.generateTokenForUser(userProfile);

    // Persist display_name if provided from registration step
    if (dto.displayName && dto.displayName.trim() && !userProfile.display_name) {
      userProfile.display_name = dto.displayName.trim();
      this.supabase
        .from('profiles')
        .update({ display_name: userProfile.display_name, updated_at: new Date().toISOString() })
        .eq('id', userProfile.id)
        .then(() => { });
    }

    // Persist the email from the registration step (checked as free above). A login never sets it.
    if (!dto.isLoginMode && dto.email && dto.email.trim() && !userProfile.email) {
      userProfile.email = normalizeEmail(dto.email);
      this.supabase
        .from('profiles')
        .update({ email: userProfile.email, updated_at: new Date().toISOString() })
        .eq('id', userProfile.id)
        .then(({ error }: { error: unknown }) => {
          if (!error) void this.noteAddress(userProfile.id, null, userProfile.email, !!userProfile.onboarding_completed_at);
        });
    }

    // Logging in never finishes onboarding: a learner who left mid-way resumes at the step they reached
    const isCompleted = !!userProfile.onboarding_completed_at;
    const lastActiveRoute = resolveResumeRoute(userProfile);
    if (isCompleted && userProfile.last_active_step !== DASHBOARD_ROUTE) {
      userProfile.last_active_step = DASHBOARD_ROUTE;
      this.supabase
        .from('profiles')
        .update({ last_active_step: DASHBOARD_ROUTE, updated_at: new Date().toISOString() })
        .eq('id', userProfile.id)
        .then(() => { });
    }

    const hasTelcoSub = Boolean(userProfile.telco_subscriber_id || rawSubscriberId);
    const isTelcoLocked = userProfile.telco_status === 'UNSUBSCRIBED';

    return {
      success: true,
      accessToken,
      isNewUser: !userProfile.onboarding_completed_at,
      isCompleted,
      lastActiveRoute,
      onboarding: onboardingStatus(userProfile),
      user: {
        id: userProfile.id,
        phoneNumber: userProfile.phone_number,
        displayName: userProfile.display_name,
        email: userProfile.email || null,
        planTier: userProfile.plan_tier,
        planStatus: userProfile.plan_status,
        monthlyMinutesAllowance: userProfile.monthly_minutes_allowance,
        addOnMinutesBalance: userProfile.add_on_minutes_balance || 0,
        minutesBalance: userProfile.minutes_balance,
        minutesResetAt: userProfile.minutes_reset_at,
        level: userProfile.level,
        nativeLanguage: userProfile.native_language,
        lastActiveStep: lastActiveRoute,
        goal: userProfile.goal,
        challenge: userProfile.challenge,
        employmentStatus: userProfile.employment_status,
        dailyGoalMinutes: userProfile.daily_goal_minutes,
        isCompleted,
        telcoProvider: userProfile.telco_provider || null,
        telcoStatus: userProfile.telco_status || (hasTelcoSub ? 'ACTIVE' : null),
        hasTelcoSubscription: hasTelcoSub,
        // An ended campaign Pro Pass is 'expired' on the Starter tier: a normal Starter user, not locked
        isSubscriptionLocked:
          isTelcoLocked ||
          userProfile.plan_status === 'past_due' ||
          (userProfile.plan_status === 'expired' && userProfile.plan_tier !== 'starter'),
        isGracePeriodActive: false,
        gracePeriodEndDate: null,
      },
    };
  }

  /**
   * Ensures an auth.users record exists before creating public.profiles record,
   * satisfying the profiles_id_fkey foreign key constraint.
   * Guarantees 1 phone number maps to exactly 1 auth.users record.
   */
  private async getOrCreateAuthUserId(phone: string): Promise<string> {
    const rawDigits = phone.replace('+', '');
    try {
      const { data: createData, error: createError } = await this.supabase.auth.admin.createUser({
        phone: phone,
        phone_confirm: true,
        user_metadata: { phone_number: phone },
      });

      if (createData?.user?.id) {
        return createData.user.id;
      }
      if (createError) {
        this.logger.warn(`auth.admin.createUser note for ${phone}: ${createError.message}`);
      }
    } catch (err: any) {
      this.logger.warn(`auth.admin.createUser note: ${err?.message}`);
    }

    // If user already exists in auth.users, scan across all pages (1000/page) to find their existing ID
    try {
      let page = 1;
      const perPage = 1000;
      while (true) {
        const { data: listData, error: listErr } = await this.supabase.auth.admin.listUsers({ page, perPage });
        if (listErr) {
          this.logger.warn(`auth.admin.listUsers error on page ${page}: ${listErr.message}`);
          break;
        }
        const users = listData?.users || [];
        const existing = users.find(
          (u) =>
            u.phone === phone ||
            u.phone === rawDigits ||
            u.user_metadata?.phone_number === phone ||
            u.user_metadata?.phone_number === rawDigits,
        );
        if (existing?.id) {
          return existing.id;
        }
        if (users.length < perPage) {
          break;
        }
        page++;
      }
    } catch (listErr: any) {
      this.logger.warn(`Error scanning auth users for existing phone: ${listErr?.message}`);
    }

    throw new InternalServerErrorException('Unable to provision authentication user.');
  }

  /**
   * Internal helper: Finds existing user by phone or provisions new profile strictly in Supabase.
   * Strictly enforces that 1 phone number maps to exactly 1 user profile in public.profiles.
   */
  private async findOrCreateProfileByPhone(phone: string): Promise<UserProfileData> {
    const nextMonthIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const cleanPhone = this.normalizePhoneNumber(phone);
    const rawPhone = cleanPhone.replace('+', '');

    // 1. Strictly look up existing profile by clean E.164 phone or un-prefixed digits
    const { data: existing, error: findError } = await this.supabase
      .from('profiles')
      .select('*')
      .or(`phone_number.eq.${cleanPhone},phone_number.eq.${rawPhone}`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (findError) {
      this.logger.error(`Database error querying profiles: ${findError.message}`);
      throw new InternalServerErrorException('Database profile lookup failed.');
    }

    if (existing) {
      // Ensure phone_number is standardized to clean E.164 format
      if (existing.phone_number !== cleanPhone) {
        await this.supabase
          .from('profiles')
          .update({ phone_number: cleanPhone, updated_at: new Date().toISOString() })
          .eq('id', existing.id);
        existing.phone_number = cleanPhone;
      }
      return await this.checkAndResetMonthlyQuota(existing as UserProfileData);
    }

    // 2. Provision or retrieve matching user in auth.users
    const userId = await this.getOrCreateAuthUserId(cleanPhone);

    // 3. Check if a profile was already created under this userId (e.g. from Google or previous setup)
    const { data: existingByUserId } = await this.supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (existingByUserId) {
      await this.supabase
        .from('profiles')
        .update({ phone_number: cleanPhone, updated_at: new Date().toISOString() })
        .eq('id', userId);
      existingByUserId.phone_number = cleanPhone;
      return await this.checkAndResetMonthlyQuota(existingByUserId as UserProfileData);
    }

    // 4. Provision fresh profile
    const nextResetIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const newProfile = {
      id: userId,
      phone_number: cleanPhone,
      display_name: null,
      level: 'Intermediate',
      goal: null,
      challenge: null,
      plan_tier: 'starter',
      plan_status: 'active',
      billing_cycle: 'daily',
      monthly_minutes_allowance: 5,
      add_on_minutes_balance: 0,
      minutes_balance: 5,
      minutes_reset_at: nextResetIso,
      native_language: 'sinhala',
      employment_status: null,
      daily_goal_minutes: 5,
      baseline_fluency_score: 0,
      baseline_grammar_score: 0,
      baseline_pronunciation_score: 0,
      last_active_step: '/onboarding/goal',
      onboarding_completed_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    let { data: created, error: insertErr } = await this.supabase
      .from('profiles')
      .insert(newProfile)
      .select()
      .single();

    // Fallback: If DB check constraint doesn't allow 'daily' yet, fall back to 'monthly'
    if (insertErr && (insertErr.message?.includes('profiles_billing_cycle_check') || insertErr.code === '23514')) {
      this.logger.warn(
        "DB constraint 'profiles_billing_cycle_check' does not allow 'daily' yet. Falling back to 'monthly'. Run migration 012 in Supabase.",
      );
      const fallbackProfile = { ...newProfile, billing_cycle: 'monthly' as const };
      const fallbackResult = await this.supabase
        .from('profiles')
        .insert(fallbackProfile)
        .select()
        .single();
      created = fallbackResult.data;
      insertErr = fallbackResult.error;
    }

    if (insertErr || !created) {
      // If error is unique constraint violation (another concurrent process already claimed this phone), fetch that profile
      if (
        insertErr?.code === '23505' ||
        insertErr?.message?.includes('duplicate key') ||
        insertErr?.message?.includes('unique')
      ) {
        const { data: duplicateProfile } = await this.supabase
          .from('profiles')
          .select('*')
          .eq('phone_number', cleanPhone)
          .maybeSingle();
        if (duplicateProfile) {
          return await this.checkAndResetMonthlyQuota(duplicateProfile as UserProfileData);
        }
      }
      this.logger.error(`Database error inserting new profile: ${insertErr?.message}`);
      throw new InternalServerErrorException('Failed to create user account in database.');
    }

    return created as UserProfileData;
  }

  /**
   * Automatically refreshes quota balance if user crossed their reset date.
   * Starter tier refreshes 5 minutes daily (every 24h).
   * Paid tiers refresh their allowance monthly.
   */
  private async checkAndResetMonthlyQuota(profile: UserProfileData): Promise<UserProfileData> {
    if (!profile.minutes_reset_at) return profile;

    const isStarter = (profile.plan_tier || 'starter') === 'starter';
    const resetDate = new Date(profile.minutes_reset_at).getTime();
    const now = Date.now();

    if (now >= resetDate) {
      // 24 hours for daily starter, 90 days for quarterly 3-months-pro, 30 days for monthly paid plans
      const isQuarterly = profile.billing_cycle === 'quarterly';
      const intervalMs = isStarter
        ? 24 * 60 * 60 * 1000
        : isQuarterly
          ? 90 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000;
      const nextResetIso = new Date(now + intervalMs).toISOString();
      let endedPaidPlan = false;

      // If user's recurring subscription failed (past_due) or was canceled:
      // Do NOT grant paid minutes without successful payment deduction.
      if (!isStarter && profile.plan_status !== 'active') {
        if (profile.plan_status === 'canceled') {
          // Revert to free starter tier if subscription ended
          profile.plan_tier = 'starter';
          profile.monthly_minutes_allowance = 5;
          profile.minutes_balance = 5 + (profile.add_on_minutes_balance || 0);
          endedPaidPlan = true;
        } else if (profile.plan_status === 'past_due') {
          // Freeze paid tier quota until recurring charge is successfully captured
          profile.minutes_balance = 0 + (profile.add_on_minutes_balance || 0);
        }
      } else if (!isStarter) {
        // Premium (any paid tier): minutes are unlimited, nothing to refill. Monthly hints are
        // refilled by the renewal charge, not here, so they are only given after payment.
        profile.minutes_balance = profile.add_on_minutes_balance || 0;
      } else {
        const baseAllowance = 5;
        profile.monthly_minutes_allowance = baseAllowance;
        const updatedBalance = baseAllowance + (profile.add_on_minutes_balance || 0);
        profile.minutes_balance = updatedBalance;
      }

      profile.minutes_reset_at = nextResetIso;

      const resetUpdate = {
        plan_tier: profile.plan_tier,
        minutes_balance: profile.minutes_balance,
        monthly_minutes_allowance: profile.monthly_minutes_allowance,
        minutes_reset_at: nextResetIso,
        updated_at: new Date().toISOString(),
      };
      let { error: resetError } = await this.supabase
        .from('profiles')
        // Monthly Premium hints end with the plan; bought hints stay.
        .update(endedPaidPlan ? { ...resetUpdate, hints_balance: 0 } : resetUpdate)
        .eq('id', profile.id);
      if (resetError && endedPaidPlan) {
        ({ error: resetError } = await this.supabase.from('profiles').update(resetUpdate).eq('id', profile.id));
      }
      if (endedPaidPlan) (profile as any).hints_balance = 0;

      if (resetError) {
        this.logger.warn(`Failed to update quota reset in DB: ${resetError.message}`);
      }
    }

    return profile;
  }

  /**
   * Issues signed HMAC-SHA256 JWT token for authenticated requests.
   */
  private generateTokenForUser(user: UserProfileData): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: user.id,
        phone: user.phone_number,
        plan: user.plan_tier,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60, // 30 days
      }),
    ).toString('base64url');

    return `${header}.${payload}.${signTokenParts(header, payload)}`;
  }


  private readonly revokedTokens = new Map<string, number>();

  /**
   * Revokes / blacklists an access token upon user logout so it can no longer be used.
   */
  revokeToken(token?: string): { success: boolean } {
    if (!token) return { success: true };
    const clean = token.replace(/^Bearer\s+/i, '').trim();
    if (!clean) return { success: true };

    const tokenHash = crypto.createHash('sha256').update(clean).digest('hex');
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    this.revokedTokens.set(tokenHash, Date.now() + thirtyDaysMs);
    this.storeRevokedToken(tokenHash, Date.now() + thirtyDaysMs);

    // Prune expired blacklist entries if map grows
    if (this.revokedTokens.size > 5000) {
      const now = Date.now();
      for (const [k, exp] of this.revokedTokens.entries()) {
        if (exp <= now) {
          this.revokedTokens.delete(k);
        }
      }
    }

    return { success: true };
  }

  /** Keeps a logout across restarts. Best effort: this process already refuses the token. */
  private storeRevokedToken(tokenHash: string, expiresAtMs: number): void {
    void (async () => {
      const { error } = await this.supabase
        .from('revoked_tokens')
        .upsert({ token_hash: tokenHash, expires_at: new Date(expiresAtMs).toISOString() });
      if (error) this.logger.warn(`Could not store the logout: ${error.message}`);
    })().catch((e: any) => this.logger.warn(`Could not store the logout: ${e?.message}`));
  }

  /** Loads logouts made before this process started. */
  async loadRevokedTokens(): Promise<void> {
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.supabase
        .from('revoked_tokens')
        .select('token_hash, expires_at')
        .gt('expires_at', new Date().toISOString())
        .order('token_hash')
        .range(from, from + pageSize - 1);
      if (error) {
        this.logger.warn(`Could not load earlier logouts: ${error.message}`);
        return;
      }
      for (const row of data || []) this.revokedTokens.set(row.token_hash, new Date(row.expires_at).getTime());
      if (!data || data.length < pageSize) return;
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.loadRevokedTokens().catch((e: any) => this.logger.warn(`Could not load earlier logouts: ${e?.message}`));
  }

  /**
   * Decodes and validates token returning user ID with strict HMAC-SHA256 signature verification
   * and revoked-token blacklist check.
   */
  validateAuthToken(token: string): string {
    if (!token) throw new BadRequestException('Authorization token required');
    const clean = token.replace(/^Bearer\s+/i, '').trim();

    // Check if token was explicitly revoked via logout
    const tokenHash = crypto.createHash('sha256').update(clean).digest('hex');
    const revokedExp = this.revokedTokens.get(tokenHash);
    if (revokedExp && revokedExp > Date.now()) {
      throw new UnauthorizedException('Session has been logged out. Please sign in again.');
    }

    // Strictly verify signed 3-part JWT
    const parts = clean.split('.');
    if (parts.length === 3) {
      const [header, payload, signature] = parts;
      if (hasValidTokenSignature(header, payload, signature)) {
        let decoded: any;
        try {
          decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
        } catch {
          throw new UnauthorizedException('Malformed token payload');
        }
        if (decoded.exp && Math.floor(Date.now() / 1000) > decoded.exp) {
          throw new UnauthorizedException('Authentication token has expired');
        }
        if (decoded.sub) return decoded.sub;
      }
    }

    throw new UnauthorizedException('Invalid or forged authentication token');
  }

  private readonly ipRateLimitMap = new Map<string, number[]>();

  /**
   * Sliding-window IP rate limiter to prevent OTP/SMS flooding and brute-force attacks.
   */
  checkIpRateLimit(
    ip: string,
    bucket: 'otp_send' | 'otp_verify' | 'admin_login',
    maxRequests: number,
    windowMs: number,
  ): void {
    const cleanIp = (ip || 'unknown').split(',')[0].trim();
    if (!cleanIp || cleanIp === '127.0.0.1' || cleanIp === '::1') return;

    const key = `${bucket}:${cleanIp}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (this.ipRateLimitMap.get(key) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= maxRequests) {
      this.logger.warn(`[RateLimit] Blocked ${bucket} from IP ${cleanIp} (${timestamps.length}/${maxRequests} in window)`);
      throw new HttpException(
        'Too many requests from your network. Please wait a few minutes and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    timestamps.push(now);
    this.ipRateLimitMap.set(key, timestamps);

    // Periodic cleanup if map grows large
    if (this.ipRateLimitMap.size > 2000) {
      for (const [k, list] of this.ipRateLimitMap.entries()) {
        const active = list.filter((ts) => ts > cutoff);
        if (active.length === 0) {
          this.ipRateLimitMap.delete(k);
        } else {
          this.ipRateLimitMap.set(k, active);
        }
      }
    }
  }

  /**
   * Authenticates Admin Portal login and issues a signed HMAC-SHA256 admin JWT.
   */
  loginAdmin(usernameInput: string, passwordInput: string): { success: boolean; token: string; username: string } {
    const normalizedUser = (usernameInput || '').trim().toLowerCase();
    const normalizedPass = (passwordInput || '').trim();

    if (!checkAdminCredentials(normalizedUser, normalizedPass, process.env)) {
      throw new UnauthorizedException('Invalid admin username or password.');
    }

    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: normalizedUser,
        role: 'admin',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60, // 7 days
      }),
    ).toString('base64url');

    return {
      success: true,
      token: `${header}.${payload}.${signTokenParts(header, payload)}`,
      username: normalizedUser,
    };
  }

  /**
   * Validates an admin token from x-admin-token or Authorization header.
   */
  validateAdminToken(token: string): boolean {
    return isValidAdminToken(token, process.env);
  }

  /**
   * The phone number is the login, so it only changes through an SMS code. Saving an unverified one
   * let an account claim a number before its real owner signed up.
   */
  private async assertPhoneUnchanged(userId: string, phoneInput: string): Promise<void> {
    const { data } = await this.supabase.from('profiles').select('phone_number').eq('id', userId).maybeSingle();
    const current = (data as { phone_number?: string | null } | null)?.phone_number || '';
    if (this.normalizePhoneNumber(phoneInput.trim()) === this.normalizePhoneNumber(current)) return;
    throw new BadRequestException('Your phone number is your login and cannot be changed here. Please contact support.');
  }

  /**
   * Persists onboarding choices directly into public.profiles in Supabase.
   */
  async savePreferences(userId: string, dto: SavePreferencesDto) {
    // Saves answers only: onboarding is finished by completeOnboarding(), never here
    const updates: any = {
      updated_at: new Date().toISOString(),
    };

    if (dto.displayName !== undefined) updates.display_name = dto.displayName.trim();
    if (dto.phoneNumber !== undefined && dto.phoneNumber.trim()) {
      await this.assertPhoneUnchanged(userId, dto.phoneNumber);
    }
    if (dto.nativeLanguage !== undefined) updates.native_language = dto.nativeLanguage;
    if (dto.level !== undefined) updates.level = dto.level;
    if (dto.goal !== undefined) updates.goal = dto.goal;
    if (dto.challenge !== undefined) updates.challenge = dto.challenge;
    if (dto.employmentStatus !== undefined) updates.employment_status = dto.employmentStatus;
    if (dto.dailyGoalMinutes !== undefined) updates.daily_goal_minutes = dto.dailyGoalMinutes;
    if (dto.aiCorrectionMode !== undefined) updates.ai_correction_mode = dto.aiCorrectionMode;
    if (dto.languageMode !== undefined) updates.language_mode = dto.languageMode;
    if (dto.callSettings !== undefined) updates.call_settings = dto.callSettings;

    if (dto.baselineScores) {
      if (dto.baselineScores.overall !== undefined) {
        updates.baseline_fluency_score = dto.baselineScores.fluency || dto.baselineScores.overall;
        updates.baseline_grammar_score = dto.baselineScores.grammar || dto.baselineScores.overall;
        updates.baseline_pronunciation_score = dto.baselineScores.pronunciation || dto.baselineScores.overall;
      }
    }

    // Blank leaves the address as it is; anything else must be valid and not another account's
    const email = await this.checkedEmailInput(dto.email, userId);
    const emailBefore = email !== undefined ? await this.storedEmail(userId) : undefined;
    const updatesWithCols = {
      ...updates,
      ...(email !== undefined ? { email } : {}),
      ...(dto.avatarUrl !== undefined ? { avatar_url: dto.avatarUrl } : {}),
    };

    let { data, error } = await this.supabase
      .from('profiles')
      .update(updatesWithCols)
      .eq('id', userId)
      .select()
      .single();

    // Another account took the address between the check and the write (unique index, 047)
    if (error?.code === UNIQUE_VIOLATION) throw new ConflictException(EMAIL_TAKEN_MESSAGE);

    if (error && (email !== undefined || dto.avatarUrl !== undefined)) {
      // Fallback if migration 013 columns are not yet present in public.profiles
      const fallback = await this.supabase
        .from('profiles')
        .update(updates)
        .eq('id', userId)
        .select()
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error || !data) {
      this.logger.error(`Database error saving preferences: ${error?.message}`);
      throw new InternalServerErrorException('Failed to save user preferences in database.');
    }
    if (emailBefore !== undefined) await this.noteAddress(userId, emailBefore, data.email, !!data.onboarding_completed_at);

    return {
      success: true,
      profile: {
        ...data,
        email: data.email ?? email,
        avatar_url: data.avatar_url ?? dto.avatarUrl,
      },
    };
  }

  /**
   * Records the onboarding step the learner reached (and their answers so far), so closing the app
   * or logging in elsewhere resumes there. Never finishes onboarding (see completeOnboarding), and
   * once onboarding is finished the step is no longer changed.
   */
  async updateStep(userId: string, stepOrDto: string | UpdateStepDto) {
    const dto: UpdateStepDto = typeof stepOrDto === 'string' ? { step: stepOrDto } : stepOrDto;
    const step = dto.step;
    const nowIso = new Date().toISOString();

    const { data: progress, error: readError } = await this.supabase
      .from('profiles')
      .select('onboarding_completed_at')
      .eq('id', userId)
      .maybeSingle();
    if (readError) {
      this.logger.error(`Failed to read onboarding progress: ${readError.message}`);
      throw new InternalServerErrorException('Failed to update step in database.');
    }
    const completed = !!progress?.onboarding_completed_at;

    const updates: Record<string, any> = { updated_at: nowIso };
    if (!completed && isOnboardingStep(step)) {
      updates.last_active_step = step;
    }
    if (dto.displayName && dto.displayName.trim()) {
      updates.display_name = dto.displayName.trim();
    }
    if (dto.nativeLanguage) {
      updates.native_language = dto.nativeLanguage;
    }
    if (dto.level) {
      updates.level = dto.level;
    }
    if (dto.goal) {
      updates.goal = dto.goal;
    }
    if (dto.challenge) {
      updates.challenge = dto.challenge;
    }
    if (dto.employmentStatus) {
      updates.employment_status = dto.employmentStatus;
    }
    if (typeof dto.dailyGoalMinutes === 'number' && dto.dailyGoalMinutes > 0) {
      updates.daily_goal_minutes = dto.dailyGoalMinutes;
    }
    if (dto.aiCorrectionMode) {
      updates.ai_correction_mode = dto.aiCorrectionMode;
    }
    if (dto.languageMode) {
      updates.language_mode = dto.languageMode;
    }

    let { error } = await this.supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId);

    if (error && (updates.ai_correction_mode !== undefined || (updates as any).language_mode !== undefined)) {
      // Graceful fallback in case database column is not migrated yet
      const fallbackUpdates = { ...updates };
      delete fallbackUpdates.ai_correction_mode;
      delete (fallbackUpdates as any).language_mode;
      const retry = await this.supabase
        .from('profiles')
        .update(fallbackUpdates)
        .eq('id', userId);
      error = retry.error;
    }

    if (error) {
      this.logger.error(`Failed to update last_active_step in database: ${error.message}`);
      throw new InternalServerErrorException('Failed to update step in database.');
    }

    return { success: true, step: updates.last_active_step ?? null, isCompleted: completed };
  }

  /**
   * The learner finished onboarding (the plan screen's final buttons). The only place that sets
   * onboarding_completed_at. The first time only, it sends the welcome email; calling it again
   * changes nothing.
   */
  async completeOnboarding(userId: string): Promise<{ success: true; onboarding: { completed: true; resumeRoute: string } }> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.supabase
      .from('profiles')
      .update({ onboarding_completed_at: nowIso, last_active_step: DASHBOARD_ROUTE, updated_at: nowIso })
      .eq('id', userId)
      .is('onboarding_completed_at', null)
      .select('id, email')
      .maybeSingle();

    if (error) {
      this.logger.error(`Failed to complete onboarding: ${error.message}`);
      throw new InternalServerErrorException('Failed to complete onboarding.');
    }

    // A row came back only when this call finished onboarding (not on a repeat)
    if (data) {
      this.logger.log(`Onboarding completed for ${userId}`);
      const email = (data as { email?: string | null }).email;
      if (this.email && email) {
        await this.email.onboardingFinished(userId, email).catch((err: any) =>
          this.logger.warn(`Welcome email after onboarding failed for ${userId}: ${err?.message}`),
        );
      }
    }

    return { success: true, onboarding: { completed: true, resumeRoute: DASHBOARD_ROUTE } };
  }

  /**
   * Logs a user click, interaction, or milestone event during onboarding.
   * Persists to both public.onboarding_events table and profiles.onboarding_flow JSONB.
   */
  async logOnboardingEvent(userId: string, dto: LogOnboardingEventDto) {
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }

    const nowIso = new Date().toISOString();
    const eventRecord = {
      user_id: userId,
      event_name: dto.event,
      step: dto.step,
      action: dto.action || 'click',
      metadata: dto.metadata || {},
      created_at: nowIso,
    };

    // 1. Insert into onboarding_events table (graceful fail-safe if table doesn't exist yet)
    try {
      await this.supabase.from('onboarding_events').insert(eventRecord);
    } catch (err: any) {
      this.logger.warn(`Could not insert into onboarding_events: ${err?.message}`);
    }

    // 2. (Removed) Appending to profiles.onboarding_flow: it read the user's whole JSON array,
    // appended one click and wrote it all back (2 extra round trips + a growing payload on
    // every event). onboarding_events above is the source of truth; the admin view already
    // reads onboarding_events first and only falls back to onboarding_flow for old users.

    return { success: true };
  }

  /**
   * Retrieves user profile strictly from database with up-to-date quotas.
   * Explicitly lists columns to avoid downloading large JSONB blobs (such as onboarding_flow).
   */
  async getProfile(userId: string): Promise<UserProfileData> {
    const coreCols = [
      'id', 'phone_number', 'display_name', 'email', 'avatar_url', 'level',
      'goal', 'challenge', 'plan_tier', 'plan_status', 'billing_cycle',
      'monthly_minutes_allowance', 'add_on_minutes_balance', 'minutes_balance',
      'minutes_reset_at', 'native_language', 'employment_status', 'daily_goal_minutes',
      'baseline_fluency_score', 'baseline_grammar_score', 'baseline_pronunciation_score',
      'last_active_step', 'onboarding_completed_at', 'created_at', 'updated_at',
      'telco_provider', 'telco_subscriber_id', 'telco_reference_no',
      'active_promo_code', 'ai_correction_mode', 'call_settings'
      // telco_status / has_telco_subscription / is_subscription_locked / is_grace_period_active /
      // grace_period_end are computed below, not columns. Selecting them made every call fail
      // and retry with the fallback list (2 round-trips per /auth/me, and telco fields dropped).
    ].join(', ');
    const cols = this.profileLanguageModeMissing ? coreCols : `${coreCols}, language_mode`;

    let { data, error }: { data: any; error: any } = await (this.supabase
      .from('profiles')
      .select(cols)
      .eq('id', userId)
      .maybeSingle() as any);

    const isMissingColumnError = (err: any) =>
      Boolean(err && (err.code === 'PGRST204' || err.code === '42703' || /column .* does not exist/i.test(err.message || '')));

    // language_mode is optional in some databases; retry with coreCols first so telco/promo columns are not dropped
    if (isMissingColumnError(error) && !this.profileLanguageModeMissing && /language_mode/i.test(error.message || '')) {
      this.profileLanguageModeMissing = true;
      const retry: { data: any; error: any } = await (this.supabase
        .from('profiles')
        .select(coreCols)
        .eq('id', userId)
        .maybeSingle() as any);
      data = retry.data;
      error = retry.error;
    }

    if (isMissingColumnError(error)) {
      const basicCols = 'id, phone_number, display_name, email, avatar_url, level, goal, challenge, plan_tier, plan_status, billing_cycle, monthly_minutes_allowance, add_on_minutes_balance, minutes_balance, minutes_reset_at, native_language, employment_status, daily_goal_minutes, baseline_fluency_score, baseline_grammar_score, baseline_pronunciation_score, last_active_step, onboarding_completed_at, created_at, updated_at';
      const fallback: { data: any; error: any } = await (this.supabase
        .from('profiles')
        .select(basicCols)
        .eq('id', userId)
        .maybeSingle() as any);
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      this.logger.error(`Database error in getProfile: ${error.message}`);
      throw new InternalServerErrorException('Database error fetching user profile.');
    }

    if (!data) {
      throw new NotFoundException('User profile not found in database.');
    }

    if (data) {
      delete (data as any).onboarding_flow;
    }

    // Auto-heal: a learner who finished onboarding keeps the dashboard as their step. Reading the
    // profile never finishes onboarding (only completeOnboarding does).
    if (data.onboarding_completed_at && data.last_active_step !== DASHBOARD_ROUTE) {
      data.last_active_step = DASHBOARD_ROUTE;
      this.supabase
        .from('profiles')
        .update({ last_active_step: DASHBOARD_ROUTE, updated_at: new Date().toISOString() })
        .eq('id', userId)
        .then(() => { });
    }

    // Auto-heal: If user is on Pro with an active promo code/pass but plan_status was 'active', ensure it's marked as 'trialing'
    if (data.plan_tier === 'pro' && data.plan_status === 'active' && data.active_promo_code) {
      try {
        if (!(await this.hasActivePaidSubscription(userId))) {
          data.plan_status = 'trialing';
          this.supabase
            .from('profiles')
            .update({
              plan_status: 'trialing',
              updated_at: new Date().toISOString(),
            })
            .eq('id', userId)
            .then(() => { });
        }
      } catch { }
    }

    // Auto-expire trialing Pro Pass if 3 days have elapsed
    if (
      data.plan_status === 'trialing' &&
      data.minutes_reset_at &&
      new Date(data.minutes_reset_at) <= new Date()
    ) {
      if (await this.hasActivePaidSubscription(userId)) {
        // Bought Pro while a pass was active: never downgrade a paying user
        data.plan_status = 'active';
        data.active_promo_code = null;
        await this.supabase
          .from('profiles')
          .update({ plan_status: 'active', active_promo_code: null, updated_at: new Date().toISOString() })
          .eq('id', userId);
      } else {
        // Pass ended: back to Starter. Telco subscribers stay 'active' (their telco Starter sub continues).
        const endStatus = trialEndStatus(data);
        data.plan_tier = 'starter';
        data.plan_status = endStatus;
        this.supabase
          .from('profiles')
          .update({
            plan_tier: 'starter',
            plan_status: endStatus,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId)
          .then(() => { });
      }
    }

    const profile = await this.checkAndResetMonthlyQuota(data as any as UserProfileData);

    const hasTelco = Boolean(profile.telco_subscriber_id);
    const isTelcoUnsubscribed = hasTelco && profile.plan_status === 'canceled';
    const telcoStatus = hasTelco ? (isTelcoUnsubscribed ? 'UNSUBSCRIBED' : 'ACTIVE') : null;

    let isSubscriptionLocked = false;
    let isGracePeriodActive = false;
    let gracePeriodEnd: string | null = null;
    let lastPaymentFailureReason: string | null = null;

    if (profile.plan_status === 'past_due') {
      // Immediate lock from the very first failed subscription deduction
      isSubscriptionLocked = true;
      try {
        const { data: failedOrder } = await this.supabase
          .from('orders')
          .select('raw_payload')
          .eq('user_id', userId)
          .eq('order_type', 'subscription_renewal')
          .eq('status', 'failed')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        const raw = failedOrder?.raw_payload as any;
        lastPaymentFailureReason = raw
          ? raw.friendlyReason || formatPaymentFailureReason(raw.rawError || raw.msg, raw)
          : formatPaymentFailureReason();
      } catch {
        lastPaymentFailureReason = formatPaymentFailureReason();
      }
    } else if (hasTelco && isTelcoUnsubscribed) {
      isSubscriptionLocked = true;
    } else if (profile.plan_tier !== 'starter' && profile.plan_status === 'canceled') {
      // User cancelled a paid Pro/Premium subscription. Check if within grace period
      try {
        const { data: sub } = await this.supabase
          .from('subscriptions')
          .select('next_billing_date, status')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (sub?.next_billing_date) {
          const endDate = new Date(sub.next_billing_date).getTime();
          if (endDate > Date.now()) {
            isGracePeriodActive = true;
            gracePeriodEnd = sub.next_billing_date;
            isSubscriptionLocked = false;
          } else {
            // Period has expired!
            isSubscriptionLocked = true;
          }
        } else {
          isSubscriptionLocked = true;
        }
      } catch {
        // fallback safely
      }
    }

    profile.telco_status = telcoStatus;
    profile.has_telco_subscription = hasTelco;
    profile.is_subscription_locked = isSubscriptionLocked;
    profile.is_grace_period_active = isGracePeriodActive;
    profile.grace_period_end = gracePeriodEnd;
    profile.last_payment_failure_reason = lastPaymentFailureReason;

    return profile;
  }

  /**
   * One learner's all-time XP, computed fresh (not from the 5-minute leaderboard cache) through
   * the shared XP calculator (common/xp-calculator.ts), so it matches rank and leaderboards.
   */
  async getUserTotalXp(userId: string): Promise<number> {
    if (!this.supabase || !userId) return 0;
    const [progressRes, sessionsRes, eventsRes] = await Promise.all([
      this.supabase
        .from('user_roadmap_progress')
        .select('id, roadmap_level_id, level_number, status, is_passed, xp_earned')
        .eq('user_id', userId),
      this.supabase.from('sessions').select('duration_seconds, roadmap_level_id').eq('user_id', userId),
      this.supabase.from('xp_events').select('amount').eq('user_id', userId),
    ]);

    return (
      computeXpByUser(
        {
          progressRows: progressRes.data || [],
          sessionRows: sessionsRes.data || [],
          xpEventRows: eventsRes.error ? [] : eventsRes.data || [],
        },
        0,
        userId,
      ).allTime.get(userId) || 0
    );
  }

  private hasActivePaidSubscription(userId: string): Promise<boolean> {
    return hasActivePaidSubscription(this.supabase, userId);
  }

  /** Guided tours this learner has seen; [] if none or the column is missing (before migration 030). */
  async getToursSeen(userId: string): Promise<string[]> {
    if (!this.supabase) return [];
    try {
      const { data, error } = await this.supabase.from('profiles').select('tours_seen').eq('id', userId).maybeSingle();
      if (error || !data) return [];
      return normalizeToursSeen((data as any).tours_seen);
    } catch {
      return [];
    }
  }

  /** Records a tour as seen (idempotent). Returns the stored list. */
  async markTourSeen(userId: string, tourId: string): Promise<string[]> {
    const current = await this.getToursSeen(userId);
    const next = addTourSeen(current, tourId);
    if (!next) return current;
    const { error } = await this.supabase.from('profiles').update({ tours_seen: next }).eq('id', userId);
    if (error) {
      this.logger.warn(`[Tours] markTourSeen failed for ${userId}: ${error.message}`);
      return current;
    }
    return next;
  }

  async isTestAccount(profile: UserProfileData): Promise<boolean> {
    if (
      (profile.monthly_minutes_allowance || 0) >= 9000 ||
      (profile.minutes_balance || 0) >= 9000
    ) {
      return true;
    }

    const phoneDigits = (profile.phone_number || '').replace(/\D/g, '');
    const { testAccounts } = await this.getAppConfig();
    return (testAccounts || []).some(
      (account) =>
        account.id === profile.id ||
        Boolean(phoneDigits && (account.phoneNumber || '').replace(/\D/g, '') === phoneDigits),
    );
  }

  /**
   * Cancels mobile airtime carrier billing subscription (IdeaMart / mSpace)
   */
  async unsubscribeTelco(userId: string): Promise<{ success: boolean; message: string }> {
    const profile = await this.getProfile(userId);
    if (!profile.telco_subscriber_id || !profile.telco_provider) {
      throw new BadRequestException('No active mobile carrier subscription found for your account.');
    }

    const appConfig = await this.getAppConfig();
    try {
      await this.telcoService.unsubscribe(
        profile.telco_provider as any,
        profile.telco_subscriber_id,
        appConfig,
      );
    } catch (err: any) {
      this.logger.warn(`Telco unsubscribe gateway warning: ${err.message}`);
    }

    const nowIso = new Date().toISOString();
    await this.supabase
      .from('profiles')
      .update({
        plan_status: 'canceled',
        updated_at: nowIso,
      })
      .eq('id', userId);

    return {
      success: true,
      message: 'Your mobile airtime subscription has been cancelled.',
    };
  }

  /**
   * Reactivates mobile airtime carrier billing subscription
   */
  async reactivateTelco(
    userId: string,
  ): Promise<{ success: boolean; message: string; requiresPin?: boolean; referenceNo?: string }> {
    const profile = await this.getProfile(userId);
    const phone = profile.phone_number;
    const appConfig = await this.getAppConfig();

    const pinResult = await this.telcoService.requestPin(phone, appConfig);

    if (pinResult.status === 'ALREADY_REGISTERED') {
      await this.supabase
        .from('profiles')
        .update({
          plan_status: 'active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      return {
        success: true,
        message: 'Your daily subscription has been reactivated successfully!',
        requiresPin: false,
      };
    }

    const referenceNo = pinResult?.referenceNo;
    if (!referenceNo) {
      throw new HttpException(
        'Mobile operator verification service did not return a valid session. Please try again.',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const telcoOtpHash = `TELCO:${pinResult.provider}:${referenceNo}`;
    const now = Date.now();
    const expiresAt = new Date(now + 5 * 60 * 1000).toISOString();

    const { error: insertWithColsError } = await this.supabase
      .from('phone_verifications')
      .insert({
        phone_number: phone,
        otp_hash: telcoOtpHash,
        reference_no: referenceNo,
        telco_provider: pinResult.provider,
        attempts: 0,
        max_attempts: 3,
        is_verified: false,
        expires_at: expiresAt,
      });

    if (insertWithColsError) {
      await this.supabase
        .from('phone_verifications')
        .insert({
          phone_number: phone,
          otp_hash: telcoOtpHash,
          attempts: 0,
          max_attempts: 3,
          is_verified: false,
          expires_at: expiresAt,
        });
    }

    return {
      success: true,
      message: 'A verification PIN has been sent to your mobile phone to reactivate your subscription.',
      requiresPin: true,
      referenceNo: pinResult.referenceNo,
    };
  }

  /**
   * Verifies OTP PIN for reactivating daily mobile subscription.
   */
  async verifyReactivateTelco(userId: string, code: string) {
    const profile = await this.getProfile(userId);
    const phone = profile.phone_number;
    if (!phone) {
      throw new BadRequestException('No phone number found for this user account.');
    }

    const verifyRes = await this.verifyOtp({ phoneNumber: phone, code });

    await this.supabase
      .from('profiles')
      .update({
        plan_status: 'active',
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);

    return {
      success: true,
      message: 'Your daily subscription has been reactivated successfully!',
      user: (verifyRes as any).user,
    };
  }

  /**
   * Upgrades subscription tier and records transaction in database.
   */
  async upgradePlan(userId: string, dto: UpgradePlanDto) {
    const minutesMap = {
      basic: 600,
      pro: 900,
      premium: 1200,
    };
    const allowance = minutesMap[dto.planTier];
    const profile = await this.getProfile(userId);
    const existingAddOn = profile.add_on_minutes_balance || 0;

    const updates = {
      plan_tier: dto.planTier,
      plan_status: 'active',
      active_promo_code: null, // a bought plan is never a Pro Pass trial
      billing_cycle: dto.billingCycle || 'monthly',
      monthly_minutes_allowance: allowance,
      minutes_balance: allowance + existingAddOn, // Credit new monthly tier allowance + retain existing add-on minutes
      updated_at: new Date().toISOString(),
    };

    const { error: profileError } = await this.supabase
      .from('profiles')
      .update(updates)
      .eq('id', userId);

    if (profileError) {
      this.logger.error(`Failed to update plan in database: ${profileError.message}`);
      throw new InternalServerErrorException('Failed to update subscription in database.');
    }

    // Record order transaction in database
    const { error: orderError } = await this.supabase.from('orders').insert({
      user_id: userId,
      order_type: 'subscription_new',
      plan_tier: dto.planTier,
      amount_lkr: dto.planTier === 'basic' ? 3600 : dto.planTier === 'pro' ? 5400 : 7200,
      minutes_credited: allowance,
      payment_gateway: 'mock',
      status: 'completed',
    });

    if (orderError) {
      this.logger.warn(`Failed to insert order record: ${orderError.message}`);
    }

    return {
      success: true,
      planTier: dto.planTier,
      monthlyMinutesAllowance: allowance,
      minutesBalance: allowance,
      message: `Successfully upgraded to ${dto.planTier.toUpperCase()} plan!`,
    };
  }

  /**
   * Purchases on-demand extra time top-up pack and records transaction in database.
   */
  async addOnTopUp(userId: string, dto: AddOnTopUpDto) {
    const packMap: Record<string, { minutes: number; price: number }> = {
      '30-min': { minutes: 30, price: 300 },
      '120-min': { minutes: 120, price: 900 },
      '300-min': { minutes: 300, price: 2000 },
    };
    const pack = packMap[dto.packageId];
    if (!pack) throw new BadRequestException('Invalid package ID');

    const profile = await this.getProfile(userId);
    const newBalance = profile.minutes_balance + pack.minutes;
    const newAddOn = (profile.add_on_minutes_balance || 0) + pack.minutes;

    const { error: profileError } = await this.supabase
      .from('profiles')
      .update({
        minutes_balance: newBalance,
        add_on_minutes_balance: newAddOn,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);

    if (profileError) {
      this.logger.error(`Failed to update add-on minutes in database: ${profileError.message}`);
      throw new InternalServerErrorException('Database update failed.');
    }

    await this.supabase.from('orders').insert({
      user_id: userId,
      order_type: 'add_on_topup',
      add_on_package_id: dto.packageId,
      amount_lkr: pack.price,
      minutes_credited: pack.minutes,
      payment_gateway: 'mock',
      status: 'completed',
    });

    return {
      success: true,
      packageId: dto.packageId,
      minutesCredited: pack.minutes,
      totalMinutesBalance: newBalance,
      message: `Successfully added ${pack.minutes} extra practice minutes!`,
    };
  }

  /**
   * Public plan list: Starter, Premium (with the intro offer) and the hint packs on sale.
   * Prices come from the admin-editable plan catalog.
   */
  async getPlansCatalog() {
    const catalog = this.planCatalog ?? new PlanCatalogService(this.configService);
    const [cfg, packs] = await Promise.all([catalog.getPremiumConfig(), catalog.getActiveHintPackages()]);
    return {
      subscriptionPlans: [
        {
          id: 'starter',
          name: 'Starter',
          priceLkr: 0,
          period: '/ day',
          minutes: 5,
          hintsPerCall: STARTER_HINTS_PER_CALL,
          features: ['5 AI conversation minutes / day', `${STARTER_HINTS_PER_CALL} hints per call`, 'Level 1 Roadmap Practice', 'Voice captions'],
        },
        {
          id: 'premium',
          name: cfg.name,
          priceLkr: cfg.priceLkr,
          period: '/ month',
          minutes: null,
          unlimitedMinutes: true,
          hintsPerMonth: cfg.hintsPerPeriod,
          introOffer: cfg.introMonths > 0
            ? { priceLkr: cfg.introPriceLkr, months: cfg.introMonths, planId: 'premium-intro' }
            : null,
          highlighted: true,
          features: [
            'Unlimited AI conversation',
            `${cfg.hintsPerPeriod} hints every month`,
            'Up to 30-minute practice sessions',
            'All roadmap levels',
            'Pronunciation and grammar feedback',
            'Full conversation history',
          ],
        },
      ],
      hintPacks: packs.map((p) => ({ id: p.id, name: p.name, hints: p.hints, priceLkr: p.priceLkr })),
      // Extra minutes are no longer sold (Premium is unlimited).
      addOnPacks: [],
    };
  }

  /**
   * Helper to accurately classify the onboarding call journey for a student.
   */
  private resolveOnboardingCallStatus(
    profile: any,
    userSessions: any[],
  ): { status: 'completed' | 'cut_short' | 'skipped' | 'attempted' | 'not_attempted'; duration: number; label: string } {
    // 1. Look for any session where topic includes 'intro' or 'onboarding'
    const intro = (userSessions || []).find((s) => {
      const t = String(s.topic || s.scenario_title || s.scenarioTitle || '').toLowerCase();
      return t.includes('intro') || t.includes('onboarding');
    });

    if (intro) {
      const dur = Number(intro.duration_seconds || 0);
      const isCompleted = dur >= 45 || intro.status === 'completed';
      const status = isCompleted ? 'completed' : 'cut_short';
      const mins = Math.floor(dur / 60);
      const secs = dur % 60;
      const durLabel = mins > 0 ? (secs > 0 ? `${mins}m ${secs}s` : `${mins}m`) : `${secs}s`;
      const label = isCompleted ? `Call Completed (${durLabel})` : `Call Cut Short (${durLabel})`;
      return { status, duration: dur, label };
    }

    // 2. Check profile's explicit onboarding_call_status and duration if present
    if (profile?.onboarding_call_status === 'completed') {
      const dur = Number(profile?.onboarding_call_duration_seconds || 60);
      const mins = Math.floor(dur / 60);
      const secs = dur % 60;
      const durLabel = mins > 0 ? (secs > 0 ? `${mins}m ${secs}s` : `${mins}m`) : `${secs}s`;
      return { status: 'completed', duration: dur, label: `Call Completed (${durLabel})` };
    }

    if (profile?.onboarding_call_status === 'cut_short') {
      const dur = Number(profile?.onboarding_call_duration_seconds || 0);
      return { status: 'cut_short', duration: dur, label: `Call Cut Short (${dur}s)` };
    }

    if (profile?.onboarding_call_status === 'skipped') {
      return { status: 'skipped', duration: 0, label: 'Call Skipped' };
    }

    if (
      profile?.onboarding_call_status === 'attempted' ||
      profile?.last_active_step === '/onboarding/call' ||
      profile?.last_active_step === '/onboarding/connecting'
    ) {
      return { status: 'attempted', duration: 0, label: 'Call Attempted' };
    }

    // 3. Fallback: If onboarding was completed and no intro session exists, they skipped the call
    if (profile?.onboarding_completed_at && profile?.last_active_step !== '/onboarding/call') {
      return { status: 'skipped', duration: 0, label: 'Call Skipped' };
    }

    return { status: 'not_attempted', duration: 0, label: 'Not Attempted' };
  }

  /**
   * Admin: List users with aggregation metrics (sessions count, total tokens, total spend LKR, roadmap progress).
   */
  /** Cached unfiltered admin-users dataset (full-table aggregation is expensive). */
  private adminUsersCache: { at: number; promise: Promise<any> } | null = null;
  /** Last successfully computed dataset, served instantly while a refresh runs. */
  private adminUsersLastGood: { at: number; dataset: any } | null = null;
  private static readonly ADMIN_USERS_CACHE_TTL_MS = 60_000;

  /** Call after any admin mutation that changes what /admin/users shows. */
  invalidateAdminUsersCache() {
    this.adminUsersCache = null;
    this.adminUsersLastGood = null; // force a fresh (blocking) rebuild after edits
  }

  /**
   * Admin users list with server-side filtering and pagination.
   * - `page` + `limit`: returns that page (limit defaults to 12, max 1000) plus `pagination`.
   * - `limit` only: returns the first `limit` users (used by the SMS recipient dropdown).
   * - neither: returns all users (backward compatible).
   * Banner `stats` are always computed over all users; `stats.filteredCount` is the filtered total.
   */
  /**
   * Admin: users with a phone number, for the SMS broadcast picker. One narrow query instead
   * of building the full admin users dataset (all profiles + sessions + ledger aggregates).
   */
  async getAdminSmsRecipients() {
    const users: any[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.supabase
        .from('profiles')
        .select('id, display_name, phone_number, email, avatar_url, plan_tier, plan_status')
        .not('phone_number', 'is', null)
        .order('created_at', { ascending: false })
        .range(from, from + PAGE - 1);
      if (error) {
        this.logger.error(`getAdminSmsRecipients failed: ${error.message}`);
        break;
      }
      for (const p of data || []) {
        if (!p.phone_number || String(p.phone_number).trim().length < 7) continue;
        users.push({
          id: p.id,
          displayName: p.display_name || 'Unnamed Student',
          phoneNumber: p.phone_number,
          email: p.email || null,
          avatarUrl: p.avatar_url || null,
          planTier: (p.plan_tier || 'starter').toLowerCase(),
          planStatus: (p.plan_status || 'active').toLowerCase(),
        });
      }
      if (!data || data.length < PAGE) break;
    }
    return { users };
  }

  /** Sanitises a search term for a PostgREST `or()` ilike filter (strips , ( ) * % \). */
  private static searchTerm(raw?: string | null): string {
    return String(raw || '').trim().replace(/[,()*%\\]/g, ' ').replace(/\s+/g, ' ').slice(0, 80);
  }

  private adminPagedUsersRpcMissing = false;

  /**
   * Admin users list, paged on the server: filters, search, ordering and LIMIT/OFFSET run in
   * Postgres and only the requested page of profiles (default 10) is enriched, using activity
   * totals for just those users. Falls back to the cached whole-dataset path on error.
   */
  async getAdminUsers(query?: AdminUsersQueryDto) {
    this.noteAdminView();
    const req = readPage(query?.page, query?.pageSize, query?.limit);
    if (!this.adminPagedUsersRpcMissing) {
      try {
        return await this.getAdminUsersPage(query, req);
      } catch (err: any) {
        this.logger.warn(`[AdminUsers] paged query failed, using dataset fallback: ${err?.message}`);
      }
    }
    return this.getAdminUsersFromDataset(query, req);
  }

  private async getAdminUsersPage(query: AdminUsersQueryDto | undefined, req: PageRequest) {
    const build = (from: number, to: number) => {
      let q: any = this.supabase
        .from('profiles')
        .select(this.adminUsersProfileCols.join(', '), { count: 'exact' });
      const term = AuthService.searchTerm(query?.search);
      if (term) {
        const ors = ['display_name', 'phone_number', 'email', 'goal'].map((c) => `${c}.ilike.%${term}%`);
        if (/^[0-9a-f-]{36}$/i.test(term)) ors.push(`id.eq.${term}`);
        q = q.or(ors.join(','));
      }
      // Missing values default to starter / Intermediate / active in the cards, so they match too.
      const eqOrDefault = (col: string, val: string | undefined, dflt: string) => {
        if (!val || val === 'ALL') return;
        const v = AuthService.searchTerm(val);
        q = v.toLowerCase() === dflt.toLowerCase() ? q.or(`${col}.ilike.${v},${col}.is.null`) : q.ilike(col, v);
      };
      eqOrDefault('plan_tier', query?.tier, 'starter');
      eqOrDefault('level', query?.level, 'Intermediate');
      eqOrDefault('plan_status', query?.status, 'active');
      return q.order('created_at', { ascending: false }).range(from, to);
    };

    let win = pageWindow(req, Number.MAX_SAFE_INTEGER);
    let res: any = await build(win.from, win.to);
    if (res.error) throw new Error(res.error.message);
    const total = res.count || 0;
    win = pageWindow(req, total);
    if ((res.data || []).length === 0 && total > 0 && req.page > win.pagination.page) {
      // Requested page past the end: clamp to the last page
      res = await build(win.from, win.to);
      if (res.error) throw new Error(res.error.message);
    }
    const profiles = (res.data || []) as any[];
    const ids = profiles.map((p) => p.id);

    const [testAccounts, appConfig, activityRes, subsRes, verifRes] = await Promise.all([
      this.getTestAccounts().catch(() => [] as TestAccountItem[]),
      this.getAppConfig(),
      ids.length
        ? this.supabase.rpc('admin_user_activity_for', { user_ids: ids })
        : Promise.resolve({ data: [], error: null } as any),
      ids.length
        ? this.supabase
          .from('subscriptions')
          .select('id, user_id, plan_tier, status, amount_lkr, next_billing_date, payhere_subscription_id, updated_at')
          .in('user_id', ids)
        : Promise.resolve({ data: [] } as any),
      this.supabase
        .from('phone_verifications')
        .select('phone_number, otp_hash, verified_at, created_at')
        .eq('is_verified', true)
        .like('otp_hash', 'TELCO:%')
        .order('created_at', { ascending: false }),
    ]);
    if (activityRes.error) {
      if (/function|does not exist|schema cache/i.test(activityRes.error.message || '')) {
        this.adminPagedUsersRpcMissing = true;
      }
      throw new Error(`admin_user_activity_for: ${activityRes.error.message}`);
    }

    const byUser = new Map<string, UserActivityTotals>();
    for (const r of (activityRes.data || []) as any[]) {
      byUser.set(r.user_id, {
        sessions: Number(r.total_sessions || 0),
        seconds: Number(r.total_seconds || 0),
        avgScore: r.avg_score == null ? null : Number(r.avg_score),
        lastAt: r.last_session_at || null,
        intro:
          r.intro_duration != null || r.intro_status != null
            ? { topic: 'intro', duration_seconds: Number(r.intro_duration || 0), status: r.intro_status }
            : null,
        tokens: Number(r.total_tokens || 0),
        costLkr: Number(r.total_cost_lkr || 0),
        costUsd: Number(r.total_cost_usd || 0),
        completed: Number(r.progress_completed || 0),
      });
    }
    const { enrichUser } = this.buildAdminUserEnricher({
      testAccounts: testAccounts || [],
      appConfig,
      activityByUser: byUser,
      subs: subsRes.data || [],
      telcoVerifs: verifRes.data || [],
    });
    return {
      stats: { filteredCount: total },
      users: profiles.map((p) => enrichUser(p)),
      pagination: win.pagination,
    };
  }

  /**
   * Admin Users KPI banner. Preferred: admin_users_summary() (migration 029), a single
   * aggregate query. Fallback: the cached whole-dataset stats.
   */
  private adminUsersSummaryRpcMissing = false;
  async getAdminUsersStats() {
    this.noteAdminView();
    if (!this.adminUsersSummaryRpcMissing) {
      const testAccounts = await this.getTestAccounts().catch(() => [] as TestAccountItem[]);
      const testDigits = [
        ...new Set((testAccounts || []).map((t) => (t.phoneNumber || '').replace(/\D/g, '')).filter(Boolean)),
      ];
      const { data, error } = await this.supabase.rpc('admin_users_summary', { test_digits: testDigits });
      if (!error && data) {
        const todayKey = SL_DATE_KEY_FMT.format(new Date());
        const trend = (rows: any[]) =>
          (rows || []).map((r: any) => {
            const date = String(r.day).slice(0, 10);
            const label =
              date === todayKey
                ? 'Today'
                : new Date(`${date}T12:00:00+05:30`).toLocaleDateString('en-US', {
                  weekday: 'short',
                  timeZone: 'Asia/Colombo',
                });
            return { date, label, count: Number(r.count || 0) };
          });
        const registrationTrend = trend(data.registrations);
        const sessionTrend = trend(data.sessions);
        return {
          stats: {
            totalUsers: Number(data.total_users || 0),
            activePaidCount: Number(data.active_paid || 0),
            starterCount: Number(data.starter || 0),
            testAccountsCount: Number(data.test_accounts || 0),
            totalMinutesConsumed: Math.round(Number(data.total_seconds || 0) / 60),
            todayRegisteredCount: registrationTrend.find((d) => d.date === todayKey)?.count || 0,
            todaySessionsCount: sessionTrend.find((d) => d.date === todayKey)?.count || 0,
            registrationTrend,
            sessionTrend,
          },
        };
      }
      if (error && /function|does not exist|schema cache/i.test(error.message || '')) {
        this.adminUsersSummaryRpcMissing = true;
      }
      this.logger.warn(`[AdminUsers] admin_users_summary unavailable: ${error?.message}`);
    }
    const res = await this.getAdminUsersFromDataset(undefined, readPage(1, 1));
    const { filteredCount: _ignored, ...stats } = res.stats as any;
    return { stats };
  }

  /** Legacy path: whole dataset built in Node (cached), filtered and paged in memory. */
  private async getAdminUsersFromDataset(query: AdminUsersQueryDto | undefined, req: PageRequest) {
    // Stale-while-revalidate: the dataset aggregates whole tables (all profiles, sessions,
    // ledger, subscriptions, progress), so after the TTL the previous result is served
    // immediately while ONE background rebuild runs. Only the very first load (or the first
    // after an admin edit) waits for the full computation.
    const now = Date.now();
    const expired =
      !this.adminUsersCache || now - this.adminUsersCache.at > AuthService.ADMIN_USERS_CACHE_TTL_MS;
    if (expired) {
      const promise = this.computeAdminUsersDataset();
      this.adminUsersCache = { at: now, promise };
      promise
        .then((result) => {
          if (this.adminUsersCache?.promise === promise) {
            this.adminUsersLastGood = { at: Date.now(), dataset: result };
          }
        })
        .catch(() => {
          if (this.adminUsersCache?.promise === promise) this.adminUsersCache = null;
        });
    }
    const dataset =
      expired && this.adminUsersLastGood
        ? this.adminUsersLastGood.dataset
        : await this.adminUsersCache!.promise;

    let users: any[] = dataset.users;
    if (query?.search) {
      const q = query.search.toLowerCase().trim();
      users = users.filter(
        (u) =>
          u.displayName.toLowerCase().includes(q) ||
          (u.phoneNumber || '').toLowerCase().includes(q) ||
          (u.email && u.email.toLowerCase().includes(q)) ||
          u.id.toLowerCase().includes(q) ||
          u.goal.toLowerCase().includes(q),
      );
    }
    if (query?.tier && query.tier !== 'ALL') {
      users = users.filter((u) => u.planTier.toLowerCase() === query.tier!.toLowerCase());
    }
    if (query?.level && query.level !== 'ALL') {
      users = users.filter((u) => u.level.toLowerCase() === query.level!.toLowerCase());
    }
    if (query?.status && query.status !== 'ALL') {
      users = users.filter((u) => u.planStatus.toLowerCase() === query.status!.toLowerCase());
    }

    const paged = paginateArray(users, req);
    return {
      stats: { ...dataset.stats, filteredCount: users.length },
      users: paged.items,
      pagination: paged.pagination,
    };
  }

  /**
   * Only the profile columns the admin users list uses, instead of select('*') (which also
   * downloads the ever-growing onboarding_flow JSON for every user). Some of these columns are
   * optional in older databases, so on any error it falls back to select('*').
   */
  private async fetchAdminUsersProfiles() {
    // Self-healing column list: if the database lacks a column ("column profiles.x does not
    // exist"), drop just that column, retry, and remember the working list for this process,
    // so a schema difference costs one failed query per boot instead of one per rebuild.
    let cols = this.adminUsersProfileCols;
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await this.supabase
        .from('profiles')
        .select(cols.join(', '))
        .order('created_at', { ascending: false });
      if (!res.error) {
        this.adminUsersProfileCols = cols;
        return res;
      }
      const msg = res.error.message || '';
      const missing =
        /column profiles\.(\w+) does not exist/i.exec(msg)?.[1] ||
        /Could not find the '(\w+)' column of 'profiles'/i.exec(msg)?.[1] ||
        /column '(\w+)' does not exist/i.exec(msg)?.[1];
      if (!missing || !cols.includes(missing)) {
        // Not a missing column error (e.g. timeout, abort, or network issue).
        // NEVER fall back to select('*')! Return error cleanly so caller can serve lastGood cache.
        this.logger.warn(`[AdminUsers] Narrow profile select encountered error (${msg}); avoiding select('*') fallback`);
        return res;
      }
      this.logger.warn(`[AdminUsers] profiles.${missing} does not exist; dropping it from the select`);
      cols = cols.filter((c) => c !== missing);
    }
    this.logger.warn(`[AdminUsers] Narrow profile select failed after column retries; avoiding select('*') fallback`);
    return { data: null, error: new Error('Failed to fetch admin users profiles after schema retries') };
  }

  private adminUsersProfileCols: string[] = [
    'id', 'created_at', 'updated_at', 'display_name', 'phone_number', 'email', 'avatar_url', 'level',
    'goal', 'challenge', 'employment_status', 'daily_goal_minutes', 'native_language', 'plan_tier',
    'plan_status', 'billing_cycle', 'minutes_balance', 'monthly_minutes_allowance',
    'add_on_minutes_balance', 'minutes_reset_at', 'telco_provider', 'telco_subscriber_id',
    'last_active_step', 'onboarding_completed_at', 'baseline_fluency_score',
    'baseline_grammar_score', 'baseline_pronunciation_score',
  ];

  /**
   * Per-user session / cost / roadmap totals for the admin Users page.
   * Preferred path: SQL functions from migration 021 (admin_user_activity_stats and
   * admin_sessions_per_day), which return only the totals instead of every session, ledger and
   * progress row. If the migration is not applied yet, falls back to the old whole-table reads.
   * On timeout/abort, serves cached lastGood instead of whole-table scan to protect event loop.
   */
  private adminActivityRpcMissing = false;
  private adminUserActivityLastGood: AdminUserActivity | null = null;

  private async fetchAdminUserActivity(): Promise<AdminUserActivity> {
    if (!this.adminActivityRpcMissing) {
      const [stats, days] = await Promise.all([
        this.supabase.rpc('admin_user_activity_stats'),
        this.supabase.rpc('admin_sessions_per_day', { days: 14 }),
      ]);
      if (!stats.error && !days.error && Array.isArray(stats.data)) {
        const byUser = new Map<string, UserActivityTotals>();
        let totalSeconds = 0;
        for (const r of stats.data as any[]) {
          const seconds = Number(r.total_seconds || 0);
          totalSeconds += seconds;
          byUser.set(r.user_id, {
            sessions: Number(r.total_sessions || 0),
            seconds,
            avgScore: r.avg_score == null ? null : Number(r.avg_score),
            lastAt: r.last_session_at || null,
            intro:
              r.intro_duration != null || r.intro_status != null
                ? { topic: 'intro', duration_seconds: Number(r.intro_duration || 0), status: r.intro_status }
                : null,
            tokens: Number(r.total_tokens || 0),
            costLkr: Number(r.total_cost_lkr || 0),
            costUsd: Number(r.total_cost_usd || 0),
            completed: Number(r.progress_completed || 0),
          });
        }
        const sessionsByDay = new Map<string, number>();
        for (const d of (days.data || []) as any[]) {
          sessionsByDay.set(String(d.day).slice(0, 10), Number(d.sessions || 0));
        }
        const result = { byUser, totalSeconds, sessionsByDay };
        this.adminUserActivityLastGood = result;
        return result;
      }
      const err = stats.error || days.error;
      const msg = err?.message || 'unexpected response';
      if (isMissingFunctionError(err)) {
        this.adminActivityRpcMissing = true;
        this.logger.warn('[AdminUsers] SQL functions from migration 021 not found; using whole-table reads. Apply 021_admin_aggregates_and_indexes.sql.');
        return this.fetchAdminUserActivityLegacy();
      } else {
        this.logger.warn(`[AdminUsers] admin_user_activity_stats failed (${msg}); skipping whole-table scan fallback`);
        if (this.adminUserActivityLastGood) {
          return this.adminUserActivityLastGood;
        }
        return { byUser: new Map(), totalSeconds: 0, sessionsByDay: new Map() };
      }
    }
    return this.fetchAdminUserActivityLegacy();
  }

  private async fetchAdminUserActivityLegacy(): Promise<AdminUserActivity> {
    const [{ data: sessions }, { data: ledger }, { data: progress }] = await Promise.all([
      this.supabase
        .from('sessions')
        .select('user_id, topic, duration_seconds, overall_score, created_at, status')
        .order('created_at', { ascending: false }),
      this.supabase.from('usage_ledger').select('user_id, total_tokens, cost_lkr, cost_usd'),
      this.supabase.from('user_roadmap_progress').select('user_id, status, is_passed'),
    ]);
    const byUser = new Map<string, UserActivityTotals & { scoreSum: number; scoreN: number }>();
    const get = (id: string) => {
      let a = byUser.get(id);
      if (!a) {
        a = { ...EMPTY_USER_ACTIVITY, scoreSum: 0, scoreN: 0 };
        byUser.set(id, a);
      }
      return a;
    };
    let totalSeconds = 0;
    const sessionsByDay = new Map<string, number>();
    // Whole-table loops: yield regularly so live calls keep flowing while this runs
    let rowsSinceYield = 0;
    for (const s of (sessions || []) as any[]) {
      if (++rowsSinceYield % 500 === 0) await new Promise((r) => setImmediate(r));
      const a = get(s.user_id);
      a.sessions += 1;
      a.seconds += s.duration_seconds || 0;
      totalSeconds += s.duration_seconds || 0;
      if (typeof s.overall_score === 'number' && s.overall_score > 0) {
        a.scoreSum += s.overall_score;
        a.scoreN += 1;
      }
      if (!a.lastAt) a.lastAt = s.created_at; // rows are newest first
      if (!a.intro) {
        const t = String(s.topic || '').toLowerCase();
        if (t.includes('intro') || t.includes('onboarding')) a.intro = s;
      }
      const d = s.created_at ? new Date(s.created_at) : null;
      const k = d && !isNaN(d.getTime()) ? SL_DATE_KEY_FMT.format(d) : '';
      if (k) sessionsByDay.set(k, (sessionsByDay.get(k) || 0) + 1);
    }
    for (const l of (ledger || []) as any[]) {
      if (++rowsSinceYield % 500 === 0) await new Promise((r) => setImmediate(r));
      const a = get(l.user_id);
      a.tokens += l.total_tokens || 0;
      a.costLkr += Number(l.cost_lkr || 0);
      a.costUsd += Number(l.cost_usd || 0);
    }
    for (const p of (progress || []) as any[]) {
      if (++rowsSinceYield % 500 === 0) await new Promise((r) => setImmediate(r));
      if (p.status === 'completed' || p.is_passed) get(p.user_id).completed += 1;
    }
    for (const a of byUser.values()) a.avgScore = a.scoreN > 0 ? a.scoreSum / a.scoreN : null;
    return { byUser, totalSeconds, sessionsByDay };
  }

  /**
   * Builds the per-user admin card (test-account rule, PayHere / telco subscription detection,
   * aggregated stats). Shared by the full dataset (stats/fallback) and the paged users list,
   * so both produce identical cards.
   */
  private buildAdminUserEnricher(ctx: {
    testAccounts: TestAccountItem[];
    appConfig: Record<string, any>;
    activityByUser: Map<string, UserActivityTotals>;
    subs: any[];
    telcoVerifs: any[];
  }) {
    const registeredTestAccounts = ctx.testAccounts;
    const appConfig = ctx.appConfig;
    const activity = { byUser: ctx.activityByUser };
    const subs = ctx.subs;
    const telcoVerifs = ctx.telcoVerifs;
    const testPhoneDigitsSet = new Set<string>(
      (registeredTestAccounts || [])
        .map((t) => (t.phoneNumber || '').replace(/\D/g, ''))
        .filter(Boolean),
    );

    const isTestProfile = (p: UserProfileData): boolean => {
      const digits = (p.phone_number || '').replace(/\D/g, '');
      if (digits && testPhoneDigitsSet.has(digits)) return true;
      if ((p.monthly_minutes_allowance || 0) >= 9000 || (p.minutes_balance || 0) >= 9000) return true;
      return false;
    };

    // Index verified TELCO OTP records by normalized digits
    const telcoVerifByDigits = new Map<string, { provider: 'ideamart' | 'mspace'; verifiedAt: string; referenceNo: string }>();
    for (const v of telcoVerifs || []) {
      const digits = String(v.phone_number || '').replace(/\D/g, '');
      if (!digits) continue;
      const parts = String(v.otp_hash || '').split(':');
      const prov = (parts[1] === 'mspace' ? 'mspace' : 'ideamart') as 'ideamart' | 'mspace';
      const refNo = parts.slice(2).join(':');
      if (!telcoVerifByDigits.has(digits)) {
        telcoVerifByDigits.set(digits, {
          provider: prov,
          verifiedAt: v.verified_at || v.created_at,
          referenceNo: refNo,
        });
      }
    }
    const isTelcoGatewayActive = appConfig.smsGateway === 'ideamart' || appConfig.smsGateway === 'mspace';

    // Map subscriptions by user_id
    const subByUser = new Map<string, any>();
    (subs || []).forEach((s: any) => {
      // Pick the active or most recent subscription
      if (!subByUser.has(s.user_id) || s.status === 'ACTIVE') {
        subByUser.set(s.user_id, s);
      }
    });

    // Build enriched user cards
    // Built in slices that yield to the event loop: this ran synchronously over every
    // profile and, with CPU steal on the VPS, blocked live calls for up to ~20s whenever
    // the admin Users page was open (load + 60s refresh).
    const enrichUser = (p: any) => {
      const act = activity.byUser.get(p.id) || EMPTY_USER_ACTIVITY;
      const activeSub = subByUser.get(p.id);

      const totalPracticedSeconds = act.seconds;
      const avgOverallScore = act.avgScore != null ? Math.round(act.avgScore) : (p.baseline_fluency_score || 0);

      // Only the latest intro/onboarding call matters for the status resolver
      const onboardingInfo = this.resolveOnboardingCallStatus(p, act.intro ? [act.intro] : []);
      const email = (p as any).email || null;
      const avatarUrl = (p as any).avatar_url || null;
      const isTestAccount = isTestProfile(p);

      // Determine active subscription state for non-test accounts
      const hasActivePayhereSub =
        !isTestAccount &&
        Boolean(
          (activeSub && (activeSub.status === 'ACTIVE' || activeSub.status === 'PAST_DUE')) ||
          (p.plan_tier && p.plan_tier !== 'starter' && p.plan_status === 'active'),
        );
      const payherePlanTier = hasActivePayhereSub
        ? activeSub?.plan_tier || (p.plan_tier !== 'starter' ? p.plan_tier : 'pro')
        : null;
      const payhereSubscriptionId = hasActivePayhereSub
        ? activeSub?.payhere_subscription_id || activeSub?.id || null
        : null;

      const digits = String(p.phone_number || '').replace(/\D/g, '');
      const verif = digits ? telcoVerifByDigits.get(digits) : undefined;
      const hasExplicitTelco = Boolean(
        p.telco_subscriber_id ||
        p.telco_provider ||
        verif,
      );
      const isImplicitTelcoDailyStarter =
        isTelcoGatewayActive &&
        (p.billing_cycle === 'daily' || p.plan_tier === 'starter') &&
        !hasActivePayhereSub;
      const isTelcoCancelledOrUpgraded =
        hasActivePayhereSub ||
        p.plan_status === 'canceled' ||
        p.plan_status === 'expired';

      const hasActiveTelcoSub =
        !isTestAccount &&
        Boolean(
          ((hasExplicitTelco || isImplicitTelcoDailyStarter) && !isTelcoCancelledOrUpgraded) ||
          (p.telco_subscriber_id && p.plan_status !== 'canceled' && p.plan_status !== 'expired'),
        );

      const detectedProvider: 'ideamart' | 'mspace' =
        (p.telco_provider as any) ||
        verif?.provider ||
        this.telcoService.detectProvider(p.phone_number);
      const telcoOperatorName =
        !isTestAccount && (hasActiveTelcoSub || hasExplicitTelco)
          ? this.getTelcoOperatorLabel(p.phone_number, detectedProvider)
          : null;
      const activeSubscriptionType: 'payhere' | 'telco' | 'none' = hasActivePayhereSub
        ? 'payhere'
        : hasActiveTelcoSub
          ? 'telco'
          : 'none';

      return {
        id: p.id,
        phoneNumber: p.phone_number,
        displayName: p.display_name || 'Anonymous Student',
        email,
        avatarUrl,
        level: p.level || 'Intermediate',
        goal: p.goal || 'General Fluency',
        challenge: p.challenge || 'Vocabulary & Hesitation',
        planTier: p.plan_tier || 'starter',
        planStatus: p.plan_status || 'active',
        billingCycle: p.billing_cycle || 'monthly',
        minutesBalance: p.minutes_balance ?? 10,
        monthlyMinutesAllowance: p.monthly_minutes_allowance ?? 10,
        addOnMinutesBalance: p.add_on_minutes_balance ?? 0,
        minutesResetAt: p.minutes_reset_at,
        nativeLanguage: p.native_language || 'sinhala',
        employmentStatus: p.employment_status,
        dailyGoalMinutes: p.daily_goal_minutes ?? 10,
        isTestAccount,
        hasActiveTelcoSub,
        telcoProvider: hasActiveTelcoSub ? detectedProvider : null,
        telcoOperatorName,
        hasActivePayhereSub,
        payherePlanTier,
        payhereSubscriptionId,
        activeSubscriptionType,
        baselineScores: {
          overall: Math.round(((p.baseline_fluency_score || 0) + (p.baseline_grammar_score || 0) + (p.baseline_pronunciation_score || 0)) / 3) || 75,
          fluency: p.baseline_fluency_score || 70,
          grammar: p.baseline_grammar_score || 70,
          pronunciation: p.baseline_pronunciation_score || 70,
        },
        lastActiveStep: p.last_active_step,
        onboardingCompletedAt: p.onboarding_completed_at,
        onboardingCallStatus: onboardingInfo.status,
        onboardingCallStatusLabel: onboardingInfo.label,
        onboardingCallDuration: onboardingInfo.duration,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        // Aggregated Metrics
        stats: {
          totalSessions: act.sessions,
          totalPracticedMinutes: Math.round(totalPracticedSeconds / 60),
          totalTokens: act.tokens,
          totalCostLkr: Number(act.costLkr.toFixed(2)),
          totalCostUsd: Number(act.costUsd.toFixed(4)),
          avgScore: avgOverallScore,
          completedLevelsCount: act.completed,
          lastSessionDate: act.lastAt,
          subscriptionStatus: activeSub ? activeSub.status : (p.plan_status || 'FREE'),
        },
      };
    };
    return { enrichUser, isTestProfile, subByUser };
  }

  private async computeAdminUsersDataset(query?: AdminUsersQueryDto) {
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }

    try {
      // All reads run in ONE parallel batch (previously: profiles, then test accounts/config,
      // then the remaining tables, i.e. three sequential round trips to the database).
      const [
        { data: profiles, error: profileErr },
        registeredTestAccounts,
        appConfig,
        activity,
        { data: subs },
        { data: telcoVerifs },
      ] = await Promise.all([
        this.fetchAdminUsersProfiles(),
        this.getTestAccounts().catch(() => [] as TestAccountItem[]),
        this.getAppConfig(),
        this.fetchAdminUserActivity(),
        this.supabase
          .from('subscriptions')
          .select('id, user_id, plan_tier, status, amount_lkr, next_billing_date, payhere_subscription_id, updated_at'),
        this.supabase
          .from('phone_verifications')
          .select('phone_number, otp_hash, verified_at, created_at')
          .eq('is_verified', true)
          .like('otp_hash', 'TELCO:%')
          .order('created_at', { ascending: false }),
      ]);

      if (profileErr) {
        this.logger.error(`Failed to fetch profiles for admin users: ${profileErr.message}`);
        throw new InternalServerErrorException('Database query failed for profiles.');
      }

      const allProfiles = (profiles || []) as any as UserProfileData[];

      const { enrichUser, isTestProfile, subByUser } = this.buildAdminUserEnricher({
        testAccounts: registeredTestAccounts || [],
        appConfig,
        activityByUser: activity.byUser,
        subs: subs || [],
        telcoVerifs: telcoVerifs || [],
      });
      let enrichedUsers: ReturnType<typeof enrichUser>[] = [];
      for (let i = 0; i < allProfiles.length; i++) {
        if (i > 0 && i % 100 === 0) await new Promise((r) => setImmediate(r));
        enrichedUsers.push(enrichUser(allProfiles[i]));
      }

      // Apply Filters
      if (query?.search) {
        const q = query.search.toLowerCase().trim();
        enrichedUsers = enrichedUsers.filter(
          (u) =>
            u.displayName.toLowerCase().includes(q) ||
            u.phoneNumber.toLowerCase().includes(q) ||
            (u.email && u.email.toLowerCase().includes(q)) ||
            u.id.toLowerCase().includes(q) ||
            u.goal.toLowerCase().includes(q)
        );
      }

      if (query?.tier && query.tier !== 'ALL') {
        enrichedUsers = enrichedUsers.filter((u) => u.planTier.toLowerCase() === query.tier!.toLowerCase());
      }

      if (query?.level && query.level !== 'ALL') {
        enrichedUsers = enrichedUsers.filter((u) => u.level.toLowerCase() === query.level!.toLowerCase());
      }

      if (query?.status && query.status !== 'ALL') {
        enrichedUsers = enrichedUsers.filter((u) => u.planStatus.toLowerCase() === query.status!.toLowerCase());
      }

      // Summary Stats for Admin Banner (strictly excluding test accounts from Paid Active & Starter counts)
      const totalUsers = allProfiles.length;
      const testAccountsCount = allProfiles.filter((p) => isTestProfile(p)).length;
      const realProfiles = allProfiles.filter((p) => !isTestProfile(p));

      const activePaidCount = realProfiles.filter((p) => {
        const activeSub = subByUser.get(p.id);
        if (activeSub && activeSub.status === 'ACTIVE') return true;
        if (p.plan_tier !== 'starter' && p.plan_status === 'active') return true;
        return false;
      }).length;

      const starterCount = realProfiles.filter((p) => p.plan_tier === 'starter').length;
      const totalMinutesConsumed = Math.round(activity.totalSeconds / 60);

      // Calculate Today & 7-Day Trend Metrics (Sri Lanka Timezone)
      const slDateStr = (dateInput?: string | Date | null): string => {
        if (!dateInput) return '';
        const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
        return isNaN(d.getTime()) ? '' : SL_DATE_KEY_FMT.format(d);
      };

      const todaySlKey = slDateStr(new Date());

      // Bucket rows by Sri Lanka day once (O(n)) instead of re-formatting every row for every day.
      const regsByDay = new Map<string, number>();
      for (const p of allProfiles) {
        const k = slDateStr(p.created_at);
        if (k) regsByDay.set(k, (regsByDay.get(k) || 0) + 1);
      }
      const sessionsByDay = activity.sessionsByDay;

      const todayRegisteredCount = regsByDay.get(todaySlKey) || 0;
      const todaySessionsCount = sessionsByDay.get(todaySlKey) || 0;

      // Generate 7-day trend series for visual charts
      const past7Days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (6 - i));
        const dateKey = slDateStr(d);
        const dayLabel = d.toLocaleDateString('en-US', {
          weekday: 'short',
          timeZone: 'Asia/Colombo',
        });
        return { dateKey, dayLabel, isToday: i === 6 };
      });

      const registrationTrend = past7Days.map(({ dateKey, dayLabel, isToday }) => {
        const count = regsByDay.get(dateKey) || 0;
        return {
          date: dateKey,
          label: isToday ? 'Today' : dayLabel,
          count,
        };
      });

      const sessionTrend = past7Days.map(({ dateKey, dayLabel, isToday }) => {
        const count = sessionsByDay.get(dateKey) || 0;
        return {
          date: dateKey,
          label: isToday ? 'Today' : dayLabel,
          count,
        };
      });

      return {
        stats: {
          totalUsers,
          activePaidCount,
          starterCount,
          testAccountsCount,
          totalMinutesConsumed,
          todayRegisteredCount,
          todaySessionsCount,
          registrationTrend,
          sessionTrend,
          filteredCount: enrichedUsers.length,
        },
        users: enrichedUsers,
      };
    } catch (err: any) {
      this.logger.error(`Error in getAdminUsers: ${err?.message}`);
      throw new InternalServerErrorException(err?.message || 'Failed to fetch admin users.');
    }
  }

  /**
   * Admin: Get comprehensive analytics overview for dashboard (levels, language modes, plans, goals, demographics, trends)
   */
  /**
   * The overview reads whole profiles / sessions / usage_ledger tables and aggregates them,
   * so it is cached for 60 s with single-flight: repeated dashboard loads and refreshes share
   * one computation instead of re-downloading every table each time.
   */
  private analyticsOverviewCache: { at: number; promise: Promise<any> } | null = null;
  private static readonly ANALYTICS_CACHE_TTL_MS = 60_000;

  private analyticsLastGood: any = null;

  async getAdminAnalyticsOverview() {
    this.noteAdminView();
    const now = Date.now();
    const expired =
      !this.analyticsOverviewCache ||
      now - this.analyticsOverviewCache.at > AuthService.ANALYTICS_CACHE_TTL_MS;
    if (expired) {
      const promise = this.computeAdminAnalyticsOverview();
      this.analyticsOverviewCache = { at: now, promise };
      promise
        .then((result) => {
          if (this.analyticsOverviewCache?.promise === promise) this.analyticsLastGood = result;
        })
        .catch(() => {
          if (this.analyticsOverviewCache?.promise === promise) this.analyticsOverviewCache = null;
        });
      // Stale-while-revalidate: serve the previous result instantly while one rebuild runs
      if (this.analyticsLastGood) return this.analyticsLastGood;
    }
    return this.analyticsOverviewCache!.promise;
  }

  /**
   * Background refresh of the admin datasets. While an admin has viewed an admin page in the
   * last 30 minutes, the Users and Analytics datasets are rebuilt every ~50 s in the background,
   * so admin pages are served from memory instead of waiting on whole-table database reads.
   * Nothing runs when no admin is active (no extra database load or egress).
   */
  private lastAdminViewAt = 0;
  private adminRefreshTimer: NodeJS.Timeout | null = null;
  private static readonly ADMIN_ACTIVE_WINDOW_MS = 30 * 60_000;
  private static readonly ADMIN_REFRESH_INTERVAL_MS = 50_000;

  private noteAdminView() {
    this.lastAdminViewAt = Date.now();
    // Default to OFF unless explicitly enabled with ADMIN_BACKGROUND_REFRESH=1
    // (disabled by default to prevent background database spikes during live voice calls)
    if (this.adminRefreshTimer || process.env.ADMIN_BACKGROUND_REFRESH !== '1') return;
    this.adminRefreshTimer = setInterval(() => {
      if (Date.now() - this.lastAdminViewAt > AuthService.ADMIN_ACTIVE_WINDOW_MS) {
        clearInterval(this.adminRefreshTimer!);
        this.adminRefreshTimer = null;
        return;
      }
      this.refreshAdminDatasets().catch(() => undefined);
    }, AuthService.ADMIN_REFRESH_INTERVAL_MS);
    this.adminRefreshTimer.unref?.();
  }

  private async refreshAdminDatasets() {
    const at = this.lastAdminViewAt;
    // Calling the getters triggers the stale-while-revalidate rebuild when a cache has expired;
    // they do not count as admin views (lastAdminViewAt is restored afterwards).
    await Promise.allSettled([this.getAdminUsers(), this.getAdminAnalyticsOverview()]);
    this.lastAdminViewAt = at;
  }

  onModuleDestroy() {
    if (this.adminRefreshTimer) clearInterval(this.adminRefreshTimer);
  }

  /** Only the profile columns the analytics overview uses (not select('*') incl. onboarding_flow). */
  private async fetchAnalyticsProfiles() {
    const base =
      'id, created_at, display_name, phone_number, plan_tier, plan_status, level, goal, employment_status, daily_goal_minutes, minutes_balance, monthly_minutes_allowance';
    const withLang = await this.supabase
      .from('profiles')
      .select(`${base}, language_mode`)
      .order('created_at', { ascending: false });
    if (!withLang.error) return withLang;
    // language_mode is optional in some databases (see savePreferences fallback)
    return this.supabase.from('profiles').select(base).order('created_at', { ascending: false });
  }

  /**
   * Per-user totals and per-user-per-day session counts for the Analytics overview.
   * Uses the SQL functions from migrations 021/022 when present (kilobytes instead of every
   * session and ledger row); otherwise computes the same shape from whole-table reads.
   * On timeout/abort, serves cached lastGood instead of whole-table scan to protect event loop.
   */
  private analyticsRpcMissing = false;
  private analyticsActivityLastGood: {
    byUser: Map<string, UserActivityTotals>;
    userDays: Array<{ userId: string; day: string; sessions: number }>;
  } | null = null;

  private async fetchAnalyticsActivity(): Promise<{
    byUser: Map<string, UserActivityTotals>;
    userDays: Array<{ userId: string; day: string; sessions: number }>;
  }> {
    if (!this.analyticsRpcMissing && !this.adminActivityRpcMissing) {
      const [totals, days] = await Promise.all([
        this.fetchAdminUserActivity(),
        this.supabase.rpc('admin_user_sessions_per_day', { days: 14 }),
      ]);
      if (!days.error && Array.isArray(days.data) && !this.adminActivityRpcMissing) {
        const result = {
          byUser: totals.byUser,
          userDays: (days.data as any[]).map((d) => ({
            userId: d.user_id,
            day: String(d.day).slice(0, 10),
            sessions: Number(d.sessions || 0),
          })),
        };
        this.analyticsActivityLastGood = result;
        return result;
      }
      if (isMissingFunctionError(days.error)) {
        this.analyticsRpcMissing = true;
        this.logger.warn('[Analytics] admin_user_sessions_per_day not found; using whole-table reads. Apply 022_admin_analytics_daily.sql.');
      } else if (days.error) {
        this.logger.warn(`[Analytics] admin_user_sessions_per_day failed (${days.error.message}); skipping whole-table scan fallback`);
        if (this.analyticsActivityLastGood) {
          return this.analyticsActivityLastGood;
        }
        return { byUser: totals.byUser || new Map(), userDays: [] };
      }
    }

    if (this.analyticsRpcMissing || this.adminActivityRpcMissing) {
      return this.fetchAnalyticsActivityLegacy();
    }
    return { byUser: new Map(), userDays: [] };
  }

  private async fetchAnalyticsActivityLegacy(): Promise<{
    byUser: Map<string, UserActivityTotals>;
    userDays: Array<{ userId: string; day: string; sessions: number }>;
  }> {
    const [{ data: sessions }, { data: ledger }] = await Promise.all([
      this.supabase.from('sessions').select('user_id, duration_seconds, created_at'),
      this.supabase.from('usage_ledger').select('user_id, cost_lkr, cost_usd, total_tokens'),
    ]);
    const byUser = new Map<string, UserActivityTotals>();
    const get = (id: string) => {
      let a = byUser.get(id);
      if (!a) {
        a = { ...EMPTY_USER_ACTIVITY };
        byUser.set(id, a);
      }
      return a;
    };
    const cutoff = Date.now() - 15 * 24 * 60 * 60 * 1000;
    const dayCounts = new Map<string, { userId: string; day: string; sessions: number }>();
    for (const r of (sessions || []) as any[]) {
      if (!r.user_id) continue;
      const a = get(r.user_id);
      a.sessions += 1;
      a.seconds += Number(r.duration_seconds || 0);
      const d = r.created_at ? new Date(r.created_at) : null;
      if (d && !isNaN(d.getTime()) && d.getTime() >= cutoff) {
        const day = SL_DATE_KEY_FMT.format(d);
        const key = `${r.user_id}|${day}`;
        const cur = dayCounts.get(key) || { userId: r.user_id, day, sessions: 0 };
        cur.sessions += 1;
        dayCounts.set(key, cur);
      }
    }
    for (const l of (ledger || []) as any[]) {
      if (!l.user_id) continue;
      const a = get(l.user_id);
      a.costLkr += Number(l.cost_lkr || 0);
      a.costUsd += Number(l.cost_usd || 0);
      a.tokens += Number(l.total_tokens || 0);
    }
    return { byUser, userDays: [...dayCounts.values()] };
  }

  /** Turns analytics counts into the dashboard response (labels, colours, percentages, trends). */
  private buildAnalyticsOverview(c: AnalyticsCounts) {
    const totalUsers = c.totalUsers;
    const calcPct = (cnt: number, tot: number) => (tot > 0 ? Number(((cnt / tot) * 100).toFixed(1)) : 0);
    const n = (m: Record<string, number>, k: string) => Number(m[k] || 0);

    // 1. Language Coaching Modes
    const totalLangSelections = Object.values(c.lang).reduce((a, b) => a + Number(b || 0), 0);
    const sinhalaSupportCount = n(c.lang, 'sinhala_support');
    const englishOnlyCount = n(c.lang, 'english_only');
    const deepGuidanceCount = n(c.lang, 'deep_guidance');
    const languageModes = {
      totalSelections: totalLangSelections,
      breakdown: [
        {
          key: 'sinhala_support',
          label: 'Sinhala Support',
          sinhalaLabel: 'සිංහල සහාය',
          description: 'Speaks mostly English, but explains grammar rules and hard words in Sinhala',
          count: sinhalaSupportCount,
          percentage: calcPct(sinhalaSupportCount, totalLangSelections),
          color: '#0d9488',
        },
        {
          key: 'english_only',
          label: 'English Only',
          sinhalaLabel: 'ඉංග්‍රීසි පමණි',
          description: 'Speaks 100% in English without using Sinhala (for learners who want full English)',
          count: englishOnlyCount,
          percentage: calcPct(englishOnlyCount, totalLangSelections),
          color: '#3b82f6',
        },
        {
          key: 'deep_guidance',
          label: 'Deep Guidance',
          sinhalaLabel: 'සම්පූර්ණ මඟපෙන්වීම',
          description: 'Sentence-by-sentence help with Sinhala translations (for beginners who need extra help)',
          count: deepGuidanceCount,
          percentage: calcPct(deepGuidanceCount, totalLangSelections),
          color: '#8b5cf6',
        },
      ],
    };

    // 2. English Proficiency Levels
    const levelDefs = [
      { key: 'beginner', label: 'Beginner', tag: 'Basic English', description: 'Knows basic words, struggles to make complete sentences', color: '#10b981' },
      { key: 'intermediate', label: 'Intermediate', tag: 'Everyday English', description: 'Can speak simple sentences, needs practice to speak smoothly', color: '#0ea5e9' },
      { key: 'upper-intermediate', label: 'Upper-Intermediate', tag: 'Good English', description: 'Speaks comfortably, wants to speak naturally without pauses', color: '#8b5cf6' },
      { key: 'advanced', label: 'Advanced', tag: 'Fluent English', description: 'Speaks fluently, polishing professional vocabulary and accent', color: '#f59e0b' },
    ];
    const levels = {
      breakdown: levelDefs.map((d) => ({
        key: d.key,
        label: d.label,
        tag: d.tag,
        description: d.description,
        count: n(c.level, d.key),
        percentage: calcPct(n(c.level, d.key), totalUsers),
        color: d.color,
      })),
    };

    // 3. Primary Learning Goals
    const goalDefs = [
      { key: 'speak-confidently', label: 'Speak Confidently', icon: 'mic', description: 'Stop hesitating and speak English naturally' },
      { key: 'better-job', label: 'Better Job / Career', icon: 'briefcase', description: 'Job interviews, office meetings & promotions' },
      { key: 'work-abroad', label: 'Work or Study Abroad', icon: 'globe', description: 'Visa interviews, living or studying in another country' },
      { key: 'exams', label: 'Exams & IELTS', icon: 'award', description: 'IELTS speaking, PTE, or school/university exams' },
      { key: 'travel', label: 'Travel & Daily Life', icon: 'compass', description: 'Trips overseas, hotels & everyday conversations' },
    ];
    const goalsBreakdown = goalDefs.map((gd) => ({
      ...gd,
      count: n(c.goal, gd.key),
      percentage: calcPct(n(c.goal, gd.key), totalUsers),
    }));
    const unsetGoalsCount = n(c.goal, 'unset');
    if (unsetGoalsCount > 0) {
      goalsBreakdown.push({
        key: 'unset',
        label: 'Not Specified',
        icon: 'help-circle',
        description: 'Learners who skipped goal selection during signup',
        count: unsetGoalsCount,
        percentage: calcPct(unsetGoalsCount, totalUsers),
      });
    }

    // 4. Subscription Plans & Statuses
    const plans = {
      tiers: [
        { tier: 'starter', label: 'Free / Starter', color: '#64748b' },
        { tier: 'pro', label: 'Pro Plan', color: '#0d9488' },
        { tier: 'basic', label: 'Basic Plan', color: '#3b82f6' },
      ].map((t) => ({ tier: t.tier, label: t.label, count: n(c.tier, t.tier), percentage: calcPct(n(c.tier, t.tier), totalUsers), color: t.color })),
      statuses: [
        { status: 'active', label: 'Active Users', color: '#10b981' },
        { status: 'canceled', label: 'Canceled / Inactive', color: '#ef4444' },
      ].map((st) => ({
        status: st.status,
        label: st.label,
        count: n(c.status, st.status),
        percentage: calcPct(n(c.status, st.status), totalUsers),
        color: st.color,
      })),
    };

    // 5. Daily Commitment
    const dailyCommitment = {
      breakdown: [5, 10, 15, 30].map((m) => ({
        minutes: m,
        label: `${m} min/day`,
        count: n(c.daily, String(m)),
        percentage: calcPct(n(c.daily, String(m)), totalUsers),
      })),
    };

    // 6. Employment Status
    const employmentLabels: Record<string, string> = {
      'full-time': 'Working Full-Time',
      student: 'Student / University',
      other: 'Freelancers / Other',
      'looking-for-job': 'Looking for a Job',
      'part-time': 'Working Part-Time',
      unset: 'Not Specified',
    };
    const employment = {
      breakdown: Object.keys(employmentLabels).map((key) => ({
        key,
        label: employmentLabels[key],
        count: n(c.employment, key),
        percentage: calcPct(n(c.employment, key), totalUsers),
      })),
    };

    // 8. 14-Day trends (Sri Lanka time)
    const todaySlKey = SL_DATE_KEY_FMT.format(new Date());
    const days14 = Array.from({ length: 14 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (13 - i));
      const dateKey = SL_DATE_KEY_FMT.format(d);
      const dayLabel = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Colombo' });
      const weekday = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Colombo' });
      const isToday = i === 13;
      return {
        date: dateKey,
        dayLabel: isToday ? 'Today' : `${weekday} ${dayLabel}`,
        shortLabel: isToday ? 'Today' : dayLabel,
        registrations: Number(c.regsByDay[dateKey] || 0),
        sessions: Number(c.sessionsByDay[dateKey] || 0),
        isToday,
      };
    });
    const newUsersLast7Days = days14.slice(7).reduce((acc, d) => acc + d.registrations, 0);

    return {
      kpis: {
        totalUsers,
        activeSubscriptions: n(c.status, 'active'),
        totalPracticeMinutes: Math.round(c.seconds / 60),
        totalSessions: c.sessions,
        avgSessionDurationSeconds: c.sessions > 0 ? Math.round(c.seconds / c.sessions) : 0,
        totalCostLkr: Number(c.lkr.toFixed(2)),
        totalCostUsd: Number(c.usd.toFixed(2)),
        totalTokens: c.tokens,
        newUsersLast7Days,
        newUsersToday: Number(c.regsByDay[todaySlKey] || 0),
      },
      languageModes,
      levels,
      goals: { breakdown: goalsBreakdown },
      plans,
      dailyCommitment,
      employment,
      trends: { days14 },
    };
  }

  private analyticsSummaryRpcMissing = false;

  /** Preferred: every count from one SQL aggregate (admin_analytics_summary, migration 029). */
  private async fetchAnalyticsCountsRpc(): Promise<AnalyticsCounts | null> {
    if (this.analyticsSummaryRpcMissing || !this.supabase) return null;
    const testAccounts = await this.getTestAccounts().catch(() => [] as TestAccountItem[]);
    const testIds = [...new Set((testAccounts || []).map((t) => t.id).filter((id) => /^[0-9a-f-]{36}$/i.test(id || '')))];
    const testDigits = [
      ...new Set((testAccounts || []).map((t) => (t.phoneNumber || '').replace(/\D/g, '')).filter(Boolean)),
    ];
    const { data, error } = await this.supabase.rpc('admin_analytics_summary', {
      test_ids: testIds,
      test_digits: testDigits,
    });
    if (error || !data) {
      if (error && /function|does not exist|schema cache/i.test(error.message || '')) {
        this.analyticsSummaryRpcMissing = true;
      }
      this.logger.warn(`[Analytics] admin_analytics_summary unavailable: ${error?.message}`);
      return null;
    }
    const counts = (data.counts || {}) as Record<string, Record<string, number>>;
    const byDay = (rows: any[]) => {
      const out: Record<string, number> = {};
      for (const r of rows || []) out[String(r.day).slice(0, 10)] = Number(r.count || 0);
      return out;
    };
    return {
      totalUsers: Number(data.total_users || 0),
      level: counts.level || {},
      goal: counts.goal || {},
      tier: counts.tier || {},
      status: counts.status || {},
      daily: counts.daily || {},
      employment: counts.employment || {},
      lang: counts.lang || {},
      sessions: Number(data.sessions_total || 0),
      seconds: Number(data.seconds_total || 0),
      tokens: Number(data.ledger?.tokens || 0),
      lkr: Number(data.ledger?.lkr || 0),
      usd: Number(data.ledger?.usd || 0),
      regsByDay: byDay(data.registrations),
      sessionsByDay: byDay(data.sessions),
    };
  }

  private async computeAdminAnalyticsOverview() {
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }
    const counts = (await this.fetchAnalyticsCountsRpc()) ?? (await this.computeAnalyticsCountsLegacy());
    return this.buildAnalyticsOverview(counts);
  }

  /** Legacy fallback: counts computed in Node from whole-table reads. */
  private async computeAnalyticsCountsLegacy(): Promise<AnalyticsCounts> {
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }

    try {
      const [
        { data: profiles, error: pErr },
        activity,
        { data: langEvents, error: lErr },
        registeredTestAccounts,
      ] = await Promise.all([
        this.fetchAnalyticsProfiles(),
        this.fetchAnalyticsActivity(),
        this.supabase.from('onboarding_events').select('user_id, metadata, created_at').eq('event_name', 'select_language_mode'),
        this.getTestAccounts().catch(() => [] as TestAccountItem[]),
      ]);

      if (pErr) {
        this.logger.error(`Failed to fetch profiles for analytics: ${pErr.message}`);
        throw new InternalServerErrorException('Database query failed for profiles.');
      }

      const allProfiles = (profiles || []) as any[];
      const allLangEvents = (langEvents || []) as any[];

      // Test account identification - strictly exclude from all analytics
      const testPhoneDigitsSet = new Set<string>(
        (registeredTestAccounts || [])
          .map((t) => (t.phoneNumber || '').replace(/\D/g, ''))
          .filter(Boolean),
      );
      const testAccountIdSet = new Set<string>(
        (registeredTestAccounts || [])
          .map((t) => t.id)
          .filter(Boolean),
      );
      const isTestProfile = (p: any): boolean => {
        if (p.id && testAccountIdSet.has(p.id)) return true;
        const rawPhone = (p.phone_number || '').replace(/\D/g, '');
        if (rawPhone && testPhoneDigitsSet.has(rawPhone)) return true;
        if ((p.monthly_minutes_allowance || 0) >= 9000 || (p.minutes_balance || 0) >= 9000) return true;
        if ((p.monthly_minutes_allowance || 0) >= 9000 || (p.minutes_balance || 0) >= 9000) return true;
        const name = (p.display_name || '').toLowerCase();
        return (
          name.startsWith('test') ||
          name.includes('test user') ||
          name.includes('qa automation') ||
          rawPhone.startsWith('94770000') ||
          rawPhone.startsWith('94710000')
        );
      };

      // Filter only genuine, real learners
      const realProfiles = allProfiles.filter((p) => !isTestProfile(p));
      const realUserIdSet = new Set(realProfiles.map((p) => p.id));
      const totalUsers = realProfiles.length;

      // Filter sessions and usage ledger to include only real users

      // 1. Language Coaching Modes (3 choices: Sinhala Support vs English Only vs Deep Guidance)
      // Collect real user's latest choice from onboarding_events or profile.language_mode
      const userLangModeMap = new Map<string, string>();
      allLangEvents.forEach((ev: any) => {
        const mode = ev.metadata?.languageMode || ev.metadata?.mode;
        if (mode && ev.user_id && realUserIdSet.has(ev.user_id)) {
          userLangModeMap.set(ev.user_id, mode);
        }
      });
      realProfiles.forEach((p) => {
        if (!userLangModeMap.has(p.id) && p.language_mode) {
          userLangModeMap.set(p.id, p.language_mode);
        }
      });

      const bump = (m: Record<string, number>, k: string) => {
        m[k] = (m[k] || 0) + 1;
      };
      const c: AnalyticsCounts = {
        totalUsers: realProfiles.length,
        level: {},
        goal: {},
        tier: {},
        status: {},
        daily: {},
        employment: {},
        lang: {},
        sessions: 0,
        seconds: 0,
        tokens: 0,
        lkr: 0,
        usd: 0,
        regsByDay: {},
        sessionsByDay: {},
      };
      userLangModeMap.forEach((mode) => bump(c.lang, mode));
      for (const p of realProfiles) {
        bump(c.level, (p.level || '').trim().toLowerCase());
        bump(c.goal, (p.goal || 'unset').trim().toLowerCase());
        bump(c.tier, (p.plan_tier || 'starter').trim().toLowerCase());
        bump(c.status, (p.plan_status || 'active').trim().toLowerCase());
        const mins = Number(p.daily_goal_minutes) || 5;
        bump(c.daily, [5, 10, 15, 30].includes(mins) ? String(mins) : '5');
        bump(c.employment, (p.employment_status || 'unset').trim().toLowerCase());
        const k = p.created_at ? SL_DATE_KEY_FMT.format(new Date(p.created_at)) : '';
        if (k) bump(c.regsByDay, k);
      }
      for (const [userId, t] of activity.byUser) {
        if (!realUserIdSet.has(userId)) continue;
        c.seconds += t.seconds;
        c.sessions += t.sessions;
        c.lkr += t.costLkr;
        c.usd += t.costUsd;
        c.tokens += t.tokens;
      }
      for (const d of activity.userDays) {
        if (!realUserIdSet.has(d.userId)) continue;
        c.sessionsByDay[d.day] = (c.sessionsByDay[d.day] || 0) + d.sessions;
      }
      return c;
    } catch (err: any) {
      this.logger.error(`Error in getAdminAnalyticsOverview: ${err?.message}`);
      throw new InternalServerErrorException(err?.message || 'Failed to generate admin analytics overview.');
    }
  }

  /**
   * Admin: Get full personalized detail for a specific user, including sessions history,
   * recent grammar corrections, orders/billing, and roadmap achievements.
   */
  async getAdminUserDetail(userId: string) {
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }

    try {
      // 1. Fetch Profile and Active Subscription concurrently
      const [
        { data: profile, error: pErr },
        { data: sub },
        { data: sessions },
        { data: orders },
        { data: progress },
        { data: ledger },
      ] = await Promise.all([
        this.supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle(),
        this.supabase
          .from('subscriptions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        this.supabase
          .from('sessions')
          .select('id, topic, duration_seconds, overall_score, fluency_score, grammar_score, pronunciation_score, status, created_at, user_rating, user_feedback')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(25),
        this.supabase
          .from('orders')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(20),
        this.supabase
          .from('user_roadmap_progress')
          .select('id, roadmap_level_id, level_number, session_id, status, score_percent, is_passed, xp_earned, completed_at, created_at')
          .eq('user_id', userId)
          .order('level_number', { ascending: true }),
        this.supabase
          .from('usage_ledger')
          .select('total_tokens, cost_lkr, cost_usd')
          .eq('user_id', userId),
      ]);

      if (pErr || !profile) {
        throw new NotFoundException(`User with ID ${userId} not found.`);
      }

      // Fetch recent corrections and transcript turns for the user's sessions
      let corrections: any[] = [];
      let allTurns: any[] = [];
      const sessionIds = (sessions || []).map((s: any) => s.id);
      if (sessionIds.length > 0) {
        const [{ data: corrData }, { data: turnsData }] = await Promise.all([
          this.supabase
            .from('grammar_corrections')
            .select('id, session_id, student_said, more_natural, explanation, highlight_words, created_at')
            .in('session_id', sessionIds)
            .order('created_at', { ascending: false })
            .limit(60),
          this.supabase
            .from('session_turns')
            .select('id, session_id, turn_order, role, text_transcript, timestamp')
            .in('session_id', sessionIds)
            .order('turn_order', { ascending: true }),
        ]);
        corrections = corrData || [];
        allTurns = turnsData || [];
      }

      const turnsBySession = new Map<string, any[]>();
      for (const t of allTurns) {
        if (!t.session_id) continue;
        const txt = (t.text_transcript || '').trim();
        if (!txt || txt === '...' || txt === '(untranscribed / audio speech)') continue;
        if (!turnsBySession.has(t.session_id)) {
          turnsBySession.set(t.session_id, []);
        }
        const list = turnsBySession.get(t.session_id)!;
        const prev = list[list.length - 1];
        if (!prev || prev.role !== t.role || prev.text !== txt) {
          list.push({
            id: t.id,
            role: t.role,
            text: txt,
            timestamp: t.timestamp,
          });
        }
      }

      const correctionsBySession = new Map<string, any[]>();
      for (const c of corrections) {
        if (!c.session_id) continue;
        if (!correctionsBySession.has(c.session_id)) {
          correctionsBySession.set(c.session_id, []);
        }
        correctionsBySession.get(c.session_id)!.push(c);
      }

      const enrichedSessions = (sessions || []).map((s: any) => ({
        ...s,
        turns: turnsBySession.get(s.id) || [],
        corrections: correctionsBySession.get(s.id) || [],
      }));

      const totalTokens = (ledger || []).reduce((acc: number, l: any) => acc + (l.total_tokens || 0), 0);
      const totalCostLkr = (ledger || []).reduce((acc: number, l: any) => acc + Number(l.cost_lkr || 0), 0);
      const totalCostUsd = (ledger || []).reduce((acc: number, l: any) => acc + Number(l.cost_usd || 0), 0);
      const totalPracticeSeconds = (sessions || []).reduce((acc: number, s: any) => acc + (s.duration_seconds || 0), 0);

      const enrichedProfile = {
        ...profile,
        email: (profile as any).email || null,
        avatar_url: (profile as any).avatar_url || null,
        avatarUrl: (profile as any).avatar_url || null,
      };

      const introInfo = this.resolveOnboardingCallStatus(profile, sessions || []);

      const introSession = (sessions || []).find((s: any) => {
        const t = String(s.topic || s.scenario_title || s.scenarioTitle || '').toLowerCase();
        return t.includes('intro') || t.includes('onboarding');
      });

      let onboardingCallTracking: any = null;
      if (introSession && this.supabase) {
        try {
          const { data: diagData } = await this.supabase
            .from('session_diagnostics')
            .select('events')
            .eq('session_id', introSession.id)
            .maybeSingle();

          if (diagData && Array.isArray(diagData.events)) {
            let disconnectReason: string | null = null;
            let micPermission: string | null = null;
            let micMuted: boolean | null = null;
            let hasUserSpoken: boolean | null = null;
            let guideStatus: string | null = null;

            for (const ev of diagData.events) {
              if (ev.event === 'tracking_summary' || ev.event === 'session_meta_update' || ev.event === 'client_finish_payload') {
                try {
                  const p = JSON.parse(ev.detail || '{}');
                  if (p.disconnectReason && !disconnectReason) disconnectReason = p.disconnectReason;
                  if (p.micPermission) micPermission = p.micPermission;
                  if (typeof p.micMuted === 'boolean') micMuted = p.micMuted;
                  if (typeof p.hasUserSpoken === 'boolean') hasUserSpoken = p.hasUserSpoken;
                  if (p.guideStatus) guideStatus = p.guideStatus;
                } catch { }
              }
            }

            if (disconnectReason || micPermission || micMuted !== null || hasUserSpoken !== null || guideStatus) {
              onboardingCallTracking = {
                disconnectReason,
                micPermission,
                micMuted,
                hasUserSpoken,
                guideStatus,
              };
            }
          }
        } catch { }
      }

      let onboardingEvents: any[] = [];
      const profileFlow = Array.isArray((profile as any)?.onboarding_flow)
        ? (profile as any).onboarding_flow
        : [];

      try {
        const { data: evData } = await this.supabase
          .from('onboarding_events')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: true });
        if (evData && evData.length > 0) {
          onboardingEvents = evData;
        } else if (profileFlow.length > 0) {
          onboardingEvents = profileFlow.map((f: any, idx: number) => ({
            id: `flow-${idx}`,
            user_id: userId,
            event_name: f.event,
            step: f.step,
            action: f.action || 'click',
            metadata: f.metadata || {},
            created_at: f.timestamp || f.created_at,
          }));
        }
      } catch {
        onboardingEvents = profileFlow;
      }

      return {
        profile: enrichedProfile,
        onboardingCallStatus: introInfo.status,
        onboardingCallStatusLabel: introInfo.label,
        onboardingCallDuration: introInfo.duration,
        onboardingCallTracking,
        onboardingEvents,
        onboardingFlow: profileFlow,
        stats: {
          totalSessions: (sessions || []).length,
          totalPracticeMinutes: Math.round(totalPracticeSeconds / 60),
          totalTokens,
          totalCostLkr: Number(totalCostLkr.toFixed(2)),
          totalCostUsd: Number(totalCostUsd.toFixed(4)),
        },
        sessions: enrichedSessions,
        corrections,
        orders: orders || [],
        subscription: sub || null,
        roadmapProgress: progress || [],
      };
    } catch (err: any) {
      if (err instanceof NotFoundException) throw err;
      this.logger.error(`Error in getAdminUserDetail: ${err?.message}`);
      throw new InternalServerErrorException(err?.message || 'Failed to fetch user details.');
    }
  }

  /**
   * Admin: Update user's profile, allowance, or plan directly.
   */
  async adminUpdateUser(userId: string, dto: AdminUpdateUserDto) {
    this.invalidateAdminUsersCache();
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }

    const updates: any = {
      updated_at: new Date().toISOString(),
    };

    if (dto.displayName !== undefined) updates.display_name = dto.displayName;
    if (dto.phoneNumber !== undefined && dto.phoneNumber.trim()) {
      updates.phone_number = this.normalizePhoneNumber(dto.phoneNumber.trim());
    }
    if (dto.level !== undefined) updates.level = dto.level;
    if (dto.goal !== undefined) updates.goal = dto.goal;
    if (dto.challenge !== undefined) updates.challenge = dto.challenge;
    if (dto.planTier !== undefined) updates.plan_tier = dto.planTier;
    if (dto.planStatus !== undefined) updates.plan_status = dto.planStatus;
    if (dto.minutesBalance !== undefined) updates.minutes_balance = dto.minutesBalance;
    if (dto.addOnMinutesBalance !== undefined) updates.add_on_minutes_balance = dto.addOnMinutesBalance;
    if (dto.monthlyMinutesAllowance !== undefined) updates.monthly_minutes_allowance = dto.monthlyMinutesAllowance;
    if (dto.baselineFluencyScore !== undefined) updates.baseline_fluency_score = dto.baselineFluencyScore;
    if (dto.baselineGrammarScore !== undefined) updates.baseline_grammar_score = dto.baselineGrammarScore;
    if (dto.baselinePronunciationScore !== undefined) updates.baseline_pronunciation_score = dto.baselinePronunciationScore;

    // Same rule as the learner's own edit: one account per address, blank leaves it unchanged
    const email = await this.checkedEmailInput(dto.email, userId);
    const emailBefore = email !== undefined ? await this.storedEmail(userId) : undefined;
    const updatesWithCols = {
      ...updates,
      ...(email !== undefined ? { email } : {}),
      ...(dto.avatarUrl !== undefined ? { avatar_url: dto.avatarUrl } : {}),
    };

    let { data, error } = await this.supabase
      .from('profiles')
      .update(updatesWithCols)
      .eq('id', userId)
      .select()
      .single();

    if (error?.code === UNIQUE_VIOLATION) throw new ConflictException(EMAIL_TAKEN_MESSAGE);

    if (error && (email !== undefined || dto.avatarUrl !== undefined)) {
      const fallback = await this.supabase
        .from('profiles')
        .update(updates)
        .eq('id', userId)
        .select()
        .single();
      data = fallback.data;
      error = fallback.error;
    }

    if (error || !data) {
      this.logger.error(`Failed to update user profile in adminUpdateUser: ${error?.message}`);
      throw new InternalServerErrorException('Failed to update user profile in database.');
    }
    if (emailBefore !== undefined) await this.noteAddress(userId, emailBefore, data.email, !!data.onboarding_completed_at);

    // The user's open app refreshes its minutes / plan / XP right away
    this.events?.notifyUser(userId, 'stats.changed');
    return {
      success: true,
      message: 'User profile updated successfully.',
      profile: {
        ...data,
        email: data.email ?? dto.email,
        avatar_url: data.avatar_url ?? dto.avatarUrl,
      },
    };
  }

  /**
   * Public: Safe configuration without credentials / secrets
   */
  async getPublicAppConfig() {
    const config = await this.getAppConfig();
    return {
      smsGateway: config.smsGateway,
      pricingNotice: config.pricingNotice,
      termsDisclaimer: config.termsDisclaimer,
      smsTemplate: config.smsTemplate,
      ideamartPricingNotice: config.ideamartPricingNotice,
      ideamartTermsDisclaimer: config.ideamartTermsDisclaimer,
      ideamartSmsTemplate: config.ideamartSmsTemplate,
      ideamartEnabled: config.ideamartEnabled ?? true,
      mspaceEnabled: config.mspaceEnabled ?? true,
      telcoUnsubButtonEnabled: config.telcoUnsubButtonEnabled ?? true,
      onboardingAudiosEnabled: config.onboardingAudiosEnabled ?? false,
      maintenanceMode: config.maintenanceMode ?? {
        enabled: false,
        title: 'Maya is Tuning Up!',
        message: "We are currently conducting scheduled improvements to ensure your English speaking coach is smoother, faster, and always reliable. We'll be back online soon!",
      },

    };
  }

  /**
   * Get application configuration (SMS Gateway, Pricing notices, Terms disclaimer, SMS templates)
   */
  async getAppConfig(options: { fresh?: boolean } = {}): Promise<AppConfigData> {
    // Hot path: /v1/auth/me (via isTestAccount) and /v1/app-config call this on every
    // request. Serve from a short-lived in-process cache with single-flight so a burst
    // of requests costs one DB round-trip + JSON.parse instead of one per request.
    // Every write goes through updateAppConfig(), which reads fresh and invalidates.
    const now = Date.now();
    if (!options.fresh) {
      if (this.appConfigCache && this.appConfigCache.expiresAt > now) {
        return { ...this.appConfigCache.value };
      }
      // Stale-while-revalidate: once a value exists, an expired cache is served immediately
      // while ONE background refresh runs, so no user request waits for the ~1.5 s
      // cross-region read (seen as [SlowRequest] GET /v1/app-config after every expiry).
      // Values older than APP_CONFIG_MAX_STALE_MS are not served; the caller waits instead.
      if (this.appConfigCache && now - this.appConfigCache.expiresAt < AuthService.APP_CONFIG_MAX_STALE_MS) {
        if (!this.appConfigInFlight) {
          const load = this.loadAppConfigFromDb();
          this.appConfigInFlight = load;
          load
            .then((value) => {
              this.appConfigCache = { value, expiresAt: Date.now() + AuthService.APP_CONFIG_TTL_MS };
            })
            .catch(() => undefined)
            .finally(() => {
              if (this.appConfigInFlight === load) this.appConfigInFlight = null;
            });
        }
        return { ...this.appConfigCache.value };
      }
      if (this.appConfigInFlight) {
        return { ...(await this.appConfigInFlight) };
      }
    }

    const load = this.loadAppConfigFromDb();
    if (!options.fresh) this.appConfigInFlight = load;
    try {
      const value = await load;
      this.appConfigCache = { value, expiresAt: Date.now() + AuthService.APP_CONFIG_TTL_MS };
      return { ...value };
    } finally {
      if (this.appConfigInFlight === load) this.appConfigInFlight = null;
    }
  }

  private static readonly APP_CONFIG_TTL_MS = 30_000;
  private static readonly APP_CONFIG_MAX_STALE_MS = 10 * 60_000;
  private appConfigCache: { value: AppConfigData; expiresAt: number } | null = null;
  private appConfigInFlight: Promise<AppConfigData> | null = null;

  private async loadAppConfigFromDb(): Promise<AppConfigData> {
    try {
      const { data, error } = await this.supabase
        .from('roadmap_levels')
        .select('canonical_content')
        .eq('id', 'sys_app_settings')
        .maybeSingle();

      if (!error && data?.canonical_content) {
        const parsed = JSON.parse(data.canonical_content);
        return {
          ...DEFAULT_APP_CONFIG,
          ...parsed,
        };
      }
    } catch (err: any) {
      this.logger.warn(`Could not read sys_app_settings: ${err?.message}. Using default app config.`);
    }

    return { ...DEFAULT_APP_CONFIG };
  }

  /**
   * Update application configuration in database
   */
  async updateAppConfig(dto: UpdateAppConfigDto): Promise<{ success: boolean; config: AppConfigData }> {
    const currentConfig = await this.getAppConfig({ fresh: true });

    // Strip undefined keys so partial updates from settings page do NOT overwrite existing config fields
    const cleanedDto: Partial<UpdateAppConfigDto> = {};
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) {
        (cleanedDto as any)[key] = value;
      }
    }

    let telcoRateHistory = Array.isArray(currentConfig.telcoRateHistory)
      ? [...currentConfig.telcoRateHistory]
      : [{ rateLkr: currentConfig.telcoDailyPriceLkr || 12, effectiveFrom: '2026-01-01T00:00:00.000Z' }];

    if (
      typeof cleanedDto.telcoDailyPriceLkr === 'number' &&
      cleanedDto.telcoDailyPriceLkr > 0 &&
      cleanedDto.telcoDailyPriceLkr !== (currentConfig.telcoDailyPriceLkr ?? 12)
    ) {
      telcoRateHistory.push({
        rateLkr: cleanedDto.telcoDailyPriceLkr,
        effectiveFrom: new Date().toISOString(),
      });
    } else if (Array.isArray(cleanedDto.telcoRateHistory)) {
      telcoRateHistory = cleanedDto.telcoRateHistory;
    }

    const newConfig: AppConfigData = {
      ...currentConfig,
      ...cleanedDto,
      telcoDailyPriceLkr:
        typeof cleanedDto.telcoDailyPriceLkr === 'number' && cleanedDto.telcoDailyPriceLkr > 0
          ? cleanedDto.telcoDailyPriceLkr
          : currentConfig.telcoDailyPriceLkr ?? 12,
      telcoRateHistory,
      // Ensure testAccounts is NEVER wiped out by updates that do not provide testAccounts
      testAccounts:
        cleanedDto.testAccounts !== undefined
          ? cleanedDto.testAccounts
          : currentConfig.testAccounts || [],
    };

    const { error } = await this.supabase
      .from('roadmap_levels')
      .upsert({
        id: 'sys_app_settings',
        level_number: 9999,
        title: 'APP_SYSTEM_SETTINGS',
        is_published: false,
        canonical_content: JSON.stringify(newConfig),
        updated_at: new Date().toISOString(),
      });

    if (error) {
      this.logger.error(`Failed to update app config in database: ${error.message}`);
      throw new InternalServerErrorException('Failed to persist app configuration in database.');
    }

    this.appConfigCache = { value: newConfig, expiresAt: Date.now() + AuthService.APP_CONFIG_TTL_MS };
    this.logger.log(`[AppConfig] Updated successfully. Active SMS gateway: ${newConfig.smsGateway}`);
    // Maintenance switched: every open app re-checks at once (replaces the 30 s polling)
    if ((dto as any).maintenanceMode !== undefined) this.events?.broadcast('maintenance.changed');
    return {
      success: true,
      config: newConfig,
    };
  }

  /**
   * Admin: the registered test accounts. These sign in without an SMS code, so only an admin adds them.
   */
  async getTestAccounts(): Promise<TestAccountItem[]> {
    const config = await this.getAppConfig();
    const testAccounts: TestAccountItem[] = [...(config.testAccounts || [])];

    return testAccounts;
  }

  /**
   * Admin: Create and provision a new test account
   */
  async createTestAccount(dto: CreateTestAccountDto): Promise<{ success: boolean; testAccount: TestAccountItem }> {
    this.invalidateAdminUsersCache();
    const phone = this.normalizePhoneNumber(dto.phoneNumber);
    if (!phone || phone.length < 10) {
      throw new BadRequestException('Please provide a valid phone number.');
    }

    const name = (dto.name || '').trim();
    if (!name) {
      throw new BadRequestException('Please provide a display name for the test account.');
    }

    // 1. Strict validation: Ensure phone number is not already registered as a test account
    const config = await this.getAppConfig();
    const existingList = config.testAccounts || [];
    const cleanPhoneDigits = phone.replace(/\D/g, '');

    const duplicateExists = existingList.some(
      (t) => (t.phoneNumber || '').replace(/\D/g, '') === cleanPhoneDigits,
    );
    if (duplicateExists) {
      throw new BadRequestException(
        `A test account with phone number ${phone} already exists. Please choose a different phone number or edit the existing account.`,
      );
    }

    const planTier = (dto.plan === 'starter' ? 'starter' : 'premium') as any;
    const isPaidTier = planTier !== 'starter';
    const defaultMins = isPaidTier ? 9999 : 15;
    const mins = dto.minutesBalance ?? defaultMins;
    const hintsAllowance = dto.hintsBalance ?? (isPaidTier ? 50 : 0);

    // 2. Provision / update profile in Supabase
    const userProfile = await this.findOrCreateProfileByPhone(phone);
    const resetIntervalMs = isPaidTier ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const targetResetIso = new Date(Date.now() + resetIntervalMs).toISOString();

    const { error: createUpdateErr } = await this.supabase
      .from('profiles')
      .update({
        display_name: name,
        plan_tier: planTier,
        plan_status: 'active',
        billing_cycle: isPaidTier ? 'monthly' : 'daily',
        minutes_balance: mins,
        monthly_minutes_allowance: mins,
        hints_balance: hintsAllowance,
        minutes_reset_at: targetResetIso,
        onboarding_completed_at: userProfile.onboarding_completed_at || new Date().toISOString(),
        last_active_step: '/(tabs)/dashboard',
        updated_at: new Date().toISOString(),
      })
      .eq('id', userProfile.id);
    if (createUpdateErr) {
      this.logger.warn(`[Test Account] Failed to update profile on createTestAccount (${phone}): ${createUpdateErr.message}`);
    }

    // 3. Persist to sys_app_settings.testAccounts
    const filtered = existingList.filter(
      (t) => (t.phoneNumber || '').replace(/\D/g, '') !== cleanPhoneDigits,
    );

    const testAccountItem: TestAccountItem = {
      id: crypto.randomUUID(),
      name,
      phoneNumber: phone,
      plan: planTier,
      minutesBalance: mins,
      hintsBalance: hintsAllowance,
      createdAt: new Date().toISOString(),
    };
    filtered.unshift(testAccountItem);

    await this.updateAppConfig({ testAccounts: filtered });
    this.logger.log(`[Test Account] Admin created test account "${name}" (${phone}) on plan ${dto.plan} (${mins} min)`);

    return {
      success: true,
      testAccount: testAccountItem,
    };
  }

  private getTelcoOperatorLabel(phone: string, provider?: string | null): string {
    const digits = (phone || '').replace(/\D/g, '');
    const prefix = digits.startsWith('94')
      ? digits.slice(2, 4)
      : digits.startsWith('0')
        ? digits.slice(1, 3)
        : digits.slice(0, 2);
    if (prefix === '70' || prefix === '71' || provider === 'mspace') {
      return 'Mobitel (mSpace)';
    }
    if (prefix === '78' || prefix === '72') {
      return 'Hutch (IdeaMart)';
    }
    if (prefix === '75') {
      return 'Airtel (IdeaMart)';
    }
    return 'Dialog (IdeaMart)';
  }

  private async cancelPayHereRemoteSubscription(payhereSubscriptionId: string): Promise<void> {
    if (!payhereSubscriptionId) return;
    const appId = process.env.PAYHERE_APP_ID || '';
    const appSecret = process.env.PAYHERE_APP_SECRET || '';
    if (!appId || !appSecret) return;

    const sandbox = process.env.PAYHERE_SANDBOX !== 'false';
    const baseUrl = sandbox ? 'https://sandbox.payhere.lk' : 'https://www.payhere.lk';
    const authCode = Buffer.from(`${appId}:${appSecret}`).toString('base64');

    const tokenRes = await fetch(`${baseUrl}/merchant/v1/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authCode}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    if (!tokenRes.ok) return;
    const tokenData: any = await tokenRes.json();
    const accessToken = tokenData?.access_token;
    if (!accessToken) return;

    await fetch(`${baseUrl}/merchant/v1/subscription/cancel`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ subscription_id: payhereSubscriptionId }),
    });
  }

  /**
   * Admin: Permanently delete a user profile and all associated data.
   * For non-test accounts, automatically unsubscribes active Starter Telco
   * and/or Pro/Paid PayHere subscriptions before deleting records.
   * Orders, invoices and call costs are kept and anonymised by the database (migration 049), which
   * also writes an account_deletions row; `requestedBy` is recorded on it.
   */
  async deleteUser(userId: string, requestedBy: 'learner' | 'admin' = 'admin'): Promise<{
    success: boolean;
    message: string;
    unsubscribedTelco?: boolean;
    unsubscribedPayhere?: boolean;
  }> {
    this.invalidateAdminUsersCache();
    if (!this.supabase) {
      throw new InternalServerErrorException('Supabase database client not configured.');
    }

    const { data: profile, error: pErr } = await this.supabase
      .from('profiles')
      .select(
        'id, phone_number, display_name, plan_tier, plan_status, billing_cycle, monthly_minutes_allowance, minutes_balance, telco_subscriber_id, telco_provider, intro_offer_used_at, migrated_from_plan',
      )
      .eq('id', userId)
      .maybeSingle();

    if (pErr || !profile) {
      throw new NotFoundException(`User with ID ${userId} not found.`);
    }

    let isTestAccount =
      (profile.monthly_minutes_allowance || 0) >= 9000 ||
      (profile.minutes_balance || 0) >= 9000;
    let config: AppConfigData = { ...DEFAULT_APP_CONFIG };

    // 1. Check & remove from sys_app_settings.testAccounts if present
    try {
      config = await this.getAppConfig();
      const cleanPhoneDigits = (profile.phone_number || '').replace(/\D/g, '');
      const existingTestAccounts = config.testAccounts || [];
      if (
        existingTestAccounts.some((t: any) => {
          const tDigits = (t.phoneNumber || '').replace(/\D/g, '');
          return (cleanPhoneDigits && tDigits === cleanPhoneDigits) || t.id === userId;
        })
      ) {
        isTestAccount = true;
      }

      const filteredTestAccounts = existingTestAccounts.filter((t: any) => {
        const tDigits = (t.phoneNumber || '').replace(/\D/g, '');
        return tDigits !== cleanPhoneDigits && t.id !== userId;
      });
      if (filteredTestAccounts.length !== existingTestAccounts.length) {
        await this.updateAppConfig({ testAccounts: filteredTestAccounts });
      }
    } catch (err: any) {
      this.logger.warn(`Could not sync test accounts on user deletion: ${err.message}`);
    }

    let unsubscribedTelco = false;
    let unsubscribedPayhere = false;
    let cancelledPayhereTier: string | null = null;

    // 2. For real (non-test) accounts, automatically unsubscribe active Telco & PayHere subscriptions
    if (!isTestAccount) {
      try {
        // 2a. Auto-unsubscribe Starter Telco subscription if present
        const subscriberId = profile.telco_subscriber_id;
        const provider = ((profile.telco_provider as any) ||
          this.telcoService.detectProvider(profile.phone_number)) as 'ideamart' | 'mspace';
        const isTelcoAlreadyCancelled =
          profile.plan_tier === 'starter' &&
          (profile.plan_status === 'canceled' || profile.plan_status === 'expired') &&
          !profile.telco_subscriber_id;

        if (subscriberId && !isTelcoAlreadyCancelled && this.telcoService) {
          try {
            await this.telcoService.unsubscribe(provider, subscriberId, config);
            unsubscribedTelco = true;
            this.logger.log(
              `[AdminDelete] Automatically unsubscribed ${provider.toUpperCase()} Telco subscription for user ${userId}`,
            );
          } catch (telcoErr: any) {
            unsubscribedTelco = true;
            this.logger.warn(
              `[AdminDelete] Telco unsubscribe gateway warning for user ${userId}: ${telcoErr?.message}`,
            );
          }
        } else if (
          !isTelcoAlreadyCancelled &&
          profile.plan_tier === 'starter' &&
          profile.plan_status === 'active' &&
          (config.smsGateway === 'ideamart' || config.smsGateway === 'mspace')
        ) {
          unsubscribedTelco = true;
        }

        // 2b. Auto-cancel active Paid / Pro PayHere subscription if present
        const { data: userSubs } = await this.supabase
          .from('subscriptions')
          .select('*')
          .eq('user_id', userId);

        for (const sub of userSubs || []) {
          const isActiveOrPastDue = sub.status === 'ACTIVE' || sub.status === 'PAST_DUE';
          if (isActiveOrPastDue || (sub.payhere_subscription_id && sub.status !== 'CANCELLED')) {
            if (sub.payhere_subscription_id) {
              try {
                await this.cancelPayHereRemoteSubscription(sub.payhere_subscription_id);
                this.logger.log(
                  `[AdminDelete] Automatically cancelled PayHere subscription ${sub.payhere_subscription_id} for user ${userId}`,
                );
              } catch (phErr: any) {
                this.logger.warn(
                  `[AdminDelete] PayHere cancel API warning for user ${userId}: ${phErr?.message}`,
                );
              }
            }
            unsubscribedPayhere = true;
            cancelledPayhereTier = sub.plan_tier || profile.plan_tier || 'pro';
          }
        }

        if (
          !unsubscribedPayhere &&
          profile.plan_tier &&
          profile.plan_tier !== 'starter' &&
          profile.plan_status === 'active'
        ) {
          unsubscribedPayhere = true;
          cancelledPayhereTier = profile.plan_tier;
        }
      } catch (subCleanupErr: any) {
        this.logger.warn(
          `[AdminDelete] Warning during subscription auto-unsubscribe for user ${userId}: ${subCleanupErr?.message}`,
        );
      }
    }

    // 2c. One-time offers stay one-time: before the subscriptions, claims and profile go, keep a
    //     hashed marker of the offers this number used (see billing/offer-markers.ts). Never fails
    //     the deletion. Admin test accounts are skipped so the team can test offers again.
    if (!isTestAccount) {
      await this.recordOfferMarkersBeforeDelete(userId, profile);
    }

    // 3. Clean up child records across all dependent tables
    try {
      const { data: userSessions } = await this.supabase
        .from('sessions')
        .select('id')
        .eq('user_id', userId);

      const sessionIds = (userSessions || []).map((s: any) => s.id);
      if (sessionIds.length > 0) {
        await Promise.allSettled([
          this.supabase.from('grammar_corrections').delete().in('session_id', sessionIds),
          this.supabase.from('session_transcripts').delete().in('session_id', sessionIds),
        ]);
        // Call recordings (R2). Anything left behind here is removed by the 6-hourly retention
        // purge, which deletes recording folders whose session row no longer exists.
        try {
          const bucket = this.supabase.storage.from(SESSION_RECORDINGS_BUCKET);
          const rec = await removeSessionRecordings(bucket as any, sessionIds);
          if (rec.failedSessions.length > 0) {
            this.logger.warn(`[AdminDelete] Could not remove recordings of ${rec.failedSessions.length} session(s) for user ${userId}; retention purge will retry`);
          }
        } catch (recErr: any) {
          this.logger.warn(`[AdminDelete] Recording cleanup error for user ${userId}: ${recErr?.message}`);
        }
      }

      // Orders, invoices and usage_ledger (call costs) are kept on purpose. When the profile row is
      // deleted below, the database (migration 049) strips personal data from them and sets user_id
      // to null, so the admin dashboard still shows every charge as a "Deleted learner" and past cost
      // reports do not change.
      await Promise.allSettled([
        this.supabase.from('sessions').delete().eq('user_id', userId),
        this.supabase.from('subscriptions').delete().eq('user_id', userId),
        this.supabase.from('user_roadmap_progress').delete().eq('user_id', userId),
        this.supabase.from('phone_verifications').delete().eq('phone_number', profile.phone_number),
      ]);
    } catch (err: any) {
      this.logger.warn(`Error cleaning up child records for user ${userId}: ${err.message}`);
    }

    // 4. Delete from profiles
    const { error: delError } = await this.supabase
      .from('profiles')
      .delete()
      .eq('id', userId);

    if (delError) {
      this.logger.error(`Failed to delete profile ${userId}: ${delError.message}`);
      throw new InternalServerErrorException(`Failed to delete user profile: ${delError.message}`);
    }

    // 4b. The database wrote the account_deletions row; add who asked and what was stopped.
    //     Never fails the deletion (e.g. before migration 049 is applied the table does not exist).
    try {
      const { error: recErr } = await this.supabase
        .from('account_deletions')
        .update({
          requested_by: requestedBy,
          paid_subscription_cancelled: unsubscribedPayhere,
          telco_subscription_cancelled: unsubscribedTelco,
        })
        .eq('user_id', userId)
        .eq('requested_by', 'unknown');
      if (recErr) {
        this.logger.warn(`[AdminDelete] Could not complete the deletion record for ${userId}: ${recErr.message}`);
      }
    } catch (recErr: any) {
      this.logger.warn(`[AdminDelete] Could not complete the deletion record for ${userId}: ${recErr?.message}`);
    }

    // 5. Delete corresponding auth.users record so re-registration creates a clean account
    try {
      const { error: authDelError } = await this.supabase.auth.admin.deleteUser(userId);
      if (authDelError) {
        this.logger.warn(`[AdminDelete] Note deleting auth.users ${userId}: ${authDelError.message}`);
      }
    } catch (authDelErr: any) {
      this.logger.warn(`[AdminDelete] Exception deleting auth.users ${userId}: ${authDelErr?.message}`);
    }

    const userLabel = profile.display_name || profile.phone_number;
    let message = `User ${userLabel} successfully deleted.`;
    if (!isTestAccount) {
      if (unsubscribedPayhere && unsubscribedTelco) {
        message = `User ${userLabel} deleted. Active ${(cancelledPayhereTier || 'PRO').toUpperCase()} (PayHere) and Starter Telco subscriptions were automatically unsubscribed.`;
      } else if (unsubscribedPayhere) {
        message = `User ${userLabel} deleted and their active ${(cancelledPayhereTier || 'PRO').toUpperCase()} (PayHere) subscription was automatically unsubscribed.`;
      } else if (unsubscribedTelco) {
        message = `User ${userLabel} deleted and their Starter Telco subscription was automatically unsubscribed.`;
      }
    }

    this.logger.log(`[AccountDelete] requested by ${requestedBy}: ${message} (ID: ${userId})`);
    return {
      success: true,
      message,
      unsubscribedTelco,
      unsubscribedPayhere,
    };
  }

  /** The offers a learner used, written as hashed markers before their account is deleted. */
  private async recordOfferMarkersBeforeDelete(
    userId: string,
    profile: { phone_number?: string | null; intro_offer_used_at?: string | null; migrated_from_plan?: string | null },
  ): Promise<void> {
    const secret = readOfferMarkerSecret(this.configService);
    if (!secret) {
      this.logger.warn('[AccountDelete] OFFER_MARKER_SECRET is not set: one-time offers are not remembered after deletion.');
      return;
    }
    try {
      const offers: string[] = [];
      let usedIntro = Boolean(profile.intro_offer_used_at || profile.migrated_from_plan);
      if (!usedIntro) {
        const { data: paidSubs } = await this.supabase
          .from('subscriptions')
          .select('id')
          .eq('user_id', userId)
          .gt('installments_paid', 0)
          .limit(1);
        usedIntro = Array.isArray(paidSubs) && paidSubs.length > 0;
      }
      if (usedIntro) offers.push(INTRO_OFFER);

      const { data: claims } = await this.supabase.from('promotion_claims').select('promo_code').eq('user_id', userId);
      for (const c of (claims || []) as Array<{ promo_code?: string | null }>) {
        if (c.promo_code) offers.push(promoOffer(c.promo_code));
      }

      const n = await recordUsedOffers(this.supabase, secret, profile.phone_number || '', offers);
      if (n > 0) this.logger.log(`[AccountDelete] Kept ${n} one-time offer marker(s) for ${userId}`);
    } catch (err: any) {
      this.logger.warn(`[AccountDelete] Could not keep one-time offer markers for ${userId}: ${err?.message}`);
    }
  }

  /**
   * Admin: Remove a test account and delete its corresponding profile
   */
  async deleteTestAccount(idOrPhone: string): Promise<{ success: boolean; deletedId: string }> {
    this.invalidateAdminUsersCache();
    const config = await this.getAppConfig();
    const existingList = config.testAccounts || [];
    const cleanParam = idOrPhone.trim();
    const cleanParamDigits = cleanParam.replace(/\D/g, '');

    const found = existingList.find(
      (t) =>
        t.id === cleanParam ||
        (t.phoneNumber || '').replace(/\D/g, '') === cleanParamDigits,
    );

    // 1. Remove from sys_app_settings.testAccounts
    if (found) {
      const filtered = existingList.filter((t) => t.id !== found.id);
      await this.updateAppConfig({ testAccounts: filtered });
      this.logger.log(`[Test Account] Admin removed test account "${found.name}" (${found.phoneNumber})`);
    }

    // 2. Also remove matching user profile from database
    const targetPhone = found ? found.phoneNumber : idOrPhone;
    const cleanTargetDigits = targetPhone.replace(/\D/g, '');

    const { data: profiles } = await this.supabase
      .from('profiles')
      .select('id, phone_number')
      .or(`id.eq.${idOrPhone},phone_number.eq.${this.normalizePhoneNumber(targetPhone)}`);

    let targetProfile = profiles && profiles.length > 0 ? profiles[0] : null;

    if (!targetProfile && cleanTargetDigits.length >= 9) {
      const { data: fallbackProfiles } = await this.supabase
        .from('profiles')
        .select('id, phone_number');
      targetProfile =
        (fallbackProfiles || []).find(
          (p: any) => (p.phone_number || '').replace(/\D/g, '') === cleanTargetDigits,
        ) || null;
    }

    if (targetProfile) {
      await this.deleteUser(targetProfile.id);
    } else if (!found) {
      throw new NotFoundException(`Test account or user '${idOrPhone}' not found.`);
    }

    return {
      success: true,
      deletedId: found?.id || targetProfile?.id || idOrPhone,
    };
  }

  /**
   * Student: Submit a complaint or feedback item (stored in `public.user_complaints`)
   */
  async submitComplaint(userId: string, dto: SubmitComplaintDto) {
    const cleanMsg = (dto.message || '').trim();
    if (!cleanMsg) {
      throw new BadRequestException('Complaint message cannot be empty.');
    }

    const { data: profile } = await this.supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const complaintItem = {
      id: crypto.randomUUID(),
      userId,
      displayName: profile?.display_name || 'Student',
      phoneNumber: profile?.phone_number || '',
      email: (profile as any)?.email || null,
      avatarUrl: (profile as any)?.avatar_url || null,
      planTier: profile?.plan_tier || 'starter',
      message: cleanMsg,
      status: 'open' as 'open' | 'resolved',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const { error } = await this.supabase.from('user_complaints').insert({
      id: complaintItem.id,
      user_id: userId,
      display_name: complaintItem.displayName,
      phone_number: complaintItem.phoneNumber,
      email: complaintItem.email,
      avatar_url: complaintItem.avatarUrl,
      plan_tier: complaintItem.planTier,
      message: complaintItem.message,
      status: complaintItem.status,
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (error) {
      this.logger.error(`Failed to insert complaint into user_complaints: ${error.message}`);
      throw new InternalServerErrorException(`Could not save complaint: ${error.message}`);
    }

    return {
      success: true,
      complaint: complaintItem,
    };
  }

  /**
   * Admin: Retrieve all student complaints enriched with latest user profile data
   */
  /** Display fields for just the given users (chunked to keep the request URL short). */
  private async fetchDisplayProfiles(userIds: Array<string | null | undefined>): Promise<Map<string, any>> {
    const ids = [...new Set(userIds.filter((id): id is string => !!id))];
    const map = new Map<string, any>();
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    const results = await Promise.all(
      chunks.map((chunk) =>
        this.supabase
          .from('profiles')
          .select('id, display_name, phone_number, email, avatar_url, level, plan_tier')
          .in('id', chunk),
      ),
    );
    for (const { data } of results) for (const p of data || []) map.set(p.id, p);
    return map;
  }

  private adminComplaintsRpcMissing = false;

  /**
   * Admin complaints, filtered / searched / sorted / paged in Postgres
   * (admin_complaints_page, migration 029). Falls back to the count + range query.
   */
  async getAdminComplaintsPage(req: PageRequest, f: { status?: string; search?: string; sort?: string }) {
    const status = f.status === 'open' || f.status === 'resolved' ? f.status : null;
    const sort = f.sort === 'oldest' ? 'oldest' : 'newest';
    if (!this.adminComplaintsRpcMissing) {
      const first = await this.supabase.rpc('admin_complaints_page', {
        p_status: status,
        p_search: AuthService.searchTerm(f.search) || null,
        p_sort: sort,
        p_offset: (req.page - 1) * req.pageSize,
        p_limit: req.pageSize,
      });
      let data: any = first.data;
      if (!first.error && data) {
        let win = pageWindow(req, Number(data.total || 0));
        if (win.pagination.page !== req.page) {
          // Past the last page: fetch the clamped page
          const again = await this.supabase.rpc('admin_complaints_page', {
            p_status: status,
            p_search: AuthService.searchTerm(f.search) || null,
            p_sort: sort,
            p_offset: win.from,
            p_limit: req.pageSize,
          });
          if (!again.error && again.data) data = again.data;
          win = pageWindow(req, Number(data.total || 0));
        }
        const st = data.stats || {};
        return {
          stats: {
            total: Number(st.total || 0),
            open: Number(st.open || 0),
            resolved: Number(st.resolved || 0),
            oldestOpenAt: st.oldest_open_at || null,
          },
          complaints: ((data.rows || []) as any[]).map((row) => ({
            id: row.id,
            userId: row.user_id,
            displayName: row.display_name || 'Anonymous Student',
            phoneNumber: row.phone_number || 'No phone',
            email: row.email || null,
            avatarUrl: row.avatar_url || null,
            planTier: row.plan_tier || 'starter',
            level: row.level || 'Intermediate',
            message: row.message,
            status: (row.status || 'open') as 'open' | 'resolved',
            createdAt: row.created_at || new Date().toISOString(),
            updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
            adminReply: row.admin_reply || null,
            resolvedAt: row.resolved_at || null,
            replySeenAt: row.reply_seen_at || null,
            smsStatus: row.sms_status || null,
          })),
          pagination: win.pagination,
        };
      }
      if (first.error && /function|does not exist|schema cache/i.test(first.error.message || '')) {
        this.adminComplaintsRpcMissing = true;
      }
      this.logger.warn(`[AdminComplaints] admin_complaints_page unavailable: ${first.error?.message}`);
    }
    return this.getAdminComplaints(req);
  }

  private adminReviewsRpcMissing = false;

  /**
   * Admin session reviews, filtered / searched / sorted / paged in Postgres together with the
   * dashboard stats (admin_reviews_page, migration 029). Falls back to the legacy in-memory path.
   */
  async getAdminSessionReviewsPage(
    req: PageRequest,
    f: { star?: string; content?: string; search?: string; sort?: string },
  ) {
    const starNum = Number(f.star);
    const star = Number.isInteger(starNum) && starNum >= 1 && starNum <= 5 ? starNum : null;
    const content = f.content === 'WITH_COMMENT' || f.content === 'RATING_ONLY' ? f.content : null;
    const sort = ['oldest', 'highest', 'lowest'].includes(f.sort || '') ? f.sort : 'newest';
    if (!this.adminReviewsRpcMissing) {
      const call = (offset: number) =>
        this.supabase.rpc('admin_reviews_page', {
          p_star: star,
          p_content: content,
          p_search: AuthService.searchTerm(f.search) || null,
          p_sort: sort,
          p_offset: offset,
          p_limit: req.pageSize,
        });
      const first = await call((req.page - 1) * req.pageSize);
      let data: any = first.data;
      if (!first.error && data) {
        let win = pageWindow(req, Number(data.total || 0));
        if (win.pagination.page !== req.page) {
          const again = await call(win.from);
          if (!again.error && again.data) data = again.data;
          win = pageWindow(req, Number(data.total || 0));
        }
        const st = data.stats || {};
        const total = Number(st.total || 0);
        const withComment = Number(st.with_comment || 0);
        const sc = st.star_counts || {};
        const last7Avg = st.last7_avg == null ? null : Number(st.last7_avg);
        const prev7Avg = st.prev7_avg == null ? null : Number(st.prev7_avg);
        return {
          stats: {
            totalReviews: total,
            avgRating: Number(st.avg_rating || 0),
            commentsCount: withComment,
            withoutCommentsCount: total - withComment,
            starCounts: { 5: Number(sc['5'] || 0), 4: Number(sc['4'] || 0), 3: Number(sc['3'] || 0), 2: Number(sc['2'] || 0), 1: Number(sc['1'] || 0) },
            last7Count: Number(st.last7_count || 0),
            avgDelta: last7Avg != null && prev7Avg != null ? last7Avg - prev7Avg : null,
            days: ((st.days || []) as any[]).map((d) => ({
              day: String(d.day).slice(0, 10),
              count: Number(d.count || 0),
              avg: Number(d.avg || 0),
            })),
          },
          reviews: ((data.rows || []) as any[]).map((row) => ({
            id: row.id,
            sessionId: row.id,
            userId: row.user_id,
            displayName: row.display_name || 'Anonymous Student',
            phoneNumber: row.phone_number || 'No phone',
            email: row.email || null,
            avatarUrl: row.avatar_url || null,
            planTier: row.plan_tier || 'starter',
            level: row.level || 'Intermediate',
            topic: row.topic || 'Speaking Practice',
            durationSeconds: row.duration_seconds || 0,
            overallScore: row.overall_score || 0,
            rating: Number(row.rating) || 5,
            feedback: row.feedback || null,
            createdAt: row.created_at || new Date().toISOString(),
          })),
          pagination: win.pagination,
        };
      }
      if (first.error && /function|does not exist|schema cache/i.test(first.error.message || '')) {
        this.adminReviewsRpcMissing = true;
      }
      this.logger.warn(`[AdminReviews] admin_reviews_page unavailable: ${first.error?.message}`);
    }
    return this.getAdminSessionReviews(req);
  }

  async getAdminComplaints(pageReq?: PageRequest | null) {
    // Counts are done in the database (head-only count queries) and only the requested page
    // of rows is downloaded, instead of reading the whole table to count/paginate in Node.
    const countQ = () => this.supabase.from('user_complaints').select('id', { count: 'exact', head: true });
    const [totalRes, resolvedRes] = await Promise.all([countQ(), countQ().eq('status', 'resolved')]);
    const totalCount = totalRes.count || 0;
    const resolvedCount = resolvedRes.count || 0;
    // Rows with a null status are treated as open, so open = total - resolved.
    const openCount = Math.max(0, totalCount - resolvedCount);

    const cols = 'id, user_id, display_name, phone_number, email, avatar_url, plan_tier, message, status, created_at, updated_at, admin_reply, resolved_at, reply_seen_at, sms_status';
    let pagination: { page: number; pageSize: number; total: number; totalPages: number } | undefined;
    let rowsQ = this.supabase.from('user_complaints').select(cols).order('created_at', { ascending: false });
    if (pageReq) {
      const totalPages = Math.max(1, Math.ceil(totalCount / pageReq.pageSize));
      const page = Math.min(pageReq.page, totalPages);
      const start = (page - 1) * pageReq.pageSize;
      rowsQ = rowsQ.range(start, start + pageReq.pageSize - 1);
      pagination = { page, pageSize: pageReq.pageSize, total: totalCount, totalPages };
    }
    let { data: tableRows, error } = await rowsQ;
    if (error) {
      // Older databases may lack some optional columns: fall back to select('*')
      let fb = this.supabase.from('user_complaints').select('*').order('created_at', { ascending: false });
      if (pagination) {
        const start = (pagination.page - 1) * pagination.pageSize;
        fb = fb.range(start, start + pagination.pageSize - 1);
      }
      ({ data: tableRows, error } = await fb);
    }
    if (error) {
      this.logger.error(`Failed to query user_complaints: ${error.message}`);
    }

    const paged = { items: (tableRows || []) as any[], pagination };
    const profileMap = await this.fetchDisplayProfiles(paged.items.map((r) => r.user_id));

    const complaints = paged.items
      .map((row: any) => {
        const prof = row.user_id ? profileMap.get(row.user_id) : null;
        return {
          id: row.id,
          userId: row.user_id,
          displayName: prof?.display_name || row.display_name || 'Anonymous Student',
          phoneNumber: prof?.phone_number || row.phone_number || 'No phone',
          email: prof?.email || row.email || null,
          avatarUrl: prof?.avatar_url || row.avatar_url || null,
          planTier: prof?.plan_tier || row.plan_tier || 'starter',
          level: prof?.level || 'Intermediate',
          message: row.message,
          status: (row.status || 'open') as 'open' | 'resolved',
          createdAt: row.created_at || new Date().toISOString(),
          updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
          adminReply: row.admin_reply || null,
          resolvedAt: row.resolved_at || null,
          replySeenAt: row.reply_seen_at || null,
          smsStatus: row.sms_status || null,
        };
      })
      ;

    return {
      stats: {
        total: totalCount,
        open: openCount,
        resolved: resolvedCount,
      },
      complaints,
      ...(paged.pagination ? { pagination: paged.pagination } : {}),
    };
  }

  /**
   * Admin: Update complaint status ('open' | 'resolved')
   */
  async updateComplaintStatus(complaintId: string, status: 'open' | 'resolved') {
    const nowIso = new Date().toISOString();
    await this.supabase
      .from('user_complaints')
      .update({ status, updated_at: nowIso })
      .eq('id', complaintId);

    return { success: true, id: complaintId, status };
  }

  /**
   * Admin: resolve a complaint with a reply the learner sees in the app, optionally texting them.
   */
  async resolveComplaintWithReply(complaintId: string, reply: string, sendSms: boolean) {
    return resolveComplaintWithReply(this.supabase, this.smsProvider, this.logger, { complaintId, reply, sendSms });
  }

  /** Learner: their own complaints and any replies (Account -> My feedback, reply popup). */
  async getMyComplaints(userId: string) {
    return { complaints: await listMyComplaints(this.supabase, userId) };
  }

  /** Learner: closed the reply popup, so it is not shown again. */
  async markComplaintReplySeen(userId: string, complaintId: string) {
    return markComplaintReplySeen(this.supabase, userId, complaintId);
  }

  /**
   * Admin: Delete a complaint
   */
  async deleteComplaint(complaintId: string) {
    await this.supabase.from('user_complaints').delete().eq('id', complaintId);
    return { success: true, deletedId: complaintId };
  }

  /**
   * Admin: Retrieve all student session reviews enriched with user profiles,
   * calculating star counts and separating written comments.
   */
  async getAdminSessionReviews(pageReq?: PageRequest | null) {
    if (!this.supabase) {
      return {
        stats: {
          totalReviews: 0,
          avgRating: 0,
          commentsCount: 0,
          withoutCommentsCount: 0,
          starCounts: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
        },
        reviews: [],
      };
    }

    // `summary` was selected but never used (it is the largest column); dropped.
    const { data: sessions, error } = await this.supabase
      .from('sessions')
      .select('id, user_id, topic, duration_seconds, overall_score, user_rating, user_feedback, created_at, start_time')
      .not('user_rating', 'is', null)
      .order('created_at', { ascending: false });

    if (error) {
      this.logger.error(`Failed to query session reviews: ${error.message}`);
    }

    const allRows = ((sessions || []) as any[]).sort(
      (a, b) =>
        new Date(b.created_at || b.start_time || 0).getTime() - new Date(a.created_at || a.start_time || 0).getTime(),
    );

    // Stats cover every review; profiles are looked up only for the rows on this page.
    const starCounts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let totalScore = 0;
    let commentsCount = 0;
    for (const row of allRows) {
      const rating = Number(row.user_rating) || 5;
      const star = Math.min(5, Math.max(1, Math.round(rating)));
      starCounts[star] = (starCounts[star] || 0) + 1;
      totalScore += rating;
      if (row.user_feedback && String(row.user_feedback).trim().length > 0) commentsCount += 1;
    }

    const paged = pageReq ? paginateArray(allRows, pageReq) : { items: allRows, pagination: undefined };
    const profileMap = await this.fetchDisplayProfiles(paged.items.map((r) => r.user_id));

    const reviews = paged.items
      .map((row: any) => {
        const prof = row.user_id ? profileMap.get(row.user_id) : null;
        const feedback = row.user_feedback ? String(row.user_feedback).trim() : null;
        return {
          id: row.id,
          sessionId: row.id,
          userId: row.user_id,
          displayName: prof?.display_name || 'Anonymous Student',
          phoneNumber: prof?.phone_number || 'No phone',
          email: prof?.email || null,
          avatarUrl: prof?.avatar_url || null,
          planTier: prof?.plan_tier || 'starter',
          level: prof?.level || 'Intermediate',
          topic: row.topic || 'Speaking Practice',
          durationSeconds: row.duration_seconds || 0,
          overallScore: row.overall_score || 0,
          rating: Number(row.user_rating) || 5,
          feedback: feedback && feedback.length > 0 ? feedback : null,
          createdAt: row.created_at || row.start_time || new Date().toISOString(),
        };
      })
      ;

    const totalReviews = allRows.length;
    const avgRating = totalReviews > 0 ? Number((totalScore / totalReviews).toFixed(1)) : 0;

    return {
      stats: {
        totalReviews,
        avgRating,
        commentsCount,
        withoutCommentsCount: totalReviews - commentsCount,
        starCounts,
      },
      reviews,
      ...(paged.pagination ? { pagination: paged.pagination } : {}),
    };
  }

  /**
   * Admin: Delete or clear a session review
   */
  async deleteSessionReview(sessionId: string) {
    if (this.supabase) {
      await this.supabase
        .from('sessions')
        .update({ user_rating: null, user_feedback: null })
        .eq('id', sessionId);
    }
    return { success: true, deletedId: sessionId };
  }

  /**
   * In-memory cache for public leaderboard to make it blazing fast.
   * Key format: `${period}:${limit}` -> caches top ranked entries.
   * TTL: 5 minutes with stale-while-revalidate.
   */
  private static readonly LEADERBOARD_CACHE_TTL_MS = 5 * 60_000;
  private readonly leaderboardCache = new Map<
    string,
    { timestamp: number; data: { rankedEntries: any[]; totalParticipants: number } }
  >();
  private readonly leaderboardInFlight = new Map<string, Promise<{ rankedEntries: any[]; totalParticipants: number }>>();

  /**
   * Public / Student Leaderboard: Computes rankings across all real users in `public.profiles`
   * based on XP earned and practice minutes consumed. Users with 0 XP and 0 minutes get rank = null (N/A).
   * Supports `limit` (default 50) and fast in-memory caching.
   */
  async getPublicLeaderboard(
    userId?: string,
    period: 'weekly' | 'monthly' | 'all_time' = 'weekly',
    limit: number = 50,
  ) {
    if (!this.supabase) {
      return { entries: [], myEntry: null, totalParticipants: 0 };
    }

    try {
      const now = Date.now();
      // The dataset is the full ranking; limit only slices it, so it is not part of the key.
      const cacheKey = period;
      const cached = this.leaderboardCache.get(cacheKey);

      // Single-flight for every rebuild (background and cold), so a burst of requests after
      // the TTL expires triggers one rebuild instead of one per request.
      const startRebuild = () => {
        let pending = this.leaderboardInFlight.get(cacheKey);
        if (!pending) {
          pending = this.rebuildLeaderboardDataset(cacheKey, period, limit);
          this.leaderboardInFlight.set(cacheKey, pending);
        }
        return pending;
      };

      // Stale-while-revalidate: if fresh cache hit (under 5 min), return immediately!
      if (cached && now - cached.timestamp < AuthService.LEADERBOARD_CACHE_TTL_MS) {
        return this.formatLeaderboardResponse(cached.data.rankedEntries, cached.data.totalParticipants, userId, limit);
      }

      // If stale cache hit exists, serve it instantly and rebuild in the background
      if (cached) {
        startRebuild().catch(() => { });
        return this.formatLeaderboardResponse(cached.data.rankedEntries, cached.data.totalParticipants, userId, limit);
      }

      // Cold start: wait on single-flight rebuild
      const dataset = await startRebuild();
      return this.formatLeaderboardResponse(dataset.rankedEntries, dataset.totalParticipants, userId, limit);
    } catch (err: any) {
      this.logger.warn(`getPublicLeaderboard error: ${err?.message}`);
      return { entries: [], myEntry: null, totalParticipants: 0 };
    }
  }

  private formatLeaderboardResponse(
    rankedEntries: any[],
    totalParticipants: number,
    userId?: string,
    limit: number = 50,
  ) {
    let myEntry: any = null;
    if (userId) {
      const found = rankedEntries.find((r) => r.userId === userId);
      if (found) {
        myEntry = { ...found, isCurrentUser: true };
      }
    }

    const topEntries = rankedEntries.slice(0, limit).map((r) => ({
      ...r,
      isCurrentUser: userId ? r.userId === userId : false,
    }));

    return {
      entries: topEntries,
      myEntry,
      totalParticipants,
    };
  }

  /**
   * Raw rows behind every leaderboard period. Weekly / monthly / all-time used to each read the
   * same three whole tables; now they share one read per TTL window (single-flight).
   */
  private leaderboardRaw: { timestamp: number; data: { profiles: any[]; progressRows: any[]; sessionRows: any[]; xpEventRows: any[] } } | null = null;
  private leaderboardRawInFlight: Promise<{ profiles: any[]; progressRows: any[]; sessionRows: any[]; xpEventRows: any[] }> | null = null;

  private async fetchLeaderboardRaw(): Promise<{ profiles: any[]; progressRows: any[]; sessionRows: any[]; xpEventRows: any[] }> {
    if (this.leaderboardRaw && Date.now() - this.leaderboardRaw.timestamp < AuthService.LEADERBOARD_CACHE_TTL_MS) {
      return this.leaderboardRaw.data;
    }
    if (this.leaderboardRawInFlight) return this.leaderboardRawInFlight;

    this.leaderboardRawInFlight = (async () => {
      const [profilesRes, progressRes, sessionsRes, xpEventsRes] = await Promise.all([
        this.supabase
          .from('profiles')
          .select('id, display_name, phone_number, avatar_url, created_at, monthly_minutes_allowance, add_on_minutes_balance, minutes_balance')
          .order('created_at', { ascending: true }),
        this.supabase
          .from('user_roadmap_progress')
          .select('id, user_id, roadmap_level_id, level_number, status, is_passed, xp_earned, completed_at, created_at'),
        this.supabase
          .from('sessions')
          .select('user_id, duration_seconds, created_at, roadmap_level_id'),
        // Event XP (streak bonus). Optional: before migration 027 the table does not exist.
        this.supabase.from('xp_events').select('user_id, amount, created_at'),
      ]);
      const err = profilesRes.error || progressRes.error || sessionsRes.error;
      if (err) {
        // Keep serving the previous rows rather than caching a partial/empty dataset
        if (this.leaderboardRaw) return this.leaderboardRaw.data;
        throw new Error(`leaderboard raw fetch failed: ${err.message}`);
      }
      const data = {
        profiles: profilesRes.data || [],
        progressRows: progressRes.data || [],
        sessionRows: sessionsRes.data || [],
        xpEventRows: (xpEventsRes.error ? [] : xpEventsRes.data) || [],
      };
      this.leaderboardRaw = { timestamp: Date.now(), data };
      return data;
    })();

    try {
      return await this.leaderboardRawInFlight;
    } finally {
      this.leaderboardRawInFlight = null;
    }
  }

  private async rebuildLeaderboardDataset(
    cacheKey: string,
    period: 'weekly' | 'monthly' | 'all_time',
    limit: number,
  ): Promise<{ rankedEntries: any[]; totalParticipants: number }> {
    try {
      const now = Date.now();
      const cutoffMs =
        period === 'weekly'
          ? now - 7 * 24 * 60 * 60 * 1000
          : period === 'monthly'
            ? now - 30 * 24 * 60 * 60 * 1000
            : 0;

      const { profiles, progressRows, sessionRows, xpEventRows } = await this.fetchLeaderboardRaw();

      const allProfiles = Array.isArray(profiles) ? profiles : [];
      const xpByUser = new Map<string, number>();
      const allTimeXpByUser = new Map<string, number>();
      const completedLevelsByUser = new Map<string, Set<string>>();
      const allTimeLevelsByUser = new Map<string, Set<string>>();

      if (Array.isArray(progressRows)) {
        for (const row of progressRows) {
          if (!row.user_id) continue;
          if (row.status === 'completed' || row.is_passed) {
            const key = String(row.roadmap_level_id || row.level_number || row.id || '');
            const earned = typeof row.xp_earned === 'number' ? row.xp_earned : Number(row.xp_earned) || 0;

            let allSet = allTimeLevelsByUser.get(row.user_id);
            if (!allSet) {
              allSet = new Set<string>();
              allTimeLevelsByUser.set(row.user_id, allSet);
            }
            if (!allSet.has(key)) {
              allSet.add(key);
              allTimeXpByUser.set(row.user_id, (allTimeXpByUser.get(row.user_id) || 0) + earned);
            }

            const ts = row.completed_at
              ? new Date(row.completed_at).getTime()
              : row.created_at
                ? new Date(row.created_at).getTime()
                : now;
            if (cutoffMs === 0 || ts >= cutoffMs) {
              let set = completedLevelsByUser.get(row.user_id);
              if (!set) {
                set = new Set<string>();
                completedLevelsByUser.set(row.user_id, set);
              }
              if (!set.has(key)) {
                set.add(key);
                xpByUser.set(row.user_id, (xpByUser.get(row.user_id) || 0) + earned);
              }
            }
          }
        }
      }

      const sessionSecondsByUser = new Map<string, number>();
      const allTimeSessionSecondsByUser = new Map<string, number>();
      if (Array.isArray(sessionRows)) {
        for (const s of sessionRows) {
          if (!s.user_id) continue;
          const dur = Number(s.duration_seconds) || 0;
          allTimeSessionSecondsByUser.set(
            s.user_id,
            (allTimeSessionSecondsByUser.get(s.user_id) || 0) + dur,
          );
          const ts = s.created_at ? new Date(s.created_at).getTime() : now;
          if (cutoffMs === 0 || ts >= cutoffMs) {
            sessionSecondsByUser.set(
              s.user_id,
              (sessionSecondsByUser.get(s.user_id) || 0) + dur,
            );
          }
          if (!s.roadmap_level_id && dur >= 30) {
            const normalMins = Math.max(1, Math.floor(dur / 60));
            const normalXp = normalMins * 5;
            allTimeXpByUser.set(s.user_id, (allTimeXpByUser.get(s.user_id) || 0) + normalXp);
            if (cutoffMs === 0 || ts >= cutoffMs) {
              xpByUser.set(s.user_id, (xpByUser.get(s.user_id) || 0) + normalXp);
            }
          }
        }
      }

      // Event XP (streak bonus etc.) from the XP ledger
      for (const ev of Array.isArray(xpEventRows) ? xpEventRows : []) {
        if (!ev.user_id) continue;
        const amount = Number(ev.amount) || 0;
        allTimeXpByUser.set(ev.user_id, (allTimeXpByUser.get(ev.user_id) || 0) + amount);
        const ts = ev.created_at ? new Date(ev.created_at).getTime() : now;
        if (cutoffMs === 0 || ts >= cutoffMs) {
          xpByUser.set(ev.user_id, (xpByUser.get(ev.user_id) || 0) + amount);
        }
      }

      // XP totals from the single shared calculator (same numbers as the dashboard and rank)
      {
        const calc = computeXpByUser({ progressRows, sessionRows, xpEventRows }, cutoffMs);
        xpByUser.clear();
        allTimeXpByUser.clear();
        calc.period.forEach((v, k) => xpByUser.set(k, v));
        calc.allTime.forEach((v, k) => allTimeXpByUser.set(k, v));
      }

      const entries = allProfiles.map((p: any) => {
        const dbPeriodXp = xpByUser.get(p.id) || 0;
        const dbAllTimeXp = allTimeXpByUser.get(p.id) || dbPeriodXp;
        const sessionMinutes = Math.round((sessionSecondsByUser.get(p.id) || 0) / 60);
        const allowance = Number(p.monthly_minutes_allowance ?? 5) + Number(p.add_on_minutes_balance ?? 0);
        const balance = Number(p.minutes_balance ?? allowance);
        const quotaMinutesUsed = Math.max(0, allowance - balance);
        const minutesConsumed = Math.max(sessionMinutes, quotaMinutesUsed);
        const levelNumber = levelForXp(dbAllTimeXp);
        const avatarUrl = (p as any).avatar_url || null;
        const rawName = (p.display_name || '').trim();
        const fallbackPhone = p.phone_number
          ? `Learner ••${String(p.phone_number).slice(-4)}`
          : 'Learner';

        return {
          userId: p.id,
          displayName: rawName || fallbackPhone,
          avatarUrl,
          levelNumber,
          xp: dbPeriodXp,
          minutesConsumed,
          createdAt: p.created_at || '',
        };
      });

      entries.sort((a, b) => {
        if (b.xp !== a.xp) return b.xp - a.xp;
        if (b.minutesConsumed !== a.minutesConsumed) return b.minutesConsumed - a.minutesConsumed;
        return String(a.createdAt).localeCompare(String(b.createdAt));
      });

      let activeRankCounter = 0;
      const rankedEntries = entries.map((entry) => {
        const hasActivity = entry.xp > 0 || entry.minutesConsumed > 0;
        return {
          rank: hasActivity ? ++activeRankCounter : null,
          userId: entry.userId,
          displayName: entry.displayName,
          avatarUrl: entry.avatarUrl,
          levelNumber: entry.levelNumber,
          xp: entry.xp,
          minutesConsumed: entry.minutesConsumed,
        };
      });

      const totalParticipants = rankedEntries.length;
      const dataset = { rankedEntries, totalParticipants };
      this.leaderboardCache.set(cacheKey, {
        timestamp: now,
        data: dataset,
      });
      return dataset;
    } finally {
      this.leaderboardInFlight.delete(cacheKey);
    }
  }

  /**
   * Track returning students coming back after downtime/outage
   */
  async recordComebackPing(userId: string, metadata: any = {}) {
    try {
      const now = new Date().toISOString();

      try {
        await this.supabase
          .from('profiles')
          .update({ last_comeback_at: now })
          .eq('id', userId);
      } catch (err: any) { }

      await this.supabase.from('onboarding_events').insert({
        user_id: userId,
        event_name: 'user_comeback',
        step: metadata?.campaign || 'outage_recovery',
        action: 'visit',
        metadata: {
          comeback_at: now,
          client: metadata?.client || 'web',
          user_agent: metadata?.userAgent || '',
          ...metadata,
        },
      });

      return { success: true, timestamp: now };
    } catch (err: any) {
      this.logger.warn(`recordComebackPing error for user ${userId}: ${err?.message}`);
      return { success: false, error: err?.message };
    }
  }

  /**
   * Check if user is eligible to claim a promotion based on database claims and campaign period.
   * Completely avoids client-side local storage reliance.
   */
  async checkPromotionEligibility(userId: string, promoCode: string) {
    const normalizedPromo = (promoCode || 'outage-comeback-nov26').trim().toLowerCase();

    const profile = await this.getProfile(userId);
    if (!profile) {
      return { available: false, reason: 'user_not_found' };
    }

    // Inactive students cannot claim outage compensation
    if (
      profile.plan_status === 'canceled' ||
      profile.plan_status === 'expired' ||
      profile.plan_status === 'past_due'
    ) {
      return { available: false, reason: 'user_inactive' };
    }

    // Check if user has already claimed this promotion in DB
    const { data: claims } = await this.supabase
      .from('promotion_claims')
      .select('id, claimed_at, status')
      .eq('user_id', userId)
      .eq('promo_code', normalizedPromo);

    if (claims && claims.length > 0) {
      return { available: false, alreadyClaimed: true, reason: 'already_claimed' };
    }
    // Claimed with this number on an account that was since deleted
    if (await hasUsedOffer(this.supabase, readOfferMarkerSecret(this.configService), profile.phone_number || '', promoOffer(normalizedPromo))) {
      return { available: false, alreadyClaimed: true, reason: 'already_claimed' };
    }

    // Check campaign validity window from DB or local seed
    let campaign: any = null;
    try {
      const { data: dbCampaign } = await this.supabase
        .from('promotion_campaigns')
        .select('*')
        .eq('id', normalizedPromo)
        .maybeSingle();
      if (dbCampaign) campaign = dbCampaign;
    } catch { }

    if (!campaign) {
      campaign = this.localCampaigns.find((c) => c.id === normalizedPromo);
    }

    const refusal = await this.promotionRefusal(campaign, profile);
    if (refusal) return { available: false, reason: refusal };

    return { available: true, alreadyClaimed: false, campaign };
  }

  /** Why this learner cannot have this campaign, or null. A code with no campaign behind it is refused. */
  private async promotionRefusal(campaign: any, profile: UserProfileData): Promise<string | null> {
    if (!campaign) return 'campaign_not_found';
    if (campaign.status !== 'active') return 'campaign_inactive';
    const time = (v: any) => (v ? new Date(v).getTime() : NaN);
    const now = Date.now();
    if (time(campaign.start_date ?? campaign.startDate) > now) return 'campaign_not_started';
    if (time(campaign.end_date ?? campaign.endDate) < now) return 'campaign_expired';

    const tiers = campaign.target_tiers ?? campaign.targetTiers;
    if (Array.isArray(tiers) && tiers.length > 0 && !tiers.includes(profile.plan_tier)) return 'not_eligible';
    const joined = time((profile as any).created_at);
    if (joined > time(campaign.user_created_before ?? campaign.userCreatedBefore)) return 'not_eligible';
    if (joined < time(campaign.user_created_after ?? campaign.userCreatedAfter)) return 'not_eligible';

    const maxClaims = Number(campaign.max_claims ?? campaign.maxClaims) || 0;
    if (maxClaims > 0) {
      const { count } = await this.supabase
        .from('promotion_claims')
        .select('id', { count: 'exact', head: true })
        .eq('promo_code', campaign.id);
      if ((count || 0) >= maxClaims) return 'campaign_full';
    }
    return null;
  }

  /**
   * Student: Claim apology or comeback promo (3-Day Pro Pass for starters, +100 bonus minutes for paid users)
   * Extensible for future holiday/marketing promotions.
   */
  async claimPromotion(userId: string, promoCode: string, metadata: any = {}) {
    const normalizedPromo = (promoCode || 'outage-comeback-nov26').trim().toLowerCase();

    const profile = await this.getProfile(userId);
    if (!profile) {
      throw new NotFoundException('User profile not found');
    }

    // Outage compensation is for active students only - not for inactive / canceled accounts
    if (
      profile.plan_status === 'canceled' ||
      profile.plan_status === 'expired' ||
      profile.plan_status === 'past_due'
    ) {
      throw new BadRequestException('Outage compensation is available for active students only.');
    }

    let alreadyClaimed = false;

    // Check promotion_claims table ONLY
    const { data: existingClaims, error: claimsErr } = await this.supabase
      .from('promotion_claims')
      .select('id, promo_code, reward_type, reward_value, claimed_at, status')
      .eq('user_id', userId)
      .eq('promo_code', normalizedPromo);

    if (!claimsErr && existingClaims && existingClaims.length > 0) {
      alreadyClaimed = true;
    }
    // Claimed with this number on an account that was since deleted
    if (
      !alreadyClaimed &&
      (await hasUsedOffer(this.supabase, readOfferMarkerSecret(this.configService), profile.phone_number || '', promoOffer(normalizedPromo)))
    ) {
      alreadyClaimed = true;
    }

    if (alreadyClaimed) {
      return {
        success: true,
        alreadyClaimed: true,
        message: 'You have already claimed this promotion.',
        profile: await this.getProfile(userId),
      };
    }

    const isStarter = profile.plan_tier === 'starter';
    let rewardType: 'pro_pass' | 'bonus_minutes' | 'discount_pass' = 'pro_pass';
    let rewardValue = 120;
    let expiresAt: string | null = null;
    let message = '';

    const now = new Date();

    // Fetch dynamic campaign definition from DB or local seeds
    let campaign: any = null;
    try {
      const { data: dbCamp } = await this.supabase
        .from('promotion_campaigns')
        .select('*')
        .eq('id', normalizedPromo)
        .maybeSingle();
      if (dbCamp) campaign = dbCamp;
    } catch { }

    if (!campaign) {
      campaign = this.localCampaigns.find((c) => c.id === normalizedPromo);
    }

    const refusal = await this.promotionRefusal(campaign, profile);
    if (refusal) throw new BadRequestException('This promotion is not available.');

    const starterType =
      campaign?.starter_reward_type ||
      campaign?.starterRewardType ||
      (campaign?.reward_type === 'bonus_minutes' ? 'bonus_minutes' : 'pro_pass');
    const starterVal = Number(
      campaign?.starter_reward_value || campaign?.starterRewardValue || campaign?.reward_value || 120,
    );
    const starterDays = Number(
      campaign?.starter_trial_days || campaign?.starterTrialDays || campaign?.trial_days || 3,
    );
    const paidVal = Number(
      campaign?.paid_reward_value || campaign?.paidRewardValue || 100,
    );

    let profileUpdate: Record<string, any>;
    if (isStarter && starterType === 'pro_pass') {
      rewardValue = starterVal;
      expiresAt = new Date(now.getTime() + starterDays * 24 * 60 * 60 * 1000).toISOString();
      profileUpdate = {
        plan_tier: 'pro',
        plan_status: 'trialing',
        monthly_minutes_allowance: starterVal,
        minutes_balance: starterVal,
        minutes_reset_at: expiresAt,
      };
      message = `${starterDays}-Day Pro Pass (${starterVal} Minutes) activated successfully! Enjoy your English practice.`;
    } else {
      rewardType = 'bonus_minutes';
      rewardValue = isStarter ? starterVal : paidVal;
      profileUpdate = {
        add_on_minutes_balance: (profile.add_on_minutes_balance || 0) + rewardValue,
        minutes_balance: (profile.minutes_balance || 0) + rewardValue,
      };
      message = isStarter
        ? `${rewardValue} Free Minutes added directly to your account!`
        : `${rewardValue} Free Non-Expiring Bonus Minutes added directly to your account!`;
    }

    // The claim is recorded before the reward: the unique index (052) lets only one of several
    // requests sent at the same time through.
    const { error: claimError } = await this.supabase.from('promotion_claims').insert({
      user_id: userId,
      promo_code: normalizedPromo,
      campaign_name: campaign.title || normalizedPromo,
      reward_type: rewardType,
      reward_value: rewardValue,
      original_tier: profile.plan_tier,
      claimed_at: now.toISOString(),
      expires_at: expiresAt,
      status: 'active',
      metadata: {
        ...metadata,
        phone_number: profile.phone_number,
        display_name: profile.display_name,
      },
    });
    if (claimError?.code === UNIQUE_VIOLATION) {
      return {
        success: true,
        alreadyClaimed: true,
        message: 'You have already claimed this promotion.',
        profile: await this.getProfile(userId),
      };
    }
    if (claimError) {
      this.logger.error(`Could not record promotion claim: ${claimError.message}`);
      throw new InternalServerErrorException('Could not claim this promotion. Please try again.');
    }

    const { error: rewardError } = await this.supabase
      .from('profiles')
      .update({ ...profileUpdate, active_promo_code: normalizedPromo, last_comeback_at: now.toISOString() })
      .eq('id', userId);
    if (rewardError) {
      await this.supabase.from('promotion_claims').delete().eq('user_id', userId).eq('promo_code', normalizedPromo);
      this.logger.error(`Could not apply promotion reward: ${rewardError.message}`);
      throw new InternalServerErrorException('Could not claim this promotion. Please try again.');
    }

    const updatedProfile = await this.getProfile(userId);

    return {
      success: true,
      alreadyClaimed: false,
      rewardType,
      rewardValue,
      expiresAt,
      message,
      profile: updatedProfile,
    };
  }

  /**
   * Admin: Overview metrics for comeback and promotions tracking
   */
  async getAdminPromotionsOverview() {
    try {
      // Only user_id is needed for the distinct-user count (was user_id + created_at).
      const { data: comebackEvents } = await this.supabase
        .from('onboarding_events')
        .select('user_id')
        .eq('event_name', 'user_comeback');

      const uniqueComebackUsers = new Set(comebackEvents?.map((e: any) => e.user_id) || []);
      const totalComebacks = uniqueComebackUsers.size;

      // Head-only count queries instead of downloading every claim row to count in Node.
      const claimCount = () => this.supabase.from('promotion_claims').select('id', { count: 'exact', head: true });
      const [allRes, proPassRes, bonusRes] = await Promise.all([
        claimCount(),
        claimCount().eq('reward_type', 'pro_pass'),
        claimCount().eq('reward_type', 'bonus_minutes'),
      ]);
      const totalClaims = allRes.count || 0;
      const starterProPassClaims = proPassRes.count || 0;
      const paidBonusClaims = bonusRes.count || 0;

      const campaigns = [
        {
          id: 'outage-comeback-nov26',
          name: 'Outage Recovery & Apology Campaign (3-Day Pro Pass / 100 Bonus Mins)',
          status: 'active',
          totalClaims,
          starterProPassClaims,
          paidBonusClaims,
        },
      ];

      return {
        totalComebacks,
        totalClaims,
        starterProPassClaims,
        paidBonusClaims,
        campaigns,
      };
    } catch (err: any) {
      this.logger.error(`getAdminPromotionsOverview error: ${err?.message}`);
      return {
        totalComebacks: 0,
        totalClaims: 0,
        starterProPassClaims: 0,
        paidBonusClaims: 0,
        campaigns: [],
      };
    }
  }

  /**
   * Admin: List paginated promotion claims with user details
   */
  async getAdminPromotionClaims(query: AdminPromotionClaimsQueryDto = {}) {
    try {
      const page = Math.max(1, Number(query.page || 1));
      const limit = Math.min(100, Math.max(1, Number((query as any).pageSize || query.limit || 10)));
      const offset = (page - 1) * limit;

      let claims: any[] = [];
      let total = 0;

      let req = this.supabase
        .from('promotion_claims')
        .select('*', { count: 'exact' });

      if (query.promoCode) {
        req = req.eq('promo_code', query.promoCode.trim().toLowerCase());
      }

      // Server-side search: promo code / tier on the claim, or the claimant's name / phone
      const term = AuthService.searchTerm(query.search);
      if (term) {
        const { data: matchUsers } = await this.supabase
          .from('profiles')
          .select('id')
          .or(`display_name.ilike.%${term}%,phone_number.ilike.%${term}%`)
          .limit(500);
        const ors = [`promo_code.ilike.%${term}%`, `original_tier.ilike.%${term}%`];
        const ids = ((matchUsers || []) as any[]).map((u) => u.id);
        if (ids.length) ors.push(`user_id.in.(${ids.join(',')})`);
        req = req.or(ors.join(','));
      }

      req = req.order('claimed_at', { ascending: false }).range(offset, offset + limit - 1);

      const { data: dbClaims, count, error } = await req;

      if (!error && dbClaims) {
        claims = dbClaims;
        total = count || claims.length;
      }

      const userIds = Array.from(new Set(claims.map((c) => c.user_id).filter(Boolean)));
      let userMap: Record<string, any> = {};

      if (userIds.length > 0) {
        const { data: users } = await this.supabase
          .from('profiles')
          .select('id, phone_number, display_name, email, avatar_url, level, plan_tier, plan_status, minutes_balance')
          .in('id', userIds);

        if (users) {
          userMap = Object.fromEntries(users.map((u) => [u.id, u]));
        }
      }

      const enriched = claims.map((c) => {
        const u = userMap[c.user_id] || {};
        return {
          ...c,
          user: {
            id: c.user_id,
            phoneNumber: u.phone_number || c.metadata?.phone_number || 'N/A',
            displayName: u.display_name || c.metadata?.display_name || 'Anonymous',
            email: u.email || null,
            avatarUrl: u.avatar_url || null,
            level: u.level || 'Beginner',
            currentTier: u.plan_tier || 'starter',
            planStatus: u.plan_status || 'active',
            minutesBalance: u.minutes_balance || 0,
          },
        };
      });

      const totalPages = Math.max(1, Math.ceil(total / limit));
      return {
        data: enriched,
        total,
        page,
        limit,
        totalPages,
        pagination: { page, pageSize: limit, total, totalPages },
      };
    } catch (err: any) {
      this.logger.error(`getAdminPromotionClaims error: ${err?.message}`);
      return { data: [], total: 0, page: 1, limit: 10, totalPages: 1, pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 } };
    }
  }

  private localCampaigns: any[] = [
    {
      id: 'outage-comeback-nov26',
      title: 'Global Infrastructure Outage Recovery & Apology Campaign',
      description: 'Apology compensation for 3-day global infrastructure outage. Starter users get 3-Day Pro Pass (120 mins); Paid subscribers receive 100 non-expiring bonus minutes.',
      status: 'active',
      rewardType: 'pro_pass',
      rewardValue: 120,
      trialDays: 3,
      targetAudience: 'old_only',
      targetTiers: ['starter', 'basic', 'pro', 'premium'],
      userCreatedBefore: '2026-11-17T23:59:59.000Z',
      validDays: 7,
      startDate: '2026-11-17T00:00:00.000Z',
      endDate: '2026-11-24T23:59:59.000Z',
      createdAt: '2026-11-17T00:00:00.000Z',
    },
  ];

  /**
   * Admin: List all campaigns with claim metrics
   */
  async getPromotionCampaigns() {
    try {
      let campaigns: any[] = [];
      const { data: dbCampaigns, error } = await this.supabase
        .from('promotion_campaigns')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && dbCampaigns && dbCampaigns.length > 0) {
        campaigns = dbCampaigns.map((c) => ({
          id: c.id,
          title: c.title,
          description: c.description,
          promoType: c.promo_type || 'comeback',
          status: c.status,
          rewardType: c.reward_type,
          rewardValue: Number(c.reward_value),
          trialDays: c.trial_days || 3,
          starterRewardType: c.starter_reward_type || (c.reward_type === 'bonus_minutes' ? 'bonus_minutes' : 'pro_pass'),
          starterRewardValue: Number(c.starter_reward_value || c.reward_value || 120),
          starterTrialDays: Number(c.starter_trial_days || c.trial_days || 3),
          paidRewardType: c.paid_reward_type || 'bonus_minutes',
          paidRewardValue: Number(c.paid_reward_value || 100),
          targetAudience: c.target_audience || 'all',
          targetTiers: c.target_tiers || ['starter', 'basic', 'pro', 'premium'],
          userCreatedBefore: c.user_created_before,
          userCreatedAfter: c.user_created_after,
          validDays: c.valid_days || 7,
          startDate: c.start_date,
          endDate: c.end_date,
          createdAt: c.created_at,
        }));
      } else {
        campaigns = [...this.localCampaigns];
      }

      const { data: allClaims } = await this.supabase
        .from('promotion_claims')
        .select('promo_code, reward_type');

      const claimsByCode: Record<string, { total: number; starter: number; paid: number }> = {};
      (allClaims || []).forEach((cl: any) => {
        const code = cl.promo_code?.toLowerCase();
        if (!claimsByCode[code]) {
          claimsByCode[code] = { total: 0, starter: 0, paid: 0 };
        }
        claimsByCode[code].total++;
        if (cl.reward_type === 'pro_pass') claimsByCode[code].starter++;
        else claimsByCode[code].paid++;
      });

      return campaigns.map((camp) => {
        const stats = claimsByCode[camp.id.toLowerCase()] || { total: 0, starter: 0, paid: 0 };
        return {
          ...camp,
          totalClaims: stats.total,
          starterProPassClaims: stats.starter,
          paidBonusClaims: stats.paid,
        };
      });
    } catch (err: any) {
      this.logger.error(`getPromotionCampaigns error: ${err?.message}`);
      return this.localCampaigns;
    }
  }

  /**
   * Admin: Create a new promotion / comeback campaign
   */
  async createPromotionCampaign(dto: CreatePromotionCampaignDto) {
    const id = dto.id.trim().toLowerCase();
    const now = new Date();
    const validDays = Number(dto.validDays || 7);
    const endDate = dto.endDate || new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000).toISOString();

    const starterRewardType =
      dto.starterRewardType ||
      (dto.rewardType === 'bonus_minutes' ? 'bonus_minutes' : 'pro_pass');
    const starterRewardValue = Number(
      dto.starterRewardValue || dto.rewardValue || (starterRewardType === 'pro_pass' ? 120 : 30),
    );
    const starterTrialDays = Number(dto.starterTrialDays || dto.trialDays || 3);
    const paidRewardType = dto.paidRewardType || 'bonus_minutes';
    const paidRewardValue = Number(dto.paidRewardValue || 100);
    const promoType = dto.promoType || 'comeback';

    const newCampaign = {
      id,
      title: dto.title.trim(),
      description: dto.description?.trim() || '',
      promo_type: promoType,
      status: dto.status || 'active',
      reward_type: starterRewardType,
      reward_value: starterRewardValue,
      trial_days: starterTrialDays,
      starter_reward_type: starterRewardType,
      starter_reward_value: starterRewardValue,
      starter_trial_days: starterTrialDays,
      paid_reward_type: paidRewardType,
      paid_reward_value: paidRewardValue,
      target_audience: dto.targetAudience || 'all',
      target_tiers: dto.targetTiers || ['starter', 'basic', 'pro', 'premium'],
      user_created_before: dto.userCreatedBefore || null,
      user_created_after: dto.userCreatedAfter || null,
      valid_days: validDays,
      start_date: dto.startDate || now.toISOString(),
      end_date: endDate,
      max_claims: dto.maxClaims || null,
      created_at: now.toISOString(),
    };

    try {
      await this.supabase.from('promotion_campaigns').upsert(newCampaign);
    } catch (err: any) {
      this.logger.warn(`Could not persist to promotion_campaigns table: ${err?.message}`);
    }

    const existingIdx = this.localCampaigns.findIndex((c) => c.id === id);
    const mappedObj = {
      id: newCampaign.id,
      title: newCampaign.title,
      description: newCampaign.description,
      promoType: newCampaign.promo_type,
      status: newCampaign.status,
      rewardType: newCampaign.reward_type,
      rewardValue: newCampaign.reward_value,
      trialDays: newCampaign.trial_days,
      starterRewardType: newCampaign.starter_reward_type,
      starterRewardValue: newCampaign.starter_reward_value,
      starterTrialDays: newCampaign.starter_trial_days,
      paidRewardType: newCampaign.paid_reward_type,
      paidRewardValue: newCampaign.paid_reward_value,
      targetAudience: newCampaign.target_audience,
      targetTiers: newCampaign.target_tiers,
      userCreatedBefore: newCampaign.user_created_before,
      userCreatedAfter: newCampaign.user_created_after,
      validDays: newCampaign.valid_days,
      startDate: newCampaign.start_date,
      endDate: newCampaign.end_date,
      createdAt: newCampaign.created_at,
    };

    if (existingIdx >= 0) {
      this.localCampaigns[existingIdx] = mappedObj;
    } else {
      this.localCampaigns.unshift(mappedObj);
    }

    return {
      success: true,
      campaign: mappedObj,
      message: `Campaign "${newCampaign.title}" created successfully!`,
    };
  }

  /**
   * Admin: Update / Edit an existing promotion campaign
   */
  async updatePromotionCampaign(id: string, dto: UpdatePromotionCampaignDto) {
    const normalizedId = id.trim().toLowerCase();
    const updateData: any = {};
    if (dto.title) updateData.title = dto.title.trim();
    if (dto.description !== undefined) updateData.description = dto.description.trim();
    if (dto.promoType) updateData.promo_type = dto.promoType;
    if (dto.status) updateData.status = dto.status;
    if (dto.starterRewardType) {
      updateData.starter_reward_type = dto.starterRewardType;
      updateData.reward_type = dto.starterRewardType;
    }
    if (dto.starterRewardValue !== undefined) {
      updateData.starter_reward_value = Number(dto.starterRewardValue);
      updateData.reward_value = Number(dto.starterRewardValue);
    }
    if (dto.starterTrialDays !== undefined) {
      updateData.starter_trial_days = Number(dto.starterTrialDays);
      updateData.trial_days = Number(dto.starterTrialDays);
    }
    if (dto.paidRewardType) updateData.paid_reward_type = dto.paidRewardType;
    if (dto.paidRewardValue !== undefined) updateData.paid_reward_value = Number(dto.paidRewardValue);
    if (dto.targetAudience) updateData.target_audience = dto.targetAudience;
    if (dto.targetTiers) updateData.target_tiers = dto.targetTiers;
    if (dto.validDays !== undefined) {
      updateData.valid_days = Number(dto.validDays);
      updateData.end_date = new Date(Date.now() + Number(dto.validDays) * 24 * 60 * 60 * 1000).toISOString();
    }
    if (dto.startDate) updateData.start_date = dto.startDate;
    if (dto.endDate) updateData.end_date = dto.endDate;
    if (dto.maxClaims !== undefined) updateData.max_claims = dto.maxClaims;

    try {
      await this.supabase
        .from('promotion_campaigns')
        .update(updateData)
        .eq('id', normalizedId);
    } catch (err: any) {
      this.logger.warn(`Could not update promotion_campaigns table: ${err?.message}`);
    }

    const found = this.localCampaigns.find((c) => c.id === normalizedId);
    if (found) {
      Object.assign(found, {
        title: updateData.title || found.title,
        description: updateData.description !== undefined ? updateData.description : found.description,
        promoType: updateData.promo_type || found.promoType,
        status: updateData.status || found.status,
        starterRewardType: updateData.starter_reward_type || found.starterRewardType,
        starterRewardValue:
          updateData.starter_reward_value !== undefined ? updateData.starter_reward_value : found.starterRewardValue,
        starterTrialDays:
          updateData.starter_trial_days !== undefined ? updateData.starter_trial_days : found.starterTrialDays,
        paidRewardType: updateData.paid_reward_type || found.paidRewardType,
        paidRewardValue:
          updateData.paid_reward_value !== undefined ? updateData.paid_reward_value : found.paidRewardValue,
        targetAudience: updateData.target_audience || found.targetAudience,
        validDays: updateData.valid_days !== undefined ? updateData.valid_days : found.validDays,
        startDate: updateData.start_date || found.startDate,
        endDate: updateData.end_date || found.endDate,
      });
    }

    return {
      success: true,
      id: normalizedId,
      campaign: found || updateData,
      message: `Campaign updated successfully!`,
    };
  }

  /**
   * Admin: Update campaign status (active, scheduled, ended, draft)
   */
  async updateCampaignStatus(id: string, status: string) {
    const normalizedId = id.trim().toLowerCase();
    try {
      await this.supabase
        .from('promotion_campaigns')
        .update({ status })
        .eq('id', normalizedId);
    } catch { }

    const found = this.localCampaigns.find((c) => c.id === normalizedId);
    if (found) {
      found.status = status;
    }

    return { success: true, id: normalizedId, status };
  }

  /**
   * Admin: Count targeted audience for SMS broadcast
   */
  async getSmsAudienceCount(audience: 'all' | 'paid' | 'nonpaid'): Promise<{ count: number }> {
    try {
      let query = this.supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .not('phone_number', 'is', null);

      if (audience === 'paid') {
        query = query
          .in('plan_tier', ['pro', 'premium', 'basic'])
          .eq('plan_status', 'active');
      } else if (audience === 'nonpaid') {
        query = query.or('plan_tier.eq.starter,plan_status.neq.active');
      }

      const { count, error } = await query;
      if (error) {
        this.logger.warn(`[getSmsAudienceCount] Supabase count query warning: ${error.message}`);
        // Fallback: select phone numbers and filter
        const { data: allProfiles } = await this.supabase
          .from('profiles')
          .select('id, phone_number, plan_tier, plan_status');
        const filtered = (allProfiles || []).filter((p: any) => {
          if (!p.phone_number) return false;
          const isPaid =
            (p.plan_tier === 'pro' || p.plan_tier === 'premium' || p.plan_tier === 'basic') &&
            p.plan_status === 'active';
          if (audience === 'paid') return isPaid;
          if (audience === 'nonpaid') return !isPaid;
          return true;
        });
        return { count: filtered.length };
      }

      return { count: count || 0 };
    } catch (err: any) {
      this.logger.error(`[getSmsAudienceCount] Error: ${err.message}`);
      return { count: 0 };
    }
  }

  /**
   * Admin: Broadcast targeted SMS to users as a background job.
   * Returns immediately with { jobId, totalTargeted } to prevent holding HTTP requests open.
   */
  async broadcastSms(dto: {
    audience: 'all' | 'paid' | 'nonpaid' | 'specific';
    message: string;
    phoneNumbers?: string[];
    linkUrl?: string;
    campaignName?: string;
  }) {
    if (!dto.message || !dto.message.trim()) {
      throw new BadRequestException('SMS message content cannot be empty.');
    }

    const cleanMessage = dto.message.trim();
    const phoneSet = new Set<string>();

    if (dto.audience === 'specific') {
      if (!Array.isArray(dto.phoneNumbers) || dto.phoneNumbers.length === 0) {
        throw new BadRequestException('Please provide at least one recipient phone number for specific broadcast.');
      }
      for (const raw of dto.phoneNumbers) {
        const norm = this.normalizePhoneNumber(raw);
        if (norm && norm.length >= 10) {
          phoneSet.add(norm);
        }
      }
    } else {
      // Query profiles from database
      const { data: profiles, error } = await this.supabase
        .from('profiles')
        .select('phone_number, plan_tier, plan_status')
        .not('phone_number', 'is', null);

      if (error) {
        throw new BadRequestException(`Failed to query user profiles: ${error.message}`);
      }

      for (const p of profiles || []) {
        if (!p.phone_number) continue;
        const isPaid =
          (p.plan_tier === 'pro' || p.plan_tier === 'premium' || p.plan_tier === 'basic') &&
          p.plan_status === 'active';
        if (dto.audience === 'paid' && !isPaid) continue;
        if (dto.audience === 'nonpaid' && isPaid) continue;

        const norm = this.normalizePhoneNumber(p.phone_number);
        if (norm && norm.length >= 10) {
          phoneSet.add(norm);
        }
      }
    }

    const recipients = Array.from(phoneSet);
    // Personalization ({{name}}, {{first_name}}) and click tracking both need phone -> user
    const needsProfiles = /\{\{/.test(cleanMessage) || Boolean(dto.linkUrl);
    const profileByPhone = needsProfiles ? await this.loadSmsProfilesByPhone() : new Map<string, { id: string; name: string }>();
    const tracking = dto.linkUrl
      ? await this.prepareSmsCampaign(dto, recipients, cleanMessage, profileByPhone)
      : null;
    if (recipients.length === 0) {
      return {
        success: true,
        jobId: null,
        totalTargeted: 0,
        totalSent: 0,
        totalFailed: 0,
        message: 'No recipients matched the targeted audience criteria.',
      };
    }

    const jobId = crypto.randomUUID();
    const job: BroadcastSmsJob = {
      jobId,
      status: 'processing',
      totalTargeted: recipients.length,
      totalSent: 0,
      totalFailed: 0,
      failedNumbers: [],
      createdAt: new Date().toISOString(),
    };
    this.smsBroadcastJobs.set(jobId, job);

    this.logger.log(`[broadcastSms] Queued background SMS broadcast job ${jobId} for ${recipients.length} recipients (audience '${dto.audience}')...`);

    // Live progress to admin dashboards over /events (counts only, no phone numbers), at most
    // twice a second, plus a final update. Replaces the admin page polling the job every 1.5 s.
    let lastProgressAt = 0;
    const emitProgress = (final = false) => {
      const now = Date.now();
      if (!final && now - lastProgressAt < 500) return;
      lastProgressAt = now;
      this.events?.notifyAdmins('broadcast.progress', {
        jobId,
        status: job.status,
        totalTargeted: recipients.length,
        totalSent: job.totalSent,
        totalFailed: job.totalFailed,
        message: job.message,
      });
    };

    // Process sends in the background (fire-and-forget with chunking)
    (async () => {
      const CHUNK_SIZE = 5;
      for (let i = 0; i < recipients.length; i += CHUNK_SIZE) {
        const chunk = recipients.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map(async (phone) => {
            try {
              // With a link: each recipient gets their own tracked URL (?r=<token>)
              const text = renderSmsTemplate(cleanMessage, {
                name: profileByPhone.get(phone)?.name,
                link: tracking ? tracking.linkFor(phone) : null,
              });
              const res = await this.smsProvider.sendRawMessage(phone, text);
              if (res.success) {
                job.totalSent++;
              } else {
                job.totalFailed++;
                job.failedNumbers.push(phone);
              }
            } catch {
              job.totalFailed++;
              job.failedNumbers.push(phone);
            }
          }),
        );
        emitProgress();
        // Small pause between chunks (100ms)
        if (i + CHUNK_SIZE < recipients.length) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }

      job.status = 'completed';
      job.completedAt = new Date().toISOString();
      if (tracking) await tracking.finish(job.totalSent, job.totalFailed, job.failedNumbers);
      job.message = `Broadcast finished. Successfully sent to ${job.totalSent} recipient(s)${job.totalFailed > 0 ? `, ${job.totalFailed} failed` : ''}.`;
      emitProgress(true);
      this.logger.log(`[broadcastSms] Job ${jobId} finished. Sent: ${job.totalSent}, Failed: ${job.totalFailed}`);

      // Auto-expire job from memory after 1 hour to prevent memory bloat
      setTimeout(() => {
        this.smsBroadcastJobs.delete(jobId);
      }, 60 * 60 * 1000);
    })().catch((err: any) => {
      job.status = 'failed';
      job.completedAt = new Date().toISOString();
      job.message = `Broadcast failed unexpectedly: ${err?.message || String(err)}`;
      emitProgress(true);
      this.logger.error(`[broadcastSms] Job ${jobId} encountered fatal error: ${err?.message}`);
    });

    return {
      success: true,
      jobId,
      totalTargeted: recipients.length,
      message: `Broadcast job started. ${recipients.length} SMS message(s) queued for background delivery.`,
    };
  }

  /**
   * Admin: Get progress and status of a background SMS broadcast job
   */
  getBroadcastSmsJob(jobId: string): BroadcastSmsJob | null {
    return this.smsBroadcastJobs.get(jobId) || null;
  }

  // ---------------------------------------------------------------------------------------
  // SMS campaign click tracking (migration 024). Each recipient's SMS carries their own
  // ?r=<token>; the web app reports the click (POST /v1/track/sms-click) when it opens.
  // ---------------------------------------------------------------------------------------

  private static readonly SMS_LINK_HOSTS = ['app.speakwithmaya.com', 'speakwithmaya.com', 'www.speakwithmaya.com'];
  private static readonly SMS_TOKEN_RE = /^[A-Za-z0-9]{8}$/;

  private static newSmsToken(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // no 0/O/1/l/I
    const bytes = crypto.randomBytes(8);
    let out = '';
    for (const b of bytes) out += alphabet[b % alphabet.length];
    return out;
  }

  private static isMissingTableError(err: any): boolean {
    const m = String(err?.message || '');
    return err?.code === '42P01' || err?.code === 'PGRST205' || /relation .* does not exist|Could not find the table/i.test(m);
  }

  /**
   * Validates the link, creates the campaign + one token per recipient, and returns how to
   * build each recipient's link. If migration 024 is not applied, the link is still sent
   * (untracked) so broadcasts never break.
   */
  private async prepareSmsCampaign(
    dto: { audience: string; linkUrl?: string; campaignName?: string },
    recipients: string[],
    message: string,
    profileByPhone: Map<string, { id: string; name: string }>,
  ): Promise<{
    linkFor: (phone: string) => string;
    finish: (sent: number, failed: number, failedPhones: string[]) => Promise<void>;
  } | null> {
    let base: URL;
    try {
      base = new URL(String(dto.linkUrl).trim());
    } catch {
      throw new BadRequestException('Link must be a full URL, e.g. https://app.speakwithmaya.com/');
    }
    if (base.protocol !== 'https:' || !AuthService.SMS_LINK_HOSTS.includes(base.hostname)) {
      throw new BadRequestException(`Tracked links must point to https://${AuthService.SMS_LINK_HOSTS[0]}`);
    }
    if (recipients.length === 0) return null;

    const tokenByPhone = new Map<string, string>();
    for (const phone of recipients) tokenByPhone.set(phone, AuthService.newSmsToken());
    const linkFor = (phone: string) => {
      const u = new URL(base.toString());
      u.searchParams.set('r', tokenByPhone.get(phone)!);
      return u.toString();
    };
    const untracked = { linkFor: () => base.toString(), finish: async () => { } };
    if (!this.supabase) return untracked;


    const name =
      (dto.campaignName || '').trim() || `SMS ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
    const { data: campaign, error } = await this.supabase
      .from('sms_campaigns')
      .insert({ name, message, link_url: base.toString(), audience: dto.audience, recipients: recipients.length })
      .select('id')
      .single();
    if (error || !campaign) {
      if (AuthService.isMissingTableError(error)) {
        this.logger.warn('[smsCampaign] Migration 024 not applied: sending the link without click tracking');
        return untracked;
      }
      throw new BadRequestException(`Could not create SMS campaign: ${error?.message}`);
    }

    const rows = recipients.map((phone) => ({
      token: tokenByPhone.get(phone)!,
      campaign_id: campaign.id,
      user_id: profileByPhone.get(phone)?.id || null,
      phone,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error: insErr } = await this.supabase.from('sms_campaign_recipients').insert(rows.slice(i, i + 500));
      if (insErr) throw new BadRequestException(`Could not save campaign recipients: ${insErr.message}`);
    }

    return {
      linkFor,
      finish: async (sent, failed, failedPhones) => {
        try {
          await this.supabase.from('sms_campaigns').update({ sent, failed }).eq('id', campaign.id);
          await this.supabase.from('sms_campaign_recipients').update({ sent_ok: true }).eq('campaign_id', campaign.id);
          const failedTokens = failedPhones.map((p) => tokenByPhone.get(p)).filter(Boolean) as string[];
          for (let i = 0; i < failedTokens.length; i += 500) {
            await this.supabase
              .from('sms_campaign_recipients')
              .update({ sent_ok: false })
              .in('token', failedTokens.slice(i, i + 500));
          }
        } catch (e: any) {
          this.logger.warn(`[smsCampaign] Could not finalize campaign ${campaign.id}: ${e?.message}`);
        }
      },
    };
  }

  /** normalized phone -> { user id, display name } for personalization and tracking. */
  private async loadSmsProfilesByPhone(): Promise<Map<string, { id: string; name: string }>> {
    const out = new Map<string, { id: string; name: string }>();
    if (!this.supabase) return out;
    const { data: profiles } = await this.supabase
      .from('profiles')
      .select('id, phone_number, display_name')
      .not('phone_number', 'is', null);
    for (const p of (profiles || []) as any[]) {
      const norm = this.normalizePhoneNumber(p.phone_number);
      if (norm) out.set(norm, { id: p.id, name: p.display_name || '' });
    }
    return out;
  }

  /** Public: records a click on a tracked SMS link. Unknown tokens are ignored. */
  async recordSmsClick(token: string): Promise<{ ok: boolean }> {
    if (!this.supabase || !AuthService.SMS_TOKEN_RE.test(String(token || ''))) return { ok: false };
    const { data, error } = await this.supabase.rpc('record_sms_click', { p_token: token });
    if (error) {
      if (!AuthService.isMissingTableError(error)) this.logger.warn(`[smsCampaign] click record failed: ${error.message}`);
      return { ok: false };
    }
    return { ok: data === true };
  }

  /** Admin: campaigns with sent / clicked / practised-after-click counts (newest first). */
  async getSmsCampaigns(req: PageRequest = readPage()) {
    if (!this.supabase) return { migrationApplied: false, campaigns: [], pagination: pageWindow(req, 0).pagination };
    const { count: total } = await this.supabase.from('sms_campaigns').select('id', { count: 'exact', head: true });
    const win = pageWindow(req, total || 0);
    const { data: campaigns, error } = await this.supabase
      .from('sms_campaigns')
      .select('id, name, message, link_url, audience, recipients, sent, failed, created_at')
      .order('created_at', { ascending: false })
      .range(win.from, win.to);
    if (error) {
      if (AuthService.isMissingTableError(error)) return { migrationApplied: false, campaigns: [] };
      throw new InternalServerErrorException(error.message);
    }
    const ids = (campaigns || []).map((c: any) => c.id);
    const stats = new Map<string, { clicked: number; clicks: number; practised: number }>();
    if (ids.length) {
      const { data: clicked } = await this.supabase
        .from('sms_campaign_recipients')
        .select('campaign_id, user_id, click_count, first_clicked_at')
        .in('campaign_id', ids)
        .not('first_clicked_at', 'is', null);
      const practised = await this.practisedAfterClick((clicked || []) as any[]);
      for (const r of (clicked || []) as any[]) {
        const st = stats.get(r.campaign_id) || { clicked: 0, clicks: 0, practised: 0 };
        st.clicked++;
        st.clicks += r.click_count || 0;
        if (r.user_id && practised.has(`${r.campaign_id}:${r.user_id}`)) st.practised++;
        stats.set(r.campaign_id, st);
      }
    }
    return {
      migrationApplied: true,
      pagination: win.pagination,
      campaigns: (campaigns || []).map((c: any) => {
        const st = stats.get(c.id) || { clicked: 0, clicks: 0, practised: 0 };
        return {
          id: c.id,
          name: c.name,
          message: c.message,
          linkUrl: c.link_url,
          audience: c.audience,
          recipients: c.recipients,
          sent: c.sent,
          failed: c.failed,
          createdAt: c.created_at,
          uniqueClicks: st.clicked,
          totalClicks: st.clicks,
          practisedAfterClick: st.practised,
          clickRate: c.sent > 0 ? Math.round((st.clicked / c.sent) * 1000) / 10 : 0,
        };
      }),
    };
  }

  /** Admin: per-recipient detail for one campaign (who clicked, when, practised after). */
  async getSmsCampaignRecipients(campaignId: string, req: PageRequest = readPage()) {
    if (!this.supabase) return { recipients: [], pagination: pageWindow(req, 0).pagination };
    const { count: total } = await this.supabase
      .from('sms_campaign_recipients')
      .select('campaign_id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId);
    const win = pageWindow(req, total || 0);
    const { data: rows, error } = await this.supabase
      .from('sms_campaign_recipients')
      .select('campaign_id, user_id, phone, sent_ok, click_count, first_clicked_at, last_clicked_at')
      .eq('campaign_id', campaignId)
      .order('first_clicked_at', { ascending: false, nullsFirst: false })
      .order('phone', { ascending: true })
      .range(win.from, win.to);
    if (error) throw new InternalServerErrorException(error.message);
    const list = (rows || []) as any[];
    const userIds = [...new Set(list.map((r) => r.user_id).filter(Boolean))] as string[];
    const names = new Map<string, string>();
    for (let i = 0; i < userIds.length; i += 500) {
      const { data: profs } = await this.supabase
        .from('profiles')
        .select('id, display_name')
        .in('id', userIds.slice(i, i + 500));
      for (const p of (profs || []) as any[]) names.set(p.id, p.display_name || '');
    }
    const practised = await this.practisedAfterClick(list.filter((r) => r.first_clicked_at));
    return {
      pagination: win.pagination,
      recipients: list.map((r) => ({
        userId: r.user_id,
        name: (r.user_id && names.get(r.user_id)) || null,
        phone: r.phone ? `${'*'.repeat(Math.max(0, r.phone.length - 4))}${r.phone.slice(-4)}` : null,
        sentOk: r.sent_ok,
        clicks: r.click_count,
        firstClickedAt: r.first_clicked_at,
        lastClickedAt: r.last_clicked_at,
        practisedAfterClick: Boolean(r.user_id && practised.has(`${r.campaign_id}:${r.user_id}`)),
      })),
    };
  }

  /** "<campaignId>:<userId>" for clickers who started a practice session after clicking. */
  private async practisedAfterClick(
    clicked: Array<{ campaign_id: string; user_id: string | null; first_clicked_at: string | null }>,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    const withUser = clicked.filter((r) => r.user_id && r.first_clicked_at);
    if (!withUser.length || !this.supabase) return out;
    const userIds = [...new Set(withUser.map((r) => r.user_id!))];
    const earliest = withUser.reduce(
      (m, r) => (r.first_clicked_at! < m ? r.first_clicked_at! : m),
      withUser[0].first_clicked_at!,
    );
    const sessionTimes = new Map<string, string[]>();
    for (let i = 0; i < userIds.length; i += 500) {
      const { data: sess } = await this.supabase
        .from('sessions')
        .select('user_id, created_at')
        .in('user_id', userIds.slice(i, i + 500))
        .gte('created_at', earliest);
      for (const s of (sess || []) as any[]) {
        const times = sessionTimes.get(s.user_id) || [];
        times.push(s.created_at);
        sessionTimes.set(s.user_id, times);
      }
    }
    for (const r of withUser) {
      const after = (sessionTimes.get(r.user_id!) || []).some((t) => new Date(t) >= new Date(r.first_clicked_at!));
      if (after) out.add(`${r.campaign_id}:${r.user_id}`);
    }
    return out;
  }
}
