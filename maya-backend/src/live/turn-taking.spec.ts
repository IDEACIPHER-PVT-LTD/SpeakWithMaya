import { describe, it, expect } from 'vitest';
import {
  resolveTurnProfile,
  serverTurnGraceMs,
  LEGACY_CLIENT_SILENCE_MS,
  LEGACY_MIN_USEFUL_GRACE_MS,
} from './turn-taking.js';

describe('turn-taking level profiles', () => {
  it('gives beginners the longest pause and advanced learners the shortest', () => {
    const beginner = resolveTurnProfile('beginner');
    const intermediate = resolveTurnProfile('intermediate');
    const upper = resolveTurnProfile('upper-intermediate');
    const advanced = resolveTurnProfile('advanced');

    expect(beginner.totalPauseMs).toBeGreaterThan(intermediate.totalPauseMs);
    expect(intermediate.totalPauseMs).toBeGreaterThan(upper.totalPauseMs);
    expect(upper.totalPauseMs).toBeGreaterThan(advanced.totalPauseMs);
    expect(beginner.idleFollowUpMs).toBeLessThan(advanced.idleFollowUpMs);
  });

  it('falls back to intermediate for a missing or unknown level, and ignores case/spacing', () => {
    expect(resolveTurnProfile(undefined).level).toBe('intermediate');
    expect(resolveTurnProfile('').level).toBe('intermediate');
    expect(resolveTurnProfile('expert').level).toBe('intermediate');
    expect(resolveTurnProfile(' Beginner ').level).toBe('beginner');
    expect(resolveTurnProfile('Upper Intermediate').level).toBe('upper-intermediate');
  });

  it('asks Maya to slow down for beginners only', () => {
    expect(resolveTurnProfile('beginner').paceInstruction).toMatch(/slow/i);
    expect(resolveTurnProfile('advanced').paceInstruction).not.toMatch(/slow/i);
  });
});

describe('serverTurnGraceMs', () => {
  it('covers a beginner pause of about 1.8 s on apps that already wait 0.64 s', () => {
    const grace = serverTurnGraceMs(resolveTurnProfile('beginner'));
    expect(LEGACY_CLIENT_SILENCE_MS + grace).toBe(resolveTurnProfile('beginner').totalPauseMs);
  });

  it('skips the wait on old apps when it is too short to ever catch a resume (their mic is shut for 0.9 s)', () => {
    const advanced = resolveTurnProfile('advanced');
    expect(advanced.totalPauseMs - LEGACY_CLIENT_SILENCE_MS).toBeLessThan(LEGACY_MIN_USEFUL_GRACE_MS);
    expect(serverTurnGraceMs(advanced)).toBe(0);
  });

  it('uses the silence window a new app reports, with no minimum', () => {
    const advanced = resolveTurnProfile('advanced');
    const beginner = resolveTurnProfile('beginner');
    expect(serverTurnGraceMs(beginner, 900)).toBe(beginner.totalPauseMs - 900);
    expect(serverTurnGraceMs(advanced, 900)).toBe(Math.max(0, advanced.totalPauseMs - 900));
    expect(serverTurnGraceMs(advanced, 5000)).toBe(0);
  });

  it('ignores a nonsense client value and treats the app as legacy', () => {
    const beginner = resolveTurnProfile('beginner');
    expect(serverTurnGraceMs(beginner, Number.NaN)).toBe(serverTurnGraceMs(beginner));
    expect(serverTurnGraceMs(beginner, -50)).toBe(serverTurnGraceMs(beginner));
  });
});
