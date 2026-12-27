import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import {
  EMAIL_INVALID_MESSAGE,
  EMAIL_REQUIRED_MESSAGE,
  EMAIL_TAKEN_MESSAGE,
  escapeLike,
  isTakenBy,
  isValidEmail,
  normalizeEmail,
} from './email-address-change.js';

beforeAll(() => vi.stubEnv('JWT_SECRET', 'test-secret-not-real'));
afterAll(() => vi.unstubAllEnvs());

describe('email helpers', () => {
  it('one inbox is one address: case and spaces ignored', () => {
    expect(normalizeEmail('  Learner@Example.COM ')).toBe('learner@example.com');
    expect(isValidEmail(' a@b.co ')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
  });

  it('LIKE wildcards in an address are matched literally', () => {
    expect(escapeLike('a_b%c\\d@x.com')).toBe('a\\_b\\%c\\\\d@x.com');
  });

  it('an address is taken only by another account', () => {
    const rows = [{ id: 'u1', email: 'A@x.com', phone_number: '+94771111111' }];
    expect(isTakenBy(rows, 'a@x.com', {})).toBe(true);
    expect(isTakenBy(rows, 'a@x.com', { userId: 'u1' })).toBe(false);
    expect(isTakenBy(rows, 'a@x.com', { phones: ['+94771111111'] })).toBe(false);
    expect(isTakenBy(rows, 'b@x.com', {})).toBe(false);
  });
});

/**
 * Supabase fake over a table of profiles. Updates apply to `me`; an ILIKE lookup lists every row
 * whose email matches; an `.or(phone...)` lookup finds `me` when the phone matches; a configured
 * error code makes the next update fail (e.g. the unique index).
 */
function fakeDb(me: Record<string, any> | null, others: Record<string, any>[], opts: { updateError?: string } = {}) {
  const calls: string[] = [];
  return {
    calls,
    from(table: string) {
      let op = 'select';
      let payload: any;
      let likeEmail: string | null = null;
      let phoneMatch = true;
      const answer = (): Promise<any> => {
        calls.push(`${table}:${op}${likeEmail !== null ? ':ilike' : ''}`);
        if (likeEmail !== null) {
          const want = likeEmail.replace(/\\(.)/g, '$1').toLowerCase();
          const rows = [me, ...others].filter((r) => r && (r.email ?? '').toLowerCase() === want);
          return Promise.resolve({ data: rows, error: null });
        }
        if (op === 'update') {
          if (opts.updateError) return Promise.resolve({ data: null, error: { code: opts.updateError, message: 'duplicate key' } });
          Object.assign(me!, payload);
        }
        return Promise.resolve({ data: phoneMatch && me ? { ...me } : null, error: null });
      };
      const q: any = {
        select: () => q,
        update: (p: any) => ((op = 'update'), (payload = p), q),
        eq: () => q,
        is: () => q,
        neq: () => q,
        order: () => q,
        limit: () => q,
        or: (expr: string) => ((phoneMatch = !!me?.phone_number && expr.includes(me.phone_number)), q),
        ilike: (_col: string, value: string) => ((likeEmail = value), q),
        single: () => answer(),
        maybeSingle: () => answer(),
        then: (res: any, rej: any) => answer().then(res, rej),
      };
      return q;
    },
  };
}

function setup(me: Record<string, any> | null, others: Record<string, any>[] = [], opts: { updateError?: string } = {}) {
  const config = { get: (k: string) => (k === 'SUPABASE_URL' ? 'https://placeholder.supabase.co' : 'placeholder-key') };
  const email = { addressChanged: async () => {}, onboardingFinished: async () => {} };
  const svc = new AuthService(config as any, {} as any, {} as any, {} as any, undefined, undefined, email as any);
  const db = fakeDb(me, others, opts);
  (svc as any).supabase = db;
  (svc as any).getAppConfig = async () => ({ testAccounts: [], smsGateway: 'smsapi' });
  return { svc, db, me };
}

const otherLearner = { id: 'u2', email: 'taken@x.com', phone_number: '+94772222222' };

describe('Profile edits: one account per email', () => {
  it('an address another account uses is refused', async () => {
    const { svc, me } = setup({ id: 'u1', email: 'mine@x.com', onboarding_completed_at: '2026-11-01' }, [otherLearner]);
    await expect(svc.savePreferences('u1', { email: ' Taken@X.com ' } as any)).rejects.toThrow(new ConflictException(EMAIL_TAKEN_MESSAGE));
    expect(me!.email).toBe('mine@x.com');
  });

  it('keeping your own address, or saving a new free one (stored lowercased), is fine', async () => {
    const { svc, me } = setup({ id: 'u1', email: 'mine@x.com', onboarding_completed_at: '2026-11-01' }, [otherLearner]);
    await svc.savePreferences('u1', { email: 'MINE@x.com' } as any);
    await svc.savePreferences('u1', { email: ' New@X.com ' } as any);
    expect(me!.email).toBe('new@x.com');
  });

  it('a blank address leaves the stored one (and older accounts without one) unchanged', async () => {
    const { svc, me } = setup({ id: 'u1', email: null, display_name: 'A' }, [otherLearner]);
    await svc.savePreferences('u1', { email: '  ', displayName: 'B' } as any);
    expect(me!.email).toBeNull();
    expect(me!.display_name).toBe('B');
  });

  it('an invalid address is refused', async () => {
    const { svc } = setup({ id: 'u1', email: null });
    await expect(svc.savePreferences('u1', { email: 'not-an-email' } as any)).rejects.toThrow(new BadRequestException(EMAIL_INVALID_MESSAGE));
  });

  it('a duplicate caught by the database index is reported as taken, not saved without the email', async () => {
    const { svc } = setup({ id: 'u1', email: null }, [], { updateError: '23505' });
    await expect(svc.savePreferences('u1', { email: 'race@x.com' } as any)).rejects.toThrow(new ConflictException(EMAIL_TAKEN_MESSAGE));
  });

  it('an admin edit follows the same rule', async () => {
    const { svc } = setup({ id: 'u1', email: null }, [otherLearner]);
    await expect(svc.adminUpdateUser('u1', { email: 'taken@x.com' } as any)).rejects.toThrow(new ConflictException(EMAIL_TAKEN_MESSAGE));
  });
});

describe('Sign-up: email required and unique', () => {
  const newPhone = '+94773333333';

  it('sending the code for a new number refuses an address another account uses, before any SMS', async () => {
    const { svc, db } = setup(null, [otherLearner]);
    await expect(svc.sendOtp({ phoneNumber: newPhone, email: 'TAKEN@x.com' } as any)).rejects.toThrow(new ConflictException(EMAIL_TAKEN_MESSAGE));
    expect(db.calls).not.toContain('phone_verifications:select');
  });

  it('verifying a new account without an email is refused before the code is used', async () => {
    const { svc, db } = setup(null, [otherLearner]);
    await expect(svc.verifyOtp({ phoneNumber: newPhone, code: '123456' } as any)).rejects.toThrow(new BadRequestException(EMAIL_REQUIRED_MESSAGE));
    expect(db.calls).not.toContain('phone_verifications:select');
  });

  it('verifying a new account with a taken email is refused before the code is used', async () => {
    const { svc, db } = setup(null, [otherLearner]);
    await expect(svc.verifyOtp({ phoneNumber: newPhone, code: '123456', email: 'taken@x.com' } as any)).rejects.toThrow(new ConflictException(EMAIL_TAKEN_MESSAGE));
    expect(db.calls).not.toContain('phone_verifications:select');
  });

  it('a free email goes on to check the code', async () => {
    const { svc, db } = setup(null, [otherLearner]);
    await expect(svc.verifyOtp({ phoneNumber: newPhone, code: '123456', email: 'free@x.com' } as any)).rejects.toThrow(/No active verification request/);
    expect(db.calls).toContain('phone_verifications:select');
  });

  it('logging in needs no email (older accounts may have none)', async () => {
    const { svc, db } = setup({ id: 'u1', email: null, phone_number: newPhone }, [otherLearner]);
    // Goes straight on to checking the code (which this fake then rejects)
    await expect(svc.verifyOtp({ phoneNumber: newPhone, code: '123456', isLoginMode: true } as any)).rejects.toThrow(/code/i);
    expect(db.calls).toContain('phone_verifications:select');
    expect(db.calls).not.toContain('profiles:select:ilike');
  });
});
