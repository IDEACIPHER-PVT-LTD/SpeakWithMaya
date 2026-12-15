import {
  IsString,
  IsNotEmpty,
  Matches,
  Length,
  IsOptional,
  IsIn,
  IsNumber,
  IsBoolean,
  IsArray,
  Min,
  Max,
  ValidateNested,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { TOUR_ID_PATTERN } from '../tours-seen.js';
import { REPORTABLE_STEPS } from '../onboarding-flow.js';

export class SendOtpDto {
  @IsString()
  @IsNotEmpty()
  // Matches international phone numbers (e.g. +94771234567, +94 77 123 4567)
  @Matches(/^\+?[0-9\s-]{9,18}$/, {
    message: 'Invalid phone number format. Please provide a valid phone number with country code.',
  })
  phoneNumber!: string;

  @IsOptional()
  @IsBoolean()
  isLoginMode?: boolean;

  /** A new sign-up's email, checked before the SMS is sent (one account per address). */
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;
}

export class VerifyOtpDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\+?[0-9\s-]{9,18}$/, {
    message: 'Invalid phone number format.',
  })
  phoneNumber!: string;

  @IsString()
  @IsNotEmpty()
  @Length(6, 6, { message: 'OTP must be exactly 6 digits.' })
  @Matches(/^[0-9]{6}$/, { message: 'OTP must contain only numbers.' })
  code!: string;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsBoolean()
  isLoginMode?: boolean;
}

export class BaselineScoresDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  overall?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  fluency?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  grammar?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  pronunciation?: number;
}

export class CallSettingsDto {
  @IsOptional()
  @IsNumber()
  @IsIn([0.85, 1, 1.15])
  speakingSpeed?: 0.85 | 1 | 1.15;

  @IsOptional()
  @IsBoolean()
  showSubtitles?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['quiet', 'noisy'])
  micSensitivity?: 'quiet' | 'noisy';

  @IsOptional()
  @IsBoolean()
  soundEffectsEnabled?: boolean;
}

export class SavePreferencesDto {
  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @IsOptional()
  @IsString()
  @IsIn(['sinhala', 'tamil', 'english'])
  nativeLanguage?: string;

  @IsOptional()
  @IsString()
  level?: string;

  @IsOptional()
  @IsString()
  goal?: string;

  @IsOptional()
  @IsString()
  challenge?: string;

  @IsOptional()
  @IsString()
  employmentStatus?: string;

  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(120)
  dailyGoalMinutes?: number;

  @IsOptional()
  @IsString()
  aiCorrectionMode?: string;

  @IsOptional()
  @IsString()
  languageMode?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => BaselineScoresDto)
  baselineScores?: BaselineScoresDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => CallSettingsDto)
  callSettings?: CallSettingsDto;
}

export class UpgradePlanDto {
  @IsString()
  @IsIn(['basic', 'pro', 'premium'])
  planTier!: 'basic' | 'pro' | 'premium';

  @IsOptional()
  @IsString()
  @IsIn(['monthly', 'quarterly', 'yearly'])
  billingCycle?: 'monthly' | 'quarterly' | 'yearly';

  @IsOptional()
  @IsString()
  addOnPackageId?: string;
}

export class AddOnTopUpDto {
  @IsString()
  @IsIn(['30-min', '120-min', '300-min'])
  packageId!: '30-min' | '120-min' | '300-min';
}

export class UpdateStepDto {
  @IsString()
  @IsIn(REPORTABLE_STEPS as string[], { message: 'Unknown onboarding step.' })
  step!: string;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  nativeLanguage?: string;

  @IsOptional()
  @IsString()
  level?: string;

  @IsOptional()
  @IsString()
  goal?: string;

  @IsOptional()
  @IsString()
  challenge?: string;

  @IsOptional()
  @IsString()
  employmentStatus?: string;

  @IsOptional()
  @IsNumber()
  dailyGoalMinutes?: number;

  @IsOptional()
  @IsString()
  aiCorrectionMode?: string;

  @IsOptional()
  @IsString()
  languageMode?: string;
}

export class MarkTourSeenDto {
  @IsString()
  @Matches(TOUR_ID_PATTERN, { message: 'Invalid tour id.' })
  tourId!: string;
}

export class LogOnboardingEventDto {
  @IsString()
  @IsNotEmpty()
  event!: string;

  @IsString()
  @IsNotEmpty()
  step!: string;

  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  metadata?: Record<string, any>;
}

