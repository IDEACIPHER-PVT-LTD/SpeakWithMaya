import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { Behavior, FunctionResponseScheduling } from '@google/genai';
import { LiveGateway } from './live.gateway.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { CreateSessionTokenDto } from '../sessions/dto/session.dto.js';

function makeMockSocket() {
  return {
    readyState: WebSocket.OPEN,
    bufferedAmount: 0,
    send: vi.fn(),
    close: vi.fn(),
  } as any;
}

function makeGatewayState(gateway: any, overrides: Record<string, any> = {}) {
  const dto = new CreateSessionTokenDto();
  dto.languageMode = 'english';
  const client = overrides.ws || overrides.client || makeMockSocket();
  const state: any = {
    sessionId: 'vad-test-session',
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

function sentMessages(client: any): Array<Record<string, any>> {
  return client.send.mock.calls.map((c: any[]) => JSON.parse(String(c[0])));
}

describe('LiveGateway manual VAD hysteresis & response watchdogs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('drops sub-threshold (<3 chunks) noise bursts with zero Gemini calls and emits silent_turn', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway);
    const pcmChunk = Buffer.alloc(2560, 1);

    await gateway.handleAudioChunk(client, pcmChunk);
    await gateway.handleAudioChunk(client, pcmChunk);
    expect(state.userSpeechActive).toBe(false);
    expect(state.geminiSession.sendRealtimeInput).not.toHaveBeenCalled();

    await gateway.handleEndOfTurn(state);
    expect(state.geminiSession.sendRealtimeInput).not.toHaveBeenCalled();
    expect(sentMessages(client)).toContainEqual({ type: 'silent_turn' });
  });

  it('flushes buffered onset chunks once sustained speech (>=3 chunks) starts and ends turn cleanly', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway);
    const chunkA = Buffer.alloc(2560, 1);
    const chunkB = Buffer.alloc(2560, 2);
    const chunkC = Buffer.alloc(2560, 3);

    await gateway.handleAudioChunk(client, chunkA);
    await gateway.handleAudioChunk(client, chunkB);
    await gateway.handleAudioChunk(client, chunkC);

    expect(state.userSpeechActive).toBe(true);
    expect(state.pendingStartAudioChunks).toHaveLength(0);
    // 1 activityStart + 3 flushed audio chunks
    expect(state.geminiSession.sendRealtimeInput).toHaveBeenCalledTimes(4);
    expect(state.geminiSession.sendRealtimeInput.mock.calls[0][0]).toEqual({ activityStart: {} });

    await gateway.handleEndOfTurn(state);
    expect(state.userSpeechActive).toBe(false);
    expect(state.awaitingGeminiResponse).toBe(true);
    const calls = state.geminiSession.sendRealtimeInput.mock.calls;
    expect(calls[calls.length - 1][0]).toEqual({ activityEnd: {} });
    expect(sentMessages(client).some((m) => m.type === 'silent_turn')).toBe(false);
    gateway.clearTurnTimers(state);
  });

  it('requires 5 onset chunks during post-activityEnd cooldown before reopening activityStart', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway, {
      lastActivityEndAt: Date.now(),
      awaitingGeminiResponse: true,
    });
    const chunk = Buffer.alloc(2560, 4);

    for (let i = 0; i < 4; i++) {
      await gateway.handleAudioChunk(client, chunk);
    }
    expect(state.userSpeechActive).toBe(false);
    expect(state.geminiSession.sendRealtimeInput).not.toHaveBeenCalled();

    await gateway.handleAudioChunk(client, chunk);
    expect(state.userSpeechActive).toBe(true);
    expect(state.geminiSession.sendRealtimeInput.mock.calls[0][0]).toEqual({ activityStart: {} });
    gateway.clearTurnTimers(state);
  });

  it('cancels regular-turn watchdog when Gemini responds normally (<4.8s) with zero extra nudge cost', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway);
    const speechChunk = Buffer.alloc(6400, 1);

    await gateway.handleAudioChunk(client, speechChunk);
    await gateway.handleAudioChunk(client, speechChunk);
    await gateway.handleAudioChunk(client, speechChunk);
    await gateway.handleEndOfTurn(state);

    // Simulate healthy Gemini audio arriving at 750ms
    vi.advanceTimersByTime(750);
    await gateway.handleGeminiServerMessage(
      client,
      state,
      {
        serverContent: {
          modelTurn: {
            parts: [{ inlineData: { data: Buffer.alloc(960).toString('base64'), mimeType: 'audio/pcm;rate=24000' } }],
          },
        },
      },
      state.geminiSession,
    );

    vi.advanceTimersByTime(15_000);
    expect(state.geminiSession.sendClientContent).not.toHaveBeenCalled();
    expect(sentMessages(client).some((m) => m.type === 'turn_timeout')).toBe(false);
  });

  it('discards tiny (<280ms / <8960B) untranscribed burst locally at 2.8s without sending Gemini nudge tokens', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway);
    const tinyChunk = Buffer.alloc(2560, 1); // 3 chunks = 7680B (< 8960B)

    await gateway.handleAudioChunk(client, tinyChunk);
    await gateway.handleAudioChunk(client, tinyChunk);
    await gateway.handleAudioChunk(client, tinyChunk);
    await gateway.handleEndOfTurn(state);

    vi.advanceTimersByTime(2800);
    expect(state.geminiSession.sendClientContent).not.toHaveBeenCalled();
    expect(state.awaitingGeminiResponse).toBe(false);
    expect(sentMessages(client)).toContainEqual({ type: 'silent_turn' });
  });

  it('rescues short spoken answers (>=8960B / ~300ms) at 2.8s, emits turn_timeout at 7s, and closes dead upstream after 2 timeouts', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway);
    const shortWordChunk = Buffer.alloc(3200, 1); // 3 chunks = 9600B (>= 8960B)

    // Turn 1 stalls completely
    await gateway.handleAudioChunk(client, shortWordChunk);
    await gateway.handleAudioChunk(client, shortWordChunk);
    await gateway.handleAudioChunk(client, shortWordChunk);
    await gateway.handleEndOfTurn(state);

    vi.advanceTimersByTime(2800);
    expect(state.geminiSession.sendClientContent).toHaveBeenCalledTimes(1);
    expect(state.turnWatchdogNudged).toBe(true);

    vi.advanceTimersByTime(4200); // total 7,000ms
    expect(state.awaitingGeminiResponse).toBe(false);
    expect(sentMessages(client)).toContainEqual({ type: 'turn_timeout' });
    expect(state.geminiSession.close).not.toHaveBeenCalled();

    // Turn 2 also stalls -> 2nd consecutive timeout closes unresponsive upstream
    await gateway.handleAudioChunk(client, shortWordChunk);
    await gateway.handleAudioChunk(client, shortWordChunk);
    await gateway.handleAudioChunk(client, shortWordChunk);
    await gateway.handleEndOfTurn(state);
    vi.advanceTimersByTime(7000);
    expect(state.geminiSession.close).toHaveBeenCalledTimes(1);
  });

  it('recovers UI immediately via silent_turn if empty turnComplete arrives after watchdog nudge', async () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway, {
      awaitingGeminiResponse: true,
      turnWatchdogNudged: true,
      hasModelSpokenThisTurn: false,
    });

    await gateway.handleGeminiServerMessage(
      client,
      state,
      { serverContent: { turnComplete: true } },
      state.geminiSession,
    );

    expect(state.awaitingGeminiResponse).toBe(false);
    expect(sentMessages(client)).toContainEqual({ type: 'silent_turn' });
  });

  it('flushes the first 4 Opus packets immediately at turn start then batches by 3', () => {
    const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
    const { client, state } = makeGatewayState(gateway, { supportsOpusBatch: true });

    for (let i = 0; i < 7; i++) {
      gateway.queueOpusPacket(state, Buffer.from([i + 1]));
    }

    // Packets 1..4 flush 1-by-1 immediately (4 msgs); packets 5..7 flush together as 1 batch of 3 (5th msg)
    const audioMsgs = sentMessages(client).filter((m) => m.type === 'audio_opus');
    expect(audioMsgs).toHaveLength(5);
    expect(audioMsgs.slice(0, 4).every((m) => m.packets.length === 1)).toBe(true);
    expect(audioMsgs[4].packets).toHaveLength(3);
  });

  it('sends SILENT scheduling for NON_BLOCKING score logging and rearms watchdogs after blocking tool responses', async () => {
    const sessionsService = new SessionsService();
    const [{ functionDeclarations }] = sessionsService.getToolsDeclaration(true, false, false);
    const byName = new Map<string, any>(functionDeclarations.map((f: any) => [f.name, f]));
    expect(byName.get('record_test_score')?.behavior).toBe(Behavior.NON_BLOCKING);
    expect(byName.get('show_grammar_correction')?.behavior).toBe(Behavior.BLOCKING);
    expect(byName.get('conclude_call')?.behavior).toBe(Behavior.BLOCKING);

    const gateway = new LiveGateway(sessionsService, {} as any) as any;
    const { client, state } = makeGatewayState(gateway, { awaitingGeminiResponse: true });

    await gateway.handleGeminiServerMessage(
      client,
      state,
      {
        toolCall: {
          functionCalls: [{ id: 'tc-1', name: 'record_test_score', args: { pointIndex: 0, passed: true } }],
        },
      },
      state.geminiSession,
    );
    expect(state.geminiSession.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [
        expect.objectContaining({
          id: 'tc-1',
          name: 'record_test_score',
          scheduling: FunctionResponseScheduling.SILENT,
        }),
      ],
    });
    expect(state.toolCallInCurrentTurn).toBeFalsy();

    // Blocking correction tool triggers fresh 2.8s watchdog after response is sent
    await gateway.handleGeminiServerMessage(
      client,
      state,
      {
        toolCall: {
          functionCalls: [
            {
              id: 'tc-2',
              name: 'show_grammar_correction',
              args: { studentSaid: 'I goes', moreNatural: 'I went', explanation: 'Past tense', highlightWords: ['went'] },
            },
          ],
        },
      },
      state.geminiSession,
    );
    expect(state.turnNudgeTimer).toBeTruthy();
    gateway.clearTurnTimers(state);
  });
});

