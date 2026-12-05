import { describe, it, expect, vi, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { LiveGateway } from './live.gateway.js';
import { SessionsService, MAX_INTRO_CALLS, MAX_INTRO_CALL_SECONDS, INTRO_SESSION_TOPIC } from '../sessions/sessions.service.js';

/** Minimal supabase stub for `sessions` count / topic queries. */
function supabaseStub(opts: { introCount?: number; topic?: string | null; countError?: boolean }) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    maybeSingle: async () => ({ data: opts.topic === undefined ? null : { topic: opts.topic } }),
    then: (resolve: any) =>
      resolve(opts.countError ? { count: null, error: { message: 'boom' } } : { count: opts.introCount ?? 0, error: null }),
  };
  return { from: () => chain };
}

describe('SessionsService intro call eligibility', () => {
  it('denies intro once onboarding is completed', async () => {
    const svc: any = new SessionsService();
    svc.supabase = supabaseStub({ introCount: 0 });
    expect(await svc.checkIntroCallEligibility('u1', '2026-12-01T00:00:00Z', 's1')).toEqual({
      allowed: false,
      reason: 'onboarding already completed',
    });
  });

  it(`allows up to ${MAX_INTRO_CALLS} intro calls before onboarding completes, then denies`, async () => {
    const svc: any = new SessionsService();
    svc.supabase = supabaseStub({ introCount: MAX_INTRO_CALLS - 1 });
    expect((await svc.checkIntroCallEligibility('u1', null, 's1')).allowed).toBe(true);
    svc.supabase = supabaseStub({ introCount: MAX_INTRO_CALLS });
    expect((await svc.checkIntroCallEligibility('u1', null, 's1')).allowed).toBe(false);
  });

  it('billing uses the recorded topic, not the client flag', async () => {
    const svc: any = new SessionsService();
    expect(await svc.resolveVerifiedIntroFlag('s1', { topic: INTRO_SESSION_TOPIC })).toBe(true);
    expect(await svc.resolveVerifiedIntroFlag('s1', { topic: 'Casual Chat' })).toBe(false);
    svc.supabase = supabaseStub({ topic: 'Casual Chat' });
    expect(await svc.resolveVerifiedIntroFlag('s1', null)).toBe(false);
    svc.supabase = supabaseStub({ topic: INTRO_SESSION_TOPIC });
    expect(await svc.resolveVerifiedIntroFlag('s1', null)).toBe(true);
    svc.supabase = null;
    expect(await svc.resolveVerifiedIntroFlag('s1', null)).toBe(false);
  });
});

describe('LiveGateway start_session intro guard', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function setup(profile: Record<string, any>) {
    vi.useFakeTimers();
    const sessions: any = new SessionsService();
    sessions.supabase = supabaseStub({ introCount: 0 });
    const auth: any = { validateAuthToken: () => 'user-1', getProfile: async () => profile };
    const gateway: any = new LiveGateway(sessions, auth);
    gateway.initGeminiLiveSession = vi.fn(async () => undefined); // stop before Gemini
    const client: any = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn(), on: vi.fn() };
    const state: any = {
      sessionId: 'intro-guard',
      ws: client,
      sessionLog: [],
      opusBatch: [],
      opusPcmBuffer: Buffer.alloc(0),
      pendingStartAudioChunks: [],
      currentUserTurnAudioChunks: [],
      currentModelTurnAudioChunks: [],
      chronologicalAudioTurns: [],
      authoritativeTurns: [],
      grammarCorrections: [],
      userTurnAudioMap: new Map(),
      userTurnTranscriptMap: new Map(),
      modelTurnAudioMap: new Map(),
      turnLatencies: [],
      backpressureWarningCount: 0,
    };
    gateway.clients.set(client, state);
    const events = () => state.sessionLog.map((e: any) => e.event);
    const sent = () => client.send.mock.calls.map((c: any[]) => JSON.parse(String(c[0])));
    const start = (options: Record<string, any>) =>
      gateway.handleClientMessage(client, { type: 'start_session', sessionId: 'intro-guard', accessToken: 'tok', options });
    return { gateway, client, state, events, sent, start };
  }

  it('a fake "intro" from an onboarded user with 0 minutes is refused like any call', async () => {
    const { client, events, sent, start } = setup({ minutes_balance: 0, onboarding_completed_at: '2026-11-01T00:00:00Z' });
    await start({ isIntroCall: true, durationSeconds: 1800 });
    expect(events()).toContain('intro_call_denied');
    expect(client.close).toHaveBeenCalledWith(1008, 'Insufficient practice minutes');
    expect(sent()).toContainEqual({ type: 'error', message: 'Your practice minutes balance is 0. Please top up or upgrade your plan.' });
  });

  it('a genuine first intro is allowed but capped in length', async () => {
    const { client, state, events, start } = setup({ minutes_balance: 0, onboarding_completed_at: null });
    await start({ isIntroCall: true, durationSeconds: 1800 });
    expect(events()).toContain('intro_call_allowed');
    expect(client.close).not.toHaveBeenCalled();
    expect(state.dto.isIntroCall).toBe(true);
    expect(state.dto.durationSeconds).toBe(MAX_INTRO_CALL_SECONDS);
  });

  it('a denied intro with minutes left becomes a normal call capped at the balance', async () => {
    const { client, state, events, start } = setup({ minutes_balance: 2, onboarding_completed_at: '2026-11-01T00:00:00Z' });
    await start({ isIntroCall: true, durationSeconds: 1800 });
    expect(events()).toContain('intro_call_denied');
    expect(client.close).not.toHaveBeenCalled();
    expect(state.dto.isIntroCall).toBe(false);
    expect(state.wrapupReason).toBe('minutes_exhausted');
    expect(state.sessionLimitSec).toBe(100); // 2 min balance - 20 s goodbye margin
  });
});
