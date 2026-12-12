/**
 * Turn-taking that adapts to the learner's level.
 *
 * Why: beginners pause mid-sentence to find a word. With one short silence window for everyone,
 * Maya answered half-sentences (complaint Dec 10 2026: "She is interrupting while I'm talking";
 * the learner resumed 1.0 to 1.9 s after the turn was closed in 34 of 99 turns).
 *
 * How: the app ends a turn after its own silence window; the gateway then waits a further
 * "grace" before telling Gemini the turn is over, and keeps the turn open if the learner resumes.
 * total pause before Maya replies = app silence window + server grace.
 * Tune the numbers here from session_diagnostics (events turn_end_grace_*, idle_followup_*).
 * 2026-12-12: raised after a local test where mid-sentence pauses were 1.6 to 1.9 s (Dilukshi's: 1.4 to 2.3 s).
 */

export type TurnLevel = 'beginner' | 'intermediate' | 'upper-intermediate' | 'advanced';

export interface TurnTakingProfile {
  level: TurnLevel;
  /** Silence after the learner's last word before Maya replies (app window + server grace). */
  totalPauseMs: number;
  /** Learner silence after Maya's turn before Maya gently follows up. */
  idleFollowUpMs: number;
  /** Added to the system instruction so Maya's pace fits the learner. */
  paceInstruction: string;
}

/** Silence window of apps released before level-adaptive turn-taking (web 8 × 80 ms; native 6 × 100 ms). */
export const LEGACY_CLIENT_SILENCE_MS = 640;
/**
 * Those apps shut the mic for 900 ms after ending a turn, so resumed speech reaches the server
 * no earlier than that. A shorter grace could never catch a resume and would only add delay.
 */
export const LEGACY_MIN_USEFUL_GRACE_MS = 900;
/** Most learner silence follow-ups in a row before Maya just waits. */
export const MAX_IDLE_FOLLOW_UPS = 2;

const PROFILES: Record<TurnLevel, TurnTakingProfile> = {
  beginner: {
    level: 'beginner',
    totalPauseMs: 2300,
    idleFollowUpMs: 8000,
    paceInstruction:
      'PACE FOR THIS LEARNER (Beginner): Speak slowly and clearly, with a short pause between sentences. ' +
      'Use simple, everyday words. Keep each turn to one or two short sentences and ask only one simple question at a time. ' +
      'This learner often pauses mid-sentence to find a word: be patient and never rush them.',
  },
  intermediate: {
    level: 'intermediate',
    totalPauseMs: 2000,
    idleFollowUpMs: 10000,
    paceInstruction:
      'PACE FOR THIS LEARNER (Intermediate): Speak a little slower than normal conversation, clearly. ' +
      'Keep turns short (at most two or three sentences) and ask one question at a time.',
  },
  'upper-intermediate': {
    level: 'upper-intermediate',
    totalPauseMs: 1400,
    idleFollowUpMs: 12000,
    paceInstruction:
      'PACE FOR THIS LEARNER (Upper Intermediate): Speak at a natural conversational pace and keep turns concise.',
  },
  advanced: {
    level: 'advanced',
    totalPauseMs: 1100,
    idleFollowUpMs: 15000,
    paceInstruction: 'PACE FOR THIS LEARNER (Advanced): Speak at a natural conversational pace.',
  },
};

export function resolveTurnProfile(level?: string | null): TurnTakingProfile {
  const key = String(level || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-') as TurnLevel;
  return PROFILES[key] || PROFILES.intermediate;
}

/**
 * Extra wait on the server after the app reports the end of a turn.
 * @param clientSilenceMs the silence window the app reports (new apps); omitted or invalid means an older app.
 */
export function serverTurnGraceMs(profile: TurnTakingProfile, clientSilenceMs?: number): number {
  const reported = Number(clientSilenceMs);
  if (Number.isFinite(reported) && reported > 0) {
    return Math.max(0, profile.totalPauseMs - reported);
  }
  const grace = profile.totalPauseMs - LEGACY_CLIENT_SILENCE_MS;
  return grace >= LEGACY_MIN_USEFUL_GRACE_MS ? grace : 0;
}
