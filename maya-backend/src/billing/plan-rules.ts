/**
 * Plan rules for the single paid plan (Premium) and hint packs.
 *
 * Pure functions only: no database, no clock unless passed in. Everything that decides a price,
 * an entitlement or a renewal amount lives here so it is unit-tested once and used everywhere.
 * Prices come from PlanCatalogService (DB table plan_config, admin-editable); the defaults below
 * are used only when that table is missing or unreadable.
 */

export const PREMIUM_TIER = 'premium' as const;
export const STARTER_TIER = 'starter' as const;

/** Paid tiers that may still exist on old rows. All of them get Premium entitlements. */
export const PAID_TIERS = ['basic', 'pro', 'premium'] as const;

/** Checkout / saved-card plan ids the API accepts for buying Premium. */
export const PREMIUM_PLAN_IDS = ['premium', 'premium-intro'] as const;
export type PremiumPlanId = (typeof PREMIUM_PLAN_IDS)[number];

/** Old plan ids that old app builds may still send. They are bought as Premium at full price. */
export const LEGACY_PLAN_IDS = ['basic', 'pro', '3-months-pro'] as const;

/** Old extra-minute packs. No longer sold. */
export const LEGACY_MINUTE_PACK_IDS = ['30-min', '120-min', '300-min'] as const;

/** Starter learners may use this many hints in one call (not counting the free intro call). */
export const STARTER_HINTS_PER_CALL = 2;

/** Every Premium billing period is one month. */
export const PREMIUM_PERIOD_DAYS = 30;

export interface PremiumConfig {
  name: string;
  priceLkr: number;
  introPriceLkr: number;
  introMonths: number;
  hintsPerPeriod: number;
}

export interface HintPackage {
  id: string;
  name: string;
  hints: number;
  priceLkr: number;
  active: boolean;
  sortOrder: number;
}

export const DEFAULT_PREMIUM_CONFIG: PremiumConfig = {
  name: 'Premium',
  priceLkr: 3600,
  introPriceLkr: 2880,
  introMonths: 3,
  hintsPerPeriod: 50,
};

export const DEFAULT_HINT_PACKAGES: HintPackage[] = [
  { id: 'hints-20', name: 'Starter Pack', hints: 20, priceLkr: 300, active: true, sortOrder: 1 },
  { id: 'hints-60', name: 'Value Pack', hints: 60, priceLkr: 750, active: true, sortOrder: 2 },
  { id: 'hints-150', name: 'Power Pack', hints: 150, priceLkr: 1500, active: true, sortOrder: 3 },
];

export function isPaidTier(tier: string | null | undefined): boolean {
  return (PAID_TIERS as readonly string[]).includes(String(tier || '').toLowerCase());
}

export function isPremiumPlanId(id: string | null | undefined): id is PremiumPlanId {
  return (PREMIUM_PLAN_IDS as readonly string[]).includes(String(id || ''));
}

export function isLegacyPlanId(id: string | null | undefined): boolean {
  return (LEGACY_PLAN_IDS as readonly string[]).includes(String(id || ''));
}

export function isLegacyMinutePackId(id: string | null | undefined): boolean {
  return (LEGACY_MINUTE_PACK_IDS as readonly string[]).includes(String(id || ''));
}

/**
 * True when the learner pays for Premium (or an old paid tier, which now means Premium) and so
 * has unlimited minutes. Pro Pass trials ('trialing') keep their limited minutes. Past-due and
 * expired learners do not get unlimited minutes. A cancelled plan keeps them until the paid
 * period ends; callers already turn an ended cancelled plan back into Starter.
 */
export function hasUnlimitedMinutes(profile: {
  plan_tier?: string | null;
  plan_status?: string | null;
} | null | undefined): boolean {
  if (!profile || !isPaidTier(profile.plan_tier)) return false;
  const status = String(profile.plan_status || 'active').toLowerCase();
  return status === 'active' || status === 'canceled';
}

