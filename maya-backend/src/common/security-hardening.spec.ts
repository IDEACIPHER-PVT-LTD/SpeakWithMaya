import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { of, firstValueFrom } from 'rxjs';
import { NotFoundException } from '@nestjs/common';
import { AdminGuard, AuthGuard } from '../auth/index.js';
import { AuthService } from '../auth/auth.service.js';
import { hideLeaderboardIds } from '../auth/leaderboard-privacy.js';
import { PayHereService } from '../payments/payhere.service.js';
import { RoadmapController } from '../roadmap/roadmap.controller.js';
import { SessionsController } from '../sessions/sessions.controller.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { isAllowedOrigin } from './allowed-origins.js';
import { clientIp } from './client-ip.js';
import { isValidRecordingLink, signRecordingUrl, SignRecordingLinksInterceptor } from './recording-links.js';

type Row = Record<string, any>;

/** Small in-memory stand-in for the Supabase client: eq filters, insert (with one unique key), update, delete. */
function fakeDb(tables: Record<string, Row[]>, unique: Record<string, string[]> = {}) {
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    const filters: Array<[string, any]> = [];
    let op: 'select' | 'update' | 'delete' = 'select';
    let patch: Row = {};
    const run = async () => {
      const hit = rows.filter((r) => filters.every(([c, v]) => r[c] === v));
      if (op === 'update') hit.forEach((r) => Object.assign(r, patch));
      if (op === 'delete') tables[table] = rows.filter((r) => !hit.includes(r));
      return { data: hit.map((r) => ({ ...r })), error: null, count: hit.length };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, or: () => q,
      eq: (c: string, v: any) => (filters.push([c, v]), q),
      update: (p: Row) => ((op = 'update'), (patch = p), q),
      delete: () => ((op = 'delete'), q),
      insert: async (row: Row) => {
        const key = unique[table];
        if (key && rows.some((r) => key.every((k) => r[k] === row[k]))) return { error: { code: '23505', message: 'duplicate' } };
        rows.push({ ...row });
        return { error: null };
      },
      maybeSingle: async () => ({ data: (await run()).data[0] ?? null, error: null }),
      single: async () => ({ data: (await run()).data[0] ?? null, error: null }),
      then: (ok: any, bad: any) => run().then(ok, bad),
    };
    return q;
  };
  return { from, tables };
}

const config = (extra: Row = {}) => ({
  get: (k: string) => ({ SUPABASE_URL: 'https://placeholder.supabase.co', SUPABASE_SECRET_KEY: 'placeholder', ...extra })[k],
});

function authWith(db: any) {
  const svc: any = new AuthService(config({ OFFER_MARKER_SECRET: 'test' }) as any, {} as any, {} as any, {} as any);
  svc.supabase = db;
  return svc;
}

const SESSION = '11111111-2222-4333-8444-555555555555';

beforeEach(() => vi.stubEnv('JWT_SECRET', 'test-secret-not-real'));
afterEach(() => vi.unstubAllEnvs());

