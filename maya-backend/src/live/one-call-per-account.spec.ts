import { describe, it, expect, vi, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { LiveGateway } from './live.gateway.js';
import { SessionsService, toValidUuid } from '../sessions/sessions.service.js';

function makeState(sessionId: string, client: any, extra: Record<string, any> = {}) {
  return {
    sessionId,
    ws: client,
    connectedAt: Date.now(),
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
    ...extra,
  } as any;
}
const makeClient = (): any => ({ readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn(), on: vi.fn() });
const sent = (client: any) => client.send.mock.calls.map((c: any[]) => JSON.parse(String(c[0])));

function setup(balanceMinutes: number) {
  vi.useFakeTimers();
  const auth: any = { validateAuthToken: () => 'user-1', getProfile: async () => ({ minutes_balance: balanceMinutes, onboarding_completed_at: '2026-11-01' }) };
  const gateway: any = new LiveGateway(new SessionsService(), auth);
  gateway.initGeminiLiveSession = vi.fn(async () => undefined); // stop before Gemini

  // Call A on device 1: running for 2.5 minutes (billed as 3 whole minutes)
  const oldClient = makeClient();
  const oldState = makeState(toValidUuid('call-a'), oldClient, { userId: 'user-1', dto: { isIntroCall: false }, connectedAt: Date.now() - 150_000 });
  gateway.clients.set(oldClient, oldState);

  // Device 2 opens a new socket
  const newClient = makeClient();
  const newState = makeState('pending', newClient);
  gateway.clients.set(newClient, newState);
  const start = (sessionId: string, client = newClient) =>
    gateway.handleClientMessage(client, { type: 'start_session', sessionId, accessToken: 'tok', options: { durationSeconds: 300 } });
  return { gateway, oldClient, oldState, newClient, newState, start };
}

describe('LiveGateway allows one live call per account', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('ends the older call cleanly (closed, no reconnect) when the account starts another', async () => {
    const { oldClient, oldState, newState, start } = setup(10);
    await start('call-b');
    expect(oldClient.close).toHaveBeenCalledWith(1000, 'replaced_by_new_call');
    expect(sent(oldClient)).toContainEqual({ type: 'closed', reason: 'replaced_by_new_call' });
    expect(oldState.disconnectReason).toBe('replaced_by_new_call');
    expect(newState.sessionLog.map((e: any) => e.event)).toContain('previous_call_ended');
  });

  it("counts the ended call's minutes before its deduction lands", async () => {
    const { newState, newClient, start } = setup(5);
    await start('call-b');
    // 5 min balance - 3 billed min of call A = 2 min left -> capped at 120 s, goodbye 20 s early
    expect(newState.minutesBalanceSec).toBe(120);
    expect(newState.sessionLimitSec).toBe(100);
    expect(newState.wrapupReason).toBe('minutes_exhausted');
    expect(newClient.close).not.toHaveBeenCalled();
  });

  it('refuses the new call when the ended call used up the balance', async () => {
    const { newClient, start } = setup(3);
    await start('call-b');
    expect(newClient.close).toHaveBeenCalledWith(1008, 'Insufficient practice minutes');
  });

  it('a reconnect of the same call is not treated as a second call', async () => {
    const { oldClient, oldState, newState, start } = setup(10);
    await start('call-a');
    // (the existing reconnect logic may retire the old socket, but never as a replaced call)
    expect(sent(oldClient)).not.toContainEqual({ type: 'closed', reason: 'replaced_by_new_call' });
    expect(oldState.disconnectReason).not.toBe('replaced_by_new_call');
    expect(newState.sessionLog.map((e: any) => e.event)).not.toContain('previous_call_ended');
    expect(newState.minutesBalanceSec).toBe(600);
  });

  it('the replaced call cannot take over again by reconnecting', async () => {
    const { gateway, start } = setup(10);
    await start('call-b');
    const comeback = makeClient();
    gateway.clients.set(comeback, makeState('pending-2', comeback));
    await start('call-a', comeback);
    expect(comeback.close).toHaveBeenCalledWith(1000, 'replaced_by_new_call');
    expect(sent(comeback)).toContainEqual({ type: 'closed', reason: 'replaced_by_new_call' });
  });
});
