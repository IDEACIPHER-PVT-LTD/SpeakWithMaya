/**
 * Where a learner who has not finished onboarding picks up again. The server decides this, never
 * the app's local cache: a learner who closes the app mid-onboarding, logs in on another device or
 * clears their browser lands back on the step they reached.
 *
 * Onboarding is finished only by POST /v1/users/onboarding/complete (the plan screen's final
 * buttons). Logging in, opening the dashboard or saving answers never finishes it.
 */

export const DASHBOARD_ROUTE = '/(tabs)/dashboard';
export const FIRST_ONBOARDING_STEP = '/onboarding/goal';
/** Closing the app during or right after the intro call resumes here: the call is not repeated. */
export const AFTER_INTRO_CALL_STEP = '/onboarding/building-plan';

/** Questionnaire steps, in order, before the intro call. */
const QUESTION_STEPS = [
  '/onboarding/goal',
  '/onboarding/challenge',
  '/onboarding/level',
  '/onboarding/language',
  '/onboarding/employment',
  '/onboarding/daily-goal',
  '/onboarding/correction-mode',
  '/onboarding/language-help',
  '/onboarding/social-proof',
] as const;

/** Intro call screens: only meaningful while the call is live, so never resumed into. */
const INTRO_CALL_STEPS = [
  '/onboarding/call',
  '/onboarding/connecting',
  '/onboarding/analyzing',
  '/onboarding/feedback',
  '/onboarding/session-review',
  '/onboarding/complete',
] as const;

/** Plan and offer steps after the intro call (or after "Skip for now"). */
const PLAN_STEPS = [
  '/onboarding/building-plan',
  '/onboarding/special-offer',
  '/onboarding/claim-discount',
  '/onboarding/personalized-plan',
] as const;

export const ONBOARDING_STEPS: readonly string[] = [...QUESTION_STEPS, ...INTRO_CALL_STEPS, ...PLAN_STEPS];

/**
 * Steps an app may report to POST /v1/users/step. The dashboard is accepted so older app builds
 * still validate, but it is ignored: it never finishes onboarding.
 */
export const REPORTABLE_STEPS: readonly string[] = [...ONBOARDING_STEPS, DASHBOARD_ROUTE];

export function isOnboardingStep(step: string | null | undefined): step is string {
  return !!step && ONBOARDING_STEPS.includes(step);
}

export interface OnboardingProgress {
  onboarding_completed_at?: string | null;
  last_active_step?: string | null;
}

/** The route a learner opens on: the dashboard once onboarding is finished, else the step they reached. */
export function resolveResumeRoute(p: OnboardingProgress | null | undefined): string {
  if (p?.onboarding_completed_at) return DASHBOARD_ROUTE;
  const step = p?.last_active_step;
  if (!isOnboardingStep(step)) return FIRST_ONBOARDING_STEP;
  if ((INTRO_CALL_STEPS as readonly string[]).includes(step)) return AFTER_INTRO_CALL_STEP;
  return step;
}

/** The onboarding block returned to the app with the profile and at login. */
export function onboardingStatus(p: OnboardingProgress | null | undefined): { completed: boolean; resumeRoute: string } {
  return { completed: !!p?.onboarding_completed_at, resumeRoute: resolveResumeRoute(p) };
}
