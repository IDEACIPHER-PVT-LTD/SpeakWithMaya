import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { LiveGateway } from './live.gateway.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { CreateSessionTokenDto } from '../sessions/dto/session.dto.js';
import { resolveTurnProfile, serverTurnGraceMs } from './turn-taking.js';

function makeMockSocket() {
  return { readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn() } as any;
}

function makeState(gateway: any, level: string | null, overrides: Record<string, any> = {}) {
  const dto = new CreateSessionTokenDto();
  dto.languageMode = 'english';
  const client = makeMockSocket();
  const turnProfile = level ? resolveTurnProfile(level) : undefined;
  const state: any = {
    sessionId: 'grace-test-session',
    ws: client,
    dto,
    isConnectedToGemini: true,
    isGreetingInProgress: false,
    hasDispatchedGreeting: true,
    userSpeechActive: false,
    pendingStartAudioChunks: [],
    currentUserTurnAudioChunks: [],
    currentModelTurnAudioChunks: [],
    chronologicalAudioTurns: [],
    authoritativeTurns: [],
    grammarCorrections: [],
    userTurnAudioMap: new Map(),
    userTurnTranscriptMap: new Map(),
    modelTurnAudioMap: new Map(),
    opusBatch: [],
    opusPcmBuffer: Buffer.alloc(0),
    userTranscriptAccumulator: '',
    modelTranscriptAccumulator: '',
    lastStudentTranscript: '',
    greetingTranscriptReceived: '',
    hasModelSpokenThisTurn: false,
    awaitingGeminiResponse: false,
    turnEndTimestamp: null,
    turnLatencies: [],
    sessionLog: [],
    userTurnCount: 0,
    modelTurnCount: 0,
    totalTextInTokens: 0,
    totalAudioInTokens: 0,
    totalAudioOutTokens: 0,
    totalTextOutTokens: 0,
    totalThoughtsTokens: 0,
    rateMultiplier: 0.38,
    backpressureWarningCount: 0,
    supportsOpus: false,
    turnProfile,
    turnGraceMs: turnProfile ? serverTurnGraceMs(turnProfile) : 0,
    geminiSession: {
      sendRealtimeInput: vi.fn(),
      sendClientContent: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    },
    ...overrides,
  };
  gateway.clients.set(client, state);
  return { client, state };
}

const realtimeCalls = (state: any) => state.geminiSession.sendRealtimeInput.mock.calls.map((c: any[]) => c[0]);
const activityEnds = (state: any) => realtimeCalls(state).filter((c: any) => 'activityEnd' in c).length;
const activityStarts = (state: any) => realtimeCalls(state).filter((c: any) => 'activityStart' in c).length;
const logged = (state: any, event: string) => state.sessionLog.filter((e: any) => e.event === event);
const sent = (client: any) => client.send.mock.calls.map((c: any[]) => JSON.parse(String(c[0])));

async function speak(gateway: any, client: any, chunks = 3, size = 3200) {
  for (let i = 0; i < chunks; i++) await gateway.handleAudioChunk(client, Buffer.alloc(size, 1));
}

async function mayaReplies(gateway: any, client: any, state: any) {
  const audio = Buffer.alloc(960).toString('base64');
  await gateway.handleGeminiServerMessage(
    client,
    state,
    { serverContent: { modelTurn: { parts: [{ inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } }] } } },
    state.geminiSession,
  );
  await gateway.handleGeminiServerMessage(client, state, { serverContent: { turnComplete: true } }, state.geminiSession);
}

describe('LiveGateway level-adaptive end-of-turn grace', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits the beginner grace before activityEnd, then runs the normal end-of-turn path', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'beginner');
    await speak(gateway, client);

    await gateway.handleEndOfTurn(state);
    expect(activityEnds(state)).toBe(0);
    expect(logged(state, 'turn_end_grace_started')[0].detail).toContain(`${state.turnGraceMs}ms`);
    expect(state.awaitingGeminiResponse).toBe(false);

    vi.advanceTimersByTime(state.turnGraceMs - 1);
    expect(activityEnds(state)).toBe(0);
    vi.advanceTimersByTime(1);
    expect(activityEnds(state)).toBe(1);
    expect(state.awaitingGeminiResponse).toBe(true);
    expect(logged(state, 'turn_end_grace_expired')).toHaveLength(1);
    expect(logged(state, 'activity_end_turn')).toHaveLength(1);
    gateway.clearTurnTimers(state);
  });

  it('keeps one Gemini turn when the learner resumes inside the grace', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'beginner');
    await speak(gateway, client);
    await gateway.handleEndOfTurn(state);

    vi.advanceTimersByTime(1000);
    await speak(gateway, client, 2);
    expect(activityStarts(state)).toBe(1); // no second activityStart: same turn continues
    expect(state.userSpeechActive).toBe(true);
    expect(logged(state, 'turn_end_cancelled_resume')[0].detail).toContain('1000ms');
    expect(sent(client)).toContainEqual({ type: 'turn_resumed' });

    vi.advanceTimersByTime(10_000);
    expect(activityEnds(state)).toBe(0);

    await gateway.handleEndOfTurn(state);
    vi.advanceTimersByTime(state.turnGraceMs);
    expect(activityEnds(state)).toBe(1);
    gateway.clearTurnTimers(state);
  });

  it('ends the turn immediately for advanced learners on older apps (no useful grace)', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'advanced');
    expect(state.turnGraceMs).toBe(0);
    await speak(gateway, client);
    await gateway.handleEndOfTurn(state);
    expect(activityEnds(state)).toBe(1);
    expect(logged(state, 'turn_end_grace_started')).toHaveLength(0);
    gateway.clearTurnTimers(state);
  });

  it('closes the turn once, with no late duplicate, when the mic is paused during the grace', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'beginner');
    await speak(gateway, client);
    await gateway.handleEndOfTurn(state);

    await gateway.handleClientMessage(client, { type: 'audio_stream_end' });
    vi.advanceTimersByTime(5000);
    expect(activityEnds(state)).toBe(1);
    expect(logged(state, 'turn_end_grace_cancelled')[0].detail).toBe('mic_pause');
    gateway.clearTurnTimers(state);
  });

  it('a beginner waits longer than an advanced learner', () => {
    expect(serverTurnGraceMs(resolveTurnProfile('beginner'))).toBeGreaterThan(
      serverTurnGraceMs(resolveTurnProfile('advanced')),
    );
  });
});

