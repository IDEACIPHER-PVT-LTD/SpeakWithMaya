import { createHash } from 'node:crypto';

/**
 * Gemini Live model selection (live call reliability plan, Phase C).
 *
 * - GEMINI_LIVE_MODEL: the stable model every call falls back to (default gemini-3.8-live).
 * - GEMINI_LIVE_CANARY_MODEL: the model being rolled out (default gemini-4-live).
 * - GEMINI_LIVE_CANARY_PERCENT: share of sessions (0-100) that try the canary first (default 10).
 * - GEMINI_LIVE_CANARY_USER_IDS: comma-separated user ids that always get the canary (testing).
 *
 * The choice is a hash of the session id, so a reconnect of the same session keeps its model.
 * Gemini 4 Live was verified as a drop-in for our setup (docs/gates/live-reliability-phase-b.md):
 * same voice config, manual VAD, tools and turnComplete lifecycle with thinking left off.
 */
export interface LiveModelChoice {
  model: string;
  /** Model to retry on if this one fails to connect; undefined when already on the stable model. */
  fallbackModel?: string;
  reason: 'stable' | 'canary_percent' | 'canary_user';
}

export interface LiveModelEnv {
  GEMINI_LIVE_MODEL?: string;
  GEMINI_LIVE_CANARY_MODEL?: string;
  GEMINI_LIVE_CANARY_PERCENT?: string;
  GEMINI_LIVE_CANARY_USER_IDS?: string;
}

export const DEFAULT_STABLE_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_CANARY_LIVE_MODEL = 'gemini-4-live';
export const DEFAULT_CANARY_PERCENT = 10;

export function stableLiveModel(env: LiveModelEnv = process.env): string {
  return env.GEMINI_LIVE_MODEL?.trim() || DEFAULT_STABLE_LIVE_MODEL;
}

/** 0..99, stable for a given session id. */
export function sessionBucket(sessionId: string): number {
  const digest = createHash('sha256').update(sessionId).digest();
  return digest.readUInt32BE(0) % 100;
}

export function chooseLiveModel(sessionId: string, userId: string | undefined, env: LiveModelEnv = process.env): LiveModelChoice {
  const stable = stableLiveModel(env);
  const canary = env.GEMINI_LIVE_CANARY_MODEL?.trim() || DEFAULT_CANARY_LIVE_MODEL;
  if (!canary || canary === stable) return { model: stable, reason: 'stable' };

  const testers = (env.GEMINI_LIVE_CANARY_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (userId && testers.includes(userId)) return { model: canary, fallbackModel: stable, reason: 'canary_user' };

  const raw = env.GEMINI_LIVE_CANARY_PERCENT;
  const parsed = raw === undefined || raw.trim() === '' ? DEFAULT_CANARY_PERCENT : Number(raw);
  const percent = Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 0;
  if (sessionBucket(sessionId) < percent) return { model: canary, fallbackModel: stable, reason: 'canary_percent' };
  return { model: stable, reason: 'stable' };
}

/** Model a past session ran on, from its saved timeline (model_active / gemini_connecting events). */
export function modelFromTimeline(events: Array<{ event?: string; detail?: string }> | undefined | null): string | null {
  if (!Array.isArray(events)) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.event === 'model_active' && e.detail) return e.detail.split(' ')[0];
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const m = e?.event === 'gemini_connecting' ? /model=([^\s]+)/.exec(e.detail || '') : null;
    if (m) return m[1];
  }
  return null;
}
