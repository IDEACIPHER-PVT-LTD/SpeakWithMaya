import { hasPremiumEntitlements, isPaidTier } from './plan-rules.js';

/**
 * Which one-time plan announcement a learner should see after the switch to a single Premium plan.
 *  - 'plan_moved': they paid for an old plan (Basic / Pro / Premium / 3 Months Pro) and were moved
 *    to Premium. Shows their old plan, what they get now, and their next charge.
 *  - 'meet_premium': registered before the launch and not paying (Starter, telco, ended plans).
 *    Marketing introduction of Premium.
 *  - null: nothing to show (already seen, new account, or on a Pro Pass trial).
 */
export type PlanAnnouncementKind = 'plan_moved' | 'meet_premium';

export function pickPlanAnnouncement(
  profile: {
    plan_tier?: string | null;
    plan_status?: string | null;
    created_at?: string | null;
    migrated_from_plan?: string | null;
    plan_announcement_seen_at?: string | null;
  } | null | undefined,
  announcementCutoff: Date | null,
): PlanAnnouncementKind | null {
  if (!profile || profile.plan_announcement_seen_at) return null;
  if (profile.migrated_from_plan) return 'plan_moved';
  if (String(profile.plan_status || '').toLowerCase() === 'trialing') return null;
  if (hasPremiumEntitlements(profile) || (isPaidTier(profile.plan_tier) && profile.plan_status === 'past_due')) {
    return null;
  }
  if (!announcementCutoff || !profile.created_at) return null;
  const created = new Date(profile.created_at).getTime();
  if (Number.isNaN(created) || created >= announcementCutoff.getTime()) return null;
  return 'meet_premium';
}

/** Human name for an old plan id, for the "your plan moved" message. */
export function oldPlanLabel(planId: string | null | undefined): string {
  switch (String(planId || '').toLowerCase()) {
    case 'basic':
      return 'Basic';
    case 'pro':
      return 'Pro';
    case '3-months-pro':
      return '3 Months Pro';
    case 'premium':
      return 'Premium (old)';
    default:
      return 'your previous plan';
  }
}