describe('LiveGateway keeps the rest of a sentence the learner resumes', () => {
  it('joins speech that arrives before Maya answers onto the turn already saved', () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { state } = makeState(gateway, 'beginner', {
      userTurnCount: 1,
      userTurnSavedThisExchange: true,
      lastSavedUserTurnIdx: 0,
      lastSavedUserTurnText: 'I want to cook my own dish. I',
      userTranscriptAccumulator: 'want to cook rice',
      currentUserTurnAudioChunks: [Buffer.alloc(20_000, 2)],
    });
    const first = Buffer.alloc(10_000, 1);
    state.userTurnAudioMap.set(0, first);
    state.chronologicalAudioTurns.push({ speaker: 'user', turnIdx: 0, pcm: first, sampleRate: 16000 });

    gateway.commitPendingUserTurnAudio(state);

    expect(state.userTurnAudioMap.get(0).length).toBe(30_000);
    expect(state.chronologicalAudioTurns[0].pcm.length).toBe(30_000);
    expect(state.userTurnCount).toBe(1);
    expect(logged(state, 'user_turn_joined')).toHaveLength(1);
    expect(logged(state, 'user_trailing_audio_dropped')).toHaveLength(0);
  });

  it('still drops trailing mic audio once Maya has started speaking', () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { state } = makeState(gateway, 'beginner', {
      userTurnCount: 1,
      userTurnSavedThisExchange: true,
      lastSavedUserTurnIdx: 0,
      hasModelSpokenThisTurn: true,
      currentUserTurnAudioChunks: [Buffer.alloc(20_000, 2)],
    });
    state.userTurnAudioMap.set(0, Buffer.alloc(10_000, 1));

    gateway.commitPendingUserTurnAudio(state);

    expect(state.userTurnAudioMap.get(0).length).toBe(10_000);
    expect(logged(state, 'user_trailing_audio_dropped')).toHaveLength(1);
  });
});

describe('LiveGateway follow-up when the learner stays silent', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('nudges Maya after the level idle time, at most twice in a row, and resets when the learner speaks', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'beginner');
    const idle = state.turnProfile.idleFollowUpMs;

    await mayaReplies(gateway, client, state);
    vi.advanceTimersByTime(idle - 1);
    expect(state.geminiSession.sendClientContent).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(state.geminiSession.sendClientContent).toHaveBeenCalledTimes(1);
    expect(logged(state, 'idle_followup_nudge')[0].detail).toContain('1/2');

    await mayaReplies(gateway, client, state);
    vi.advanceTimersByTime(idle);
    expect(state.geminiSession.sendClientContent).toHaveBeenCalledTimes(2);

    await mayaReplies(gateway, client, state);
    vi.advanceTimersByTime(idle);
    expect(state.geminiSession.sendClientContent).toHaveBeenCalledTimes(2);
    expect(logged(state, 'idle_followup_skipped').some((e: any) => e.detail === 'limit')).toBe(true);

    // Learner speaks: the counter resets
    await speak(gateway, client);
    expect(state.idleFollowUpCount).toBe(0);
    gateway.clearTurnTimers(state);
  });

  it('does not nudge during the wrap-up', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'beginner');
    await mayaReplies(gateway, client, state);
    state.wrapupNoticeSent = true;
    vi.advanceTimersByTime(60_000);
    expect(state.geminiSession.sendClientContent).not.toHaveBeenCalled();
    expect(logged(state, 'idle_followup_skipped')[0].detail).toBe('wrapup');
  });

  it('cancels the follow-up timer when the learner starts speaking', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, 'beginner');
    await mayaReplies(gateway, client, state);
    vi.advanceTimersByTime(3000);
    await speak(gateway, client);
    vi.advanceTimersByTime(20_000);
    expect(logged(state, 'idle_followup_nudge')).toHaveLength(0);
    expect(state.idleFollowUpTimer).toBeNull();
    gateway.clearTurnTimers(state);
  });

  it('has no grace and no follow-up when no level profile is set (legacy state)', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeState(gateway, null);
    await speak(gateway, client);
    await gateway.handleEndOfTurn(state);
    expect(activityEnds(state)).toBe(1);
    gateway.clearTurnTimers(state);
  });
});
