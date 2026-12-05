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
    gemini({ outputTranscription: { text: 'مرحبا بك' } }); // Arabic: no Sinhala equivalent, so removed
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

describe('LiveGateway saves one learner turn per exchange', () => {
  // Replays session 3dd7da27 (2026-12-05): one sentence was saved as turns 5, 6, 7 and 8
  // because mic scraps kept arriving while Maya's reply started.
  function turnSetup() {
    const { gateway, client, state, events } = setup();
    state.userTurnCount = 5;
    state.userSpeechActive = false;
    state.hasModelSpokenThisTurn = true;
    state.userTranscriptAccumulator = 'I like eating rice and curry milk rice.';
    const kb = (n: number) => Buffer.alloc(n * 1024, 1);
    return { gateway, client, state, events, kb };
  }

  it('drops trailing mic scraps after the turn is saved (no phantom turns)', () => {
    const { gateway, state, kb } = turnSetup();
    state.currentUserTurnAudioChunks = [kb(190)];
    gateway.commitPendingUserTurnAudio(state);
    for (const size of [10, 2.5, 2.5]) {
      state.currentUserTurnAudioChunks = [kb(size)];
      gateway.commitPendingUserTurnAudio(state); // more Maya packets arrive
    }
    expect(state.userTurnCount).toBe(6);
    expect([...state.userTurnAudioMap.keys()]).toEqual([5]);
    expect(state.userTurnAudioMap.get(5).length).toBe(190 * 1024);
    expect(state.chronologicalAudioTurns.filter((t: any) => t.speaker === 'user')).toHaveLength(1);
    expect(state.currentUserTurnAudioChunks).toHaveLength(0);
  });

  it('notes a long dropped trail in the timeline', () => {
    const { gateway, state, events, kb } = turnSetup();
    state.currentUserTurnAudioChunks = [kb(100)];
    gateway.commitPendingUserTurnAudio(state);
    state.currentUserTurnAudioChunks = [kb(40)];
    gateway.commitPendingUserTurnAudio(state);
    expect(events()).toContain('user_trailing_audio_dropped');
    expect(state.userTurnCount).toBe(6);
  });

  it('does not save half a turn while the learner is still speaking', () => {
    const { gateway, state, kb } = turnSetup();
    state.userSpeechActive = true;
    state.currentUserTurnAudioChunks = [kb(50)];
    gateway.commitPendingUserTurnAudio(state);
    expect(state.userTurnCount).toBe(5);
    expect(state.currentUserTurnAudioChunks).toHaveLength(1); // kept for when they finish
    // ...unless the call is closing (forceCommit)
    gateway.commitPendingUserTurnAudio(state, true);
    expect(state.userTurnCount).toBe(6);
  });

  it('the next exchange gets the next turn number', async () => {
    const { gateway, client, state, kb } = turnSetup();
    state.currentUserTurnAudioChunks = [kb(190)];
    gateway.commitPendingUserTurnAudio(state);
    // Maya's turn completed; the learner starts speaking again (3 onset chunks start a new activity)
    state.hasModelSpokenThisTurn = false;
    state.isGreetingInProgress = false;
    state.geminiSession = { sendRealtimeInput: vi.fn(), sendClientContent: vi.fn(), close: vi.fn() };
    state.userSpeechActive = false;
    state.pendingStartAudioChunks = [];
    for (let i = 0; i < 3; i++) await gateway.handleAudioChunk(client, Buffer.alloc(2560, 3));
    expect(state.userSpeechActive).toBe(true);
    expect(state.userTurnSavedThisExchange).toBe(false);
    state.userSpeechActive = false; // activityEnd
    state.userTranscriptAccumulator = 'start';
    state.currentUserTurnAudioChunks = [kb(32)];
    gateway.commitPendingUserTurnAudio(state);
    expect([...state.userTurnAudioMap.keys()]).toEqual([5, 6]);
  });
});

describe('LiveGateway converts wrong-script Sinhala in transcripts', () => {
  it('learner transcript: Malayalam/Telugu letters become Sinhala, and the fix is logged', () => {
    const { state, events, gemini } = setup();
    gemini({ inputTranscription: { text: 'මම කොහොమද ඒකට උത്തരം දෙන්න ඕన? මට തേരെന്നෑනේ.' } });
    expect(state.userTranscriptAccumulator).toBe('මම කොහොමද ඒකට උත්තරං දෙන්න ඕන? මට තේරෙන්නෑනේ.');
    expect(events()).toContain('transcript_script_fixed');
  });

  it("Maya's transcript keeps converted text instead of deleting it", () => {
    const { state, audio, gemini, events } = setup();
    gemini({ modelTurn: { parts: [audio] } });
    gemini({ outputTranscription: { text: 'ആയുബോവൻ' } }); // "ආයුබෝවන්" written in Malayalam letters
    gemini({ turnComplete: true });
    expect(events()).not.toContain('transcript_all_stripped');
    expect(state.authoritativeTurns.at(-1).text).toBe('ආයුබෝවන්');
  });
});
