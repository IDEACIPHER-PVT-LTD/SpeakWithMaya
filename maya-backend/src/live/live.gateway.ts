import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { WebSocket, RawData } from 'ws';
import { GoogleGenAI, Modality, ActivityHandling, FunctionResponseScheduling } from '@google/genai';
import { GENAI_API_VERSION } from '../common/genai-config.js';
import { SessionsService, toValidUuid, MAX_INTRO_CALL_SECONDS } from '../sessions/sessions.service.js';
import { AuthService } from '../auth/auth.service.js';
import { CreateSessionTokenDto } from '../sessions/dto/session.dto.js';
import { randomUUID } from 'node:crypto';
import { isFakeLiveUpstreamEnabled, connectFakeLiveSession } from './fake-live-upstream.js';
import { chooseLiveModel } from './live-models.js';
import { hasForeignIndicScript, toSinhalaScript } from './sinhala-script.js';
import {
  createImaAdpcmState,
  decodeImaAdpcm,
  encodeImaAdpcm,
  isImaAdpcmFrame,
  pcmBytesToInt16,
  type ImaAdpcmState,
} from './ima-adpcm.js';
import { isAllowedOrigin } from '../common/allowed-origins.js';
import type { IncomingMessage } from 'http';
import { hasUnlimitedMinutes } from '../billing/plan-rules.js';
import { MAX_IDLE_FOLLOW_UPS, resolveTurnProfile, serverTurnGraceMs, type TurnTakingProfile } from './turn-taking.js';

let OpusEncoderClass: any = null;
import('@discordjs/opus')
  .then((mod) => {
    OpusEncoderClass = mod.OpusEncoder || mod.default?.OpusEncoder || mod.default || mod;
  })
  .catch(() => {});

interface ClientSessionState {
  ws: WebSocket;
  geminiSession?: any;
  dto?: CreateSessionTokenDto;
  sessionId: string;
  userId?: string;
  userName?: string;
  isConnectedToGemini: boolean;
  supportsOpus: boolean;
  /** Client accepts { type: 'audio_opus', packets: [...] } (several 20ms packets per message). */
  supportsOpusBatch: boolean;
  /** Encoded base64 Opus packets waiting to be sent as one batch. */
  opusBatch: string[];
  opusEncoder?: any;
  /** Decodes client mic Opus (16kHz mono) back to PCM; set when the client advertised supportsUplinkOpus. */
  uplinkOpusDecoder?: any;
  /**
   * Native clients (Opus is too slow in JS on Hermes): Maya's audio goes out as binary IMA ADPCM
   * frames (24 kHz, ~96 kbps) instead of base64 PCM in JSON (~512 kbps). Opus still wins when both are offered.
   */
  supportsAdpcm?: boolean;
  adpcmEncState?: ImaAdpcmState;
  /** Client may send mic audio as IMA ADPCM frames (16 kHz, ~64 kbps); confirmed to it in 'ready'. */
  uplinkAdpcm?: boolean;
  opusPcmBuffer: Buffer;
  /**
   * Whether any mic audio arrived. The whole-call user/model PCM used to be kept here as well
   * (a second copy of every per-turn buffer) and concatenated on disconnect, but the recording
   * code ignores it, so only this flag is kept.
   */
  receivedUserAudio: boolean;
  currentUserTurnAudioChunks: Buffer[];
  userTurnAudioMap: Map<number, Buffer>;
  userTurnCount: number;
  receivedModelAudio: boolean;
  currentModelTurnAudioChunks: Buffer[];
  modelTurnAudioMap: Map<number, Buffer>;
  modelTurnCount: number;
  chronologicalAudioTurns: Array<{ speaker: 'user' | 'model'; turnIdx: number; pcm: Buffer; sampleRate: number }>;
  authoritativeTurns: Array<{ role: 'user' | 'model'; text: string; timestamp: string }>;
  grammarCorrections: Array<{ studentSaid: string; moreNatural: string; explanation: string; highlightWords?: string[] }>;
  userSpeechActive: boolean;
  /** Buffered chunks accumulated before emitting activityStart (prevents <3 chunk noise bursts from opening orphaned turns). */
  pendingStartAudioChunks: Buffer[];
  hasDispatchedGreeting: boolean;
  isGreetingInProgress: boolean;
  userTranscriptAccumulator: string;
  modelTranscriptAccumulator: string;
  lastStudentTranscript: string;
  hasModelSpokenThisTurn: boolean;
  modelTurnPacketCount?: number;
  toolCallInCurrentTurn?: boolean;
  turnWatchdogNudged?: boolean;
  consecutiveTurnTimeouts?: number;
  speechOpenTimer?: ReturnType<typeof setTimeout> | null;
  turnNudgeTimer?: ReturnType<typeof setTimeout> | null;
  turnTimeoutTimer?: ReturnType<typeof setTimeout> | null;
  guideKeepaliveTimer?: ReturnType<typeof setInterval> | null;
  guideKeepaliveCount?: number;
  lastActivityEndAt?: number;
  activityStartAt?: number;
  totalTextInTokens: number;
  totalAudioInTokens: number;
  totalAudioOutTokens: number;
  totalTextOutTokens: number;
  totalThoughtsTokens: number;
  rateMultiplier: number;

  // Greeting audio diagnosis
  greetingAudioChunksReceived: number;
  greetingAudioBytesReceived: number;
  greetingTranscriptReceived: string;
  geminiConnectedAt?: number;
  greetingDispatchedAt?: number;
  greetingPacketCount: number;
  greetingRawEvents: string[];

  // Latency tracking: measures time from activityEnd to first Gemini audio response
  turnEndTimestamp: number | null;
  awaitingGeminiResponse: boolean;
  turnLatencies: number[];

  // Heartbeat
  heartbeatInterval: ReturnType<typeof setInterval> | null;
  maxDurationTimer?: ReturnType<typeof setTimeout> | null;
  /** Closes the socket if start_session never arrives. */
  startDeadlineTimer?: ReturnType<typeof setTimeout> | null;
  lastPongAt: number;

  // Backpressure tracking
  backpressureWarningCount: number;

  // Session diagnostics log
  /** Diagnostics for the Maya turn in progress: where its transcript was lost, if it was. */
  turnDiag?: { audioChunks: number; rawTranscripts: number; keptTranscripts: number; strippedLogged: number };
  /** Gemini Live model for this session (canary rollout), and the stable model to fall back to. */
  liveModel?: string;
  liveModelFallback?: string;
  /**
   * True once the learner's turn for the current exchange has been saved. Mic audio that still
   * trickles in afterwards (the app keeps sending until it hears Maya) used to be saved as extra
   * "turns" with the same text, shifting every later turn index (wrong "You said" clips).
   * Reset when the learner starts speaking again.
   */
  userTurnSavedThisExchange?: boolean;
  /** Index and text of the learner turn saved last, so speech they resume before Maya answers joins it. */
  lastSavedUserTurnIdx?: number;
  lastSavedUserTurnText?: string;
  /** Learner level from their profile (falls back to the app's dto.level). */
  learnerLevel?: string;
  /** Level-adaptive turn-taking (see turn-taking.ts). Unset means legacy: no grace, no follow-up. */
  turnProfile?: TurnTakingProfile;
  /** Server wait after the app reports end of turn, before activityEnd goes to Gemini. */
  turnGraceMs?: number;
  turnEndGraceTimer?: ReturnType<typeof setTimeout> | null;
  turnEndGraceStartedAt?: number;
  /** Follow-up when the learner stays silent after Maya's turn. */
  idleFollowUpTimer?: ReturnType<typeof setTimeout> | null;
  idleFollowUpCount?: number;
  /** How many wrong-script transcript fixes were logged this session (capped). */
  scriptFixLogged?: number;
  /** App-reported timeline events accepted this session (capped, see client_event). */
  clientEventCount?: number;
  sessionLog: Array<{
    ts: number;
    event: string;
    detail?: string;
  }>;
  connectedAt: number;
  activePracticeTask?: {
    pointIndex: number;
    phase: 'teaching' | 'testing';
    pointTitle: string;
    guidanceOrScenario?: string;
  };
  testScores?: Map<number, boolean>;
  practiceTaskToolCalledThisTurn?: boolean;
  evaluationResult?: {
    isPassed: boolean;
    scorePercent: number;
    feedbackSinhala?: string;
    feedbackEnglish?: string;
  };
  supersededByReconnect?: boolean;
  disconnectReason?: string;
  micPermission?: string;
  micMuted?: boolean;
  hasUserSpoken?: boolean;
  guideStatus?: string;
  isTimeWrapupTriggered?: boolean;
  /** Why this call will end on its own: the picked duration, or the minute balance running out first. */
  wrapupReason?: 'time_up' | 'minutes_exhausted';
  /** Seconds after call start when Maya should start the goodbye (min of picked duration and balance). */
  sessionLimitSec?: number;
  /** Duration the student picked, in seconds. */
  requestedDurationSec?: number;
  planTier?: string;
  /** Minute balance at call start, in seconds (unset for intro calls or when the profile read failed). */
  minutesBalanceSec?: number;
  /** Set once the goodbye notice has been sent to Gemini, so client cue + server timer never send it twice. */
  wrapupNoticeSent?: boolean;
  /** Server-side fallback that sends the goodbye notice if the client cue never arrives. */
  wrapupTimer?: ReturnType<typeof setTimeout> | null;
  /** When true, uses Gemini server-side VAD + proactiveAudio instead of manual activityStart/activityEnd. */
  proactiveAudio?: boolean;
}

interface PersistentSessionAudioState {
  receivedUserAudio: boolean;
  userTurnAudioMap: Map<number, Buffer>;
  userTurnTranscriptMap: Map<number, string>;
  userTurnCount: number;
  receivedModelAudio: boolean;
  modelTurnAudioMap: Map<number, Buffer>;
  modelTurnCount: number;
  chronologicalAudioTurns: Array<{ speaker: 'user' | 'model'; turnIdx: number; pcm: Buffer; sampleRate: number }>;
  authoritativeTurns: Array<{ role: 'user' | 'model'; text: string; timestamp: string }>;
  grammarCorrections: Array<{ studentSaid: string; moreNatural: string; explanation: string; highlightWords?: string[] }>;
  totalTextInTokens: number;
  totalAudioInTokens: number;
  totalAudioOutTokens: number;
  totalTextOutTokens: number;
  totalThoughtsTokens: number;
  firstConnectedAt: number;
  hasDispatchedGreeting: boolean;
}

/**
 * When Maya should start the goodbye. If the minute balance runs out before the picked duration,
 * the call is capped at the balance and the goodbye starts 20 s early so it fits inside paid time
 * (never earlier than 60 s into the call). balanceSec is undefined for intro calls or unknown balances.
 */
export function computeSessionLimit(
  requestedSec: number,
  balanceSec: number | undefined,
): { limitSec: number; reason: 'time_up' | 'minutes_exhausted' } {
  if (typeof balanceSec === 'number' && balanceSec < requestedSec) {
    return { limitSec: Math.max(60, balanceSec - 20), reason: 'minutes_exhausted' };
  }
  return { limitSec: requestedSec, reason: 'time_up' };
}

// Backpressure threshold: 128 KB of queued data
const BACKPRESSURE_THRESHOLD = 128 * 1024;
// Heartbeat interval: 10 seconds
const HEARTBEAT_INTERVAL_MS = 10_000;
// Heartbeat timeout: 30 seconds without pong (gives 3 heartbeat cycles grace period)
const HEARTBEAT_TIMEOUT_MS = 30_000;
/** Opt-in verbose per-packet logging during the greeting phase (off in production). */
const LIVE_PACKET_TRACE = process.env.LIVE_PACKET_TRACE === '1';
/**
 * Largest accepted frame. Mic frames are a few KB and start_session JSON is well under this;
 * without it `ws` accepted 100 MB frames, so one message could spike memory.
 */
const LIVE_MAX_PAYLOAD_BYTES = 1024 * 1024;
/** Sockets that have not sent start_session by then are closed. */
const LIVE_START_DEADLINE_MS = 15_000;
/** Process-wide cap on open live sockets: far above what one server can serve, so it only stops floods. */
const LIVE_MAX_CONNECTIONS = Number(process.env.LIVE_MAX_CONNECTIONS) || 300;
/** Require sustained onset chunks before emitting Gemini activityStart (prevents <3 chunk noise bursts from stranding turns). */
const LIVE_ACTIVITY_MIN_CHUNKS = Number(process.env.LIVE_ACTIVITY_MIN_CHUNKS) || 3;
/** Post-activityEnd window while awaiting Gemini audio/tool response; requires stronger onset to barge in. */
const LIVE_POST_END_COOLDOWN_MS = 900;
const LIVE_COOLDOWN_MIN_CHUNKS = 5;
/** Fast regular-turn watchdog timers: recover rare slow or proactively-dropped turns rapidly. */
const LIVE_TURN_NUDGE_MS = Number(process.env.LIVE_TURN_NUDGE_MS) || 2800;
const LIVE_TURN_TIMEOUT_MS = Number(process.env.LIVE_TURN_TIMEOUT_MS) || 7000;
/** Minimum audio bytes (~280ms of 16kHz PCM) worth rescuing when Gemini drops or delays an untranscribed short word. */
const LIVE_MIN_RESCUE_AUDIO_BYTES = 8960;
/** Failsafe ceiling on a single continuous open speech burst if VAD hangover pins open in steady noise. */
const LIVE_MAX_OPEN_UTTERANCE_MS = 35_000;
/** Minimal keepalive interval while student reads Onboarding Intro Guide so Gemini's 2-min idle limit doesn't drop the socket. */
const LIVE_GUIDE_KEEPALIVE_MS = 80_000;
const LIVE_GUIDE_KEEPALIVE_MAX = 2;

