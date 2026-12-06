import {
  DEFAULT_PREMIUM_CONFIG,
  addDaysIso,
  firstChargeFor,
  hasUnlimitedMinutes,
  isLegacyMinutePackId,
  isLegacyPlanId,
  isPaidTier,
  isPremiumPlanId,
  renewalChargeFor,
  validateHintPackage,
  validatePremiumConfig,
} from './plan-rules.js';
import { oldPlanLabel, pickPlanAnnouncement } from './announcement.js';

const cfg = { ...DEFAULT_PREMIUM_CONFIG }; // 3600, intro 2880 x 3, 50 hints

describe('plan ids', () => {
  it('knows paid tiers, premium ids, legacy ids', () => {
    expect(isPaidTier('basic')).toBe(true);
    expect(isPaidTier('PRO')).toBe(true);
    expect(isPaidTier('premium')).toBe(true);
    expect(isPaidTier('starter')).toBe(false);
    expect(isPaidTier(null)).toBe(false);
    expect(isPremiumPlanId('premium-intro')).toBe(true);
    expect(isPremiumPlanId('pro')).toBe(false);
    expect(isLegacyPlanId('3-months-pro')).toBe(true);
    expect(isLegacyMinutePackId('120-min')).toBe(true);
    expect(isLegacyMinutePackId('hints-20')).toBe(false);
  });
});

describe('hasUnlimitedMinutes', () => {
  it('is true for paying learners on any paid tier', () => {
    expect(hasUnlimitedMinutes({ plan_tier: 'premium', plan_status: 'active' })).toBe(true);
    expect(hasUnlimitedMinutes({ plan_tier: 'basic', plan_status: 'active' })).toBe(true);
    expect(hasUnlimitedMinutes({ plan_tier: 'premium', plan_status: 'canceled' })).toBe(true);
    expect(hasUnlimitedMinutes({ plan_tier: 'premium', plan_status: null })).toBe(true);
  });
  it('is false for Starter, trials, past due and expired', () => {
    expect(hasUnlimitedMinutes({ plan_tier: 'starter', plan_status: 'active' })).toBe(false);
    expect(hasUnlimitedMinutes({ plan_tier: 'pro', plan_status: 'trialing' })).toBe(false);
    expect(hasUnlimitedMinutes({ plan_tier: 'premium', plan_status: 'past_due' })).toBe(false);
    expect(hasUnlimitedMinutes({ plan_tier: 'premium', plan_status: 'expired' })).toBe(false);
    expect(hasUnlimitedMinutes(null)).toBe(false);
  });
});

describe('firstChargeFor', () => {
  it('gives the intro price once, with 2 more intro months to come', () => {
    expect(firstChargeFor('premium-intro', cfg, false)).toEqual({
      amountLkr: 2880,
      isIntro: true,
      introCyclesRemaining: 2,
    });
  });
  it('gives the full price when intro was used, or not asked for', () => {
    expect(firstChargeFor('premium-intro', cfg, true)).toEqual({ amountLkr: 3600, isIntro: false, introCyclesRemaining: 0 });
    expect(firstChargeFor('premium', cfg, false)).toEqual({ amountLkr: 3600, isIntro: false, introCyclesRemaining: 0 });
  });
  it('gives the full price when the admin turned the intro off', () => {
    expect(firstChargeFor('premium-intro', { ...cfg, introMonths: 0 }, false).amountLkr).toBe(3600);
  });
});

describe('renewalChargeFor', () => {
  it('charges 2880 for the 2nd and 3rd month, then 3600', () => {
    let sub = { intro_cycles_remaining: 2 };
    const m2 = renewalChargeFor(sub, cfg);
    expect(m2).toEqual({ amountLkr: 2880, isIntro: true, introCyclesRemainingAfter: 1 });
    sub = { intro_cycles_remaining: m2.introCyclesRemainingAfter };
    const m3 = renewalChargeFor(sub, cfg);
    expect(m3).toEqual({ amountLkr: 2880, isIntro: true, introCyclesRemainingAfter: 0 });
    sub = { intro_cycles_remaining: m3.introCyclesRemainingAfter };
    expect(renewalChargeFor(sub, cfg)).toEqual({ amountLkr: 3600, isIntro: false, introCyclesRemainingAfter: 0 });
  });
  it('charges the full price for migrated / old subscriptions', () => {
    expect(renewalChargeFor({}, cfg).amountLkr).toBe(3600);
    expect(renewalChargeFor(null, cfg).amountLkr).toBe(3600);
    expect(renewalChargeFor({ intro_cycles_remaining: -3 }, cfg).amountLkr).toBe(3600);
  });
  it('uses the current admin price', () => {
    expect(renewalChargeFor({}, { ...cfg, priceLkr: 3900 }).amountLkr).toBe(3900);
  });
});

