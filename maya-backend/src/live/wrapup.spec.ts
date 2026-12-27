import { describe, it, expect, vi } from 'vitest';
import { LiveGateway, computeSessionLimit } from './live.gateway.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { CreateSessionTokenDto } from '../sessions/dto/session.dto.js';

describe('computeSessionLimit', () => {
  it('uses the picked duration when the balance covers it', () => {
    expect(computeSessionLimit(300, 600)).toEqual({ limitSec: 300, reason: 'time_up' });
    expect(computeSessionLimit(300, 300)).toEqual({ limitSec: 300, reason: 'time_up' });
  });

  it('caps at the balance (20 s early) when minutes run out first', () => {
    expect(computeSessionLimit(300, 120)).toEqual({ limitSec: 100, reason: 'minutes_exhausted' });
  });

  it('never cuts a call shorter than 60 s', () => {
    expect(computeSessionLimit(300, 60)).toEqual({ limitSec: 60, reason: 'minutes_exhausted' });
  });

  it('ignores an unknown balance (intro call or failed profile read)', () => {
    expect(computeSessionLimit(180, undefined)).toEqual({ limitSec: 180, reason: 'time_up' });
  });
});

describe('LiveGateway wrap-up notice dispatch', () => {
  const makeState = (overrides: Record<string, any> = {}) => {
    const dto = new CreateSessionTokenDto();
    dto.languageMode = 'english';
    return {
      sessionId: 'test-session',
      sessionLog: [],
      isConnectedToGemini: true,
      userSpeechActive: false,
      geminiSession: { sendClientContent: vi.fn(), sendRealtimeInput: vi.fn() },
      dto,
      requestedDurationSec: 300,
      wrapupReason: 'time_up',
      planTier: 'starter',
      ...overrides,
    } as any;
  };
  const gateway = new LiveGateway(new SessionsService(), {} as any) as any;
  const sentText = (state: any) => state.geminiSession.sendClientContent.mock.calls[0][0].turns[0].parts[0].text as string;

  it('sends the goodbye only once when the client cue and server timer both fire', () => {
    const state = makeState();
    gateway.dispatchWrapupNotice(state, 'client');
    gateway.dispatchWrapupNotice(state, 'server_timer');
    expect(state.geminiSession.sendClientContent).toHaveBeenCalledTimes(1);
    expect(sentText(state)).toContain('5-minute');
  });

  it('uses the minutes-over goodbye when the call was capped by the balance', () => {
    const state = makeState({ wrapupReason: 'minutes_exhausted', planTier: 'basic' });
    gateway.dispatchWrapupNotice(state, 'client');
    expect(sentText(state)).toContain('[SYSTEM MINUTES NOTICE');
    expect(sentText(state)).toMatch(/upgrade to the Pro plan or buy extra minutes/);
  });

  it('uses a plain goodbye when the student tapped end call', () => {
    const state = makeState({ wrapupReason: 'minutes_exhausted', disconnectReason: 'user_ended_call', hasUserSpoken: true, userTurnCount: 5 });
    gateway.dispatchWrapupNotice(state, 'client');
    expect(sentText(state)).toContain('chose to end the call');
    expect(sentText(state)).not.toContain('MINUTES NOTICE');
  });

  it('keeps the intro call goodbye unchanged', () => {
    const state = makeState();
    state.dto.isIntroCall = true;
    gateway.dispatchWrapupNotice(state, 'client');
    expect(sentText(state)).toContain('[SYSTEM TIME NOTICE - INTRO CALL WRAP-UP]');
  });

  it('does nothing (and does not mark sent) before Gemini is connected', () => {
    const state = makeState({ isConnectedToGemini: false });
    gateway.dispatchWrapupNotice(state, 'client');
    expect(state.geminiSession.sendClientContent).not.toHaveBeenCalled();
    expect(state.wrapupNoticeSent).toBeFalsy();
  });
});