describe('caller IP for rate limits', () => {
  const req = (headers: Row) => ({ headers, socket: { remoteAddress: '10.0.0.9' } });
  it('ignores X-Forwarded-For entries the caller made up', () => {
    expect(clientIp(req({ 'x-forwarded-for': '127.0.0.1, 203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientIp(req({ 'x-forwarded-for': '127.0.0.1', 'x-real-ip': '203.0.113.7' }))).toBe('203.0.113.7');
  });
  it('falls back to the socket', () => expect(clientIp(req({}))).toBe('10.0.0.9'));
});

describe('allowed origins', () => {
  it('matches exact hosts, not lookalikes', () => {
    const prod = { NODE_ENV: 'production', EXTRA_ALLOWED_ORIGINS: 'https://staging.example.com' } as any;
    for (const ok of [undefined, 'https://app.speakwithmaya.com', 'https://staging.example.com']) expect(isAllowedOrigin(ok, prod)).toBe(true);
    for (const bad of ['https://localhost.evil.com', 'https://evil.azurewebsites.net', 'http://localhost:8081', 'https://x.speakwithmaya.com', 'null'])
      expect(isAllowedOrigin(bad, prod)).toBe(false);
  });
  it('allows the Android app, whose WebSockets send the API address as their origin', () => {
    expect(isAllowedOrigin('https://api.speakwithmaya.com', { NODE_ENV: 'production' } as any)).toBe(true);
  });
  it('allows local origins only outside production', () => {
    expect(isAllowedOrigin('http://localhost:8081', { NODE_ENV: 'development' } as any)).toBe(true);
    expect(isAllowedOrigin('http://localhost.evil.com', { NODE_ENV: 'development' } as any)).toBe(false);
  });
});

describe('recording links', () => {
  const link = `https://api.speakwithmaya.com/v1/sessions/${SESSION}/recording-audio?type=full`;
  const parts = (url: string) => Object.fromEntries(new URL(url).searchParams);

  it('a signed link opens that recording only, until it expires', () => {
    const now = Date.now();
    const { exp, sig, type } = parts(signRecordingUrl(link, now));
    expect(type).toBe('full');
    expect(isValidRecordingLink(SESSION, exp, sig, now)).toBe(true);
    expect(isValidRecordingLink(SESSION.replace('1', '9'), exp, sig, now)).toBe(false);
    expect(isValidRecordingLink(SESSION, Number(exp) + 60, sig, now)).toBe(false);
    expect(isValidRecordingLink(SESSION, exp, sig, now + 37 * 3600_000)).toBe(false);
    expect(isValidRecordingLink(SESSION, undefined, undefined, now)).toBe(false);
  });
  it('replaces an old signature and leaves other URLs alone', () => {
    const twice = signRecordingUrl(signRecordingUrl(link));
    expect(twice.match(/sig=/g)).toHaveLength(1);
    expect(signRecordingUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
  });
  it('signs links anywhere in a response, including stored files the iPhone app converts', async () => {
    const file = `https://cdn.example.com/session-recordings/${SESSION}/turns/user_turn_0.webm`;
    const body = [{ id: SESSION, fullConversationAudioUrl: link, turns: [{ audioUrl: file, text: 'hi' }] }];
    const out: any = await firstValueFrom(new SignRecordingLinksInterceptor().intercept({} as any, { handle: () => of(body) }));
    for (const url of [out[0].fullConversationAudioUrl, out[0].turns[0].audioUrl]) {
      expect(isValidRecordingLink(SESSION, parts(url).exp, parts(url).sig)).toBe(true);
    }
    expect(out[0].turns[0].text).toBe('hi');
  });
  it('the endpoint sends the file itself and never the storage address', async () => {
    const downloadRecordingBuffer = vi.fn(async () => ({ buffer: Buffer.from('audio'), path: `${SESSION}/full_conversation.webm` }));
    const res: any = { set: vi.fn(), end: vi.fn(), redirect: vi.fn() };
    const { exp, sig } = parts(signRecordingUrl(link));
    await new SessionsController({ downloadRecordingBuffer } as any).streamRecordingAudio(SESSION, 'full', '', '', '', exp, sig, { headers: {} }, res);
    expect(res.end).toHaveBeenCalledWith(Buffer.from('audio'));
    expect(res.redirect).not.toHaveBeenCalled();
  });
  it('the endpoint refuses an unsigned link', async () => {
    const c: any = new SessionsController({} as any);
    await expect(c.streamRecordingAudio(SESSION, 'full', '', '', '', undefined, undefined, {}, {})).rejects.toThrow('expired');
  });
});

describe('endpoints need a login', () => {
  const guards = (name: string) => Reflect.getMetadata('__guards__', (SessionsController.prototype as any)[name]) || [];
  it.each(['translate', 'getHint', 'analyzeSession', 'saveReview', 'getTtsAudio', 'streamTtsAudio', 'createToken', 'finishSession'])('%s', (name) => {
    expect(guards(name)).toContain(AuthGuard);
  });
  it('diagnostics is admin only', () => expect(guards('getSessionDiagnostics')).toContain(AdminGuard));
  it('direct Gemini tokens are off by default', async () => {
    const createSessionToken = vi.fn();
    await expect(new SessionsController({ createSessionToken } as any).createToken({} as any, 'u1')).rejects.toThrow(NotFoundException);
    expect(createSessionToken).not.toHaveBeenCalled();
  });
  it('roadmap progress needs a valid token', async () => {
    const roadmap = { recordUserProgress: vi.fn(), getUserProgress: vi.fn() };
    const auth = { validateAuthToken: () => { throw new Error('bad token'); } };
    const c = new RoadmapController(roadmap as any, auth as any);
    await expect(c.getUserProgress()).rejects.toThrow('Authentication required');
    await expect(c.getUserProgress('Bearer forged')).rejects.toThrow('bad token');
    await expect(c.recordUserProgress({} as any)).rejects.toThrow('Authentication required');
    expect(roadmap.recordUserProgress).not.toHaveBeenCalled();
  });
  it('a lesson id cannot be a file path', async () => {
    const c = new RoadmapController({} as any, {} as any);
    await expect(c.streamBriefingAudio('../../etc/x', 'en', {} as any, {} as any)).rejects.toThrow('Unknown lesson');
  });
});

describe('session ownership', () => {
  function service(rows: Row[]) {
    const svc: any = new SessionsService();
    svc.supabase = fakeDb({ sessions: rows });
    return svc;
  }
  it("refuses another learner's session, allows the owner and a new session", async () => {
    const svc = service([{ id: SESSION, user_id: 'owner' }]);
    await expect(svc.assertSessionOwner(SESSION, 'intruder')).rejects.toThrow('not found');
    await expect(svc.assertSessionOwner(SESSION, 'owner')).resolves.toBeUndefined();
    await expect(service([]).assertSessionOwner(SESSION, 'anyone')).resolves.toBeUndefined();
  });
  it('analyze, review, hint and finish all check it first', async () => {
    const svc = service([{ id: SESSION, user_id: 'owner' }]);
    svc.analyzeSession = vi.fn(); svc.saveSessionReview = vi.fn(); svc.finishSession = vi.fn(); svc.generateHint = vi.fn();
    const c = new SessionsController(svc);
    await expect(c.analyzeSession({ sessionId: SESSION } as any, 'intruder')).rejects.toThrow('not found');
    await expect(c.saveReview({ sessionId: SESSION } as any, 'intruder')).rejects.toThrow('not found');
    await expect(c.finishSession(SESSION, {} as any, 'intruder')).rejects.toThrow('not found');
    await expect(c.getHint({ sessionId: SESSION } as any, 'intruder')).rejects.toThrow('not found');
    for (const f of ['analyzeSession', 'saveSessionReview', 'finishSession', 'generateHint']) expect(svc[f]).not.toHaveBeenCalled();
  });
  it('only a published roadmap level counts as a free roleplay', async () => {
    const svc: any = new SessionsService();
    svc.roadmapService = { getLevelById: async (id: string) => {
      if (id === 'lvl-1') return { id, isPublished: true };
      if (id === 'sys_app_settings') return { id, isPublished: true };
      if (id === 'lvl-draft') return { id, isPublished: false };
      throw new Error('not found');
    } };
    expect(await svc.isRoadmapLevel('lvl-1')).toBe(true);
    for (const id of ['anything', 'sys_app_settings', 'lvl-draft', '', { a: 1 }]) expect(await svc.isRoadmapLevel(id)).toBe(false);
  });
});

describe('cancelling a subscription', () => {
  function service() {
    const svc: any = new PayHereService(config() as any);
    svc.supabase = fakeDb({ subscriptions: [{ id: 'sub-a', user_id: 'alice', payhere_subscription_id: '420' }] });
    svc.cancelSubscription = vi.fn(async () => ({ success: true, msg: 'ok' }));
    return svc;
  }
  it.each(['sub-a', '420', 'alice', 'telco-alice', 'x,user_id.eq.alice'])("refuses someone else's: %s", async (id) => {
    const svc = service();
    await expect(svc.cancelOwnSubscription('mallory', id)).rejects.toThrow(/not found|No active/);
    expect(svc.cancelSubscription).not.toHaveBeenCalled();
  });
  it('cancels your own, with or without an id', async () => {
    const svc = service();
    await svc.cancelOwnSubscription('alice', '420');
    await svc.cancelOwnSubscription('alice');
    await svc.cancelOwnSubscription('alice', 'telco-alice');
    expect(svc.cancelSubscription.mock.calls).toEqual([['sub-a', 'alice'], ['sub-a', 'alice'], ['telco-alice']]);
  });
});

describe('promotions', () => {
  const day = 86_400_000;
  const campaign = { id: 'xmas', title: 'Christmas', status: 'active', paid_reward_value: 50, end_date: new Date(Date.now() + day).toISOString() };
  function setup(campaigns: Row[], profile: Row = {}) {
    const db = fakeDb(
      { promotion_campaigns: campaigns, profiles: [{ id: 'u1', plan_tier: 'pro', plan_status: 'active', minutes_balance: 10, ...profile }] },
      { promotion_claims: ['user_id', 'promo_code'] },
    );
    const svc = authWith(db);
    svc.getProfile = async () => ({ ...db.tables.profiles[0] });
    return { svc, db };
  }
  it('a made-up code gives nothing', async () => {
    const { svc, db } = setup([]);
    await expect(svc.claimPromotion('u1', 'made-up-123')).rejects.toThrow('not available');
    expect((await svc.checkPromotionEligibility('u1', 'made-up-123')).available).toBe(false);
    expect(db.tables.profiles[0].minutes_balance).toBe(10);
  });
  it.each([
    ['ended', { status: 'ended' }],
    ['expired', { end_date: new Date(Date.now() - day).toISOString() }],
    ['not started', { start_date: new Date(Date.now() + day).toISOString() }],
    ['other plans only', { target_tiers: ['starter'] }],
  ])('refuses a campaign that is %s', async (_name, change) => {
    const { svc } = setup([{ ...campaign, ...change }]);
    await expect(svc.claimPromotion('u1', 'xmas')).rejects.toThrow('not available');
  });
  it('ten claims at once give one reward', async () => {
    const { svc, db } = setup([campaign]);
    const results: any[] = await Promise.all(Array.from({ length: 10 }, () => svc.claimPromotion('u1', 'xmas')));
    expect(results.filter((r) => !r.alreadyClaimed)).toHaveLength(1);
    expect(db.tables.profiles[0].minutes_balance).toBe(60);
  });
});

describe('phone login', () => {
  const PHONE = '+94770000123';
  it('the profile form cannot change the number', async () => {
    const db = fakeDb({ profiles: [{ id: 'u1', phone_number: PHONE }] });
    const svc = authWith(db);
    await expect(svc.savePreferences('u1', { phoneNumber: '+94770000999' })).rejects.toThrow('cannot be changed');
    await expect(svc.savePreferences('u1', { phoneNumber: '0770000123' })).resolves.toMatchObject({ success: true });
    expect(db.tables.profiles[0].phone_number).toBe(PHONE);
  });
  it('guesses sent at the same time cannot share an attempt', async () => {
    const record = { id: 'v1', phone_number: PHONE, is_verified: false, attempts: 0, max_attempts: 3, otp_hash: 'x', expires_at: new Date(Date.now() + 60_000).toISOString() };
    const db = fakeDb({ phone_verifications: [record] });
    const svc = authWith(db);
    svc.getAppConfig = async () => ({ testAccounts: [] });
    const checked = vi.spyOn(svc, 'hashOtp');
    await Promise.allSettled(Array.from({ length: 20 }, (_, i) => svc.verifyOtp({ phoneNumber: PHONE, code: String(100000 + i), isLoginMode: true })));
    expect(checked).toHaveBeenCalledTimes(1);
    expect(record.attempts).toBe(1);
  });
  it('many minutes do not make an account a no-code test account', async () => {
    const svc = authWith(fakeDb({ profiles: [{ id: 'u1', phone_number: PHONE, minutes_balance: 99_999 }] }));
    svc.getAppConfig = async () => ({ testAccounts: [] });
    expect(await svc.getTestAccounts()).toEqual([]);
  });
});

it("the leaderboard hides other learners' ids", () => {
  const out = hideLeaderboardIds({ entries: [{ userId: 'me', isCurrentUser: true }, { userId: 'other', isCurrentUser: false }] });
  expect(out.entries[0].userId).toBe('me');
  expect(out.entries[1].userId).toMatch(/^learner-[0-9a-f]{16}$/);
});