export class AdminUsersQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  tier?: string;

  @IsOptional()
  @IsString()
  level?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  pageSize?: string;
}

export class AdminUpdateUserDto {
  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @IsOptional()
  @IsString()
  level?: string;

  @IsOptional()
  @IsString()
  goal?: string;

  @IsOptional()
  @IsString()
  challenge?: string;

  @IsOptional()
  @IsString()
  @IsIn(['starter', 'basic', 'pro', 'premium'])
  planTier?: 'starter' | 'basic' | 'pro' | 'premium';

  @IsOptional()
  @IsString()
  @IsIn(['active', 'trialing', 'past_due', 'canceled'])
  planStatus?: 'active' | 'trialing' | 'past_due' | 'canceled';

  @IsOptional()
  @IsNumber()
  @Min(0)
  minutesBalance?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  addOnMinutesBalance?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyMinutesAllowance?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  baselineFluencyScore?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  baselineGrammarScore?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  baselinePronunciationScore?: number;
}

export class UpdateAppConfigDto {
  @IsOptional()
  @IsString()
  @IsIn(['smsapi', 'ideamart', 'mspace'])
  smsGateway?: 'smsapi' | 'ideamart' | 'mspace';

  @IsOptional()
  @IsString()
  pricingNotice?: string;

  @IsOptional()
  @IsString()
  termsDisclaimer?: string;

  @IsOptional()
  @IsString()
  smsTemplate?: string;

  @IsOptional()
  @IsString()
  ideamartPricingNotice?: string;

  @IsOptional()
  @IsString()
  ideamartTermsDisclaimer?: string;

  @IsOptional()
  @IsString()
  ideamartSmsTemplate?: string;

  // Telco Carrier Billing (IdeaMart & mSpace) Toggles & Credentials
  @IsOptional()
  @IsBoolean()
  ideamartEnabled?: boolean;

  @IsOptional()
  @IsString()
  ideamartAppId?: string;

  @IsOptional()
  @IsString()
  ideamartPassword?: string;

  @IsOptional()
  @IsString()
  ideamartAppCode?: string;

  @IsOptional()
  @IsString()
  ideamartAppHash?: string;

  @IsOptional()
  @IsString()
  ideamartBaseUrl?: string;

  @IsOptional()
  @IsBoolean()
  mspaceEnabled?: boolean;

  @IsOptional()
  @IsString()
  mspaceAppId?: string;

  @IsOptional()
  @IsString()
  mspacePassword?: string;

  @IsOptional()
  @IsString()
  mspaceAppCode?: string;

  @IsOptional()
  @IsString()
  mspaceAppHash?: string;

  @IsOptional()
  @IsString()
  mspaceBaseUrl?: string;

  @IsOptional()
  @IsBoolean()
  telcoUnsubButtonEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  onboardingAudiosEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  proactiveAudioEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  telcoDailyPriceLkr?: number;

  @IsOptional()
  telcoRateHistory?: Array<{ rateLkr: number; effectiveFrom: string }>;

  @IsOptional()
  testAccounts?: any[];

  @IsOptional()
  maintenanceMode?: {
    enabled: boolean;
    title?: string;
    message?: string;
    estimatedEndTime?: string;
  };
}

export class CreateTestAccountDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\+?[0-9\s-]{9,18}$/, {
    message: 'Invalid phone number format.',
  })
  phoneNumber!: string;

  @IsString()
  @IsNotEmpty()
  @IsIn(['starter', 'basic', 'pro', 'premium', 'unlimited'])
  plan!: 'starter' | 'basic' | 'pro' | 'premium' | 'unlimited';

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(99999)
  minutesBalance?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(99999)
  hintsBalance?: number;
}

export class SubmitComplaintDto {
  @IsString()
  @IsNotEmpty()
  message!: string;
}

export class UpdateComplaintStatusDto {
  @IsString()
  @IsIn(['open', 'resolved'])
  status!: 'open' | 'resolved';
}

/** Admin: resolve a complaint with a reply the learner sees in the app (optional SMS heads-up). */
export class ResolveComplaintDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reply!: string;

  @IsBoolean()
  sendSms!: boolean;
}

export class ClaimPromotionDto {
  @IsString()
  @IsNotEmpty()
  promoCode!: string;

  @IsOptional()
  metadata?: any;
}

export class ComebackPingDto {
  @IsOptional()
  metadata?: any;
}

export class AdminPromotionClaimsQueryDto {
  @IsOptional()
  @IsString()
  promoCode?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  page?: number;

