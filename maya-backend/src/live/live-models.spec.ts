import { describe, it, expect, vi, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { chooseLiveModel, modelFromTimeline, sessionBucket } from './live-models.js';
import { LiveGateway } from './live.gateway.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { CreateSessionTokenDto } from '../sessions/dto/session.dto.js';

const ENV = { GEMINI_LIVE_MODEL: 'gemini-3.8-live', GEMINI_LIVE_CANARY_MODEL: 'gemini-4-live' };

describe('chooseLiveModel (canary rollout)', () => {
  it('0% keeps every session on the stable model, with no fallback needed', () => {
    for (let i = 0; i < 50; i++) {
      expect(chooseLiveModel(`s-${i}`, undefined, { ...ENV, GEMINI_LIVE_CANARY_PERCENT: '0' })).toEqual({ model: 'gemini-3.8-live', reason: 'stable' });
    }
  });

  it('100% puts every session on the canary with the stable model as fallback', () => {
    expect(chooseLiveModel('s-1', undefined, { ...ENV, GEMINI_LIVE_CANARY_PERCENT: '100' })).toEqual({
      model: 'gemini-4-live',
      fallbackModel: 'gemini-3.8-live',
      reason: 'canary_percent',
    });
  });

  it('is deterministic per session id (a reconnect keeps its model)', () => {
    const env = { ...ENV, GEMINI_LIVE_CANARY_PERCENT: '50' };
    for (let i = 0; i < 20; i++) expect(chooseLiveModel(`abc-${i}`, undefined, env)).toEqual(chooseLiveModel(`abc-${i}`, undefined, env));
  });

  it('defaults to roughly 10% of sessions', () => {
    let canary = 0;
    for (let i = 0; i < 2000; i++) if (chooseLiveModel(`session-${i}`, undefined, ENV).model === 'gemini-4-live') canary++;
    expect(canary / 2000).toBeGreaterThan(0.07);
    expect(canary / 2000).toBeLessThan(0.13);
  });

  it('listed test users always get the canary', () => {
    const env = { ...ENV, GEMINI_LIVE_CANARY_PERCENT: '0', GEMINI_LIVE_CANARY_USER_IDS: 'u1, u2' };
    expect(chooseLiveModel('s', 'u2', env).reason).toBe('canary_user');
    expect(chooseLiveModel('s', 'u3', env).reason).toBe('stable');
  });

  it('invalid percent means no canary; canary equal to stable means stable', () => {
    expect(chooseLiveModel('s', undefined, { ...ENV, GEMINI_LIVE_CANARY_PERCENT: 'abc' }).model).toBe('gemini-3.8-live');
    expect(chooseLiveModel('s', undefined, { GEMINI_LIVE_MODEL: 'gemini-4-live', GEMINI_LIVE_CANARY_MODEL: 'gemini-4-live', GEMINI_LIVE_CANARY_PERCENT: '100' }))
      .toEqual({ model: 'gemini-4-live', reason: 'stable' });
  });

  it('sessionBucket stays in 0..99', () => {
    for (let i = 0; i < 200; i++) {
      const b = sessionBucket(`x${i}`);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(100);
    }
  });
});

describe('modelFromTimeline', () => {
  it('prefers the last model_active, else the last gemini_connecting', () => {
    expect(modelFromTimeline([{ event: 'gemini_connecting', detail: 'model=gemini-4-live voice=Aoede' }, { event: 'model_active', detail: 'gemini-3.8-live' }]))
      .toBe('gemini-3.8-live');
    expect(modelFromTimeline([{ event: 'gemini_connecting', detail: 'model=gemini-4-live voice=Aoede' }])).toBe('gemini-4-live');
    expect(modelFromTimeline([])).toBeNull();
    expect(modelFromTimeline(undefined)).toBeNull();
  });
});

describe('LiveGateway canary fallback', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function setup() {
    vi.useFakeTimers();
    const gateway: any = new LiveGateway(new SessionsService(), { getAppConfig: async () => null } as any);
    const client: any = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
    const dto = new CreateSessionTokenDto();
    dto.languageMode = 'english';
    const state: any = {
      sessionId: 'canary-test',
      ws: client,
      dto,
      isConnectedToGemini: false,
      liveModel: 'gemini-4-live',
      liveModelFallback: 'gemini-3.8-live',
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
    const fakeSession = { sendClientContent: vi.fn(), sendRealtimeInput: vi.fn(), sendToolResponse: vi.fn(), close: vi.fn() };
    const models: string[] = [];
    gateway.ai = {
      live: {
        connect: vi.fn(async (params: any) => {
          models.push(params.model);
          if (params.model === 'gemini-4-live') {
            // What @google/genai 3.x does when the server refuses the setup: callbacks, then reject
            params.callbacks.onerror?.({ message: 'model not available' });
            params.callbacks.onclose?.({ code: 1008, reason: 'model not available' });
            throw new Error('Live connection closed before setup completed (code 1008): model not available');
          }
          return fakeSession;
        }),
      },
    };
    const sent = () => client.send.mock.calls.map((c: any[]) => { try { return JSON.parse(String(c[0])); } catch { return null; } }).filter(Boolean);
    const events = () => state.sessionLog.map((e: any) => e.event);
    return { gateway, client, state, dto, models, sent, events };
  }

  it('falls back to the stable model without telling the app the call failed', async () => {
    const { gateway, client, state, dto, models, sent, events } = setup();
    await gateway.initGeminiLiveSession(client, state, dto);
    expect(models).toEqual(['gemini-4-live', 'gemini-3.8-live']);
    expect(state.liveModel).toBe('gemini-3.8-live');
    expect(events()).toContain('model_fallback');
    expect(state.sessionLog.find((e: any) => e.event === 'model_active').detail).toBe('gemini-3.8-live');
    // The failed canary attempt must not surface as an error/closed to the app
    expect(sent().some((m: any) => m.type === 'error' || m.type === 'closed')).toBe(false);
    expect(sent().find((m: any) => m.type === 'ready')?.model).toBe('gemini-3.8-live');
  });

  it('connects on the canary when it works', async () => {
    const { gateway, client, state, dto, models, events } = setup();
    gateway.ai.live.connect = vi.fn(async (params: any) => {
      models.push(params.model);
      return { sendClientContent: vi.fn(), sendRealtimeInput: vi.fn(), sendToolResponse: vi.fn(), close: vi.fn() };
    });
    await gateway.initGeminiLiveSession(client, state, dto);
    expect(models).toEqual(['gemini-4-live']);
    expect(events()).not.toContain('model_fallback');
    expect(state.sessionLog.find((e: any) => e.event === 'model_active').detail).toBe('gemini-4-live');
  });
});