describe('addDaysIso', () => {
  it('returns YYYY-MM-DD', () => {
    expect(addDaysIso(new Date('2026-12-06T10:00:00Z'), 30)).toBe('2027-01-05');
  });
});

describe('validatePremiumConfig', () => {
  it('accepts the defaults', () => {
    expect(validatePremiumConfig(cfg)).toBeNull();
  });
  it('rejects bad values', () => {
    expect(validatePremiumConfig({ ...cfg, priceLkr: 0 })).toMatch(/priceLkr/);
    expect(validatePremiumConfig({ ...cfg, introPriceLkr: 4000 })).toMatch(/introPriceLkr/);
    expect(validatePremiumConfig({ ...cfg, introMonths: 30 })).toMatch(/introMonths/);
    expect(validatePremiumConfig({ ...cfg, hintsPerPeriod: 1.5 })).toMatch(/hintsPerPeriod/);
    expect(validatePremiumConfig({ ...cfg, name: ' ' })).toMatch(/name/);
  });
});

describe('validateHintPackage', () => {
  const ok = { id: 'hints-20', name: 'Pack', hints: 20, priceLkr: 300, active: true, sortOrder: 1 };
  it('accepts a good pack', () => {
    expect(validateHintPackage(ok)).toBeNull();
  });
  it('rejects bad packs and reserved ids', () => {
    expect(validateHintPackage({ ...ok, id: 'Bad Id' })).toMatch(/id/);
    expect(validateHintPackage({ ...ok, hints: 0 })).toMatch(/hints/);
    expect(validateHintPackage({ ...ok, priceLkr: 0 })).toMatch(/priceLkr/);
    expect(validateHintPackage({ ...ok, name: '' })).toMatch(/name/);
    expect(validateHintPackage({ ...ok, id: 'premium' })).toMatch(/reserved/);
    expect(validateHintPackage({ ...ok, id: '30-min' })).toMatch(/reserved/);
  });
});

describe('pickPlanAnnouncement', () => {
  const cutoff = new Date('2026-12-07T00:00:00Z');
  const before = '2026-10-01T00:00:00Z';
  const after = '2026-12-08T00:00:00Z';

  it('shows "plan moved" to migrated payers', () => {
    expect(
      pickPlanAnnouncement({ plan_tier: 'premium', plan_status: 'active', migrated_from_plan: 'basic', created_at: before }, cutoff),
    ).toBe('plan_moved');
  });
  it('shows "meet premium" to older Starter / telco learners only', () => {
    expect(pickPlanAnnouncement({ plan_tier: 'starter', plan_status: 'active', created_at: before }, cutoff)).toBe('meet_premium');
    expect(pickPlanAnnouncement({ plan_tier: 'starter', plan_status: 'active', created_at: after }, cutoff)).toBeNull();
    expect(pickPlanAnnouncement({ plan_tier: 'starter', plan_status: 'active', created_at: before }, null)).toBeNull();
  });
  it('shows nothing once seen, to trials, payers or past-due payers', () => {
    expect(
      pickPlanAnnouncement({ plan_tier: 'starter', created_at: before, plan_announcement_seen_at: after }, cutoff),
    ).toBeNull();
    expect(pickPlanAnnouncement({ plan_tier: 'pro', plan_status: 'trialing', created_at: before }, cutoff)).toBeNull();
    expect(pickPlanAnnouncement({ plan_tier: 'premium', plan_status: 'active', created_at: before }, cutoff)).toBeNull();
    expect(pickPlanAnnouncement({ plan_tier: 'premium', plan_status: 'past_due', created_at: before }, cutoff)).toBeNull();
  });
  it('labels old plans', () => {
    expect(oldPlanLabel('3-months-pro')).toBe('3 Months Pro');
    expect(oldPlanLabel('basic')).toBe('Basic');
    expect(oldPlanLabel(null)).toBe('your previous plan');
  });
});
