import { IsString, IsNotEmpty, IsOptional, IsIn, Matches, MaxLength } from 'class-validator';

/**
 * What can be bought:
 * - 'premium' (full price) or 'premium-intro' (intro price, once per learner; the server decides)
 * - a hint pack id from the admin catalog (e.g. 'hints-20')
 * - 'card-update' (save a new card, no charge)
 * Old ids 'basic' / 'pro' / '3-months-pro' from old app builds buy Premium at full price.
 * The service rejects anything not in the catalog.
 */
const PURCHASE_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

export class GenerateCheckoutParamsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  @Matches(PURCHASE_ID)
  planTier!: string;

  @IsString()
  @IsOptional()
  @IsIn(['monthly', '3-months', 'yearly'])
  billingCycle?: 'monthly' | '3-months' | 'yearly';

  @IsString()
  @IsOptional()
  returnUrl?: string;

  @IsString()
  @IsOptional()
  cancelUrl?: string;
}

export class CancelSubscriptionDto {
  @IsString()
  @IsOptional()
  subscriptionId?: string;

  @IsString()
  @IsOptional()
  reason?: string;
}

export class RetrySubscriptionDto {
  @IsString()
  @IsNotEmpty()
  subscriptionId!: string;
}

export class ChargeSavedCardDto {
  /** A hint pack id from the admin catalog. */
  @IsString()
  @IsOptional()
  @MaxLength(40)
  @Matches(PURCHASE_ID)
  packageId?: string;

  @IsString()
  @IsOptional()
  @IsIn(['premium', 'premium-intro', 'basic', 'pro', '3-months-pro'])
  planTier?: 'premium' | 'premium-intro' | 'basic' | 'pro' | '3-months-pro';
}

export class RetryMySubscriptionDto {
  @IsString()
  @IsOptional()
  @IsIn(['basic'])
  planTier?: 'basic';
}
