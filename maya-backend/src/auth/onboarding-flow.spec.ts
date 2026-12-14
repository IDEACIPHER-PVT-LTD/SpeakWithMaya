import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateStepDto } from './dto/auth.dto.js';
import {
  AFTER_INTRO_CALL_STEP,
  DASHBOARD_ROUTE,
  FIRST_ONBOARDING_STEP,
  isOnboardingStep,
  onboardingStatus,
  resolveResumeRoute,
} from './onboarding-flow.js';

describe('resolveResumeRoute', () => {
  it('a learner who finished onboarding opens on the dashboard, whatever step is stored', () => {
    expect(resolveResumeRoute({ onboarding_completed_at: '2026-12-01T00:00:00Z', last_active_step: '/onboarding/level' })).toBe(DASHBOARD_ROUTE);
  });

  it('a learner who left mid-questionnaire resumes at the step they reached', () => {
    for (const step of ['/onboarding/goal', '/onboarding/level', '/onboarding/daily-goal', '/onboarding/social-proof']) {
      expect(resolveResumeRoute({ onboarding_completed_at: null, last_active_step: step })).toBe(step);
    }
  });

  it('a learner who left on a plan or offer step resumes there', () => {
    for (const step of ['/onboarding/building-plan', '/onboarding/special-offer', '/onboarding/claim-discount', '/onboarding/personalized-plan']) {
      expect(resolveResumeRoute({ onboarding_completed_at: null, last_active_step: step })).toBe(step);
    }
  });

  it('closing the app during or after the intro call resumes at building-plan (the call is not repeated)', () => {
    for (const step of ['/onboarding/call', '/onboarding/connecting', '/onboarding/analyzing', '/onboarding/feedback', '/onboarding/session-review', '/onboarding/complete']) {
      expect(resolveResumeRoute({ onboarding_completed_at: null, last_active_step: step })).toBe(AFTER_INTRO_CALL_STEP);
    }
  });

  it('an unfinished learner never lands on the dashboard, even when the stored step says so', () => {
    expect(resolveResumeRoute({ onboarding_completed_at: null, last_active_step: DASHBOARD_ROUTE })).toBe(FIRST_ONBOARDING_STEP);
  });

  it('an unknown, pre-login or missing step starts at the first question', () => {
    for (const step of [null, undefined, '', '/', '/onboarding/otp', '/onboarding/phone?mode=login', '/somewhere']) {
      expect(resolveResumeRoute({ onboarding_completed_at: null, last_active_step: step as any })).toBe(FIRST_ONBOARDING_STEP);
    }
    expect(resolveResumeRoute(null)).toBe(FIRST_ONBOARDING_STEP);
  });

  it('onboardingStatus reports completion and the resume route together', () => {
    expect(onboardingStatus({ onboarding_completed_at: null, last_active_step: '/onboarding/level' })).toEqual({ completed: false, resumeRoute: '/onboarding/level' });
    expect(onboardingStatus({ onboarding_completed_at: '2026-12-01T00:00:00Z' })).toEqual({ completed: true, resumeRoute: DASHBOARD_ROUTE });
  });

  it('the dashboard is not an onboarding step', () => {
    expect(isOnboardingStep(DASHBOARD_ROUTE)).toBe(false);
    expect(isOnboardingStep('/onboarding/goal')).toBe(true);
  });
});

describe('UpdateStepDto', () => {
  const check = (body: Record<string, unknown>) => validate(plainToInstance(UpdateStepDto, body));

  it('accepts onboarding steps and the dashboard (older app builds still send it)', async () => {
    expect(await check({ step: '/onboarding/level' })).toHaveLength(0);
    expect(await check({ step: DASHBOARD_ROUTE })).toHaveLength(0);
  });

  it('rejects any other step', async () => {
    expect(await check({ step: '/admin/users' })).not.toHaveLength(0);
    expect(await check({ step: '' })).not.toHaveLength(0);
  });
});