  @IsOptional()
  limit?: number;

  @IsOptional()
  pageSize?: number;
}

export class CreatePromotionCampaignDto {
  @IsString()
  @IsNotEmpty()
  id!: string; // e.g. 'new-year-pass'

  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @IsIn(['comeback', 'holiday', 'referral', 'marketing'])
  promoType?: 'comeback' | 'holiday' | 'referral' | 'marketing';

  @IsOptional()
  @IsString()
  @IsIn(['active', 'scheduled', 'ended', 'draft'])
  status?: 'active' | 'scheduled' | 'ended' | 'draft';

  @IsOptional()
  @IsString()
  @IsIn(['pro_pass', 'bonus_minutes', 'discount_pass'])
  rewardType?: 'pro_pass' | 'bonus_minutes' | 'discount_pass';

  @IsOptional()
  @IsNumber()
  @Min(1)
  rewardValue?: number;

  @IsOptional()
  @IsNumber()
  trialDays?: number;

  // Starter users configuration: Pro Pass or Free Minutes
  @IsOptional()
  @IsString()
  @IsIn(['pro_pass', 'bonus_minutes'])
  starterRewardType?: 'pro_pass' | 'bonus_minutes';

  @IsOptional()
  @IsNumber()
  @Min(1)
  starterRewardValue?: number; // e.g. 120 mins (for Pro Pass) or 30 mins

  @IsOptional()
  @IsNumber()
  starterTrialDays?: number; // e.g. 3 days

  // Paid subscribers configuration: Bonus Minutes
  @IsOptional()
  @IsString()
  @IsIn(['bonus_minutes'])
  paidRewardType?: 'bonus_minutes';

  @IsOptional()
  @IsNumber()
  @Min(1)
  paidRewardValue?: number; // e.g. 100 bonus minutes

  @IsString()
  @IsIn(['all', 'old_only', 'new_only'])
  targetAudience!: 'all' | 'old_only' | 'new_only';

  @IsOptional()
  targetTiers?: string[];

  @IsOptional()
  @IsString()
  userCreatedBefore?: string;

  @IsOptional()
  @IsString()
  userCreatedAfter?: string;

  @IsOptional()
  @IsNumber()
  validDays?: number;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsNumber()
  maxClaims?: number;
}

export class UpdatePromotionCampaignDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @IsIn(['comeback', 'holiday', 'referral', 'marketing'])
  promoType?: 'comeback' | 'holiday' | 'referral' | 'marketing';

  @IsOptional()
  @IsString()
  @IsIn(['active', 'scheduled', 'ended', 'draft'])
  status?: 'active' | 'scheduled' | 'ended' | 'draft';

  @IsOptional()
  @IsString()
  @IsIn(['pro_pass', 'bonus_minutes'])
  starterRewardType?: 'pro_pass' | 'bonus_minutes';

  @IsOptional()
  @IsNumber()
  @Min(1)
  starterRewardValue?: number;

  @IsOptional()
  @IsNumber()
  starterTrialDays?: number;

  @IsOptional()
  @IsString()
  @IsIn(['bonus_minutes'])
  paidRewardType?: 'bonus_minutes';

  @IsOptional()
  @IsNumber()
  @Min(1)
  paidRewardValue?: number;

  @IsOptional()
  @IsString()
  @IsIn(['all', 'old_only', 'new_only'])
  targetAudience?: 'all' | 'old_only' | 'new_only';

  @IsOptional()
  targetTiers?: string[];

  @IsOptional()
  @IsNumber()
  validDays?: number;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsNumber()
  maxClaims?: number;
}

export class UpdateCampaignStatusDto {
  @IsString()
  @IsIn(['active', 'scheduled', 'ended', 'draft'])
  status!: 'active' | 'scheduled' | 'ended' | 'draft';
}

export class BroadcastSmsDto {
  @IsString()
  @IsIn(['all', 'paid', 'nonpaid', 'specific'])
  audience!: 'all' | 'paid' | 'nonpaid' | 'specific';

  @IsString()
  @IsNotEmpty()
  message!: string;

  @IsOptional()
  @IsArray()
  phoneNumbers?: string[];

  /**
   * Optional tracked link appended to each SMS. Must be an app.speakwithmaya.com URL: each
   * recipient gets it with a unique ?r=<token> so clicks can be counted per user.
   */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  linkUrl?: string;

  /** Campaign label shown in the admin click report (defaults to the date). */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  campaignName?: string;
}





