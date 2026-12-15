import { describe, expect, it } from 'vitest';
import { AuthService } from './auth.service.js';
import { DASHBOARD_ROUTE } from './onboarding-flow.js';

/**
 * Chainable Supabase fake over one profile row: selects answer with it, updates apply to it,
 * and `.is(col, null)` filters an update out when the column is already set (as Postgres does).
 */
function fakeDb(profile: Record<string, any>) {
  return {
    from() {
      let op = 'select';
      let payload: any;
      let matches = true;
      const answer = () => {
        if (op === 'list') return Promise.resolve({ data: [], error: null });
        if (op === 'update') {
          if (!matches) return Promise.resolve({ data: null, error: null });
          Object.assign(profile, payload);
        }
        return Promise.resolve({ data: { ...profile }, error: null });
      };
      const q: any = {
        select: () => q,
        update: (p: any) => ((op = 'update'), (payload = p), q),
        eq: () => q,
        ilike: () => ((op = 'list'), q),
        limit: () => q,
        is: (col: string, value: null) => ((matches = matches && profile[col] === value), q),
        single: () => answer(),
        maybeSingle: () => answer(),
        then: (res: any, rej: any) => answer().then(res, rej),
      };
      return q;
    },
  };
}

function setup(profile: Record<string, any>) {
  const config = { get: (k: string) => (k === 'SUPABASE_URL' ? 'https://placeholder.supabase.co' : 'placeholder-key') };
  const changed: [string, string, { sendWelcome?: boolean } | undefined][] = [];
  const welcomed: [string, string][] = [];
  const email = {
    addressChanged: async (u: string, e: string, opts?: { sendWelcome?: boolean }) => void changed.push([u, e, opts]),
    onboardingFinished: async (u: string, e: string) => void welcomed.push([u, e]),
  };
  const svc = new AuthService(config as any, {} as any, {} as any, {} as any, undefined, undefined, email as any);
  (svc as any).supabase = fakeDb(profile);
  return { svc, profile, changed, welcomed };
}

const unfinished = () => ({ id: 'u1', email: 'learner@x.com', onboarding_completed_at: null, last_active_step: '/onboarding/goal' });

describe('Onboarding progress is decided by the server', () => {
  it('reaching a step records it so the learner resumes there', async () => {
    const { svc, profile } = setup(unfinished());
    await svc.updateStep('u1', { step: '/onboarding/level', goal: 'work' });
    expect(profile.last_active_step).toBe('/onboarding/level');
    expect(profile.goal).toBe('work');
    expect(profile.onboarding_completed_at).toBeNull();
  });

  it('reporting the dashboard (older app builds) does not finish onboarding', async () => {
    const { svc, profile } = setup(unfinished());
    await svc.updateStep('u1', { step: DASHBOARD_ROUTE } as any);
    expect(profile.onboarding_completed_at).toBeNull();
    expect(profile.last_active_step).toBe('/onboarding/goal');
  });

  it('a client-sent markCompleted flag is ignored', async () => {
    const { svc, profile } = setup(unfinished());
    await svc.updateStep('u1', { step: '/onboarding/social-proof', markCompleted: true } as any);
    expect(profile.onboarding_completed_at).toBeNull();
  });

  it('once finished, reporting an onboarding step does not move the learner back', async () => {
    const { svc, profile } = setup({ ...unfinished(), onboarding_completed_at: '2026-12-01T00:00:00Z', last_active_step: DASHBOARD_ROUTE });
    await svc.updateStep('u1', { step: '/onboarding/level' });
    expect(profile.last_active_step).toBe(DASHBOARD_ROUTE);
    expect(profile.onboarding_completed_at).toBe('2026-12-01T00:00:00Z');
  });

  it('saving answers (social-proof, account screen) never finishes onboarding', async () => {
    const { svc, profile } = setup(unfinished());
    await svc.savePreferences('u1', { goal: 'travel', level: 'Beginner' } as any);
    expect(profile.onboarding_completed_at).toBeNull();
    expect(profile.last_active_step).toBe('/onboarding/goal');
    expect(profile.goal).toBe('travel');
  });
});

describe('completeOnboarding', () => {
  it('finishes onboarding and sends the welcome email, the first time only', async () => {
    const { svc, profile, welcomed } = setup(unfinished());
    const res = await svc.completeOnboarding('u1');
    expect(res.onboarding).toEqual({ completed: true, resumeRoute: DASHBOARD_ROUTE });
    expect(profile.onboarding_completed_at).toBeTruthy();
    expect(profile.last_active_step).toBe(DASHBOARD_ROUTE);
    expect(welcomed).toEqual([['u1', 'learner@x.com']]);

    const firstAt = profile.onboarding_completed_at;
    await svc.completeOnboarding('u1');
    expect(profile.onboarding_completed_at).toBe(firstAt);
    expect(welcomed).toHaveLength(1);
  });

  it('a learner who already finished (before this change) gets no second welcome email', async () => {
    const { svc, welcomed } = setup({ ...unfinished(), onboarding_completed_at: '2026-11-01T00:00:00Z' });
    await svc.completeOnboarding('u1');
    expect(welcomed).toEqual([]);
  });

  it('without an email address it still finishes onboarding', async () => {
    const { svc, profile, welcomed } = setup({ ...unfinished(), email: null });
    await svc.completeOnboarding('u1');
    expect(profile.onboarding_completed_at).toBeTruthy();
    expect(welcomed).toEqual([]);
  });
});

describe('Welcome email waits for the end of onboarding', () => {
  it('an address saved during onboarding resets its state but holds the welcome email back', async () => {
    const { svc, changed } = setup({ ...unfinished(), email: null });
    await svc.savePreferences('u1', { email: 'new@x.com' } as any);
    expect(changed).toEqual([['u1', 'new@x.com', { sendWelcome: false }]]);
  });

  it('an address changed after onboarding gets the welcome email right away', async () => {
    const { svc, changed } = setup({ ...unfinished(), onboarding_completed_at: '2026-11-01T00:00:00Z' });
    await svc.savePreferences('u1', { email: 'new@x.com' } as any);
    expect(changed).toEqual([['u1', 'new@x.com', { sendWelcome: true }]]);
  });
});