describe('SessionsService Flash model fallback circuit breaker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cools down a 429/504 Flash model for 120s so subsequent requests skip dead models immediately', async () => {
    vi.useFakeTimers();
    const service = new SessionsService() as any;
    const attemptedModels: string[] = [];
    service.genAiClient = {
      models: {
        generateContent: vi.fn(async ({ model }: { model: string }) => {
          attemptedModels.push(model);
          if (model === service.flashCandidateModels[0]) {
            const err: any = new Error('429 RESOURCE_EXHAUSTED');
            err.status = 429;
            throw err;
          }
          return { text: 'OK' };
        }),
      },
    };

    const first = await service.generateWithFlashFallback('fake-key', 'hint-op', [{ role: 'user', parts: [{ text: 'hi' }] }]);
    expect(first.text).toBe('OK');
    expect(attemptedModels).toEqual([service.flashCandidateModels[0], service.flashCandidateModels[1]]);

    // Second call within 120s skips the cooled-down model altogether
    attemptedModels.length = 0;
    const second = await service.generateWithFlashFallback('fake-key', 'hint-op', [{ role: 'user', parts: [{ text: 'hi' }] }]);
    expect(second.text).toBe('OK');
    expect(attemptedModels).toEqual([service.flashCandidateModels[1]]);

    // After 120s cooldown expires, candidate #0 is eligible again
    vi.advanceTimersByTime(120_001);
    attemptedModels.length = 0;
    await service.generateWithFlashFallback('fake-key', 'hint-op', [{ role: 'user', parts: [{ text: 'hi' }] }]);
    expect(attemptedModels[0]).toBe(service.flashCandidateModels[0]);
  });
});
