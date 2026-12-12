import { describe, it, expect } from 'vitest';
import { SessionsService } from './sessions.service.js';

/**
 * The shared GoogleGenAI client is built with a 30 s timeout. Quick calls made while a learner
 * waits mid-call (hints, translation) must give up on a hung model after 12 s and cascade,
 * instead of holding the learner for ~30 s per failing model.
 */

type Call = { model: string; config: any };

function fakeGenAi(behaviour: (model: string) => any) {
  const calls: Call[] = [];
  return {
    calls,
    models: {
      async generateContent(params: { model: string; config?: any }) {
        calls.push({ model: params.model, config: params.config });
        return behaviour(params.model);
      },
    },
  };
}

function service(genAi: any) {
  const svc: any = new SessionsService();
  svc.genAiClient = genAi;
  svc.geminiApiKey = 'test-key';
  return svc;
}

describe('generateWithFlashFallback per-call timeout', () => {
  it('applies the given timeout to every model it tries', async () => {
    const genAi = fakeGenAi((model) => {
      if (model === 'gemini-3.5-flash-lite') throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
      return { text: 'ok' };
    });
    const svc = service(genAi);

    const res = await svc.generateWithFlashFallback('k', 'test op', [], { temperature: 0.3 }, { timeoutMs: 12_000 });

    expect(res).toEqual({ text: 'ok' });
    expect(genAi.calls.length).toBeGreaterThanOrEqual(2);
    for (const c of genAi.calls) {
      expect(c.config.httpOptions?.timeout).toBe(12_000);
      expect(c.config.temperature).toBe(0.3);
    }
  });

  it('does not change the caller config object', async () => {
    const genAi = fakeGenAi(() => ({ text: 'ok' }));
    const svc = service(genAi);
    const config = { temperature: 0.2 };

    await svc.generateWithFlashFallback('k', 'test op', [], config, { timeoutMs: 12_000 });

    expect(config).toEqual({ temperature: 0.2 });
  });

  it('works without a caller config', async () => {
    const genAi = fakeGenAi(() => ({ text: 'ok' }));
    const svc = service(genAi);

    await svc.generateWithFlashFallback('k', 'test op', [], undefined, { timeoutMs: 12_000 });

    expect(genAi.calls[0].config).toEqual({ httpOptions: { timeout: 12_000 } });
  });

  it('keeps the client default when no timeout is given (session analysis)', async () => {
    const genAi = fakeGenAi(() => ({ text: 'ok' }));
    const svc = service(genAi);

    await svc.generateWithFlashFallback('k', 'test op', [], { temperature: 0.2 });

    expect(genAi.calls[0].config).toEqual({ temperature: 0.2 });
  });
});

describe('generateHint uses the 12 s per-model timeout', () => {
  it('passes a 12 s timeout to Gemini', async () => {
    const genAi = fakeGenAi(() => ({
      text: JSON.stringify({ hintEnglish: 'I usually drink tea.', hintSinhala: 'මම සාමාන්‍යයෙන් තේ බොනවා.' }),
      usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 30 },
    }));
    const svc = service(genAi);

    const out = await svc.generateHint({ question: 'What do you drink in the morning?', topic: 't', level: 'l' });

    expect(out.hintEnglish).toBe('I usually drink tea.');
    expect(genAi.calls[0].config.httpOptions?.timeout).toBe(12_000);
  });
});
