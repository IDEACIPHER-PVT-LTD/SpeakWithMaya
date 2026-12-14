/**
 * Where the app opens for a signed-in learner. The backend decides (GET /v1/auth/me returns
 * `onboarding: { completed, resumeRoute }`); the local cache only stands in until that answer
 * arrives, or when offline. Nothing here ever marks onboarding as finished.
 */

export const DASHBOARD_ROUTE = '/(tabs)/dashboard';
export const FIRST_ONBOARDING_STEP = '/onboarding/goal';

const PRE_AUTH_ROUTES = ['/', '/onboarding/create-account', '/onboarding/name', '/onboarding/phone', '/onboarding/otp'];

export function isPreAuthRoute(route?: string | null): boolean {
  if (!route) return true;
  if (PRE_AUTH_ROUTES.includes(route)) return true;
  return (
    route.startsWith('/onboarding/create-account') ||
    route.startsWith('/onboarding/name') ||
    route.startsWith('/onboarding/phone') ||
    route.startsWith('/onboarding/otp')
  );
}

/** A post-login onboarding screen a learner can be resumed into. */
export function isResumableOnboardingRoute(route?: string | null): route is string {
  return !!route && route.startsWith('/onboarding/') && !isPreAuthRoute(route);
}

export interface ResumeState {
  isCompleted: boolean;
  lastActiveRoute: string | null;
}

/** The dashboard once onboarding is finished, else the step the learner reached, else the first question. */
export function resumeRouteFor(state: ResumeState): string {
  if (state.isCompleted) return DASHBOARD_ROUTE;
  return isResumableOnboardingRoute(state.lastActiveRoute) ? state.lastActiveRoute : FIRST_ONBOARDING_STEP;
}

export interface ServerOnboarding {
  isCompleted: boolean;
  lastActiveStep: string;
}

/** Reads the server's onboarding answer from a /v1/auth/me body (older servers: from the profile columns). */
export function serverOnboardingFrom(body: {
  onboarding?: { completed?: boolean; resumeRoute?: string } | null;
  profile?: { onboarding_completed_at?: string | null; last_active_step?: string | null } | null;
}): ServerOnboarding {
  const isCompleted = body.onboarding?.completed ?? Boolean(body.profile?.onboarding_completed_at);
  const step = body.onboarding?.resumeRoute ?? body.profile?.last_active_step ?? null;
  return { isCompleted, lastActiveStep: resumeRouteFor({ isCompleted, lastActiveRoute: step }) };
}

/**
 * The cached route after the server answered: the server's completion flag and step win. A step
 * missing from the answer keeps the cached step, so a learner is never sent back to the start.
 */
export function mergeServerProgress(
  cached: ResumeState,
  server: { isCompleted?: boolean; lastActiveStep?: string | null },
): ResumeState {
  const isCompleted = Boolean(server.isCompleted);
  if (isCompleted) return { isCompleted, lastActiveRoute: DASHBOARD_ROUTE };
  if (isResumableOnboardingRoute(server.lastActiveStep)) return { isCompleted, lastActiveRoute: server.lastActiveStep };
  return { isCompleted, lastActiveRoute: resumeRouteFor({ isCompleted, lastActiveRoute: cached.lastActiveRoute }) };
}
