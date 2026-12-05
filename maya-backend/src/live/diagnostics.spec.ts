import { describe, it, expect, vi } from 'vitest';
import { WebSocket } from 'ws';
import { LiveGateway } from './live.gateway.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { CreateSessionTokenDto } from '../sessions/dto/session.dto.js';

function setup() {
  const gateway: any = new LiveGateway(new SessionsService(), {} as any);
  const client: any = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
  const dto = new CreateSessionTokenDto();
  dto.languageMode = 'english';
  const state: any = {
    sessionId: 'diag-test-session',
    ws: client,
    dto,
    isConnectedToGemini: true,
    isGreetingInProgress: false,
    hasDispatchedGreeting: true,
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
    greetingTranscriptReceived: '',
    lastStudentTranscript: '',
    hasModelSpokenThisTurn: false,
    turnLatencies: [],
    sessionLog: [],
    userTurnCount: 0,
    modelTurnCount: 0,
    backpressureWarningCount: 0,
    supportsOpus: false,
    geminiSession: { sendRealtimeInput: vi.fn(), sendClientContent: vi.fn(), sendToolResponse: vi.fn(), close: vi.fn() },
  };
  gateway.clients.set(client, state);
  const events = () => state.sessionLog.map((e: any) => e.event);
  const audio = { inlineData: { data: Buffer.alloc(960).toString('base64'), mimeType: 'audio/pcm;rate=24000' } };
  const gemini = (serverContent: any) => gateway.handleGeminiServerMessage(client, state, { serverContent }, state.geminiSession);
  return { gateway, client, state, events, audio, gemini };
}

describe('LiveGateway diagnostics timeline', () => {
  it('stores valid app events as app_<event> with a trimmed detail', async () => {
    const { gateway, client, state, events } = setup();
    await gateway.handleClientMessage(client, { type: 'client_event', event: 'player_stuck_recovered', detail: 'x'.repeat(500) });
    expect(events()).toContain('app_player_stuck_recovered');
    expect(state.sessionLog.at(-1).detail).toHaveLength(300);
  });

  it('ignores app events with unsafe names', async () => {
    const { gateway, client, events } = setup();
    for (const event of ['', 'Bad-Name', 'a'.repeat(41), 'x;drop', 42]) {
      await gateway.handleClientMessage(client, { type: 'client_event', event });
    }
    expect(events().some((e: string) => e.startsWith('app_'))).toBe(false);
  });

  it('caps app events per session and notes the cap once', async () => {
    const { gateway, client, events } = setup();
    for (let i = 0; i < 160; i++) await gateway.handleClientMessage(client, { type: 'client_event', event: 'js_stall' });
    expect(events().filter((e: string) => e === 'app_js_stall')).toHaveLength(150);
    expect(events().filter((e: string) => e === 'app_events_capped')).toHaveLength(1);
  });

  it('flags a Maya turn whose audio came with no transcript at all (Gemini side)', () => {
    const { events, audio, gemini } = setup();
    gemini({ modelTurn: { parts: [audio] } });
    gemini({ turnComplete: true });
    expect(events()).toContain('transcript_missing_from_gemini');
    expect(events()).not.toContain('transcript_all_stripped');
  });

  it('flags a transcript that our script filter removed entirely (server side)', () => {
    const { events, audio, gemini, state } = setup();
    gemini({ modelTurn: { parts: [audio] } });
    gemini({ outputTranscription: { text: 'நண்பரே எப்படி' } }); // Tamil script (no word the filter maps to Sinhala)
    gemini({ turnComplete: true });
    expect(events()).toContain('transcript_stripped_by_filter');
    expect(events()).toContain('transcript_all_stripped');
    expect(state.sessionLog.find((e: any) => e.event === 'transcript_stripped_by_filter').detail).toContain('raw=');
  });

  it('logs nothing extra for a normal turn, and resets per turn', () => {
    const { events, audio, gemini } = setup();
    gemini({ modelTurn: { parts: [audio] } });
    gemini({ outputTranscription: { text: 'Hello there!' } });
    gemini({ turnComplete: true });
    gemini({ modelTurn: { parts: [audio] } });
    gemini({ outputTranscription: { text: 'How are you?' } });
    gemini({ turnComplete: true });
    expect(events().some((e: string) => e.startsWith('transcript_'))).toBe(false);
  });
});

describe('LiveGateway requires a signed-in account', () => {
  it('rejects start_session without an access token before any Gemini session starts', async () => {
    const { gateway, client, state, events } = setup();
    state.dto = undefined;
    state.geminiSession = undefined;
    await gateway.handleClientMessage(client, { type: 'start_session', sessionId: 'no-token-test', options: {} });
    expect(events()).toContain('rejected_no_token');
    expect(client.close).toHaveBeenCalledWith(1008, 'Authentication required');
    const sent = client.send.mock.calls.map((c: any[]) => JSON.parse(String(c[0])));
    expect(sent).toContainEqual({ type: 'error', message: 'Please sign in to your Maya account to start a call.' });
    expect(state.geminiSession).toBeUndefined();
  });
});