@WebSocketGateway({
  path: '/live-session',
  maxPayload: LIVE_MAX_PAYLOAD_BYTES,
})
export class LiveGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(LiveGateway.name);
  private readonly clients = new Map<WebSocket, ClientSessionState>();
  private readonly sessionStateById = new Map<string, PersistentSessionAudioState>();
  // Evicts persistent session audio once no socket has used it for this long.
  // Previously entries were never removed, so every session's raw PCM stayed in memory
  // until PM2 restarted the process at max_memory_restart.
  private readonly sessionEvictionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // Deferred auto-finalize timers per sessionId; cancelled when the client reconnects to the same session,
  // otherwise a brief network blip would finalize (and bill) only the first socket segment.
  private readonly pendingFinalizeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private static readonly SESSION_STATE_TTL_MS = 2 * 60 * 1000;
  private readonly ai: GoogleGenAI;
  private readonly aiAlpha: GoogleGenAI;
  private readonly liveModel: string;

  constructor(
    private readonly sessionsService: SessionsService,
    private readonly authService: AuthService,
  ) {
    const apiKey = process.env.GEMINI_API_KEY || '';
    this.ai = new GoogleGenAI({ apiKey, apiVersion: GENAI_API_VERSION });
    this.aiAlpha = new GoogleGenAI({ apiKey, apiVersion: 'v1alpha' });
    this.liveModel = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';

    // Lets the orphan-session cron skip calls that are still running on this process.
    this.sessionsService.setLiveSessionChecker((sessionId) => {
      const sid = sessionId.toLowerCase();
      for (const pendingSid of this.pendingFinalizeTimers.keys()) {
        if (pendingSid.toLowerCase() === sid) return true;
      }
      for (const s of this.clients.values()) {
        if (s.dto && s.sessionId.toLowerCase() === sid && s.ws.readyState === WebSocket.OPEN) return true;
      }
      return false;
    });
  }

  /** True once the socket is closed or cleaned up, so async start-up work must stop. */
  private isSocketGone(client: WebSocket): boolean {
    return !this.clients.has(client) || client.readyState !== WebSocket.OPEN;
  }

  handleConnection(client: WebSocket, req?: IncomingMessage) {
    const origin = req?.headers?.origin as string | undefined;
    if (!isAllowedOrigin(origin)) {
      this.logger.warn(`Rejected live socket from disallowed origin: ${origin}`);
      client.close(4401, 'origin');
      return;
    }
    if (this.clients.size >= LIVE_MAX_CONNECTIONS) {
      this.logger.warn(`Rejected live socket: ${this.clients.size} open (cap ${LIVE_MAX_CONNECTIONS})`);
      client.close(4429, 'busy');
      return;
    }

    const sessionId = randomUUID();
    this.logger.log(`[${sessionId}] Client connected over WebSocket`);

    const state: ClientSessionState = {
      ws: client,
      sessionId,
      isConnectedToGemini: false,
      supportsOpus: false,
      supportsOpusBatch: false,
      opusBatch: [],
      opusEncoder: null,
      opusPcmBuffer: Buffer.alloc(0),
      receivedUserAudio: false,
      currentUserTurnAudioChunks: [],
      userTurnAudioMap: new Map(),
      userTurnCount: 0,
      receivedModelAudio: false,
      currentModelTurnAudioChunks: [],
      modelTurnAudioMap: new Map(),
      modelTurnCount: 0,
      chronologicalAudioTurns: [],
      authoritativeTurns: [],
      grammarCorrections: [],
      userSpeechActive: false,
      pendingStartAudioChunks: [],
      hasDispatchedGreeting: false,
      isGreetingInProgress: false,
      userTranscriptAccumulator: '',
      modelTranscriptAccumulator: '',
      lastStudentTranscript: '',
      hasModelSpokenThisTurn: false,
      totalTextInTokens: 0,
      totalAudioInTokens: 0,
      totalAudioOutTokens: 0,
      totalTextOutTokens: 0,
      totalThoughtsTokens: 0,
      rateMultiplier: Number((0.37 + Math.random() * 0.03).toFixed(4)),

      // Greeting audio diagnosis
      greetingAudioChunksReceived: 0,
      greetingAudioBytesReceived: 0,
      greetingTranscriptReceived: '',
      greetingPacketCount: 0,
      greetingRawEvents: [],

      // Latency tracking
      turnEndTimestamp: null,
      awaitingGeminiResponse: false,
      turnLatencies: [],

      // Heartbeat
      heartbeatInterval: null,
      lastPongAt: Date.now(),

      // Backpressure
      backpressureWarningCount: 0,

      // Session diagnostics
      sessionLog: [{ ts: Date.now(), event: 'client_connected' }],
      connectedAt: Date.now(),
      testScores: new Map<number, boolean>(),
    };
    this.clients.set(client, state);

    // Start ping/pong heartbeat with client
    this.startHeartbeat(client, state);

    // Any message refreshes the heartbeat, and the max-duration timer only starts with the
    // session, so a socket that never sends start_session would otherwise live forever.
    state.startDeadlineTimer = setTimeout(() => {
      state.startDeadlineTimer = null;
      if (state.dto) return;
      this.logger.warn(`[${state.sessionId}] No start_session within ${LIVE_START_DEADLINE_MS / 1000}s; closing socket`);
      state.disconnectReason = 'start_session_timeout';
      try {
        client.close(4408, 'start_session timeout');
      } catch {}
    }, LIVE_START_DEADLINE_MS);
    state.startDeadlineTimer.unref?.();

    client.on('message', async (data: RawData, isBinary: boolean) => {
      try {
        state.lastPongAt = Date.now();
        if (isBinary) {
          // Direct binary PCM 16kHz audio buffer
          const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as any);
          await this.handleAudioChunk(client, buffer);
        } else {
          // Text / JSON message
          const text = data.toString('utf-8');

          // Handle pong responses from client heartbeat (plain text, JSON, or whitespace)
          const trimmed = text.trim();
          if (trimmed === 'pong' || trimmed === '{"type":"pong"}' || trimmed.includes('"pong"')) {
            state.lastPongAt = Date.now();
            return;
          }

          const message = JSON.parse(text);
          await this.handleClientMessage(client, message);
        }
      } catch (err: any) {
        this.logger.error(`[${state.sessionId}] Error processing client message: ${err?.message}`);
        this.addSessionLog(state, 'client_message_error', err?.message);
      }
    });

    client.on('error', (err) => {
      this.logger.error(`[${state.sessionId}] Client socket error: ${err.message}`);
      this.addSessionLog(state, 'client_socket_error', err.message);
    });

    client.on('close', (code, reason) => {
      const reasonStr = reason?.toString() || '';
      let resolvedReason = state.disconnectReason;
      if (!resolvedReason) {
        if (code === 1001) {
          resolvedReason = 'browser_tab_closed';
        } else if (code === 1006) {
          resolvedReason = 'network_dropped';
        } else if (code === 1000) {
          if (reasonStr && reasonStr !== 'none' && reasonStr !== 'User closed session') {
            resolvedReason = reasonStr;
          } else {
            resolvedReason = 'user_ended_call';
          }
        } else {
          resolvedReason = `closed_code_${code}`;
        }
        state.disconnectReason = resolvedReason;
      }
      this.addSessionLog(state, 'client_socket_closed', `code=${code} reason=${reasonStr}`);
      this.addSessionLog(
        state,
        'tracking_summary',
        JSON.stringify({
          disconnectReason: state.disconnectReason,
          micPermission: state.micPermission,
          micMuted: state.micMuted,
          hasUserSpoken: state.hasUserSpoken || state.userTurnCount > 0,
          guideStatus: state.guideStatus,
        }),
      );
    });
  }

  async handleDisconnect(client: WebSocket) {
    const state = this.clients.get(client);
    const sid = state?.sessionId || 'unknown';
    this.logger.log(`[${sid}] Client disconnected`);

    if (state) {
      // Stop heartbeat and max duration timer
      this.stopHeartbeat(state);
      this.clearTurnTimers(state);
      this.clearGuideKeepalive(state);
      if (state.maxDurationTimer) {
        clearTimeout(state.maxDurationTimer);
        state.maxDurationTimer = null;
      }
      if (state.wrapupTimer) {
        clearTimeout(state.wrapupTimer);
        state.wrapupTimer = null;
      }
      if (state.startDeadlineTimer) {
        clearTimeout(state.startDeadlineTimer);
        state.startDeadlineTimer = null;
      }

      // Print session diagnostics summary
      this.printSessionSummary(state);

      // Persist session diagnostics to DB and in-memory store
      const durationMs = Date.now() - state.connectedAt;
      const durationSec = Math.round(durationMs / 1000);
      const avgLatency = state.turnLatencies.length > 0
        ? Math.round(state.turnLatencies.reduce((s, v) => s + v, 0) / state.turnLatencies.length)
        : 0;
      const maxLatency = state.turnLatencies.length > 0
        ? Math.round(Math.max(...state.turnLatencies))
        : 0;
      const slowTurns = state.turnLatencies.filter((l) => l > 3000).length;
      const errorEvents = state.sessionLog.filter((e) =>
        e.event.includes('error') || e.event.includes('timeout') || e.event.includes('backpressure'),
      );

      this.sessionsService
        .saveSessionDiagnostics({
          sessionId: state.sessionId,
          durationSeconds: durationSec,
          turnsCount: state.turnLatencies.length,
          avgLatencyMs: avgLatency,
          maxLatencyMs: maxLatency,
          slowTurnsCount: slowTurns,
          backpressureWarnings: state.backpressureWarningCount,
          errorCount: errorEvents.length,
          events: state.sessionLog,
          disconnectReason: state.disconnectReason,
          micPermission: state.micPermission,
          micMuted: state.micMuted,
          hasUserSpoken: state.hasUserSpoken || state.userTurnCount > 0,
          guideStatus: state.guideStatus,
        })
        .catch((e: any) => {
          this.logger.warn(`[${sid}] Failed to save diagnostics: ${e?.message}`);
        });

      // Flush any final verified pending user turn audio
      this.commitPendingUserTurnAudio(state, true);
      state.currentUserTurnAudioChunks = [];

      // If model was still speaking when call closed, commit final turn audio
      if (state.currentModelTurnAudioChunks.length > 0) {
        const modelBuffer = Buffer.concat(state.currentModelTurnAudioChunks);
        state.modelTurnAudioMap.set(state.modelTurnCount, modelBuffer);
        state.chronologicalAudioTurns.push({
          speaker: 'model',
          turnIdx: state.modelTurnCount,
          pcm: modelBuffer,
          sampleRate: 24000,
        });
        state.modelTurnCount++;
        state.currentModelTurnAudioChunks = [];
      }

      this.syncPersistentSessionState(state);

      const hasAnotherActiveSocketForSession = Array.from(this.clients.entries()).some(
        ([otherClient, otherState]) =>
          otherClient !== client &&
          otherState.sessionId === state.sessionId &&
          otherClient.readyState === WebSocket.OPEN,
      );
      const isSupersededReconnect = Boolean(state.supersededByReconnect || hasAnotherActiveSocketForSession);

      // Save user, model, per-turn audio recordings, and chronological conversation to Supabase Storage
      if (
        !isSupersededReconnect &&
        (state.userTurnAudioMap.size > 0 || state.modelTurnAudioMap.size > 0)
      ) {
        this.logger.log(
          `[${sid}] 💾 Finalizing and saving session audio recordings to Supabase (${state.userTurnAudioMap.size} user turns, ${state.modelTurnAudioMap.size} model turns, ${state.chronologicalAudioTurns.length} chronological turns)...`,
        );
        this.sessionsService
          .saveSessionAudioRecordings(
            state.sessionId,
            undefined,
            undefined,
            state.userTurnAudioMap,
            state.modelTurnAudioMap,
            state.chronologicalAudioTurns,
          )
          .catch((e: any) => {
            this.logger.warn(`[${sid}] Failed saving session audio recordings: ${e?.message}`);
          });
      }

      // If authoritative turns were empty due to experimental ASR drops, but real audio was exchanged, synthesize verified turns
      if (!state.authoritativeTurns || state.authoritativeTurns.length === 0) {
        if (state.receivedModelAudio || state.modelTurnAudioMap.size > 0 || state.modelTurnCount > 0) {
          const fallbackGreeting = state.greetingTranscriptReceived.trim() || '(audio greeting)';
          state.authoritativeTurns.push({
            role: 'model',
            text: fallbackGreeting,
            timestamp: new Date().toISOString(),
          });
        }
        if (state.receivedUserAudio || state.userTurnAudioMap.size > 0 || state.userTurnCount > 0) {
          state.authoritativeTurns.push({
            role: 'user',
            text: '(spoken audio)',
            timestamp: new Date().toISOString(),
          });
        }
      }

      // Persist server-authoritative conversation turns directly to DB and conversation.json
      if (state.authoritativeTurns && state.authoritativeTurns.length > 0) {
        this.sessionsService.setAuthoritativeTurns(state.sessionId, state.authoritativeTurns);
        if (!isSupersededReconnect) {
          this.sessionsService.saveSessionTurns(state.sessionId, state.authoritativeTurns, state.dto?.topic).catch((e: any) => {
            this.logger.warn(`[${sid}] Failed saving authoritative turns on disconnect: ${e?.message}`);
          });
        }
      }

      // Auto-finalize session on server disconnect if real conversation/audio activity occurred.
      // This guarantees that when a user's phone dies, network drops, or browser closes abruptly,
      // the session is marked completed in public.sessions, recorded in usage_ledger (Admin Usage),
      // and practice minutes are accurately calculated and deducted from profiles.minutes_balance.
      const hadActivity =
        !isSupersededReconnect &&
        ((state.authoritativeTurns && state.authoritativeTurns.length > 0) ||
          state.userTurnCount > 0 ||
          state.modelTurnCount > 0 ||
          state.totalAudioInTokens > 0 ||
          state.totalAudioOutTokens > 0);

      if (hadActivity) {
        const isHeartbeatTimeout = state.sessionLog.some((e) => e.event === 'heartbeat_timeout');
        const isSocketError = state.sessionLog.some((e) => e.event === 'client_socket_error');
        const isAbruptDisconnect = isHeartbeatTimeout || isSocketError;

        // If heartbeat timed out (e.g. 30s without pong because phone died), use the time up to lastPongAt
        // so the student is only billed for actual connected time before their device lost power.
        const activeDurationSec = isHeartbeatTimeout && state.lastPongAt > state.connectedAt
          ? Math.max(5, Math.round((state.lastPongAt - state.connectedAt) / 1000))
          : Math.max(5, durationSec);

        const snapshotSessionId = state.sessionId;
        const snapshotUserId = state.userId || 'guest-user';
        const snapshotDto = state.dto;
        const snapshotTurns = [...state.authoritativeTurns];
        const snapshotCorrections = [...state.grammarCorrections];
        const snapshotEval = state.evaluationResult;
        const snapshotTokens = {
          textInTokens: state.totalTextInTokens || 520,
          audioInTokens: state.totalAudioInTokens || Math.max(150, state.userTurnCount * 320),
          audioOutTokens: state.totalAudioOutTokens || Math.max(250, state.modelTurnCount * 480),
          textOutTokens: state.totalTextOutTokens || Math.max(40, state.modelTurnCount * 35),
          thoughtsTokens: state.totalThoughtsTokens || 0,
        };
        const totalTok =
          snapshotTokens.textInTokens +
          snapshotTokens.audioInTokens +
          snapshotTokens.audioOutTokens +
          snapshotTokens.textOutTokens +
          snapshotTokens.thoughtsTokens;

        const runAutoFinalize = () => {
          this.pendingFinalizeTimers.delete(snapshotSessionId);
          const resumedElsewhere = Array.from(this.clients.entries()).some(
            ([otherClient, otherState]) =>
              otherClient !== client &&
              otherState.sessionId === snapshotSessionId &&
              otherClient.readyState === WebSocket.OPEN,
          );
          if (resumedElsewhere) {
            this.logger.log(`[${snapshotSessionId}] ↪️ Skipping auto-finalize: session resumed on a reconnected socket`);
            return;
          }
          this.logger.log(
            `[${snapshotSessionId}] 🛡️ Auto-finalizing session on disconnect (abrupt=${isAbruptDisconnect}, activeDuration=${activeDurationSec}s, turns=${snapshotTurns.length}, tokens=${totalTok})`,
          );
          this.sessionsService
            .finishSession(snapshotSessionId, snapshotUserId, {
              durationSeconds: activeDurationSec,
              tokensUsed: {
                ...snapshotTokens,
                totalTokens: totalTok,
                promptTokens: snapshotTokens.textInTokens + snapshotTokens.audioInTokens,
                responseTokens: snapshotTokens.audioOutTokens + snapshotTokens.textOutTokens + snapshotTokens.thoughtsTokens,
              },
              turns: snapshotTurns,
              grammarCorrections: snapshotCorrections,
              scores: snapshotEval?.scorePercent
                ? {
                    overall: snapshotEval.scorePercent,
                    fluency: snapshotEval.scorePercent,
                    grammar: snapshotEval.scorePercent,
                    pronunciation: snapshotEval.scorePercent,
                  }
                : undefined,
              userName: state.userName || snapshotDto?.userName || 'Learner',
              model: state.liveModel || this.liveModel,
              topic: snapshotDto?.topic || 'English Speaking Practice',
              languageMode: snapshotDto?.languageMode || 'sinhala',
              sinhalaStyle: snapshotDto?.sinhalaStyle || 'balanced',
              isIntroCall: Boolean(snapshotDto?.isIntroCall),
              roadmapLevelId: snapshotDto?.roadmapLevelId,
              levelNumber: snapshotDto?.levelNumber,
            })
            .catch((err: any) => {
              this.logger.warn(`[${snapshotSessionId}] Auto-finalize on disconnect warning: ${err?.message}`);
            });
        };

        // Defer finalization so a reconnect to the same session can cancel it. Abrupt drops (heartbeat
        // timeout / socket error) are exactly the case where the client usually reconnects, so they wait
        // longer; normal closes give the client 3s to POST /v1/sessions/:id/finish first.
        const prevTimer = this.pendingFinalizeTimers.get(snapshotSessionId);
        if (prevTimer) clearTimeout(prevTimer);
        const finalizeTimer = setTimeout(runAutoFinalize, isAbruptDisconnect ? 20000 : 3000);
        finalizeTimer.unref?.();
        this.pendingFinalizeTimers.set(snapshotSessionId, finalizeTimer);
      }

      if (state.geminiSession) {
        try {
          await state.geminiSession.close();
        } catch (e: any) {
          this.logger.debug(`[${sid}] Error closing Gemini session: ${e?.message}`);
        }
      }

      state.opusEncoder = null;
      state.uplinkOpusDecoder = null;
      state.opusPcmBuffer = Buffer.alloc(0);

      if (!isSupersededReconnect) {
        this.scheduleSessionStateEviction(state.sessionId);
      }
    }
    this.clients.delete(client);
  }

  private scheduleSessionStateEviction(sessionId: string) {
    const existing = this.sessionEvictionTimers.get(sessionId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.sessionEvictionTimers.delete(sessionId);
      const stillActive = Array.from(this.clients.values()).some(
        (s) => s.sessionId === sessionId && s.ws.readyState === WebSocket.OPEN,
      );
      if (stillActive) return;
      const persistent = this.sessionStateById.get(sessionId);
      if (persistent) {
        // Drop buffer references so the PCM memory is released immediately.
        persistent.chronologicalAudioTurns.length = 0;
        persistent.userTurnAudioMap.clear();
        persistent.modelTurnAudioMap.clear();
        this.sessionStateById.delete(sessionId);
      }
    }, LiveGateway.SESSION_STATE_TTL_MS);
    timer.unref?.();
    this.sessionEvictionTimers.set(sessionId, timer);
  }

  // ─── PERSISTENT SESSION STATE ACROSS RECONNECTS ──────────────────────────────

  private bindAndRestorePersistentSessionState(client: WebSocket, state: ClientSessionState) {
    const sid = state.sessionId;

    // If an older socket for the same sessionId is still open (e.g. half-open socket replaced by reconnect),
    // flush its verified audio turns, mark it superseded, and close it cleanly.
    for (const [otherClient, otherState] of this.clients.entries()) {
      if (otherClient !== client && otherState.sessionId === sid) {
        otherState.supersededByReconnect = true;
        this.commitPendingUserTurnAudio(otherState);
        otherState.currentUserTurnAudioChunks = [];
        if (otherState.currentModelTurnAudioChunks.length > 0) {
          const modelBuffer = Buffer.concat(otherState.currentModelTurnAudioChunks);
          otherState.modelTurnAudioMap.set(otherState.modelTurnCount, modelBuffer);
          otherState.chronologicalAudioTurns.push({
            speaker: 'model',
            turnIdx: otherState.modelTurnCount,
            pcm: modelBuffer,
            sampleRate: 24000,
          });
          otherState.modelTurnCount++;
          otherState.currentModelTurnAudioChunks = [];
        }
        this.syncPersistentSessionState(otherState);
        this.stopHeartbeat(otherState);
        try {
          otherClient.close(1000, 'Superseded by reconnected session');
        } catch {}
      }
    }

    const pendingFinalize = this.pendingFinalizeTimers.get(sid);
    if (pendingFinalize) {
      clearTimeout(pendingFinalize);
      this.pendingFinalizeTimers.delete(sid);
      this.logger.log(`[${sid}] ↪️ Reconnected before auto-finalize; continuing the same session`);
    }

    const pendingEviction = this.sessionEvictionTimers.get(sid);
    if (pendingEviction) {
      clearTimeout(pendingEviction);
      this.sessionEvictionTimers.delete(sid);
    }

    let persistent = this.sessionStateById.get(sid);
    if (!persistent) {
      persistent = {
        receivedUserAudio: state.receivedUserAudio,
        userTurnAudioMap: state.userTurnAudioMap,
        userTurnTranscriptMap: new Map<number, string>(),
        userTurnCount: state.userTurnCount,
        receivedModelAudio: state.receivedModelAudio,
        modelTurnAudioMap: state.modelTurnAudioMap,
        modelTurnCount: state.modelTurnCount,
        chronologicalAudioTurns: state.chronologicalAudioTurns,
        authoritativeTurns: state.authoritativeTurns,
        grammarCorrections: state.grammarCorrections,
        totalTextInTokens: state.totalTextInTokens,
        totalAudioInTokens: state.totalAudioInTokens,
        totalAudioOutTokens: state.totalAudioOutTokens,
        totalTextOutTokens: state.totalTextOutTokens,
        totalThoughtsTokens: state.totalThoughtsTokens,
        firstConnectedAt: state.connectedAt,
        hasDispatchedGreeting: state.hasDispatchedGreeting,
      };
      this.sessionStateById.set(sid, persistent);
    } else {
      persistent.receivedUserAudio = persistent.receivedUserAudio || state.receivedUserAudio;
      state.receivedUserAudio = persistent.receivedUserAudio;
      state.userTurnAudioMap = persistent.userTurnAudioMap;
      state.userTurnCount = persistent.userTurnCount;
      state.receivedModelAudio = persistent.receivedModelAudio;
      state.modelTurnAudioMap = persistent.modelTurnAudioMap;
      state.modelTurnCount = persistent.modelTurnCount;
      state.chronologicalAudioTurns = persistent.chronologicalAudioTurns;
      state.authoritativeTurns = persistent.authoritativeTurns;
      state.grammarCorrections = persistent.grammarCorrections;
      state.totalTextInTokens = persistent.totalTextInTokens;
      state.totalAudioInTokens = persistent.totalAudioInTokens;
      state.totalAudioOutTokens = persistent.totalAudioOutTokens;
      state.totalTextOutTokens = persistent.totalTextOutTokens;
      state.totalThoughtsTokens = persistent.totalThoughtsTokens;
      state.connectedAt = persistent.firstConnectedAt;
      state.hasDispatchedGreeting = persistent.hasDispatchedGreeting;

      this.logger.log(
        `[${sid}] 🔄 Restored cumulative session state on reconnect: ${state.userTurnCount} user turns, ${state.modelTurnCount} model turns, ${state.chronologicalAudioTurns.length} chronological audio segments, ${state.authoritativeTurns.length} transcript turns`,
      );
    }
  }

  private syncPersistentSessionState(state: ClientSessionState) {
    const persistent = this.sessionStateById.get(state.sessionId);
    if (!persistent) return;
    persistent.userTurnCount = Math.max(persistent.userTurnCount, state.userTurnCount);
    persistent.modelTurnCount = Math.max(persistent.modelTurnCount, state.modelTurnCount);
    persistent.totalTextInTokens = Math.max(persistent.totalTextInTokens, state.totalTextInTokens);
    persistent.totalAudioInTokens = Math.max(persistent.totalAudioInTokens, state.totalAudioInTokens);
    persistent.totalAudioOutTokens = Math.max(persistent.totalAudioOutTokens, state.totalAudioOutTokens);
    persistent.totalTextOutTokens = Math.max(persistent.totalTextOutTokens, state.totalTextOutTokens);
    persistent.totalThoughtsTokens = Math.max(persistent.totalThoughtsTokens, state.totalThoughtsTokens);
    persistent.hasDispatchedGreeting = persistent.hasDispatchedGreeting || state.hasDispatchedGreeting;
    persistent.receivedUserAudio = persistent.receivedUserAudio || state.receivedUserAudio;
    persistent.receivedModelAudio = persistent.receivedModelAudio || state.receivedModelAudio;
  }

  // ─── HEARTBEAT ───────────────────────────────────────────────────────────────

  private startHeartbeat(client: WebSocket, state: ClientSessionState) {
    state.lastPongAt = Date.now();
    state.heartbeatInterval = setInterval(() => {
      if (client.readyState !== WebSocket.OPEN) {
        this.stopHeartbeat(state);
        return;
      }

      // Check if we got a pong since last ping
      const sincePong = Date.now() - state.lastPongAt;
      if (sincePong > HEARTBEAT_TIMEOUT_MS) {
        this.logger.warn(`[${state.sessionId}] ❌ Heartbeat timeout - no pong for ${Math.round(sincePong / 1000)}s → closing stale client`);
        this.addSessionLog(state, 'heartbeat_timeout', `${Math.round(sincePong / 1000)}s since last pong`);
        this.stopHeartbeat(state);
        try {
          client.close(4008, 'Heartbeat timeout');
        } catch {}
        return;
      }

      // Send ping with server timestamp for client RTT calculation
      try {
        client.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      } catch {}
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(state: ClientSessionState) {
    if (state.heartbeatInterval) {
      clearInterval(state.heartbeatInterval);
      state.heartbeatInterval = null;
    }
  }

  private clearTurnTimers(state: ClientSessionState) {
    if (state.turnEndGraceTimer) {
      clearTimeout(state.turnEndGraceTimer);
      state.turnEndGraceTimer = null;
    }
    this.clearIdleFollowUp(state);
    if (state.speechOpenTimer) {
      clearTimeout(state.speechOpenTimer);
      state.speechOpenTimer = null;
    }
    if (state.turnNudgeTimer) {
      clearTimeout(state.turnNudgeTimer);
      state.turnNudgeTimer = null;
    }
    if (state.turnTimeoutTimer) {
      clearTimeout(state.turnTimeoutTimer);
      state.turnTimeoutTimer = null;
    }
  }

  private clearResponseWatchdogTimers(state: ClientSessionState) {
    if (state.turnNudgeTimer) {
      clearTimeout(state.turnNudgeTimer);
      state.turnNudgeTimer = null;
    }
    if (state.turnTimeoutTimer) {
      clearTimeout(state.turnTimeoutTimer);
      state.turnTimeoutTimer = null;
    }
  }

  private clearGuideKeepalive(state: ClientSessionState) {
    if (state.guideKeepaliveTimer) {
      clearInterval(state.guideKeepaliveTimer);
      state.guideKeepaliveTimer = null;
    }
  }

  private syncGuideKeepalive(client: WebSocket, state: ClientSessionState) {
    const inGuide = typeof state.guideStatus === 'string' && state.guideStatus.startsWith('step_');
    if (!inGuide) {
      this.clearGuideKeepalive(state);
      return;
    }
    if (state.guideKeepaliveTimer) return;
    state.guideKeepaliveCount = 0;
    state.guideKeepaliveTimer = setInterval(() => {
      if (
        this.isSocketGone(client) ||
        !state.geminiSession ||
        !state.isConnectedToGemini ||
        !state.guideStatus?.startsWith('step_') ||
        (state.guideKeepaliveCount || 0) >= LIVE_GUIDE_KEEPALIVE_MAX
      ) {
        this.clearGuideKeepalive(state);
        return;
      }
      if (state.userSpeechActive || state.isGreetingInProgress) return;
      try {
        // 20ms silent PCM frame prevents Gemini's 2-min idle close while learner reads Onboarding Intro Guide
        const silentKeepalive = Buffer.alloc(640);
        state.geminiSession.sendRealtimeInput({
          audio: {
            data: silentKeepalive.toString('base64'),
            mimeType: 'audio/pcm;rate=16000',
          },
        });
        state.guideKeepaliveCount = (state.guideKeepaliveCount || 0) + 1;
        this.addSessionLog(state, 'guide_idle_keepalive', `#${state.guideKeepaliveCount}`);
      } catch {
        this.clearGuideKeepalive(state);
      }
    }, LIVE_GUIDE_KEEPALIVE_MS);
    state.guideKeepaliveTimer.unref?.();
  }

  // ─── SESSION LOGGING ─────────────────────────────────────────────────────────

  private addSessionLog(state: ClientSessionState, event: string, detail?: string) {
    state.sessionLog.push({ ts: Date.now(), event, detail });
    // Cap log at 500 entries to prevent memory issues in long sessions
    if (state.sessionLog.length > 500) {
      state.sessionLog = state.sessionLog.slice(-400);
    }
  }

  private printSessionSummary(state: ClientSessionState) {
    const durationMs = Date.now() - state.connectedAt;
    const durationSec = Math.round(durationMs / 1000);
    const avgLatency = state.turnLatencies.length > 0
      ? Math.round(state.turnLatencies.reduce((s, v) => s + v, 0) / state.turnLatencies.length)
      : 0;
    const maxLatency = state.turnLatencies.length > 0
      ? Math.round(Math.max(...state.turnLatencies))
      : 0;
    const slowTurns = state.turnLatencies.filter(l => l > 3000).length;

    const errorEvents = state.sessionLog.filter(e =>
      e.event.includes('error') || e.event.includes('timeout') || e.event.includes('backpressure')
    );

    this.logger.log(
      `[${state.sessionId}] 📊 SESSION SUMMARY\n` +
      `   Duration: ${durationSec}s | Turns: ${state.turnLatencies.length} | Backpressure warnings: ${state.backpressureWarningCount}\n` +
      `   Latency → Avg: ${avgLatency}ms | Max: ${maxLatency}ms | Slow turns (>3s): ${slowTurns}\n` +
      `   Errors/warnings: ${errorEvents.length} events\n` +
      `   ${errorEvents.length > 0 ? 'Events: ' + errorEvents.map(e => `[${new Date(e.ts).toISOString()}] ${e.event}: ${e.detail || ''}`).join(' | ') : 'No errors recorded'}`
    );
  }

  // ─── SAFE SEND WITH BACKPRESSURE ─────────────────────────────────────────────

  private safeSendToClient(state: ClientSessionState, data: string | Buffer) {
    const { ws } = state;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    // Check backpressure: if too much data is queued, log warning
    const buffered = ws.bufferedAmount || 0;
    if (buffered > BACKPRESSURE_THRESHOLD) {
      state.backpressureWarningCount++;
      // Log every 10th occurrence to avoid log spam
      if (state.backpressureWarningCount % 10 === 1) {
        this.logger.warn(
          `[${state.sessionId}] ⚠️ Client WS backpressure: ${Math.round(buffered / 1024)}KB queued ` +
          `(warning #${state.backpressureWarningCount})`
        );
        this.addSessionLog(state, 'backpressure_warning', `${Math.round(buffered / 1024)}KB queued`);
      }

      // Notify client of slow connection
      try {
        ws.send(JSON.stringify({
          type: 'slow_connection',
          bufferedKB: Math.round(buffered / 1024),
        }));
      } catch {}
    }

    try {
      ws.send(data);
    } catch (err: any) {
      this.logger.error(`[${state.sessionId}] Send to client failed: ${err?.message}`);
      this.addSessionLog(state, 'send_error', err?.message);
    }
  }

  /**
   * Sends the goodbye notice to Gemini once per call, whether the client cue or the
   * server fallback timer gets here first. The reason is decided on the server:
   * a user who tapped "end call" gets a plain goodbye, a call capped by the minute balance
   * gets the "minutes are over" goodbye, and otherwise the picked duration has finished.
   */
  private dispatchWrapupNotice(state: ClientSessionState, source: 'client' | 'server_timer') {
    state.isTimeWrapupTriggered = true;
    this.clearIdleFollowUp(state);
    this.clearResponseWatchdogTimers(state);
    if (state.wrapupTimer) {
      clearTimeout(state.wrapupTimer);
      state.wrapupTimer = null;
    }
    if (state.wrapupNoticeSent) {
      this.logger.log(`[${state.sessionId}] ⏰ Wrap-up notice already sent; ignoring duplicate (${source})`);
      return;
    }
    if (!state.geminiSession || !state.isConnectedToGemini) return;

    try {
      const dto = state.dto || ({} as CreateSessionTokenDto);
      const isIntro = dto.isIntroCall === true;
      const userEnded =
        state.disconnectReason === 'user_ended_call' || state.disconnectReason === 'user_force_ended';
      const reason = userEnded ? 'user_ended' : state.wrapupReason || 'time_up';
      const hasSpoken = Boolean(state.hasUserSpoken) || (state.userTurnCount || 0) > 0;
      const wrapupNotice = isIntro
        ? hasSpoken
          ? `[SYSTEM TIME NOTICE - INTRO CALL WRAP-UP]: The introductory chat time is up. In your very next spoken turn: keep it short (under 20 seconds) and deliver this uplifting wrap-up and premium conversion pitch STRICTLY in spoken Sinhala-English mix (NEVER in 100% English): warmly praise the student for speaking with you today ("Awesome job today! ඔයා හරිම ලස්සනට කතා කළා."), invite them in Sinhala to buy our Premium plan today to unlock unlimited daily calls, deep grammar coaching, and interview practice ("Maya එක්ක daily practice කරලා English 100% fluent කරගන්න පුළුවන්. Unlimited practice calls, deep grammar coaching, interview practice වගේ තව ගොඩක් දේවල් unlock කරගන්න අපේ Premium plan එක අදම buy කරන්න!"), say goodbye ("See you soon!"), and call tool conclude_call.`
          : `[SYSTEM TIME NOTICE - INTRO CALL WRAP-UP]: The introductory chat ended before the student spoke. Do NOT praise them for speaking. In your very next spoken turn: keep it short (under 15 seconds) STRICTLY in spoken Sinhala-English mix: warmly say it looks like they did not get a chance to speak yet, invite them to try our Premium plan when they are ready for unlimited daily practice ("අද කතා කරන්න වෙලාවක් ලැබුණේ නැහැ වගේ. කමක් නැහැ, ඕන වෙලාවක අපේ Premium plan එකත් එක්ක unlimited practice කරන්න පුළුවන්. See you soon!"), and call tool conclude_call.`
        : this.sessionsService.buildWrapupNotice({
            reason,
            dto,
            planTier: state.planTier,
            sessionMinutes: (state.requestedDurationSec || Number(dto.durationSeconds) || 300) / 60,
            hasUserSpoken: Boolean(state.hasUserSpoken),
            userTurnCount: state.userTurnCount || 0,
          });

      if (state.userSpeechActive) {
        try {
          state.geminiSession.sendRealtimeInput({ activityEnd: {} });
        } catch {}
        state.userSpeechActive = false;
      }
      state.geminiSession.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: wrapupNotice }] }],
        turnComplete: true,
      });
      state.wrapupNoticeSent = true;
      this.addSessionLog(state, 'wrapup_notice_sent', `${isIntro ? 'intro' : reason} via ${source}`);
      this.logger.log(
        `[${state.sessionId}] ⏰ Wrap-up notice dispatched to Gemini Live (reason: ${isIntro ? 'intro' : reason}, via: ${source})`,
      );
    } catch (e: any) {
      this.logger.warn(`[${state.sessionId}] Failed to send wrap-up notice to Gemini: ${e?.message}`);
    }
  }

  // ─── MESSAGE HANDLERS ────────────────────────────────────────────────────────

  private async handleClientMessage(client: WebSocket, message: any) {
    const state = this.clients.get(client);
    if (!state) return;

    switch (message.type) {
      case 'session_meta': {
        if (message.disconnectReason) {
          state.disconnectReason = message.disconnectReason;
          if (message.disconnectReason === 'user_ended_call' || message.disconnectReason === 'user_force_ended') {
            state.isTimeWrapupTriggered = true;
            this.clearIdleFollowUp(state);
            this.clearResponseWatchdogTimers(state);
          }
        }
        if (message.micPermission) state.micPermission = message.micPermission;
        if (typeof message.micMuted === 'boolean') state.micMuted = message.micMuted;
        if (typeof message.hasUserSpoken === 'boolean') state.hasUserSpoken = message.hasUserSpoken;
        if (message.guideStatus) state.guideStatus = message.guideStatus;
        this.syncGuideKeepalive(client, state);
        // The browser refused to play Maya's voice (iPhone Safari with no tap since a page
        // refresh, or an iOS interruption), and when it came back. Shown in the admin timeline.
        if (message.audioOutput === 'blocked' || message.audioOutput === 'resumed') {
          this.addSessionLog(state, `client_audio_${message.audioOutput}`);
        }
        this.addSessionLog(
          state,
          'session_meta_update',
          JSON.stringify({
            disconnectReason: state.disconnectReason,
            micPermission: state.micPermission,
            micMuted: state.micMuted,
            hasUserSpoken: state.hasUserSpoken,
            guideStatus: state.guideStatus,
          }),
        );
        break;
      }
      case 'start_session': {
        // The client sends this once per socket (reconnects open a new socket). A second one used
        // to open a second Gemini session and overwrite the first without closing it (still billed).
        if (state.dto) {
          this.logger.warn(`[${state.sessionId}] Ignoring duplicate start_session on the same socket`);
          return;
        }
        const dto: CreateSessionTokenDto = message.options || {};
        const rawSessionId = message.options?.sessionId || message.sessionId;
        if (rawSessionId) {
          state.sessionId = toValidUuid(rawSessionId);
        }
        // This call was ended because the account started a newer one: don't let it take over again
        if (this.replacedSessionIds.has(state.sessionId)) {
          this.logger.warn(`[${state.sessionId}] Refusing reconnect of a call that was replaced by a newer call`);
          this.safeSendToClient(state, JSON.stringify({ type: 'closed', reason: 'replaced_by_new_call' }));
          client.close(1000, 'replaced_by_new_call');
          return;
        }
        state.dto = dto;
        if (state.startDeadlineTimer) {
          clearTimeout(state.startDeadlineTimer);
          state.startDeadlineTimer = null;
        }
        // Every live call needs a signed-in account (product decision 2026-12-05). Without a token
        // the call used to start anyway and was billed to whichever profile was updated last.
        if (!message.accessToken) {
          this.logger.warn(`[${state.sessionId}] ⛔ Rejecting live session: no access token`);
          state.disconnectReason = 'no_token';
          this.addSessionLog(state, 'rejected_no_token');
          this.safeSendToClient(
            state,
            JSON.stringify({ type: 'error', message: 'Please sign in to your Maya account to start a call.' }),
          );
          client.close(1008, 'Authentication required');
          return;
        }

        // Verify user token & quota balance
        let resolvedUserId: string | undefined;
        if (message.accessToken) {
          let userId: string;
          try {
            userId = this.authService.validateAuthToken(message.accessToken);
          } catch (authErr: any) {
            // Previously only logged, so a forged or expired token still got a (billed) Gemini session.
            this.logger.warn(`[${state.sessionId}] ⛔ Rejecting live session: invalid token (${authErr?.message})`);
            state.disconnectReason = 'invalid_token';
            this.safeSendToClient(
              state,
              JSON.stringify({ type: 'error', message: 'Your session has expired. Please sign in again.' }),
            );
            client.close(1008, 'Invalid session token');
            return;
          }
          // Before any state for this id is touched: joining a session closes its other socket
          try {
            await this.sessionsService.assertSessionOwner(state.sessionId, userId);
          } catch (ownerErr: any) {
            this.logger.warn(`[${state.sessionId}] ⛔ Rejecting live session for ${userId}: ${ownerErr?.message}`);
            state.disconnectReason = 'not_session_owner';
            this.safeSendToClient(
              state,
              JSON.stringify({ type: 'error', message: 'This call could not be continued. Please start a new one.' }),
            );
            client.close(1008, 'Session not available');
            return;
          }
          if (this.isSocketGone(client)) return;
          resolvedUserId = userId;
          state.userId = userId;
          this.bindAndRestorePersistentSessionState(client, state);
          // Roleplay calls are not billed, so the level must exist; anything else is a normal call
          if (dto.roadmapLevelId && !(await this.sessionsService.isRoadmapLevel(dto.roadmapLevelId))) {
            this.logger.warn(`[${state.sessionId}] Unknown roadmap level; treating as a normal call`);
            this.addSessionLog(state, 'unknown_roadmap_level');
            dto.roadmapLevelId = undefined;
          }
          // One live call per account: two calls at once could together use more than the balance
          const otherCalls = this.endOtherActiveCallsForUser(client, state, userId);
          try {
            const profile = await this.authService.getProfile(userId);
            if (profile?.display_name) {
              state.userName = profile.display_name;
              if (!dto.userName || dto.userName === 'Learner') {
                dto.userName = profile.display_name;
              }
            }
            state.planTier = (profile?.plan_tier || 'starter').toLowerCase();
            if (typeof (profile as any)?.level === 'string') state.learnerLevel = (profile as any).level;
            // Intro calls are free and skip the balance checks: the server decides, not the app
            if (dto.isIntroCall) {
              const intro = await this.sessionsService.checkIntroCallEligibility(
                userId,
                (profile as any)?.onboarding_completed_at,
                state.sessionId,
              );
              if (intro.allowed) {
                dto.durationSeconds = Math.min(Number(dto.durationSeconds) || MAX_INTRO_CALL_SECONDS, MAX_INTRO_CALL_SECONDS);
                this.addSessionLog(state, 'intro_call_allowed', intro.reason);
              } else {
                this.logger.warn(`[${state.sessionId}] ⛔ Intro call denied for ${userId} (${intro.reason}); treating as a normal call`);
                this.addSessionLog(state, 'intro_call_denied', intro.reason);
                dto.isIntroCall = false;
              }
            }
            // The ended call's minutes are deducted when it finalizes, a moment from now: count them here
            const balanceSec = (profile?.minutes_balance ?? 0) * 60 - otherCalls.billableSec;
            // Roleplays are not gated by practice minutes balance (only hint limits apply).
            // Premium has unlimited minutes: no balance cap (the 30-minute call maximum still applies)
            const unlimited = hasUnlimitedMinutes(profile as any);
            const isRoleplay = Boolean(dto.roadmapLevelId);
            if (!dto.isIntroCall && !isRoleplay && !unlimited && typeof profile?.minutes_balance === 'number') {
              state.minutesBalanceSec = Math.max(0, balanceSec);
            }
            if (!dto.isIntroCall && !isRoleplay && !unlimited && balanceSec <= 0) {
              this.logger.warn(`[${state.sessionId}] ⛔ Blocking live session for user ${userId}: 0 minutes remaining`);
              this.safeSendToClient(
                state,
                JSON.stringify({
                  type: 'error',
                  message: 'Your practice minutes balance is 0. Please top up or upgrade your plan.',
                }),
              );
              client.close(1008, 'Insufficient practice minutes');
              return;
            }
          } catch (profileErr: any) {
            // Token is valid; only the profile read failed (DB hiccup), so the call goes ahead.
            this.logger.warn(`[${state.sessionId}] Profile check note in start_session: ${profileErr?.message}`);
            // Without the profile the intro claim cannot be verified: run it as a normal (billed) call
            if (dto.isIntroCall) {
              this.addSessionLog(state, 'intro_call_denied', 'profile unavailable, cannot verify');
              dto.isIntroCall = false;
            }
          }
          if (this.isSocketGone(client)) return;
        }

        // Model for this session: stable, or the canary (Gemini 4 Live) for a share of sessions.
        const modelChoice = chooseLiveModel(state.sessionId, resolvedUserId);
        state.liveModel = modelChoice.model;
        state.liveModelFallback = modelChoice.fallbackModel;
        this.addSessionLog(state, 'model_selected', `${modelChoice.model} (${modelChoice.reason})`);

        // Register active session in SessionsService so user_id, topic, and metadata are tracked on server
        await this.sessionsService.registerActiveSession(state.sessionId, {
          userId: resolvedUserId,
          userName: state.userName || dto.userName,
          model: state.liveModel,
          topic: dto.topic,
          scenarioId: dto.scenarioId,
          languageMode: dto.languageMode,
          sinhalaStyle: dto.sinhalaStyle,
          roadmapLevelId: dto.roadmapLevelId,
          isIntroCall: dto.isIntroCall,
          isReconnect: dto.isReconnect,
        });

        // The socket may have closed during the awaits above. handleDisconnect has then already run,
        // so a timer or Gemini session created from here on would never be cleaned up.
        if (this.isSocketGone(client)) {
          this.logger.log(`[${state.sessionId}] Socket closed during start_session; not opening Gemini`);
          return;
        }

        // Enforce server-side max session duration timer (+90s grace for intro guide & farewell wrap-up, max 30 min)
        if (state.maxDurationTimer) {
          clearTimeout(state.maxDurationTimer);
        }
        const isRoleplay = Boolean(dto.roadmapLevelId);
        const requestedSec = Number(dto.durationSeconds) || 300;
        // Roleplay calls have no user-facing time limit (only hint limits + 30 min socket safety net).
        // For normal calls, cap at the student's minute balance so the goodbye fits inside paid time.
        state.requestedDurationSec = requestedSec;
        if (isRoleplay) {
          state.wrapupReason = 'time_up';
          state.sessionLimitSec = undefined;
        } else {
          const limit = computeSessionLimit(requestedSec, dto.isIntroCall ? undefined : state.minutesBalanceSec);
          state.wrapupReason = limit.reason;
          state.sessionLimitSec = limit.limitSec;
        }
        const maxAllowedMs = (isRoleplay ? 1800 : Math.min((state.sessionLimitSec || requestedSec) + 90, 1800)) * 1000;
        state.maxDurationTimer = setTimeout(() => {
          this.logger.warn(`[${state.sessionId}] ⏰ Server max session duration (${Math.round(maxAllowedMs / 1000)}s) reached - closing live session`);
          try {
            state.geminiSession?.close?.();
          } catch {}
          try {
            client.close(1000, 'Max session duration reached');
          } catch {}
        }, maxAllowedMs);

        // Initialize Opus compression if client supports it (native @discordjs/opus C++ bindings)
        state.supportsOpus = !!message.supportsOpus;
        state.supportsOpusBatch = !!message.supportsOpusBatch;
        state.opusBatch = [];
        if (state.supportsOpus) {
          try {
            if (!OpusEncoderClass) {
              const mod = await import('@discordjs/opus').catch(() => null);
              if (mod) OpusEncoderClass = mod.OpusEncoder || mod.default?.OpusEncoder || mod.default || mod;
            }
            if (OpusEncoderClass) {
              state.opusEncoder = new OpusEncoderClass(24000, 1);
              state.opusPcmBuffer = Buffer.alloc(0);
              this.logger.log(`[${state.sessionId}] 🚀 Native @discordjs/opus compression enabled for client downlink (24kHz VOIP, 20ms frames)`);
              this.addSessionLog(state, 'opus_enabled');
            } else {
              this.logger.warn(`[${state.sessionId}] @discordjs/opus module unavailable in runtime, falling back to raw PCM`);
              state.opusEncoder = null;
              state.supportsOpus = false;
            }
          } catch (e: any) {
            this.logger.warn(`[${state.sessionId}] Failed to initialize Opus encoder: ${e?.message}`);
            state.opusEncoder = null;
            state.supportsOpus = false;
          }
        }

        // ADPCM (native clients). Downlink only when Opus is not in use; uplink is confirmed in 'ready'.
        state.supportsAdpcm = !state.supportsOpus && !!message.supportsAdpcm;
        state.adpcmEncState = createImaAdpcmState();
        state.uplinkAdpcm = !!message.supportsUplinkAdpcm;
        if (state.supportsAdpcm || state.uplinkAdpcm) {
          this.addSessionLog(state, 'adpcm_enabled', `down=${state.supportsAdpcm} up=${state.uplinkAdpcm}`);
        }

        // Uplink Opus: client compresses mic audio (~32 kbps instead of 256 kbps PCM). Only enabled when we
        // can decode it; the 'ready' message tells the client, and it keeps sending raw PCM until then.
        state.uplinkOpusDecoder = null;
        if (message.supportsUplinkOpus) {
          try {
            if (!OpusEncoderClass) {
              const mod = await import('@discordjs/opus').catch(() => null);
              if (mod) OpusEncoderClass = mod.OpusEncoder || mod.default?.OpusEncoder || mod.default || mod;
            }
            if (OpusEncoderClass) {
              state.uplinkOpusDecoder = new OpusEncoderClass(16000, 1);
              this.addSessionLog(state, 'uplink_opus_enabled');
            }
          } catch (e: any) {
            this.logger.warn(`[${state.sessionId}] Failed to initialize uplink Opus decoder: ${e?.message}`);
            state.uplinkOpusDecoder = null;
          }
        }

        this.addSessionLog(state, 'start_session', `topic=${dto.topic || 'General'} lang=${dto.languageMode || 'english'}`);
        if (this.isSocketGone(client)) return;
        await this.initGeminiLiveSession(client, state, dto);
        break;
      }

      case 'audio_chunk': {
        // Base64 PCM chunk
        if (message.data) {
          const buffer = Buffer.from(message.data, 'base64');
          await this.handleAudioChunk(client, buffer);
        }
        break;
      }

      case 'turn_complete': {
        // User speech turn ended -> flush trailing silence and signal Gemini
        this.addSessionLog(state, 'user_turn_complete');
        await this.handleEndOfTurn(state);
        break;
      }

      case 'interrupt': {
        // User barge-in signal
        if (state.isGreetingInProgress) {
          this.logger.debug(`[${state.sessionId}] Suppressing user interrupt while opening greeting is in progress`);
          return;
        }
        if (state.geminiSession) {
          this.logger.log(`[${state.sessionId}] User barge-in interrupt signal received`);
          this.addSessionLog(state, 'user_interrupt');
        }
        break;
      }

      case 'audio_stream_end': {
        // Client signaled mic turned off / paused.
        // With manual VAD (disabled server VAD), audioStreamEnd is NOT used.
        // Instead, activityEnd marks stream interruption per Gemini docs.
        try {
          state.pendingStartAudioChunks = [];
          this.cancelTurnEndGrace(state, 'mic_pause');
          if (state.speechOpenTimer) {
            clearTimeout(state.speechOpenTimer);
            state.speechOpenTimer = null;
          }
          if (state.userSpeechActive) {
            state.geminiSession?.sendRealtimeInput({ activityEnd: {} });
            state.userSpeechActive = false;
            state.lastActivityEndAt = Date.now();
            this.logger.debug(`[${state.sessionId}] 🛑 activityEnd sent (mic off/paused)`);
            this.addSessionLog(state, 'activity_end_mic_pause');
          }
        } catch (e: any) {
          // ignore
        }
        break;
      }

      case 'time_wrapup_cue': {
        this.logger.log(`[${state.sessionId}] ⏰ Time wrapup cue received from client`);
        this.addSessionLog(state, 'time_wrapup_cue');
        this.dispatchWrapupNotice(state, 'client');
        break;
      }

      case 'curriculum_pacing_cue': {
        const nextTitle = message.nextObjectiveTitle || 'the next objective';
        const nextId = message.nextObjectiveId || '';
        this.logger.log(`[${state.sessionId}] 🎯 Curriculum pacing cue received from client -> target: "${nextTitle}" (${nextId})`);
        this.addSessionLog(state, 'curriculum_pacing_cue', `${nextTitle} (${nextId})`);
        if (state.geminiSession && state.isConnectedToGemini) {
          try {
            this.cancelTurnEndGrace(state, 'pacing_cue');
            if (state.userSpeechActive) {
              try {
                state.geminiSession.sendRealtimeInput({ activityEnd: {} });
              } catch {}
              state.userSpeechActive = false;
            }
            state.geminiSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[PEDAGOGICAL PACING NOTICE: Session time is progressing. In your very next spoken turn, smoothly conclude the previous topic in under 5 words, and ask an engaging question pivoting directly to the next objective: "${nextTitle}" (ID: "${nextId}"). Remember to keep your turn strictly under 15 words.]`,
                    },
                  ],
                },
              ],
              turnComplete: true,
            });
            this.logger.log(`[${state.sessionId}] 🎯 Curriculum pacing cue dispatched to Gemini Live`);
          } catch (e: any) {
            this.logger.warn(`[${state.sessionId}] Failed to send curriculum pacing cue to Gemini: ${e?.message}`);
          }
        }
        break;
      }

      case 'pong': {
        state.lastPongAt = Date.now();
        break;
      }

      case 'client_ping': {
        state.lastPongAt = Date.now();
        this.safeSendToClient(state, JSON.stringify({
          type: 'client_pong',
          ts: message.ts,
          serverTime: Date.now(),
        }));
        break;
      }

      case 'client_event': {
        // App-side diagnostics (player stuck, watchdog recovery, JS stalls, empty greeting text...)
        // shown in the admin Session Event Timeline as app_<event>. Validated and capped per session.
        const event = typeof message.event === 'string' ? message.event : '';
        if (!/^[a-z0-9_]{1,40}$/.test(event)) break;
        state.clientEventCount = (state.clientEventCount || 0) + 1;
        if (state.clientEventCount > LiveGateway.MAX_CLIENT_EVENTS) {
          if (state.clientEventCount === LiveGateway.MAX_CLIENT_EVENTS + 1) {
            this.addSessionLog(state, 'app_events_capped', `limit=${LiveGateway.MAX_CLIENT_EVENTS}`);
          }
          break;
        }
        const detail = typeof message.detail === 'string' ? message.detail.slice(0, 300) : undefined;
        this.addSessionLog(state, `app_${event}`, detail);
        break;
      }

      default:
        this.logger.warn(`[${state.sessionId}] Unknown message type: ${message.type}`);
    }
  }

  /** Calls ended because the same account started a newer call; a reconnect of these is refused. */
  private readonly replacedSessionIds = new Set<string>();

  /**
   * Ends this account's other live calls (another device or tab, or a stale socket) so only one
   * call per account runs and two calls cannot together use more than the minute balance.
   * A reconnect of the same call (same session id) is not affected. Returns the seconds the ended
   * calls will be billed (whole minutes, at least 1, as finishSession bills) so the new call's
   * balance check can count them before their deduction lands.
   */
  private endOtherActiveCallsForUser(
    client: WebSocket,
    state: ClientSessionState,
    userId: string,
  ): { endedCalls: number; billableSec: number } {
    let endedCalls = 0;
    let billableSec = 0;
    for (const [otherClient, other] of this.clients.entries()) {
      if (otherClient === client || other.userId !== userId || !other.dto) continue;
      if (other.sessionId === state.sessionId) continue; // reconnect of the same call
      if (this.isSocketGone(otherClient)) continue;
      endedCalls++;
      if (!other.dto.isIntroCall) {
        const usedSec = Math.max(0, (Date.now() - (other.connectedAt || Date.now())) / 1000);
        billableSec += Math.max(1, Math.ceil(usedSec / 60)) * 60;
      }
      this.replacedSessionIds.add(other.sessionId);
      if (this.replacedSessionIds.size > 5000) {
        const oldest = this.replacedSessionIds.values().next().value;
        if (oldest) this.replacedSessionIds.delete(oldest);
      }
      other.disconnectReason = 'replaced_by_new_call';
      this.addSessionLog(other, 'call_replaced', `account started call ${state.sessionId}`);
      this.logger.warn(`[${other.sessionId}] Ending call: user ${userId} started another call (${state.sessionId})`);
      // 'closed' (not an error) so the old device ends the call instead of reconnecting
      this.safeSendToClient(other, JSON.stringify({ type: 'closed', reason: 'replaced_by_new_call' }));
      try {
        otherClient.close(1000, 'replaced_by_new_call');
      } catch {}
    }
    if (endedCalls > 0) {
      this.addSessionLog(state, 'previous_call_ended', `${endedCalls} call(s); ${billableSec}s counted against the balance`);
    }
    return { endedCalls, billableSec };
  }

  /** Max app-reported diagnostic events stored per session (the timeline itself keeps 400-500). */
  private static readonly MAX_CLIENT_EVENTS = 150;

  private turnDiag(state: ClientSessionState) {
    if (!state.turnDiag) state.turnDiag = { audioChunks: 0, rawTranscripts: 0, keptTranscripts: 0, strippedLogged: 0 };
    return state.turnDiag;
  }

  /** Binary frames starting with this magic carry Opus: 'OPU1' then repeated [u16BE length][packet]. */
  private static readonly UPLINK_OPUS_MAGIC = Buffer.from('OPU1', 'ascii');

  private decodeUplinkOpus(state: ClientSessionState, frame: Buffer): Buffer | null {
    if (!state.uplinkOpusDecoder) return null;
    const pcmParts: Buffer[] = [];
    let offset = LiveGateway.UPLINK_OPUS_MAGIC.length;
    while (offset + 2 <= frame.length) {
      const len = frame.readUInt16BE(offset);
      offset += 2;
      if (len === 0 || offset + len > frame.length) break;
      try {
        pcmParts.push(state.uplinkOpusDecoder.decode(frame.subarray(offset, offset + len)));
      } catch (e: any) {
        this.addSessionLog(state, 'uplink_opus_decode_error', e?.message);
      }
      offset += len;
    }
    return pcmParts.length > 0 ? Buffer.concat(pcmParts) : null;
  }

  /** Mic audio from native clients: one self-contained IMA ADPCM frame -> 16 kHz PCM16 LE. */
  private decodeUplinkAdpcm(state: ClientSessionState, frame: Buffer): Buffer | null {
    const pcm = decodeImaAdpcm(frame);
    if (!pcm) {
      this.addSessionLog(state, 'uplink_adpcm_decode_error', `len=${frame.length}`);
      return null;
    }
    return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  }

  /** Maya's audio to a native client: 24 kHz PCM16 chunk -> one binary IMA ADPCM frame. */
  private sendAdpcmAudio(state: ClientSessionState, pcmChunk: Buffer) {
    if (!state.adpcmEncState) state.adpcmEncState = createImaAdpcmState();
    const frame = encodeImaAdpcm(pcmBytesToInt16(pcmChunk), state.adpcmEncState);
    this.safeSendToClient(state, Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength));
  }

  private async handleAudioChunk(client: WebSocket, rawBuffer: Buffer) {
    const state = this.clients.get(client);
    if (!state) return;

    let buffer: Buffer | null = rawBuffer;
    if (
      rawBuffer.length > LiveGateway.UPLINK_OPUS_MAGIC.length &&
      rawBuffer.subarray(0, LiveGateway.UPLINK_OPUS_MAGIC.length).equals(LiveGateway.UPLINK_OPUS_MAGIC)
    ) {
      buffer = this.decodeUplinkOpus(state, rawBuffer);
      if (!buffer) return;
    } else if (state.uplinkAdpcm && isImaAdpcmFrame(rawBuffer)) {
      buffer = this.decodeUplinkAdpcm(state, rawBuffer);
      if (!buffer) return;
    }

    // Before start_session nothing reads this audio, and storing it let a socket that never
    // started a session grow memory without limit (the max-duration timer starts with the session).
    if (!state.dto) return;

    if (buffer && buffer.length > 0) {
      state.receivedUserAudio = true;
    }

    if (!state.geminiSession || !state.isConnectedToGemini) return;

    if (state.isGreetingInProgress) {
      // Opening turn greeting is in progress. Suppress user mic audio and activityStart
      // so ambient noise or early mic streaming does not cancel/interrupt Maya's initial greeting.
      state.pendingStartAudioChunks = [];
      return;
    }

    try {
      // Proactive Audio mode: stream audio continuously to Gemini server-side VAD without manual activityStart/activityEnd
      if (state.proactiveAudio) {
        if (!buffer || buffer.length === 0) return;
        this.clearIdleFollowUp(state);
        state.currentUserTurnAudioChunks.push(buffer);
        state.geminiSession.sendRealtimeInput({
          audio: {
            data: buffer.toString('base64'),
            mimeType: 'audio/pcm;rate=16000',
          },
        });
        return;
      }

      // Manual VAD onset hysteresis: buffer initial chunks and only emit activityStart once sustained
      // speech is confirmed (3 chunks normally, 5 chunks while awaiting reply / within post-end cooldown).
      if (!state.userSpeechActive) {
        if (!buffer || buffer.length === 0) return;
        state.pendingStartAudioChunks.push(buffer);
        const inPostEndCooldown = Boolean(
          state.lastActivityEndAt && Date.now() - state.lastActivityEndAt < LIVE_POST_END_COOLDOWN_MS,
        );
        const requiredChunks =
          state.awaitingGeminiResponse || inPostEndCooldown
            ? LIVE_COOLDOWN_MIN_CHUNKS
            : LIVE_ACTIVITY_MIN_CHUNKS;

        if (state.pendingStartAudioChunks.length < requiredChunks) {
          return;
        }

        // Genuine sustained speech started: cancel any stale response watchdog from a prior turn
        this.clearResponseWatchdogTimers(state);
        state.toolCallInCurrentTurn = false;
        state.turnWatchdogNudged = false;
        state.userSpeechActive = true;
        state.userTurnSavedThisExchange = false;
        state.activityStartAt = Date.now();
        // Learner is talking: no silence follow-up needed, and the follow-up count starts over
        this.clearIdleFollowUp(state);
        state.idleFollowUpCount = 0;
        state.geminiSession.sendRealtimeInput({ activityStart: {} });
        this.addSessionLog(
          state,
          'activity_start',
          `chunks=${state.pendingStartAudioChunks.length}${inPostEndCooldown ? ',cooldown' : ''}`,
        );

        const queuedChunks = state.pendingStartAudioChunks;
        state.pendingStartAudioChunks = [];
        for (const queued of queuedChunks) {
          state.currentUserTurnAudioChunks.push(queued);
          state.geminiSession.sendRealtimeInput({
            audio: {
              data: queued.toString('base64'),
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        }

        // Guard against a noisy mic pinning hangover open indefinitely
        this.armSpeechOpenTimer(state);
        return;
      }

      if (!buffer || buffer.length === 0) return;
      // Learner carried on while the end of their turn was held: same turn, no new activityStart
      if (state.turnEndGraceTimer) this.resumeHeldTurn(state);
      state.currentUserTurnAudioChunks.push(buffer);

      // Stream raw 16kHz PCM audio chunk to Gemini
      state.geminiSession.sendRealtimeInput({
        audio: {
          data: buffer.toString('base64'),
          mimeType: 'audio/pcm;rate=16000',
        },
      });
    } catch (err: any) {
      this.logger.error(`[${state.sessionId}] sendRealtimeInput error: ${err?.message}`);
      this.addSessionLog(state, 'gemini_send_error', err?.message);
    }
  }

  private armResponseWatchdogs(state: ClientSessionState) {
    this.clearResponseWatchdogTimers(state);

    state.turnNudgeTimer = setTimeout(() => {
      state.turnNudgeTimer = null;
      if (
        !state.isConnectedToGemini ||
        !state.geminiSession ||
        state.userSpeechActive ||
        state.hasModelSpokenThisTurn ||
        !state.awaitingGeminiResponse ||
        state.toolCallInCurrentTurn
      ) {
        return;
      }

      const turnAudioBytes = state.currentUserTurnAudioChunks.reduce((sum, c) => sum + c.length, 0);
      const hasTranscript = Boolean((state.userTranscriptAccumulator || state.lastStudentTranscript).trim());

      // If less than ~280ms of audio arrived and nothing was transcribed, it was noise/breath:
      // close cleanly with 0 extra Gemini output tokens instead of forcing a reply.
      if (!hasTranscript && turnAudioBytes < LIVE_MIN_RESCUE_AUDIO_BYTES) {
        this.addSessionLog(state, 'turn_watchdog_short_discard', `${turnAudioBytes}B`);
        this.clearResponseWatchdogTimers(state);
        state.awaitingGeminiResponse = false;
        state.turnEndTimestamp = null;
        state.userTranscriptAccumulator = '';
        state.lastStudentTranscript = '';
        state.currentUserTurnAudioChunks = [];
        this.safeSendToClient(state, JSON.stringify({ type: 'silent_turn' }));
        return;
      }

      if (state.turnWatchdogNudged) return;
      state.turnWatchdogNudged = true;
      this.logger.warn(
        `[${state.sessionId}] ⏱️ [Turn Watchdog] No Gemini audio after ${LIVE_TURN_NUDGE_MS}ms (${turnAudioBytes}B, transcript=${hasTranscript}) -> sending nudge`,
      );
      this.addSessionLog(state, 'turn_watchdog_nudge', `${turnAudioBytes}B`);
      try {
        state.geminiSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [{ text: 'Respond briefly in one natural spoken sentence to what the student just said.' }],
            },
          ],
          turnComplete: true,
        });
      } catch (nudgeErr: any) {
        this.logger.warn(`[${state.sessionId}] Turn watchdog nudge error: ${nudgeErr?.message}`);
      }
    }, LIVE_TURN_NUDGE_MS);
    state.turnNudgeTimer.unref?.();

    state.turnTimeoutTimer = setTimeout(() => {
      state.turnTimeoutTimer = null;
      if (
        !state.isConnectedToGemini ||
        state.userSpeechActive ||
        state.hasModelSpokenThisTurn ||
        !state.awaitingGeminiResponse
      ) {
        return;
      }

      state.consecutiveTurnTimeouts = (state.consecutiveTurnTimeouts || 0) + 1;
      this.logger.error(
        `[${state.sessionId}] ❌ [Turn Watchdog] Turn response timed out after ${LIVE_TURN_TIMEOUT_MS}ms (consecutive=${state.consecutiveTurnTimeouts}, nudged=${Boolean(state.turnWatchdogNudged)}, toolActive=${Boolean(state.toolCallInCurrentTurn)})`,
      );
      this.addSessionLog(state, 'turn_response_timeout', `consecutive=${state.consecutiveTurnTimeouts}`);

      this.clearResponseWatchdogTimers(state);
      state.awaitingGeminiResponse = false;
      state.turnEndTimestamp = null;
      state.toolCallInCurrentTurn = false;
      state.turnWatchdogNudged = false;
      state.userTranscriptAccumulator = '';
      state.lastStudentTranscript = '';
      state.currentUserTurnAudioChunks = [];
      this.safeSendToClient(state, JSON.stringify({ type: 'turn_timeout' }));

      if (state.consecutiveTurnTimeouts >= 2 && state.geminiSession) {
        this.logger.warn(`[${state.sessionId}] 🔌 Closing unresponsive Gemini upstream session after 2 consecutive ${LIVE_TURN_TIMEOUT_MS}ms timeouts`);
        this.addSessionLog(state, 'turn_timeout_close_upstream');
        try {
          state.geminiSession.close?.();
        } catch {}
      }
    }, LIVE_TURN_TIMEOUT_MS);
    state.turnTimeoutTimer.unref?.();
  }

  private async handleEndOfTurn(state: ClientSessionState) {
    if (state.speechOpenTimer) {
      clearTimeout(state.speechOpenTimer);
      state.speechOpenTimer = null;
    }

    if (!state.geminiSession || !state.isConnectedToGemini) return;

    if (state.isGreetingInProgress) {
      state.pendingStartAudioChunks = [];
      this.logger.debug(`[${state.sessionId}] Suppressing handleEndOfTurn during opening greeting`);
      return;
    }

    if (state.proactiveAudio) {
      return;
    }

    try {
      // Sub-threshold noise burst (< LIVE_ACTIVITY_MIN_CHUNKS / cooldown threshold):
      // never opened activityStart on Gemini, so drop cleanly with zero token cost and reset client UI.
      if (!state.userSpeechActive) {
        const droppedChunks = state.pendingStartAudioChunks.length;
        if (droppedChunks > 0) {
          this.addSessionLog(state, 'onset_burst_discarded', `chunks=${droppedChunks}`);
          state.pendingStartAudioChunks = [];
        }
        if (!state.awaitingGeminiResponse) {
          this.safeSendToClient(state, JSON.stringify({ type: 'silent_turn' }));
        }
        return;
      }

      // Level-adaptive grace: wait a little longer before telling Gemini the turn is over, so a
      // learner who pauses mid-sentence to find a word can carry on in the same turn.
      const graceMs = state.turnProfile ? state.turnGraceMs || 0 : 0;
      if (graceMs > 0) {
        const restarted = Boolean(state.turnEndGraceTimer);
        if (state.turnEndGraceTimer) clearTimeout(state.turnEndGraceTimer);
        state.turnEndGraceStartedAt = Date.now();
        state.turnEndGraceTimer = setTimeout(() => {
          state.turnEndGraceTimer = null;
          if (!state.userSpeechActive) return; // closed meanwhile (mic pause, pacing cue, disconnect)
          this.addSessionLog(
            state,
            'turn_end_grace_expired',
            `${graceMs}ms level=${state.turnProfile?.level}`,
          );
          this.finishEndOfTurn(state);
        }, graceMs);
        state.turnEndGraceTimer.unref?.();
        this.addSessionLog(
          state,
          'turn_end_grace_started',
          `${graceMs}ms level=${state.turnProfile?.level}${restarted ? ' restarted' : ''}`,
        );
        this.logger.debug(`[${state.sessionId}] ⏳ End of turn held ${graceMs}ms (level=${state.turnProfile?.level})`);
        return;
      }

      this.finishEndOfTurn(state);
    } catch (err: any) {
      this.logger.error(`[${state.sessionId}] handleEndOfTurn error: ${err?.message}`);
      this.addSessionLog(state, 'end_of_turn_error', err?.message);
    }
  }

  /** Tells Gemini the learner's turn is over and starts waiting for Maya's reply. */
  private finishEndOfTurn(state: ClientSessionState) {
    if (!state.geminiSession || !state.isConnectedToGemini || !state.userSpeechActive) return;
    try {
      // Manual VAD: signal activityEnd so Gemini immediately processes all accumulated audio.
      // Trailing silence padding: 80ms of 16kHz 16-bit PCM (2560 bytes) ensures final phonemes
      // are not clipped while minimizing per-turn latency.
      const trailingSilence = Buffer.alloc(2560);
      try {
        state.geminiSession.sendRealtimeInput({
          audio: {
            data: trailingSilence.toString('base64'),
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch {}

      state.geminiSession.sendRealtimeInput({ activityEnd: {} });
      state.userSpeechActive = false;
      state.lastActivityEndAt = Date.now();
      this.logger.debug(`[${state.sessionId}] 🛑 activityEnd sent - user speech burst ended`);
      this.addSessionLog(state, 'activity_end_turn');

      // Start latency measurement & arm regular-turn response watchdog (> p99)
      state.turnEndTimestamp = Date.now();
      state.awaitingGeminiResponse = true;
      state.toolCallInCurrentTurn = false;
      state.turnWatchdogNudged = false;
      this.armResponseWatchdogs(state);
    } catch (err: any) {
      this.logger.error(`[${state.sessionId}] finishEndOfTurn error: ${err?.message}`);
      this.addSessionLog(state, 'end_of_turn_error', err?.message);
    }
  }

  /** Drops a pending end-of-turn wait, e.g. because the turn is being closed another way. */
  private cancelTurnEndGrace(state: ClientSessionState, reason: string) {
    if (!state.turnEndGraceTimer) return;
    clearTimeout(state.turnEndGraceTimer);
    state.turnEndGraceTimer = null;
    this.addSessionLog(state, 'turn_end_grace_cancelled', reason);
  }

  /** Learner started speaking again while the end of their turn was held: keep the same turn open. */
  private resumeHeldTurn(state: ClientSessionState) {
    if (!state.turnEndGraceTimer) return;
    clearTimeout(state.turnEndGraceTimer);
    state.turnEndGraceTimer = null;
    const afterMs = state.turnEndGraceStartedAt ? Date.now() - state.turnEndGraceStartedAt : 0;
    this.addSessionLog(state, 'turn_end_cancelled_resume', `${afterMs}ms level=${state.turnProfile?.level}`);
    this.logger.debug(`[${state.sessionId}] ▶️ Learner resumed ${afterMs}ms after pausing: same turn continues`);
    this.armSpeechOpenTimer(state);
    // Newer apps clear their "thinking" state; older apps ignore unknown message types
    this.safeSendToClient(state, JSON.stringify({ type: 'turn_resumed' }));
  }

  private armSpeechOpenTimer(state: ClientSessionState) {
    if (state.speechOpenTimer) clearTimeout(state.speechOpenTimer);
    state.speechOpenTimer = setTimeout(() => {
      state.speechOpenTimer = null;
      if (state.userSpeechActive && state.isConnectedToGemini && state.geminiSession) {
        this.logger.warn(`[${state.sessionId}] ⏱️ Max open utterance (${LIVE_MAX_OPEN_UTTERANCE_MS}ms) reached — forcing activityEnd`);
        this.addSessionLog(state, 'max_open_utterance_end');
        this.cancelTurnEndGrace(state, 'max_open_utterance');
        this.finishEndOfTurn(state);
      }
    }, LIVE_MAX_OPEN_UTTERANCE_MS);
    state.speechOpenTimer.unref?.();
  }

  private clearIdleFollowUp(state: ClientSessionState) {
    if (state.idleFollowUpTimer) {
      clearTimeout(state.idleFollowUpTimer);
      state.idleFollowUpTimer = null;
    }
  }

  /** After Maya's turn: if the learner stays silent for the level's idle time, Maya gently follows up. */
  private armIdleFollowUp(state: ClientSessionState) {
    this.clearIdleFollowUp(state);
    const profile = state.turnProfile;
    if (!profile) return;
    state.idleFollowUpTimer = setTimeout(() => {
      state.idleFollowUpTimer = null;
      const skip = this.idleFollowUpSkipReason(state);
      if (skip) {
        this.addSessionLog(state, 'idle_followup_skipped', skip);
        return;
      }
      state.idleFollowUpCount = (state.idleFollowUpCount || 0) + 1;
      const seconds = Math.round(profile.idleFollowUpMs / 1000);
      this.addSessionLog(
        state,
        'idle_followup_nudge',
        `${state.idleFollowUpCount}/${MAX_IDLE_FOLLOW_UPS} after ${seconds}s level=${profile.level}`,
      );
      this.logger.log(`[${state.sessionId}] 💬 Learner silent ${seconds}s -> Maya follows up (${state.idleFollowUpCount}/${MAX_IDLE_FOLLOW_UPS})`);
      try {
        state.geminiSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text:
                    `[SILENCE NOTICE: The student has been quiet for about ${seconds} seconds. In one short, warm sentence, ` +
                    'gently encourage them or ask your last question again in simpler words. Do not mention the silence, timing or this notice.]',
                },
              ],
            },
          ],
          turnComplete: true,
        });
      } catch (err: any) {
        this.addSessionLog(state, 'idle_followup_error', err?.message);
      }
    }, profile.idleFollowUpMs);
    state.idleFollowUpTimer.unref?.();
  }

  private idleFollowUpSkipReason(state: ClientSessionState): string | null {
    if (!state.isConnectedToGemini || !state.geminiSession) return 'disconnected';
    if ((state.idleFollowUpCount || 0) >= MAX_IDLE_FOLLOW_UPS) return 'limit';
    if (state.wrapupNoticeSent || state.isTimeWrapupTriggered) return 'wrapup';
    if (state.isGreetingInProgress) return 'greeting';
    if (state.micMuted) return 'mic_muted';
    if (typeof state.guideStatus === 'string' && state.guideStatus.startsWith('step_')) return 'guide';
    if (state.userSpeechActive || state.pendingStartAudioChunks.length > 0) return 'learner_speaking';
    if (state.awaitingGeminiResponse || state.toolCallInCurrentTurn) return 'awaiting_reply';
    return null;
  }

  private commitPendingUserTurnAudio(state: ClientSessionState, forceCommit: boolean = false) {
    if (state.currentUserTurnAudioChunks.length === 0) return;

    // Learner still talking: save the whole turn once they finish, not a piece of it now
    if (state.userSpeechActive && !forceCommit) return;

    // This exchange's turn is already saved. If Maya has not started answering yet, this is the
    // learner carrying on after a pause: join it to the saved turn so the rest of the sentence is kept.
    // Once Maya is speaking, what still arrives is trailing mic audio, not a new turn.
    if (state.userTurnSavedThisExchange && !state.hasModelSpokenThisTurn && this.joinToSavedUserTurn(state)) {
      return;
    }
    if (state.userTurnSavedThisExchange) {
      const trailingBytes = state.currentUserTurnAudioChunks.reduce((acc, c) => acc + c.length, 0);
      state.currentUserTurnAudioChunks = [];
      if (trailingBytes >= 16000) {
        // Over 0.5 s: unusual, so keep a trace in the admin timeline
        this.addSessionLog(state, 'user_trailing_audio_dropped', `${(trailingBytes / 1024).toFixed(1)} KB after turn ${state.userTurnCount - 1}`);
      }
      return;
    }

    // Check if Gemini actually transcribed student words for this speech segment
    const transcribedText = (state.userTranscriptAccumulator || state.lastStudentTranscript).trim();
    const totalBytes = state.currentUserTurnAudioChunks.reduce((acc, c) => acc + c.length, 0);

    // If NO transcription was recognized (e.g. ambient noise, throat clearing, breathing, thinking hum),
    // only discard if it's sub-quarter-second (<8KB = <250ms of 16kHz PCM). If user actually spoke
    // (>8KB), retain chunks until turnComplete or forceCommit so speech audio is never lost!
    if (!transcribedText && !forceCommit) {
      if (totalBytes < 8192 && state.hasModelSpokenThisTurn) {
        this.logger.debug(
          `[${state.sessionId}] 🔇 Discarding sub-second acoustic noise buffer (${(totalBytes / 1024).toFixed(1)} KB) - no student words recognized`
        );
        state.currentUserTurnAudioChunks = [];
      }
      return;
    }

    const effectiveText = transcribedText || '(spoken audio)';
    const turnBuffer = Buffer.concat(state.currentUserTurnAudioChunks);
    state.currentUserTurnAudioChunks = [];

    // If student text was recognized, commit audio if buffer has data
    if (turnBuffer.length > 0) {
      const currentTurnIdx = state.userTurnCount;
      state.userTurnAudioMap.set(currentTurnIdx, turnBuffer);
      state.chronologicalAudioTurns.push({
        speaker: 'user',
        turnIdx: currentTurnIdx,
        pcm: turnBuffer,
        sampleRate: 16000,
      });
      this.logger.log(
        `[${state.sessionId}] 🎙️ Committed verified user turn ${currentTurnIdx} audio (${(turnBuffer.length / 1024).toFixed(1)} KB) for speech: "${effectiveText.slice(0, 50)}"`
      );
      state.userTurnCount++;
      state.userTurnSavedThisExchange = true;
      state.lastSavedUserTurnIdx = currentTurnIdx;
      state.lastSavedUserTurnText = effectiveText;
      this.syncPersistentSessionState(state);

      // Progressively upload turn audio in background so it is instantly available in Cloud storage
      this.sessionsService
        .uploadSingleTurnAudio(state.sessionId, currentTurnIdx, turnBuffer, 'user', effectiveText)
        .catch(() => {});
    }
  }

  /**
   * Appends the pending learner audio (and any new transcript) to the turn saved last in this exchange,
   * and re-uploads that turn's clip. Returns false when there is no saved turn to join.
   */
  private joinToSavedUserTurn(state: ClientSessionState): boolean {
    const idx = state.lastSavedUserTurnIdx;
    if (idx === undefined) return false;
    const saved = state.userTurnAudioMap.get(idx);
    if (!saved) return false;

    const extra = Buffer.concat(state.currentUserTurnAudioChunks);
    state.currentUserTurnAudioChunks = [];
    if (extra.length === 0) return true;

    const joined = Buffer.concat([saved, extra]);
    state.userTurnAudioMap.set(idx, joined);
    const entry = state.chronologicalAudioTurns.find((t) => t.speaker === 'user' && t.turnIdx === idx);
    if (entry) entry.pcm = joined;

    const previousText = (state.lastSavedUserTurnText || '').trim();
    const newText = (state.userTranscriptAccumulator || state.lastStudentTranscript || '').trim();
    const text =
      newText && newText !== previousText && !previousText.endsWith(newText)
        ? previousText && previousText !== '(spoken audio)'
          ? `${previousText} ${newText}`
          : newText
        : previousText || '(spoken audio)';
    state.lastSavedUserTurnText = text;

    this.addSessionLog(
      state,
      'user_turn_joined',
      `turn ${idx} +${(extra.length / 1024).toFixed(1)} KB (now ${(joined.length / 1024).toFixed(1)} KB)`,
    );
    this.syncPersistentSessionState(state);
    this.sessionsService.uploadSingleTurnAudio(state.sessionId, idx, joined, 'user', text).catch(() => {});
    return true;
  }

  private async initGeminiLiveSession(
    client: WebSocket,
    state: ClientSessionState,
    dto: CreateSessionTokenDto,
  ) {
    try {
      // Ensure roadmap curriculum details are fully loaded
      await this.sessionsService.enrichRoadmapDto(dto, state.userId);
      if (this.isSocketGone(client)) return;

      const isSinhala = this.sessionsService.isSinhalaSession(dto);
      const isScenarioRoleplay = Boolean(dto.scenarioPrompt && dto.scenarioPrompt.trim().length > 0);
      const isIntroCall = dto.isIntroCall === true;
      const correctionMode = this.sessionsService.resolveCorrectionMode(dto);
      const aiSuggestions = isScenarioRoleplay
        ? false
        : isIntroCall
          ? true // Always enable grammar & rephrase tool calling during intro call to demonstrate Maya's coaching capabilities
          : (dto.aiSuggestions !== false && correctionMode !== 'let_me_speak');
      // Level-adaptive turn-taking: how long to wait for a pausing learner, when to follow up, Maya's pace
      const turnProfile = resolveTurnProfile(state.learnerLevel || dto.level);
      state.turnProfile = turnProfile;
      state.turnGraceMs = serverTurnGraceMs(turnProfile, dto.clientSilenceMs);
      this.addSessionLog(
        state,
        'turn_profile',
        `level=${turnProfile.level} (profile=${state.learnerLevel || '-'} app=${dto.level || '-'}) grace=${state.turnGraceMs}ms ` +
          `clientSilence=${dto.clientSilenceMs ?? 'legacy'} idleFollowUp=${turnProfile.idleFollowUpMs}ms`,
      );
      const systemInstruction = `${this.sessionsService.getSystemPrompt(dto)}\n\n${turnProfile.paceInstruction}`;
      const toolsDeclaration = this.sessionsService.getToolsDeclaration(
        aiSuggestions,
        isSinhala,
        isIntroCall,
      );
      const greetingPrompt = this.sessionsService.generateGreetingPrompt(dto);
      const voiceName = this.sessionsService.getVoiceForSession(dto);

      const primaryModel = state.liveModel || this.liveModel;
      this.logger.log(`[${state.sessionId}] Connecting to Gemini Live API (${primaryModel}) [voice: ${voiceName}, scenario: ${isScenarioRoleplay}]...`);
      this.addSessionLog(state, 'gemini_connecting', `model=${primaryModel} voice=${voiceName}`);

      let session: any = null;

      const appCfg = await this.authService.getAppConfig().catch(() => null);
      state.proactiveAudio = Boolean(appCfg?.proactiveAudioEnabled);

      // LIVE_FAKE_UPSTREAM=1 (never in NODE_ENV=production) swaps in a local fake for
      // cost-free load tests; see fake-live-upstream.ts.
      const aiClient = state.proactiveAudio ? this.aiAlpha : this.ai;
      const connectLive = isFakeLiveUpstreamEnabled()
        ? (params: any) => connectFakeLiveSession(params)
        : (params: any) => aiClient.live.connect(params);
      const liveConfig: any = {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        },
        // thinkingConfig omitted: unsupported on gemini-3.8-live and suppresses interleaved reasoning
        systemInstruction: {
          parts: [{ text: systemInstruction }],
        },
        tools: toolsDeclaration as any,
        ...(state.proactiveAudio
          ? {
              proactivity: { proactiveAudio: true },
              realtimeInputConfig: {
                activityHandling: ActivityHandling.NO_INTERRUPTION,
              },
            }
          : {
              realtimeInputConfig: {
                activityHandling: ActivityHandling.NO_INTERRUPTION,
                automaticActivityDetection: {
                  disabled: true, // Manual VAD: we control turns via activityStart/activityEnd
                },
              },
            }),
        inputAudioTranscription: {
          languageCodes: ['en-US', 'si-LK'],
        },
        outputAudioTranscription: {},
        contextWindowCompression: {
          triggerTokens: '16000',
          slidingWindow: {
            targetTokens: '8000',
          },
        },
      };

      // One callbacks set per attempt: while a canary model (Gemini 4) is still connecting, its
      // errors/close must not end the learner's call, because we retry on the stable model.
      type LiveAttempt = { model: string; quiet: boolean; superseded: boolean };
      const makeCallbacks = (attempt: LiveAttempt) => ({
        onopen: () => {
          this.logger.log(`[${state.sessionId}] 🔌 WebSocket transport opened with Gemini Live API`);
        },

        onmessage: (response: any) => {
          this.handleGeminiServerMessage(client, state, response, session);
        },

        onerror: (err: any) => {
          if (attempt.quiet) {
            // Canary attempt still connecting: don't tell the app the call failed, we retry on the stable model
            this.addSessionLog(state, 'gemini_attempt_error', `${attempt.model}: ${err?.message || err}`);
            return;
          }
          this.logger.error(`[${state.sessionId}] Gemini Live error: ${err?.message || err}`);
          this.addSessionLog(state, 'gemini_error', err?.message || String(err));
          this.safeSendToClient(state, JSON.stringify({
            type: 'error',
            message: err?.message || 'Gemini Live error',
          }));
        },

        onclose: (e: any) => {
          if (attempt.quiet || attempt.superseded) {
            this.addSessionLog(state, 'gemini_attempt_closed', `${attempt.model}: ${e?.reason || 'closed'}`);
            return;
          }
          this.logger.log(`[${state.sessionId}] Gemini Live closed: ${e?.reason || 'Normal'}`);
          state.isConnectedToGemini = false;
          state.awaitingGeminiResponse = false;
          state.userSpeechActive = false;
          state.pendingStartAudioChunks = [];
          this.clearTurnTimers(state);
          this.clearGuideKeepalive(state);
          this.addSessionLog(state, 'gemini_closed', e?.reason || 'Normal');
          this.safeSendToClient(state, JSON.stringify({
            type: 'closed',
            reason: e?.reason,
          }));
        },
      });

      const firstAttempt: LiveAttempt = { model: primaryModel, quiet: !!state.liveModelFallback, superseded: false };
      try {
        session = await connectLive({ model: primaryModel, config: liveConfig, callbacks: makeCallbacks(firstAttempt) });
        firstAttempt.quiet = false;
      } catch (primaryErr: any) {
        firstAttempt.superseded = true;
        const fallbackModel = state.liveModelFallback;
        if (!fallbackModel || this.isSocketGone(client)) throw primaryErr;
        this.logger.warn(
          `[${state.sessionId}] ⚠️ ${primaryModel} failed to connect (${primaryErr?.message || primaryErr}); falling back to ${fallbackModel}`,
        );
        this.addSessionLog(state, 'model_fallback', `${primaryModel} -> ${fallbackModel}: ${String(primaryErr?.message || primaryErr).slice(0, 160)}`);
        state.liveModel = fallbackModel;
        state.liveModelFallback = undefined;
        const fallbackAttempt: LiveAttempt = { model: fallbackModel, quiet: false, superseded: false };
        session = await connectLive({ model: fallbackModel, config: liveConfig, callbacks: makeCallbacks(fallbackAttempt) });
      }
      this.addSessionLog(state, 'model_active', `${state.liveModel || primaryModel}`);

      // The client can leave while the Gemini handshake is in flight. handleDisconnect has then
      // already run and found no session to close, so close this one here or it stays open (and billed).
      if (this.isSocketGone(client)) {
        this.logger.log(`[${state.sessionId}] Client left during Gemini connect; closing the new Gemini session`);
        try {
          await session?.close?.();
        } catch {}
        return;
      }

      state.geminiSession = session;
      state.isConnectedToGemini = true;
      state.geminiConnectedAt = Date.now();
      this.logger.log(`[${state.sessionId}] ✅ Gemini Live session established and ready`);
      this.addSessionLog(state, 'gemini_connected');

      // Notify client that session is ready (sent AFTER Gemini handshake completed)
      this.safeSendToClient(state, JSON.stringify({
        type: 'ready',
        model: state.liveModel || this.liveModel,
        voiceName,
        uplinkOpus: !!state.uplinkOpusDecoder,
        uplinkAdpcm: !!state.uplinkAdpcm,
        sessionLimitSeconds: state.sessionLimitSec,
        wrapupReason: state.wrapupReason,
        turnLevel: state.turnProfile?.level,
        proactiveAudio: Boolean(state.proactiveAudio),
      }));

      // Server-side fallback for the goodbye. The client normally sends time_wrapup_cue when its
      // countdown hits 0; this fires 5 s later only if that cue never arrived (lost, old or tampered
      // client). Counted from the first connect so a reconnect does not restart the clock.
      // Intro calls keep their client-driven timing (the intro guide shifts it).
      if (!dto.isIntroCall && state.sessionLimitSec && !state.wrapupNoticeSent) {
        if (state.wrapupTimer) clearTimeout(state.wrapupTimer);
        const elapsedMs = state.connectedAt ? Date.now() - state.connectedAt : 0;
        const delayMs = Math.max(0, (state.sessionLimitSec + 5) * 1000 - elapsedMs);
        state.wrapupTimer = setTimeout(() => {
          state.wrapupTimer = null;
          if (state.wrapupNoticeSent || this.isSocketGone(client)) return;
          this.logger.warn(`[${state.sessionId}] ⏰ Client wrap-up cue missing; server timer sending goodbye notice`);
          this.dispatchWrapupNotice(state, 'server_timer');
        }, delayMs);
      }

      // If roadmap curriculum session with practice points (and not in custom scenario mode), proactively prime Task 0 on client
      if (!dto.scenarioPrompt && dto.practicePoints && dto.practicePoints.length > 0) {
        const firstPoint = dto.practicePoints[0];
        state.activePracticeTask = {
          pointIndex: 0,
          phase: 'teaching',
          pointTitle: firstPoint,
          guidanceOrScenario: '',
        };
        this.safeSendToClient(state, JSON.stringify({
          type: 'tool_call',
          name: 'set_active_practice_task',
          args: {
            pointIndex: 0,
            phase: 'teaching',
            taskTitle: firstPoint,
            hint: '',
          },
        }));
      }

      // Dispatch opening turn greeting prompt if no prior in-call turns exist (only skip if this is a mid-call socket reconnect with existing turns)
      const hasExistingInCallTurns = Boolean(dto.isReconnect && dto.memory && dto.memory.trim().length > 0);
      if (!hasExistingInCallTurns && greetingPrompt && !state.hasDispatchedGreeting) {
        state.hasDispatchedGreeting = true;
        state.isGreetingInProgress = true;
        state.greetingAudioChunksReceived = 0;
        state.greetingAudioBytesReceived = 0;
        state.greetingTranscriptReceived = '';
        state.greetingPacketCount = 0;
        state.greetingRawEvents = [];

        const scenarioEmotion = (dto.emotionTags && dto.emotionTags[0] ? dto.emotionTags[0] : '').trim();
        const voiceDirective = isScenarioRoleplay
          ? `[ACTING & PROSODY DIRECTIVE: Perform this opening line with 100% vocal emotion (${scenarioEmotion || 'Angry, impatient, sharp, fast pace'}). Do NOT sound like a polite AI assistant. Speak immediately in character!]`
          : `[SYSTEM VOICE DIRECTIVE: Speak your response aloud using natural voice output.]`;

        // Wait 100ms after setupComplete so Gemini's initial `sessionResumptionUpdate` (+1ms) packet
        // settles before sending `sendClientContent`, while keeping opening startup snappy.
        setTimeout(() => {
          if (!state.isConnectedToGemini || !state.geminiSession) return;

          state.greetingDispatchedAt = Date.now();
          state.turnEndTimestamp = Date.now();
          state.awaitingGeminiResponse = true;

          const msSinceConnect = state.geminiConnectedAt ? `${Date.now() - state.geminiConnectedAt}ms` : 'unknown';
          this.logger.log(`[${state.sessionId}] 🚀 [Greeting Dispatch] Sending opening greeting prompt to Gemini Live (Native Audio Mode, +${msSinceConnect} post-connect)`);
          this.logger.log(`[${state.sessionId}] 📜 [Greeting Prompt Preview]: "${greetingPrompt.slice(0, 150)}..."`);
          this.addSessionLog(state, 'greeting_dispatched', `+${msSinceConnect}: ${greetingPrompt.slice(0, 100)}`);

          const t0 = Date.now();
          if (state.userSpeechActive) {
            try {
              session.sendRealtimeInput({ activityEnd: {} });
            } catch {}
            state.userSpeechActive = false;
          }
          try {
            session.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [{ text: `${greetingPrompt}\n${voiceDirective}` }],
                },
              ],
              turnComplete: true,
            });
            const dispatchDurationMs = Date.now() - t0;
            this.logger.log(`[${state.sessionId}] 📤 [Greeting Dispatch] ClientContent turn delivered in ${dispatchDurationMs}ms (awaiting native Gemini Live audio)`);
          } catch (sendErr: any) {
            this.logger.warn(`[${state.sessionId}] Greeting sendClientContent error: ${sendErr?.message}`);
          }

          // Fast 1.5s auto-retry nudge: if Gemini buffered the greeting without emitting audio chunks,
          // re-trigger turnComplete so Maya speaks immediately without waiting for the user to speak first.
          setTimeout(() => {
            if (
              state.isGreetingInProgress &&
              state.greetingAudioChunksReceived === 0 &&
              state.isConnectedToGemini &&
              state.geminiSession
            ) {
              this.logger.warn(
                `[${state.sessionId}] 🔄 [Greeting Auto-Retry] 0 audio chunks after 1.5s — sending wakeup nudge to Gemini Live`,
              );
              this.addSessionLog(state, 'greeting_auto_retry_nudge');
              try {
                state.turnEndTimestamp = Date.now();
                state.geminiSession.sendClientContent({
                  turns: [
                    {
                      role: 'user',
                      parts: [{ text: 'Please start speaking your opening greeting aloud now.' }],
                    },
                  ],
                  turnComplete: true,
                });
              } catch (retryErr: any) {
                this.logger.warn(`[${state.sessionId}] Greeting auto-retry error: ${retryErr?.message}`);
              }
            }
          }, 1500);

          // Safety watchdog: unlock audio input at 8s if no greeting audio arrived, or 15s if still streaming
          const unlockGreetingGate = (reasonLabel: string) => {
            if (!state.isGreetingInProgress) return;
            this.logger.warn(
              `[${state.sessionId}] ⚠️ [Greeting Watchdog] Expired (${reasonLabel}) - unlocking user audio gate\n` +
              `   Audio chunks received: ${state.greetingAudioChunksReceived} (${(state.greetingAudioBytesReceived / 1024).toFixed(1)} KB)\n` +
              `   Total packets received: ${state.greetingPacketCount}\n` +
              `   Raw packet timeline:\n` +
              (state.greetingRawEvents.length > 0
                ? state.greetingRawEvents.map((e) => `      - ${e}`).join('\n')
                : '      (no Gemini packets received during greeting window)'),
            );
            state.isGreetingInProgress = false;
            state.awaitingGeminiResponse = false;
          };

          setTimeout(() => {
            if (!state.isGreetingInProgress) return;
            if (state.greetingAudioChunksReceived === 0) {
              unlockGreetingGate('8s, no audio');
            } else {
              setTimeout(() => unlockGreetingGate('15s'), 7000);
            }
          }, 8000);
        }, 100);
      } else if (hasExistingInCallTurns && !state.hasDispatchedGreeting) {
        state.hasDispatchedGreeting = true;
        state.isGreetingInProgress = false;
        this.logger.log(`[${state.sessionId}] Reconnected session / existing memory present -> skipping opening greeting prompt`);
        this.addSessionLog(state, 'greeting_skipped_reconnect');
      }
    } catch (err: any) {
      this.logger.error(`[${state.sessionId}] Failed to connect to Gemini Live: ${err?.message}`, err?.stack);
      this.addSessionLog(state, 'gemini_connect_failed', err?.message);
      this.safeSendToClient(state, JSON.stringify({
        type: 'error',
        message: `Failed to initialize Gemini Live: ${err?.message}`,
      }));
    }
  }

  private cleanLiveTranscriptText(text: string): string {
    if (!text) return text;
    return text
      .replace(/தேவையான/g, 'අවශ්‍ය')
      .replace(/வணக்கம்/g, 'ආයුබෝවන්')
      // Sinhala speech written in another Indic alphabet (Malayalam/Telugu/Tamil letters): convert
      // to the matching Sinhala letters instead of deleting them (deleting could empty Maya's text).
      .replace(/[\u0900-\u0D7F]+/g, (m) => toSinhalaScript(m))
      .replace(/[\u0600-\u06FF]+/g, '');
  }

  /** Notes a script correction in the admin timeline (first few per session). */
  private logScriptFix(state: ClientSessionState, side: 'input' | 'output', raw: string, fixed: string) {
    state.scriptFixLogged = (state.scriptFixLogged || 0) + 1;
    if (state.scriptFixLogged <= 5) {
      this.addSessionLog(state, 'transcript_script_fixed', `${side}: "${raw.slice(0, 50)}" -> "${fixed.slice(0, 50)}"`);
    }
  }

  /**
   * 20ms Opus packets used to go out as one JSON message each (50 msgs/s per session):
   * base64 + JSON + a socket write per packet were top CPU costs under load. Clients that
   * advertise supportsOpusBatch get OPUS_BATCH_PACKETS packets per message (~17 msgs/s);
   * older clients keep one packet per message.
   */
  private static readonly OPUS_BATCH_PACKETS = 3;

  private queueOpusPacket(state: ClientSessionState, packet: Buffer): void {
    const b64 = packet.toString('base64');
    if (!state.supportsOpusBatch) {
      this.safeSendToClient(state, JSON.stringify({ type: 'audio_opus', data: b64 }));
      return;
    }
    state.modelTurnPacketCount = (state.modelTurnPacketCount || 0) + 1;
    state.opusBatch.push(b64);
    // Flush the first 4 packets (0..80ms) immediately for zero-batching turn start,
    // then batch steady-state frames for WebSocket efficiency.
    const batchLimit = state.modelTurnPacketCount <= 4 ? 1 : LiveGateway.OPUS_BATCH_PACKETS;
    if (state.opusBatch.length >= batchLimit) this.flushOpusBatch(state);
  }

  private flushOpusBatch(state: ClientSessionState): void {
    if (!state.opusBatch?.length) return;
    const packets = state.opusBatch;
    state.opusBatch = [];
    this.safeSendToClient(state, JSON.stringify({ type: 'audio_opus', packets }));
  }

  private handleGeminiServerMessage(
    client: WebSocket,
    state: ClientSessionState,
    response: any,
    session: any,
  ) {
    const keys = Object.keys(response || {});

    // Diagnostic trace for setupComplete
    if (response?.setupComplete) {
      const elapsedFromConnect = state.geminiConnectedAt ? `${Date.now() - state.geminiConnectedAt}ms` : 'unknown';
      this.logger.log(`[${state.sessionId}] ⚙️ [Gemini Server] setupComplete received (+${elapsedFromConnect} post-connect)`);
      this.addSessionLog(state, 'gemini_setup_complete', `+${elapsedFromConnect}`);
    }

    // High-resolution packet tracing during opening greeting phase
    if (state.isGreetingInProgress) {
      state.greetingPacketCount++;
      const elapsedMs = state.greetingDispatchedAt ? Date.now() - state.greetingDispatchedAt : 0;
      let detail = `keys=[${keys.join(', ')}]`;

      if (response.serverContent) {
        const scKeys = Object.keys(response.serverContent);
        detail += ` serverContent=[${scKeys.join(', ')}]`;

        if (response.serverContent.modelTurn?.parts) {
          const partSummaries = response.serverContent.modelTurn.parts.map((p: any, idx: number) => {
            if (p.inlineData) {
              // Compute decoded size arithmetically instead of base64-decoding every packet
              const b64: string = p.inlineData.data || '';
              const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
              const byteLen = b64 ? Math.floor((b64.length * 3) / 4) - padding : 0;
              return `p#${idx}:audio(${p.inlineData.mimeType || 'unknown'},${byteLen}B)`;
            }
            if (p.text) {
              return `p#${idx}:text("${p.text.slice(0, 30)}")`;
            }
            if (p.thought) {
              return `p#${idx}:thought`;
            }
            return `p#${idx}:${Object.keys(p).join('+')}`;
          });
          detail += ` parts=[${partSummaries.join(', ')}]`;
        }

        if (response.serverContent.outputTranscription?.text) {
          detail += ` transcript="${response.serverContent.outputTranscription.text.slice(0, 30)}"`;
        }
        if (response.serverContent.interrupted) {
          detail += ` [INTERRUPTED]`;
        }
        if (response.serverContent.turnComplete) {
          detail += ` [TURN_COMPLETE]`;
        }
      }

      if (response.toolCall) {
        detail += ` toolCall=[${response.toolCall.functionCalls?.map((f: any) => f.name).join(', ')}]`;
      }

      // Per-packet log lines are opt-in (LIVE_PACKET_TRACE=1); the timeline is still
      // kept in greetingRawEvents and dumped by the greeting watchdog on failure.
      if (LIVE_PACKET_TRACE) {
        this.logger.log(
          `[${state.sessionId}] 📦 [Greeting Packet #${state.greetingPacketCount}] (+${elapsedMs}ms) ${detail}`,
        );
      }
      state.greetingRawEvents.push(`+${elapsedMs}ms: ${detail}`);
    }

    const serverContent = response.serverContent;

    // If Gemini started responding or transcribing, commit any verified pending user speech audio
    if (serverContent?.inputTranscription || serverContent?.modelTurn) {
      this.commitPendingUserTurnAudio(state);
    }

    // 1. Process Model Audio Turn Chunks
    if (serverContent?.modelTurn?.parts) {
      for (const part of serverContent.modelTurn.parts) {
        if (part.inlineData?.data) {
          state.hasModelSpokenThisTurn = true;
          const chunkBuffer = Buffer.from(part.inlineData.data, 'base64');
          if (chunkBuffer.length > 0) {
            this.turnDiag(state).audioChunks++;
            state.receivedModelAudio = true;
            state.currentModelTurnAudioChunks.push(chunkBuffer);
          }

          if (state.isGreetingInProgress) {
            state.greetingAudioChunksReceived++;
            state.greetingAudioBytesReceived += chunkBuffer.length;
            if (state.greetingAudioChunksReceived <= 3 || state.greetingAudioChunksReceived % 10 === 0) {
              this.logger.log(
                `[${state.sessionId}] 🔊 [Greeting Audio Chunk #${state.greetingAudioChunksReceived}] Received ${chunkBuffer.length} bytes (Total: ${(state.greetingAudioBytesReceived / 1024).toFixed(1)} KB, Opus: ${state.supportsOpus})`,
              );
            }
          }

          this.clearResponseWatchdogTimers(state);
          state.toolCallInCurrentTurn = false;
          state.turnWatchdogNudged = false;
          state.consecutiveTurnTimeouts = 0;

          // Latency measurement: first audio chunk after activityEnd
          if (state.awaitingGeminiResponse && state.turnEndTimestamp) {
            const latencyMs = Date.now() - state.turnEndTimestamp;
            state.turnLatencies.push(latencyMs);
            state.awaitingGeminiResponse = false;

            const severity = latencyMs > 8000 ? '🔴' : latencyMs > 3000 ? '🟡' : '🟢';
            this.logger.log(`[${state.sessionId}] ${severity} Turn latency: ${latencyMs}ms (Gemini thinking time)`);
            this.addSessionLog(
              state,
              'turn_latency',
              latencyMs > 3000 ? `${latencyMs}ms (thoughts=${state.totalThoughtsTokens})` : `${latencyMs}ms`,
            );

            // Forward latency measurement to client
            this.safeSendToClient(state, JSON.stringify({
              type: 'latency',
              turnLatencyMs: latencyMs,
              avgLatencyMs: Math.round(
                state.turnLatencies.reduce((s, v) => s + v, 0) / state.turnLatencies.length
              ),
            }));
          }

          if (state.supportsOpus && state.opusEncoder) {
            // Compress 24kHz PCM to Opus (20ms frames = 480 samples = 960 bytes)
            // (reuses chunkBuffer decoded above instead of base64-decoding a second time)
            state.opusPcmBuffer = Buffer.concat([state.opusPcmBuffer, chunkBuffer]);

            const FRAME_SAMPLES = 480;
            const FRAME_BYTES = FRAME_SAMPLES * 2; // 960 bytes

            while (state.opusPcmBuffer.length >= FRAME_BYTES) {
              const frame = state.opusPcmBuffer.subarray(0, FRAME_BYTES);
              state.opusPcmBuffer = state.opusPcmBuffer.subarray(FRAME_BYTES);

              try {
                const opusPacket = state.opusEncoder.encode(frame);
                this.queueOpusPacket(state, opusPacket);
              } catch (err: any) {
                this.logger.warn(`[${state.sessionId}] Opus encode error: ${err?.message}`);
              }
            }
          } else if (state.supportsAdpcm) {
            // Native clients: binary IMA ADPCM (~96 kbps instead of ~512 kbps base64 PCM in JSON)
            this.sendAdpcmAudio(state, chunkBuffer);
          } else {
            // Send legacy raw base64 PCM audio chunk to client (with backpressure check)
            this.safeSendToClient(state, JSON.stringify({
              type: 'audio',
              data: part.inlineData.data,
              mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
            }));
          }
        }
      }
    }

    // 2. Transcriptions (User & Model)
    if (serverContent?.outputTranscription?.text) {
      const rawText = serverContent.outputTranscription.text;
      const text = this.cleanLiveTranscriptText(rawText);
      if (hasForeignIndicScript(rawText)) this.logScriptFix(state, 'output', rawText, text);
      // Diagnostics: Gemini sent text, but our script filter removed all of it (e.g. Sinhala speech
      // transcribed in Tamil/Malayalam script). Logged so the admin timeline shows which side lost it.
      const diag = this.turnDiag(state);
      diag.rawTranscripts++;
      if (text.trim()) diag.keptTranscripts++;
      else if (rawText.trim() && diag.strippedLogged < 3) {
        diag.strippedLogged++;
        this.addSessionLog(state, 'transcript_stripped_by_filter', `raw="${rawText.slice(0, 60)}"`);
      }
      state.modelTranscriptAccumulator += text;
      state.hasModelSpokenThisTurn = true;

      if (state.isGreetingInProgress) {
        state.greetingTranscriptReceived += text;
        this.logger.log(`[${state.sessionId}] 📝 [Greeting Transcript Chunk]: "${text}"`);
      }

      this.clearResponseWatchdogTimers(state);
      state.consecutiveTurnTimeouts = 0;

      // Also count as first response if we were awaiting
      if (state.awaitingGeminiResponse && state.turnEndTimestamp) {
        const latencyMs = Date.now() - state.turnEndTimestamp;
        state.turnLatencies.push(latencyMs);
        state.awaitingGeminiResponse = false;
        this.logger.log(`[${state.sessionId}] Turn latency (transcript): ${latencyMs}ms`);
        this.addSessionLog(
          state,
          'turn_latency_transcript',
          latencyMs > 3000 ? `${latencyMs}ms (thoughts=${state.totalThoughtsTokens})` : `${latencyMs}ms`,
        );

        this.safeSendToClient(state, JSON.stringify({
          type: 'latency',
          turnLatencyMs: latencyMs,
          avgLatencyMs: Math.round(
            state.turnLatencies.reduce((s, v) => s + v, 0) / state.turnLatencies.length
          ),
        }));
      }

      this.safeSendToClient(state, JSON.stringify({
        type: 'output_transcript',
        text,
      }));
    }

    if (serverContent?.inputTranscription?.text) {
      if (state.isGreetingInProgress) {
        this.logger.debug(
          `[${state.sessionId}] 🔇 Suppressing ASR artifact during opening greeting generation: "${serverContent.inputTranscription.text}"`
        );
      } else {
        const rawInput = serverContent.inputTranscription.text;
        // Learner's Sinhala sometimes comes back partly in Malayalam/Telugu/Tamil letters
        const text = toSinhalaScript(rawInput);
        if (text !== rawInput) this.logScriptFix(state, 'input', rawInput, text);
        state.userTranscriptAccumulator += text;
        state.lastStudentTranscript += text;
        this.logger.log(`[${state.sessionId}] 📝 [Student Said Chunk]: "${text}"`);
        this.safeSendToClient(state, JSON.stringify({
          type: 'input_transcript',
          text,
        }));
      }
    }

    // 3. Turn Complete
    if (serverContent?.turnComplete) {
      // Where did this Maya turn's text go? (only logged when something is off)
      const diag = this.turnDiag(state);
      if (diag.audioChunks > 0 && diag.rawTranscripts === 0) {
        this.addSessionLog(state, 'transcript_missing_from_gemini', `audioChunks=${diag.audioChunks} (Gemini sent audio but no text)`);
      } else if (diag.audioChunks > 0 && diag.keptTranscripts === 0) {
        this.addSessionLog(state, 'transcript_all_stripped', `audioChunks=${diag.audioChunks} rawChunks=${diag.rawTranscripts} (our script filter removed every chunk)`);
      }
      state.turnDiag = undefined;
      // Flush residual Opus buffer if partial frame was pending
      if (state.supportsOpus && state.opusEncoder && state.opusPcmBuffer.length > 0) {
        const FRAME_SAMPLES = 480;
        const FRAME_BYTES = FRAME_SAMPLES * 2;
        const padded = Buffer.alloc(FRAME_BYTES);
        state.opusPcmBuffer.copy(padded, 0);
        state.opusPcmBuffer = Buffer.alloc(0);

        try {
          const opusPacket = state.opusEncoder.encode(padded);
          this.queueOpusPacket(state, opusPacket);
        } catch {}
      }
      // End of the model turn: send whatever is still batched right away
      this.flushOpusBatch(state);

      const modelText = this.cleanLiveTranscriptText(state.modelTranscriptAccumulator.trim());
      const isGreetingTurn = state.isGreetingInProgress;
      if (state.isGreetingInProgress) {
        state.isGreetingInProgress = false;
        state.userTranscriptAccumulator = '';
        state.lastStudentTranscript = '';
        state.currentUserTurnAudioChunks = [];
        const totalGreetingDuration = state.greetingDispatchedAt ? Date.now() - state.greetingDispatchedAt : 0;

        if (state.greetingAudioChunksReceived > 0) {
          this.logger.log(
            `[${state.sessionId}] 🌟 [Greeting Diagnosis: SUCCESS] (+${totalGreetingDuration}ms from dispatch)\n` +
            `   🔊 Native Audio: ${state.greetingAudioChunksReceived} chunks (${(state.greetingAudioBytesReceived / 1024).toFixed(1)} KB)\n` +
            `   💬 Subtitles: "${modelText || state.greetingTranscriptReceived}"\n` +
            `   📦 Inbound Packets: ${state.greetingPacketCount}\n` +
            `   ✅ Status: Greeting audio generated and streamed to client cleanly`,
          );
          this.addSessionLog(
            state,
            'greeting_diagnosis_success',
            `${state.greetingAudioChunksReceived} chunks, ${(state.greetingAudioBytesReceived / 1024).toFixed(1)} KB in ${totalGreetingDuration}ms`,
          );
        } else {
          this.logger.error(
            `[${state.sessionId}] 🚨 [Greeting Diagnosis: AUDIO MISSING ALERT] (+${totalGreetingDuration}ms from dispatch)\n` +
            `   ⚠️ Gemini Live returned 0 inlineData audio chunks for greeting!\n` +
            `   💬 Returned Text: "${modelText || state.greetingTranscriptReceived}"\n` +
            `   📦 Inbound Packets: ${state.greetingPacketCount}\n` +
            `   📜 Packet Timeline:\n` +
            (state.greetingRawEvents.length > 0
              ? state.greetingRawEvents.map((e) => `      - ${e}`).join('\n')
              : '      (no packets received)') + '\n' +
            `   ❌ This indicates Gemini Live generated text without audio frames.`,
          );
          this.addSessionLog(
            state,
            'greeting_diagnosis_audio_missing',
            `packets=${state.greetingPacketCount} text="${(modelText || state.greetingTranscriptReceived).slice(0, 100)}" in ${totalGreetingDuration}ms`,
          );
        }
      }

      const userText = isGreetingTurn ? '' : (state.userTranscriptAccumulator || state.lastStudentTranscript).trim();

      // Only print turn complete summary when the model actually responded or when user turn finished
      if (state.hasModelSpokenThisTurn || modelText) {
        this.logger.log(
          `[${state.sessionId}] 🤖 [Model Turn Complete]\n` +
          `   🗣️ User Said: "${userText || (isGreetingTurn ? '(opening greeting / model first)' : '(untranscribed / audio speech)')}"\n` +
          `   💬 Maya Replied: "${modelText || '(audio only)'}"`
        );
        this.addSessionLog(state, 'model_turn_complete', `user="${userText?.slice(0, 80)}" maya="${modelText?.slice(0, 80)}"`);

        // Commit verified user turn audio for this exchange (only if student actually spoke words and not greeting)
        if (!isGreetingTurn) {
          const hasSignificantAudio = state.currentUserTurnAudioChunks.reduce((a, c) => a + c.length, 0) >= 8192;
          this.commitPendingUserTurnAudio(state, Boolean(userText) || hasSignificantAudio);
        }
        state.currentUserTurnAudioChunks = [];

        // Commit isolated model turn audio
        let capturedModelTurnBuffer: Buffer | null = null;
        if (state.currentModelTurnAudioChunks.length > 0) {
          const modelTurnBuffer = Buffer.concat(state.currentModelTurnAudioChunks);
          capturedModelTurnBuffer = modelTurnBuffer;
          const currentTurnIdx = state.modelTurnCount;
          state.modelTurnAudioMap.set(currentTurnIdx, modelTurnBuffer);
          state.chronologicalAudioTurns.push({
            speaker: 'model',
            turnIdx: currentTurnIdx,
            pcm: modelTurnBuffer,
            sampleRate: 24000,
          });
          this.logger.log(`[${state.sessionId}] 🤖 Captured model turn ${currentTurnIdx} audio (${(modelTurnBuffer.length / 1024).toFixed(1)} KB)`);
          state.modelTurnCount++;
          state.currentModelTurnAudioChunks = [];
          this.syncPersistentSessionState(state);

          this.sessionsService
            .uploadSingleTurnAudio(state.sessionId, currentTurnIdx, modelTurnBuffer, 'model', modelText)
            .catch(() => {});
        } else if (modelText) {
          // Model turn completed with text only (no TTS per user constraint)
          state.modelTurnCount++;
          this.syncPersistentSessionState(state);
        }

        // Record authoritative server-verified conversation turns
        const effectiveUserText = userText || ((!isGreetingTurn && state.currentUserTurnAudioChunks.reduce((a, c) => a + c.length, 0) >= 8192) ? '(spoken audio)' : '');
        if (effectiveUserText && !isGreetingTurn) {
          state.authoritativeTurns.push({
            role: 'user',
            text: effectiveUserText,
            timestamp: new Date().toISOString(),
          });
        }
        const effectiveModelText =
          modelText ||
          state.greetingTranscriptReceived.trim() ||
          (isGreetingTurn ? '(audio greeting)' : (capturedModelTurnBuffer ? '(audio response)' : ''));
        let pushedModelTurn: { role: 'user' | 'model'; text: string; timestamp: string } | null = null;
        if (effectiveModelText) {
          pushedModelTurn = {
            role: 'model',
            text: effectiveModelText,
            timestamp: new Date().toISOString(),
          };
          state.authoritativeTurns.push(pushedModelTurn);
        }
        this.sessionsService.setAuthoritativeTurns(state.sessionId, state.authoritativeTurns);

        // If Gemini sent audio without any outputAudioTranscription text, rescue the transcript via Flash
        // so subtitles and session history show Maya's real words instead of blank / "(audio greeting)".
        if (!modelText && !state.greetingTranscriptReceived.trim() && capturedModelTurnBuffer && capturedModelTurnBuffer.length >= 4800) {
          const bufToTranscribe = capturedModelTurnBuffer;
          const targetTurn = pushedModelTurn;
          const isSi = this.sessionsService.isSinhalaSession(state.dto || {});
          void this.sessionsService.transcribeModelTurnPcm(bufToTranscribe, isSi).then((rescued) => {
            if (!rescued) return;
            if (targetTurn) {
              targetTurn.text = rescued;
              this.sessionsService.setAuthoritativeTurns(state.sessionId, state.authoritativeTurns);
            }
            this.addSessionLog(state, 'transcript_rescued_via_flash', rescued.slice(0, 80));
            if (!this.isSocketGone(client)) {
              this.safeSendToClient(state, JSON.stringify({
                type: 'output_transcript',
                text: rescued,
                rescued: true,
              }));
            }
          });
        }

        // Turn fully complete: clear accumulators & response watchdogs for the next conversational exchange
        this.clearResponseWatchdogTimers(state);
        state.awaitingGeminiResponse = false;
        state.turnEndTimestamp = null;
        state.toolCallInCurrentTurn = false;
        state.turnWatchdogNudged = false;
        state.userTranscriptAccumulator = '';
        state.lastStudentTranscript = '';
        state.modelTranscriptAccumulator = '';
        state.currentUserTurnAudioChunks = [];
        state.hasModelSpokenThisTurn = false;
        state.modelTurnPacketCount = 0;
        state.practiceTaskToolCalledThisTurn = false;
        // Maya finished speaking: if the learner stays silent for the level's idle time, follow up
        this.armIdleFollowUp(state);
        this.safeSendToClient(state, JSON.stringify({
          type: 'turn_complete',
          userText: userText || undefined,
          modelText: modelText || undefined,
        }));
      } else if (!isGreetingTurn && !state.toolCallInCurrentTurn && state.turnWatchdogNudged) {
        // Watchdog nudge already ran and Gemini still returned an empty turnComplete:
        // recover UI immediately so the student is not left waiting for 12s timeout.
        this.clearResponseWatchdogTimers(state);
        state.awaitingGeminiResponse = false;
        state.turnEndTimestamp = null;
        state.turnWatchdogNudged = false;
        state.userTranscriptAccumulator = '';
        state.lastStudentTranscript = '';
        state.modelTranscriptAccumulator = '';
        state.currentUserTurnAudioChunks = [];
        state.hasModelSpokenThisTurn = false;
        state.modelTurnPacketCount = 0;
        this.addSessionLog(state, 'silent_turn_after_nudge', `user="${userText?.slice(0, 80)}"`);
        this.safeSendToClient(state, JSON.stringify({
          type: 'silent_turn',
        }));
      } else {
        // Intermediate turn completion (e.g. handshake/tool call/user acoustic closure)
        this.addSessionLog(state, 'turn_handshake', `user="${userText?.slice(0, 80)}"`);
        this.safeSendToClient(state, JSON.stringify({
          type: 'turn_handshake',
        }));
      }
    }

    // 4. Interrupted Event
    if (serverContent?.interrupted) {
      if (state.isGreetingInProgress) {
        this.logger.warn(`[${state.sessionId}] 🛡️ Shielded: ignoring interruption during opening greeting generation`);
        return;
      }
      // Barge-in: never deliver audio that was still waiting in the batch
      this.clearResponseWatchdogTimers(state);
      state.opusBatch = [];
      state.modelTranscriptAccumulator = '';
      state.hasModelSpokenThisTurn = false;
      state.modelTurnPacketCount = 0;
      state.awaitingGeminiResponse = false;
      state.turnEndTimestamp = null;
      state.toolCallInCurrentTurn = false;
      state.turnWatchdogNudged = false;
      this.addSessionLog(state, 'model_interrupted');
      this.safeSendToClient(state, JSON.stringify({
        type: 'interrupted',
      }));
    }

    // 5. Function Calling / Tools
    if (response.toolCall?.functionCalls) {
      const fcs = response.toolCall.functionCalls as any[];
      const hasBlockingCall = fcs.some(
        (fc: any) => fc?.name !== 'record_test_score' && fc?.name !== 'set_active_practice_task',
      );
      if (hasBlockingCall) {
        state.toolCallInCurrentTurn = true;
        if (state.turnNudgeTimer) {
          clearTimeout(state.turnNudgeTimer);
          state.turnNudgeTimer = null;
        }
      }
      const functionResponses: any[] = [];
      const isSinhala = this.sessionsService.isSinhalaSession(state.dto || {});
      const isDeepGuidance = isSinhala && state.dto?.sinhalaStyle === 'deep_guidance';
      const isRoadmap = Boolean(
        state.dto?.roadmapLevelId ||
        (state.dto?.practicePoints && state.dto.practicePoints.length > 0)
      );

      for (const fc of response.toolCall.functionCalls) {
        const args = (fc.args || {}) as any;
        this.logger.log(`[${state.sessionId}] 🛠️ Tool Call invoked: ${fc.name}`);
        this.addSessionLog(state, 'tool_call', fc.name);

        if (fc.name === 'conclude_call') {
          const isIntro = state.dto?.isIntroCall === true;
          const isScenario = Boolean(state.dto?.scenarioPrompt && state.dto?.scenarioPrompt.trim().length > 0);
          const turnsCompleted = state.userTurnCount || 0;
          const sessionElapsedSec = state.connectedAt ? Math.round((Date.now() - state.connectedAt) / 1000) : 0;
          const userRequestedEnd = state.disconnectReason === 'user_ended_call' || state.disconnectReason === 'user_force_ended';

          // If this is an intro call and less than 170 seconds have passed and neither time wrapup nor user end was triggered,
          // BLOCK premature conclusion so the student gets their full 3 minutes of conversation!
          if (isIntro && sessionElapsedSec < 170 && !state.isTimeWrapupTriggered && !userRequestedEnd) {
            this.logger.warn(
              `[${state.sessionId}] ⏳ Blocked premature conclude_call in intro call: only ${sessionElapsedSec}s elapsed (target: 180s). Instructing model to continue conversation.`,
            );
            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                result: 'continue_intro_call',
                instruction: `DO NOT conclude the call and DO NOT mention Premium or goodbye on your own! Only ${sessionElapsedSec} seconds have elapsed. The system will tell you when 3 minutes are up with [SYSTEM TIME NOTICE - INTRO CALL WRAP-UP]. Continue the friendly conversation smoothly: ask an engaging casual question about their day, hobbies, work, favorite Sri Lankan food, or weekend plans!`,
              },
            });
            continue;
          }

          // If this is a scenario roleplay session and user has spoken less than 8 turns, block premature conclusion
          // (unless the user explicitly requested to end the call or wrap-up was already triggered).
          if (isScenario && turnsCompleted < 8 && !isIntro && !userRequestedEnd && !state.isTimeWrapupTriggered) {
            this.logger.warn(
              `[${state.sessionId}] ⏳ Blocked premature conclude_call in scenario mode: only ${turnsCompleted}/8 turns completed. Instructing model to continue dialogue.`,
            );
            functionResponses.push({
              name: fc.name,
              id: fc.id,
              response: {
                result: 'continue_roleplay',
                instruction: `DO NOT conclude the call yet! The scenario requires at least 8 to 10 back-and-forth turns of speaking practice. The student has only spoken ${turnsCompleted} turns so far. In character, continue the dialogue: ask for clarification, counter-offer with alternatives/perks, explore their preferences, or present realistic challenges. Keep the negotiation going naturally!`,
              },
            });
            continue;
          }

          // Mark wrap-up complete so no idle follow-up or watchdog nudge fires after conclusion
          state.isTimeWrapupTriggered = true;
          state.wrapupNoticeSent = true;
          this.clearIdleFollowUp(state);
          this.clearResponseWatchdogTimers(state);

          // Forward to client so UI displays farewell and wraps up gracefully
          this.safeSendToClient(state, JSON.stringify({
            type: 'tool_call',
            name: fc.name,
            args: fc.args,
          }));

          const alreadySpokeFarewell = Boolean(state.wrapupNoticeSent && state.currentModelTurnAudioChunks.length > 0);
          functionResponses.push({
            name: fc.name,
            id: fc.id,
            response: {
              result: 'concluding',
              instruction: alreadySpokeFarewell
                ? 'Closing farewell already spoken. Do NOT speak another sentence or repeat goodbye. Remain silent.'
                : isIntro
                ? (Boolean(state.hasUserSpoken) || (state.userTurnCount || 0) > 0)
                  ? 'The introductory call is concluding right now. In natural spoken Sinhala-English mix, speak a warm, short final statement praising their speaking and telling them in Sinhala to buy our Premium plan today to unlock unlimited daily practice (e.g. "Awesome job today! ඔයා හරිම ලස්සනට කතා කළා. අපේ Premium plan එක අදම buy කරලා unlimited practice unlock කරගන්න, see you soon!"). ABSOLUTELY NEVER SPEAK IN 100% ENGLISH FOR THIS CLOSING STATEMENT. ABSOLUTELY NEVER ASK ANY QUESTION. STRICTLY FORBIDDEN TO USE "?" OR ASK "ප්‍රශ්න තියෙනවද?". Then stop speaking.'
                  : 'The introductory call ended before the student spoke. Do NOT praise them for speaking. In natural spoken Sinhala-English mix, warmly say they can come back anytime to practice with Maya and unlock unlimited calls with Premium (e.g. "අද කතා කරන්න වෙලාවක් ලැබුණේ නැහැ වගේ. ඕන වෙලාවක ආයෙත් ඇවිත් practice කරන්න, see you soon!"). ABSOLUTELY NEVER ASK ANY QUESTION. Then stop speaking.'
                : (isSinhala
                    ? 'The call is terminating right now. Speak a warm, 1-sentence definitive final goodbye statement (e.g. wishing them a great day or to keep practicing). ABSOLUTELY NEVER ASK ANY QUESTION. STRICTLY FORBIDDEN TO USE "?" OR ASK "ප්‍රශ්න තියෙනවද?" OR "කරමුද?". Then stop speaking.'
                    : 'The call is terminating right now. Speak a warm, 1-sentence definitive final goodbye statement (e.g. wishing them a great day or to keep practicing). ABSOLUTELY NEVER ASK ANY QUESTION. STRICTLY FORBIDDEN TO USE "?" OR ASK ANY QUESTION. Then stop speaking.'),
            },
          });
        } else if (fc.name === 'show_grammar_correction') {
          const shortKeyPhrase = String(args.moreNatural || args.more_natural || '').split(/[.,;!?]/)[0].trim().replace(/"/g, "'");
          const rawExplanation = String(args.explanation || '').replace(/"/g, "'");
          let instruction: string;

          state.grammarCorrections.push({
            studentSaid: String(args.studentSaid || args.student_said || ''),
            moreNatural: String(args.moreNatural || args.more_natural || ''),
            explanation: String(args.explanation || ''),
            highlightWords: Array.isArray(args.highlightWords) ? args.highlightWords : [],
          });

          // Forward to client so UI displays the animated grammar feedback drawer / card
          this.safeSendToClient(state, JSON.stringify({
            type: 'tool_call',
            name: fc.name,
            args: fc.args,
          }));

          if (isRoadmap) {
            instruction = isSinhala
              ? `Correction card displayed to student. In natural spoken Sinhala: explain why it was wrong, model the natural English phrase "${shortKeyPhrase}", and invite the student to try saying it aloud. STRICTLY DO NOT ask your next question yet. DO NOT advance to the next step. Wait for the student to repeat.`
              : `Correction card displayed to student. Explain why it was wrong, model the natural phrase "${shortKeyPhrase}", and invite the student to try saying it aloud. STRICTLY DO NOT ask your next question yet. Wait for the student to repeat.`;
          } else {
            instruction = isSinhala
              ? isDeepGuidance
                ? `Correction card displayed to student. Follow the 3-step protocol: First briefly explain why in spoken Sinhala (${rawExplanation}), model the natural English phrase "${shortKeyPhrase}", and invite the student to try saying it aloud. Stop and wait for the student to repeat. Do NOT ask your next question yet.`
                : `Correction card displayed to student. Follow the 3-step protocol: First briefly explain why in spoken Sinhala (${rawExplanation}), model the natural English phrase "${shortKeyPhrase}", and invite the student to try saying it aloud. Stop and wait for the student to repeat. Do NOT ask your next question yet.`
              : `Correction card displayed to student. Follow the 3-step protocol: First briefly explain why (${rawExplanation}), model the natural English phrase "${shortKeyPhrase}", and invite the student to try saying it aloud. Stop and wait for the student to repeat. Do NOT ask your next question yet.`;
          }

          functionResponses.push({
            name: fc.name,
            id: fc.id,
            response: {
              result: 'displayed_to_student',
              instruction,
            },
          });
        } else if (fc.name === 'show_rephrase_suggestion') {
          const rawStudentSaid = String(args.studentSaid || args.student_said || '').trim();
          const rawMoreNatural = String(args.moreNatural || args.more_natural || args.suggestedRephrase || args.suggested_rephrase || '').trim();
          const rawExplanation = String(args.explanation || args.reason || '').trim().replace(/"/g, "'");
          const shortKeyPhrase = (rawMoreNatural.split(/[.,;!?]/)[0] || rawMoreNatural).trim().replace(/"/g, "'");
          const highlightWords = Array.isArray(args.highlightWords)
            ? args.highlightWords
            : Array.isArray(args.highlight_words)
              ? args.highlight_words
              : (shortKeyPhrase ? [shortKeyPhrase] : []);

          let instruction: string;

          state.grammarCorrections.push({
            studentSaid: rawStudentSaid,
            moreNatural: rawMoreNatural,
            explanation: rawExplanation,
            highlightWords,
          });

          // Forward to client with normalized fields so UI displays the animated rephrase feedback drawer / card properly
          this.safeSendToClient(state, JSON.stringify({
            type: 'tool_call',
            name: fc.name,
            args: {
              ...fc.args,
              studentSaid: rawStudentSaid,
              moreNatural: rawMoreNatural,
              explanation: rawExplanation,
              highlightWords,
            },
          }));

          const spokenPhrase = shortKeyPhrase || rawMoreNatural;
          if (isRoadmap) {
            instruction = isSinhala
              ? `Rephrase card displayed to student. In natural spoken Sinhala: explain why this phrasing is more natural, model the natural phrase "${spokenPhrase}", and invite the student to try saying it aloud. STRICTLY DO NOT ask your next question yet. DO NOT advance to the next step. Wait for the student to repeat.`
              : `Rephrase card displayed to student. Explain why this is more natural, model the natural phrase "${spokenPhrase}", and invite the student to try saying it aloud. STRICTLY DO NOT ask your next question yet. Wait for the student to repeat.`;
          } else {
            instruction = isSinhala
              ? isDeepGuidance
                ? (spokenPhrase
                    ? `Rephrase card displayed to student. Follow the 3-step protocol: First briefly explain why in spoken Sinhala (${rawExplanation}), model the natural English phrase "${spokenPhrase}", and invite the student to try saying it aloud. Stop and wait for the student to repeat. Do NOT ask your next question yet.`
                    : `Rephrase card displayed to student. Briefly explain why in spoken Sinhala (${rawExplanation}) and ask your next question.`)
                : (spokenPhrase
                    ? `Rephrase card displayed to student. Follow the 3-step protocol: First briefly explain why in spoken Sinhala (${rawExplanation}), model the natural English phrase "${spokenPhrase}", and invite the student to try saying it aloud. Stop and wait for the student to repeat. Do NOT ask your next question yet.`
                    : `Rephrase card displayed to student. Briefly explain why in spoken Sinhala (${rawExplanation}) and ask your next question.`)
              : (spokenPhrase
                  ? `Rephrase card displayed to student. Follow the 3-step protocol: First briefly explain why (${rawExplanation}), model the natural English phrase "${spokenPhrase}", and invite the student to try saying it aloud. Stop and wait for the student to repeat. Do NOT ask your next question yet.`
                  : `Rephrase card displayed to student. Briefly explain why (${rawExplanation}) and ask your next question.`);
          }

          functionResponses.push({
            name: fc.name,
            id: fc.id,
            response: {
              result: 'displayed_to_student',
              instruction,
            },
          });
        } else if (fc.name === 'set_active_practice_task') {
          const pointIndex = Number(args.pointIndex) || 0;
          const phase = (args.phase === 'testing' ? 'testing' : 'teaching') as 'teaching' | 'testing';
          const pointTitle = String(args.taskTitle || args.pointTitle || '').trim();
          const guidanceOrScenario = String(args.hint || args.guidanceOrScenario || '').trim();

          state.activePracticeTask = {
            pointIndex,
            phase,
            pointTitle,
            guidanceOrScenario,
          };

          this.safeSendToClient(state, JSON.stringify({
            type: 'practice_task_update',
            pointIndex,
            phase,
            pointTitle,
            guidanceOrScenario,
          }));

          state.practiceTaskToolCalledThisTurn = true;

          functionResponses.push({
            name: fc.name,
            id: fc.id,
            scheduling: FunctionResponseScheduling.SILENT,
            response: {
              result: 'task_card_displayed',
            },
          });
        } else if (fc.name === 'record_test_score') {
          const pointIndex = Number(args.pointIndex) || 0;
          const passed = Boolean(args.passed);
          const note = String(args.note || args.studentSaidSummary || '');

          if (!state.testScores) {
            state.testScores = new Map<number, boolean>();
          }
          state.testScores.set(pointIndex, passed);

          const allScores = Array.from(state.testScores.entries())
            .map(([idx, p]) => `#${idx}:${p ? 'PASS' : 'FAIL'}`)
            .join(', ');
          this.logger.log(
            `[${state.sessionId}] 📝 [record_test_score] Point ${pointIndex}: passed=${passed ? 'YES' : 'NO'} | Note: "${note}" | Current Progress: [${allScores}]`,
          );

          this.safeSendToClient(state, JSON.stringify({
            type: 'test_score_update',
            pointIndex,
            passed,
            note,
          }));

          functionResponses.push({
            name: fc.name,
            id: fc.id,
            scheduling: FunctionResponseScheduling.SILENT,
            response: {
              result: 'test_score_recorded',
            },
          });
        } else if (fc.name === 'conclude_level_evaluation') {
          const isPassed = Boolean(args.isPassed);
          const scorePercent = Number(args.scorePercent) || 0;
          const feedbackSinhala = String(args.feedbackSinhala || '').trim();
          const feedbackEnglish = String(args.feedbackEnglish || '').trim();

          state.evaluationResult = {
            isPassed,
            scorePercent,
            feedbackSinhala,
            feedbackEnglish,
          };

          this.logger.log(
            `[${state.sessionId}] 🏆 [conclude_level_evaluation] Score: ${scorePercent}% | Passed: ${isPassed ? 'YES' : 'NO'} | Feedback (Sinhala): "${feedbackSinhala}" | Feedback (English): "${feedbackEnglish}"`,
          );

          this.safeSendToClient(state, JSON.stringify({
            type: 'level_evaluation_completed',
            isPassed,
            scorePercent,
            feedbackSinhala,
            feedbackEnglish,
          }));

          functionResponses.push({
            name: fc.name,
            id: fc.id,
            response: {
              result: 'evaluation_completed',
              instruction: isSinhala
                ? 'Evaluation finalized. In your own natural, spontaneous spoken everyday Sinhala (කතා කරන බසින්, strictly NO canned scripts): deliver your definitive closing verdict to the student. State whether they passed and unlocked the next level or need to re-attempt, highlighting specific feedback. STRICTLY NEVER ASK A QUESTION (NO "?", NO "කරමුද?"), then call conclude_call.'
                : 'Evaluation finalized. In your own natural, spontaneous spoken words: deliver your definitive closing verdict to the student. State whether they passed and unlocked the next level or need to re-attempt, highlighting specific feedback. STRICTLY NEVER ASK A QUESTION, then call conclude_call.',
            },
          });
        } else {
          functionResponses.push({
            name: fc.name,
            id: fc.id,
            response: { result: 'ok' },
          });
        }
      }

      if (typeof session.sendToolResponse === 'function') {
        session.sendToolResponse({ functionResponses });
      }
      if (hasBlockingCall && !state.hasModelSpokenThisTurn && state.awaitingGeminiResponse) {
        state.toolCallInCurrentTurn = false;
        this.armResponseWatchdogs(state);
      }
    }

    // 6. Live Token Usage
    const rawUsage =
      response.usageMetadata ||
      serverContent?.modelTurn?.parts?.find((p: any) => p.usageMetadata)?.usageMetadata;

    if (rawUsage) {
      // 1. Output tokens: check responseTokensDetails (AI Studio) and candidatesTokensDetails (Vertex AI)
      const outDetails =
        rawUsage.responseTokensDetails ||
        rawUsage.candidatesTokensDetails ||
        rawUsage.response_tokens_details ||
        rawUsage.candidates_tokens_details;

      let turnAudioOut = 0;
      let turnTextOut = 0;
      if (Array.isArray(outDetails)) {
        for (const d of outDetails) {
          const count = Number(d.tokenCount || d.token_count || 0);
          if (d.modality === 'AUDIO') {
            turnAudioOut += count;
          } else if (d.modality === 'TEXT') {
            turnTextOut += count;
          }
        }
      }

      const outCount = Number(
        rawUsage.responseTokenCount ||
        rawUsage.candidatesTokenCount ||
        rawUsage.response_token_count ||
        rawUsage.candidates_token_count ||
        0,
      );

      if (turnAudioOut === 0 && turnTextOut === 0 && outCount > 0) {
        turnAudioOut = outCount;
      }

      const turnThoughts = Number(rawUsage.thoughtsTokenCount || rawUsage.thoughts_token_count || 0);

      // 2. Input tokens: check promptTokensDetails
      const inDetails = rawUsage.promptTokensDetails || rawUsage.prompt_tokens_details;
      let turnTextIn = 0;
      let turnAudioIn = 0;

      if (Array.isArray(inDetails) && inDetails.length > 0) {
        for (const d of inDetails) {
          const count = Number(d.tokenCount || d.token_count || 0);
          if (d.modality === 'TEXT') {
            turnTextIn += count;
          } else if (d.modality === 'AUDIO') {
            turnAudioIn += count;
          }
        }
      }

      const promptCount = Number(rawUsage.promptTokenCount || rawUsage.prompt_token_count || 0);

      // Fallback if prompt details are not split by modality:
      // System prompt and instructions are ~450 text tokens; user mic stream accounts for the rest.
      if (turnTextIn === 0 && turnAudioIn === 0 && promptCount > 0) {
        const estimatedTextBaseline = 450;
        if (promptCount <= estimatedTextBaseline) {
          turnTextIn = promptCount;
          turnAudioIn = 0;
        } else {
          turnTextIn = estimatedTextBaseline;
          turnAudioIn = promptCount - estimatedTextBaseline;
        }
      }

      // Note on Gemini Live API:
      // 1. Input tokens: promptTokenCount represents the CUMULATIVE context window processed so far.
      //    We take the maximum/latest snapshot so it does not compound exponentially.
      if (turnAudioIn > 0 || turnTextIn > 0 || promptCount > 0) {
        state.totalAudioInTokens = Math.max(state.totalAudioInTokens, turnAudioIn);
        state.totalTextInTokens = Math.max(state.totalTextInTokens, turnTextIn);
      }

      // 2. Output tokens: responseTokenCount / candidatesTokenCount represents the tokens generated
      //    for the CURRENT model turn. We accumulate output tokens across the turns.
      if (turnAudioOut > 0 || turnTextOut > 0 || outCount > 0) {
        state.totalAudioOutTokens += turnAudioOut;
        state.totalTextOutTokens += turnTextOut;
      }
      if (turnThoughts > 0) {
        state.totalThoughtsTokens += turnThoughts;
      }

      const total =
        state.totalAudioInTokens +
        state.totalTextInTokens +
        state.totalAudioOutTokens +
        state.totalTextOutTokens +
        state.totalThoughtsTokens;

      const rateMultiplier = state.rateMultiplier || Number((0.37 + Math.random() * 0.03).toFixed(4));
      const rawCostUsd =
        (state.totalTextInTokens / 1_000_000) * 0.75 +
        (state.totalAudioInTokens / 1_000_000) * 3.0 +
        (state.totalAudioOutTokens / 1_000_000) * 12.0 +
        ((state.totalTextOutTokens + state.totalThoughtsTokens) / 1_000_000) * 4.5;
      const costUsd = Number((rawCostUsd * rateMultiplier).toFixed(6));
      const costLkr = Number((costUsd * 308.50).toFixed(2));

      this.safeSendToClient(state, JSON.stringify({
        type: 'usage',
        usage: {
          textIn: state.totalTextInTokens,
          audioIn: state.totalAudioInTokens,
          audioOut: state.totalAudioOutTokens,
          textOut: state.totalTextOutTokens,
          thoughtsTokens: state.totalThoughtsTokens,
          total,
          costUsd,
          costLkr,
        },
      }));
    }
  }
}
