import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_ROUTE,
  FIRST_ONBOARDING_STEP,
  isPreAuthRoute,
  mergeServerProgress,
  resumeRouteFor,
  serverOnboardingFrom,
} from './onboarding-resume';

describe('resumeRouteFor', () => {
  it('opens the dashboard only when onboarding is finished', () => {
    expect(resumeRouteFor({ isCompleted: true, lastActiveRoute: '/onboarding/level' })).toBe(DASHBOARD_ROUTE);
    expect(resumeRouteFor({ isCompleted: false, lastActiveRoute: DASHBOARD_ROUTE })).toBe(FIRST_ONBOARDING_STEP);
  });

  it('resumes an unfinished learner at the step they reached', () => {
    expect(resumeRouteFor({ isCompleted: false, lastActiveRoute: '/onboarding/special-offer' })).toBe('/onboarding/special-offer');
  });

  it('never resumes into a login screen', () => {
    for (const r of ['/onboarding/otp', '/onboarding/phone?mode=login', '/', null]) {
      expect(resumeRouteFor({ isCompleted: false, lastActiveRoute: r })).toBe(FIRST_ONBOARDING_STEP);
    }
    expect(isPreAuthRoute('/onboarding/create-account')).toBe(true);
  });
});

describe('serverOnboardingFrom', () => {
  it('uses the server answer', () => {
    expect(serverOnboardingFrom({ onboarding: { completed: false, resumeRoute: '/onboarding/building-plan' } }))
      .toEqual({ isCompleted: false, lastActiveStep: '/onboarding/building-plan' });
    expect(serverOnboardingFrom({ onboarding: { completed: true, resumeRoute: DASHBOARD_ROUTE } }))
      .toEqual({ isCompleted: true, lastActiveStep: DASHBOARD_ROUTE });
  });

  it('falls back to the profile columns from an older server', () => {
    expect(serverOnboardingFrom({ profile: { onboarding_completed_at: null, last_active_step: '/onboarding/level' } }))
      .toEqual({ isCompleted: false, lastActiveStep: '/onboarding/level' });
    expect(serverOnboardingFrom({ profile: { onboarding_completed_at: '2026-12-01', last_active_step: '/onboarding/level' } }))
      .toEqual({ isCompleted: true, lastActiveStep: DASHBOARD_ROUTE });
  });
});

describe('mergeServerProgress', () => {
  it('a stale "finished" in the cache is corrected by the server', () => {
    expect(mergeServerProgress({ isCompleted: true, lastActiveRoute: DASHBOARD_ROUTE }, { isCompleted: false, lastActiveStep: '/onboarding/level' }))
      .toEqual({ isCompleted: false, lastActiveRoute: '/onboarding/level' });
  });

  it('the server finishing onboarding opens the dashboard', () => {
    expect(mergeServerProgress({ isCompleted: false, lastActiveRoute: '/onboarding/personalized-plan' }, { isCompleted: true, lastActiveStep: DASHBOARD_ROUTE }))
      .toEqual({ isCompleted: true, lastActiveRoute: DASHBOARD_ROUTE });
  });

  it('without a server step the cached step is kept, never the first question', () => {
    expect(mergeServerProgress({ isCompleted: false, lastActiveRoute: '/onboarding/daily-goal' }, { isCompleted: false }))
      .toEqual({ isCompleted: false, lastActiveRoute: '/onboarding/daily-goal' });
  });
});
