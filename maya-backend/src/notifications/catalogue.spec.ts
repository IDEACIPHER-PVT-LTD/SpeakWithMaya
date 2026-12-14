import { describe, expect, it } from 'vitest';
import { CATALOGUE_TYPES, catalogueEntry, type CatalogueType } from './catalogue.js';

const NOW = new Date('2026-12-13T10:00:00+05:30');
const ctx = {
  streak: 7,
  level: 1,
  nextLevelTitle: 'office small talk',
  hintsLeft: 4,
  goalMinutes: 5,
  minutes: 5,
  hintsPerMonth: 50,
  price: 'LKR 990',
  introPrice: 'LKR 490',
  date: '18 Dec',
  title: 'New conversations',
  body: 'Pharmacy and hotel booking are here.',
  endsAt: '2026-12-15T10:00:00+05:30',
};

describe('catalogueEntry', () => {
  it('has an entry with an in-app message for every type', () => {
    for (const t of CATALOGUE_TYPES) {
      const e = catalogueEntry(t, ctx, NOW);
      expect(e.inApp.title.length, t).toBeGreaterThan(0);
    }
  });

  it('push texts are the canvas ones', () => {
    expect(catalogueEntry('streak_milestone', ctx, NOW).push).toMatchObject({
      title: 'දවස් 7ක streak එකක්! 🔥',
      body: 'නියමයි! සතියක්ම එක දවසක්වත් මඟ නොහැර practice කළා. මේ විදියටම යමු! 💪',
    });
    expect(catalogueEntry('first_call_nudge', ctx, NOW).push?.title).toBe('මායා ඔයා එනකම් බලාගෙන ඉන්නවා 👋');
    expect(catalogueEntry('level_complete', ctx, NOW).push).toMatchObject({
      title: 'Level 1 ඉවරයි! 🎉',
      body: 'නියම වැඩක්! දැන් Level 2 open, office small talk ගැන කතා කරමු.',
    });
    expect(catalogueEntry('payment_failed', ctx, NOW).push?.title).toBe('ඔයාගේ Premium payment එක fail වුණා ⚠️');
    expect(catalogueEntry('intro_ending', ctx, NOW).push?.body).toBe('18 Dec ඉඳන් Premium මාසෙකට LKR 990. විස්තර බලන්න tap කරන්න.');
    expect(catalogueEntry('upgrade_intro', ctx, NOW).push?.body).toBe('Premium පළවෙනි මාසෙට LKR 490. විස්තර බලන්න tap කරන්න.');
  });

  it('streaks of a week or more use the canvas "a whole week" text; 3 days does not claim a week', () => {
    const week = 'නියමයි! සතියක්ම එක දවසක්වත් මඟ නොහැර practice කළා. මේ විදියටම යමු! 💪';
    for (const n of [7, 14, 30, 50, 100]) expect(catalogueEntry('streak_milestone', { ...ctx, streak: n }, NOW).push?.body, String(n)).toBe(week);
    expect(catalogueEntry('streak_milestone', { ...ctx, streak: 14 }, NOW).push?.title).toBe('දවස් 14ක streak එකක්! 🔥');
    expect(catalogueEntry('streak_milestone', { ...ctx, streak: 3 }, NOW).push?.body).toContain('දවස් 3ක්ම');
  });

  it('in-app text of a type with a push is the Sinhala push text', () => {
    const e = catalogueEntry('week_away', ctx, NOW);
    expect(e.inApp.title).toBe(e.push?.title);
    expect(e.inApp.body).toBe(e.push?.body);
  });

  it('payment failed is an urgent item that pays, with a change card button, and never expires', () => {
    const e = catalogueEntry('payment_failed', ctx, NOW);
    expect(e.category).toBe('transactional');
    expect(e.inApp).toMatchObject({ surface: 'urgent', priority: 100, action: { kind: 'pay' }, cta: 'Pay now' });
    expect(e.inApp.payload).toEqual({ secondary: { kind: 'change_card', label: 'Change card' } });
    expect(e.inboxExpiresAt).toBeNull();
  });

  it('maintenance is urgent and ends with its window', () => {
    const e = catalogueEntry('maintenance', ctx, NOW);
    expect(e.inApp.surface).toBe('urgent');
    expect(e.inboxExpiresAt?.toISOString()).toBe(new Date(ctx.endsAt).toISOString());
  });

  it('uses the expiry from the approved doc', () => {
    const h = (t: CatalogueType) => ((catalogueEntry(t, ctx, NOW).inboxExpiresAt?.getTime() ?? 0) - NOW.getTime()) / 3_600_000;
    expect(h('first_call_done')).toBe(7 * 24);
    expect(h('streak_milestone')).toBe(3 * 24);
    expect(h('hints_low')).toBe(7 * 24);
    expect(h('first_call_nudge')).toBe(24);
    expect(h('daily_goal_done')).toBe(14); // Colombo midnight from 10:00
    expect(h('minutes_back')).toBe(2); // noon from 10:00
    expect(catalogueEntry('welcome_premium', ctx, NOW).inboxExpiresAt).toBeNull();
  });

  it('upgrade nudges are offers that open Premium', () => {
    for (const t of ['upgrade_minutes', 'upgrade_intro', 'level2_preview', 'out_of_hints'] as const) {
      const e = catalogueEntry(t, ctx, NOW);
      expect(e.category, t).toBe('offers');
      expect(e.inApp.action?.kind, t).toMatch(/premium|hint_packs/);
    }
  });

  it('prices and numbers come only from ctx', () => {
    const texts = CATALOGUE_TYPES.flatMap((t) => {
      const e = catalogueEntry(t, { ...ctx, price: '«P»', introPrice: '«I»' }, NOW);
      return [e.inApp.title, e.inApp.body, e.push?.title ?? '', e.push?.body ?? ''];
    });
    for (const s of texts) {
      expect(s).not.toMatch(/Google|Gemini|\bfree\b|LKR|Rs\.?\s?\d/i);
    }
  });

  it('Sinhala by default: in-app and push', () => {
    const e = catalogueEntry('first_call_done', ctx, NOW);
    expect(e.inApp.title).toBe('පළවෙනි chat එක ඉවරයි! 🎉');
    expect(catalogueEntry('hints_low', ctx, NOW).inApp.title).toBe('ඔයාට ඉතුරු hints 4ක් විතරයි');
    expect(catalogueEntry('out_of_hints', ctx, NOW).inApp.body).toBe('Premium එකේ මාසෙකට hints 50ක් තියෙනවා.');
    expect(catalogueEntry('daily_goal_done', ctx, NOW).inApp.body).toBe('අද විනාඩි 5ක් කතා කළා. නියම වැඩක්!');
    expect(catalogueEntry('week_away', ctx, NOW).push?.title).toMatch(/[\u0D80-\u0DFF]/);
  });

  it('every message has an English version, used for the in-app item and the push', () => {
    const sinhala = /[\u0D80-\u0DFF]/;
    for (const t of CATALOGUE_TYPES.filter((x) => x !== 'new_conversations' && x !== 'maintenance')) {
      const si = catalogueEntry(t, ctx, NOW, 'si');
      const en = catalogueEntry(t, ctx, NOW, 'en');
      expect(si.inApp.title + si.inApp.body, t).toMatch(sinhala);
      expect(en.inApp.title + en.inApp.body, t).not.toMatch(sinhala);
      if (si.push) {
        expect(en.push?.title, t).toBe(en.inApp.title);
        expect(en.push?.body, t).toBe(en.inApp.body);
        expect(en.push?.link, t).toBe(si.push.link);
      }
      // Only the words change: where it shows, what a tap does and when it expires stay the same.
      expect({ ...en.inApp, title: '', body: '' }, t).toEqual({ ...si.inApp, title: '', body: '' });
      expect(en.inboxExpiresAt, t).toEqual(si.inboxExpiresAt);
    }
  });

  it('English counts read right for one and for many', () => {
    expect(catalogueEntry('minutes_back', { ...ctx, minutes: 1 }, NOW, 'en').push?.body).toContain('1 minute again');
    expect(catalogueEntry('minutes_back', { ...ctx, minutes: 10 }, NOW, 'en').push?.body).toContain('10 minutes again');
    expect(catalogueEntry('streak_milestone', { ...ctx, streak: 3 }, NOW, 'en').push?.body).toContain('3 days in a row');
    expect(catalogueEntry('level_complete', ctx, NOW, 'en').push?.body).toBe("Great work! Level 2 is open, so let's talk about office small talk.");
  });

  it('admin-typed messages keep the text the admin wrote in either language', () => {
    expect(catalogueEntry('new_conversations', ctx, NOW, 'en').push?.title).toBe('New conversations');
    expect(catalogueEntry('maintenance', ctx, NOW, 'en').inApp.body).toBe('Pharmacy and hotel booking are here.');
  });

  it('every tap and push link is a real app screen', () => {
    const screens = ['/dashboard', '/history', '/roadmap', '/account'];
    for (const t of CATALOGUE_TYPES) {
      const e = catalogueEntry(t, ctx, NOW);
      if (e.inApp.action?.kind === 'route') expect(screens, t).toContain(e.inApp.action.target);
      if (e.push) expect(screens, t).toContain(e.push.link);
    }
  });
});