/** True when the learner gets the Premium hint allowance (same rule as unlimited minutes). */
export function hasPremiumEntitlements(profile: Parameters<typeof hasUnlimitedMinutes>[0]): boolean {
  return hasUnlimitedMinutes(profile);
}

/**
 * The amount for the first Premium charge.
 * The intro price applies only when the learner asked for it ('premium-intro') AND has never used
 * the intro offer before. Returns how many further monthly charges keep the intro price.
 */
export function firstChargeFor(
  planId: string,
  cfg: PremiumConfig,
  introAlreadyUsed: boolean,
): { amountLkr: number; isIntro: boolean; introCyclesRemaining: number } {
  const wantsIntro = planId === 'premium-intro';
  if (wantsIntro && !introAlreadyUsed && cfg.introMonths > 0) {
    return {
      amountLkr: cfg.introPriceLkr,
      isIntro: true,
      introCyclesRemaining: Math.max(0, cfg.introMonths - 1),
    };
  }
  return { amountLkr: cfg.priceLkr, isIntro: false, introCyclesRemaining: 0 };
}

/**
 * The amount for a monthly renewal (or a retry of a failed renewal).
 * Intro months left -> intro price; otherwise the current Premium price.
 */
export function renewalChargeFor(
  sub: { intro_cycles_remaining?: number | null } | null | undefined,
  cfg: PremiumConfig,
): { amountLkr: number; isIntro: boolean; introCyclesRemainingAfter: number } {
  const left = Math.max(0, Number(sub?.intro_cycles_remaining || 0));
  if (left > 0) {
    return { amountLkr: cfg.introPriceLkr, isIntro: true, introCyclesRemainingAfter: left - 1 };
  }
  return { amountLkr: cfg.priceLkr, isIntro: false, introCyclesRemainingAfter: 0 };
}

/** Date `days` days after `from`, as YYYY-MM-DD (the format subscriptions.next_billing_date uses). */
export function addDaysIso(from: Date, days: number): string {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
}

/** Validates admin input for the Premium config. Returns an error message or null. */
export function validatePremiumConfig(cfg: PremiumConfig): string | null {
  const ints: Array<[keyof PremiumConfig, number]> = [
    ['priceLkr', cfg.priceLkr],
    ['introPriceLkr', cfg.introPriceLkr],
    ['introMonths', cfg.introMonths],
    ['hintsPerPeriod', cfg.hintsPerPeriod],
  ];
  for (const [k, v] of ints) {
    if (!Number.isInteger(v) || v < 0) return `${k} must be a whole number of 0 or more`;
  }
  if (cfg.priceLkr < 1) return 'priceLkr must be at least 1';
  if (cfg.introPriceLkr < 1) return 'introPriceLkr must be at least 1';
  if (cfg.introPriceLkr > cfg.priceLkr) return 'introPriceLkr cannot be more than priceLkr';
  if (cfg.introMonths > 24) return 'introMonths cannot be more than 24';
  if (cfg.hintsPerPeriod > 100000) return 'hintsPerPeriod is too large';
  if (!cfg.name || !cfg.name.trim()) return 'name is required';
  return null;
}

/** Validates admin input for a hint pack. Returns an error message or null. */
export function validateHintPackage(p: HintPackage): string | null {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(p.id || '')) {
    return 'id must be 2-40 lowercase letters, digits or dashes';
  }
  if (!p.name || !p.name.trim()) return 'name is required';
  if (!Number.isInteger(p.hints) || p.hints < 1) return 'hints must be a whole number of 1 or more';
  if (p.hints > 100000) return 'hints is too large';
  if (!Number.isInteger(p.priceLkr) || p.priceLkr < 1) return 'priceLkr must be a whole number of 1 or more';
  if (!Number.isInteger(p.sortOrder)) return 'sortOrder must be a whole number';
  if (isLegacyMinutePackId(p.id) || isPremiumPlanId(p.id) || p.id === 'card-update') {
    return 'id is reserved';
  }
  return null;
}
