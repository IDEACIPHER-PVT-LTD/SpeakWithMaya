import { describe, expect, it } from 'vitest';
import { applyTextOverride, countedWordProblems, fillTemplate, textCatalogue, textKeyFor, textVars, unknownPlaceholders, type TextOverride } from './notification-texts.js';

const NOW = new Date('2026-12-13T10:00:00Z');
const info = (key: string) => textCatalogue(NOW).find((t) => t.key === key)!;

describe('textCatalogue', () => {
  it('lists every automatic message except the two the admin types each time', () => {
    const keys = textCatalogue(NOW).map((t) => t.key);
    expect(keys).toHaveLength(25);
    expect(keys).not.toContain('new_conversations');
    expect(keys).not.toContain('maintenance');
    expect(keys).toEqual(expect.arrayContaining(['daily_reminder', 'streak_risk', 'winback_3d', 'weekly_summary', 'weekly_summary_empty', 'payment_failed']));
  });

  it('shows the code text with placeholders where the numbers go', () => {
    const streak = info('streak_risk');
    expect(streak.defaults.si.title).toBe('ඔයාගේ දවස් {streak}ක streak එක නැති කරගන්න එපා! 🔥');
    expect(streak.defaults.en?.title).toBe("Don't lose your {streak}-day streak! 🔥");
    expect(streak.placeholders).toEqual(['streak', 'streakText']);
    const level = info('level_complete');
    expect(level.defaults.si.body).toBe('නියම වැඩක්! දැන් Level {nextLevel} open, {nextLevelTitle} ගැන කතා කරමු.');
    expect(level.placeholders).toEqual(['level', 'nextLevel', 'nextLevelTitle']);
    expect(info('weekly_summary').defaults.en?.body).toContain('{daysText}, {minutesText}!');
    expect(info('intro_ending').placeholders).toEqual(['date', 'price']);
  });

  it('every message has Sinhala and English, with English counts that bring their own word', () => {
    for (const t of textCatalogue(NOW)) {
      expect(t.langs, t.key).toEqual(['si', 'en']);
      expect(t.defaults.en?.title, t.key).toBeTruthy();
    }
    expect(info('first_call_done').defaults.en).toEqual({ title: 'Your first chat is done! 🎉', body: 'See how it went in your feedback.' });
    expect(info('level_complete').defaults.en?.body).toBe("Great work! Level {nextLevel} is open, so let's talk about {nextLevelTitle}.");
    expect(info('minutes_back').defaults.en?.body).toBe('You have {minutesText} again today. Shall we pick up where you left off?');
    expect(info('streak_milestone').defaults.en?.title).toBe('{streak}-day streak! 🔥');
    expect(info('streak_milestone').placeholders).toEqual(['streak', 'streakText']);
  });

  it('never lets billing messages be turned off', () => {
    expect(info('payment_failed').canTurnOff).toBe(false);
    expect(info('intro_ending').canTurnOff).toBe(false);
    expect(info('week_away').canTurnOff).toBe(true);
    expect(info('upgrade_intro').canTurnOff).toBe(true);
  });
});

describe('fillTemplate and unknownPlaceholders', () => {
  it('fills known placeholders and leaves missing ones empty', () => {
    expect(fillTemplate('දවස් {streak}ක {x} {date}', { streak: 7, date: undefined })).toBe('දවස් 7ක {x} ');
  });

  it('names placeholders that the message cannot fill', () => {
    expect(unknownPlaceholders('Hi {streak} {price} {streak}', ['streak'])).toEqual(['price']);
    expect(unknownPlaceholders('No braces here', [])).toEqual([]);
  });
});

describe('textKeyFor', () => {
  it('maps in-app types to their text key, splitting the weekly report by whether there was practice', () => {
    expect(textKeyFor('streak_milestone', {})).toBe('streak_milestone');
    expect(textKeyFor('weekly_report', { week: { days: 2, minutes: 12, xp: 0, practisedDays: [], from: '', to: '' } })).toBe('weekly_summary');
    expect(textKeyFor('weekly_report', { week: { days: 0, minutes: 0, xp: 0, practisedDays: [], from: '', to: '' } })).toBe('weekly_summary_empty');
    expect(textKeyFor('maintenance', {})).toBeNull();
    expect(textKeyFor('admin_test', {})).toBeNull();
  });
});

describe('applyTextOverride', () => {
  const content = { title: 'old', body: 'old body' };
  const push = { title: 'old', body: 'old body', link: '/dashboard' };
  const ov = (o: Partial<TextOverride>): TextOverride => ({ key: 'streak_risk', enabled: true, si: null, en: null, updatedAt: null, ...o });

  it('replaces the in-app text and the push in the learner language, with numbers filled', () => {
    const both = ov({ si: { title: '{streak} si', body: 'b si' }, en: { title: '{streak} en', body: 'b en' } });
    const en = applyTextOverride('streak_risk', both, { streak: 4 }, content, push, 'en');
    expect(en.content).toEqual({ title: '4 en', body: 'b en' });
    expect(en.push).toEqual({ title: '4 en', body: 'b en', link: '/dashboard' });
    const si = applyTextOverride('streak_risk', both, { streak: 4 }, content, push, 'si');
    expect(si.content).toEqual({ title: '4 si', body: 'b si' });
    expect(si.push?.title).toBe('4 si');
  });

  it('keeps the code text of a language that was not edited', () => {
    const r = applyTextOverride('streak_risk', ov({ si: { title: 'si', body: 'si' } }), { streak: 4 }, content, push, 'en');
    expect(r.push).toEqual(push);
    expect(r.content).toEqual(content);
  });

  it('leaves the English weekly card alone and only changes the push', () => {
    const r = applyTextOverride('weekly_summary', ov({ key: 'weekly_summary', si: { title: 'week {days}', body: '{minutes}' } }), { days: 3, minutes: 40 }, content, push, 'si');
    expect(r.content).toEqual(content);
    expect(r.push?.title).toBe('week 3');
  });
});

describe('English counted words', () => {
  it('the English defaults use placeholders that bring their own word', () => {
    expect(info('winback_3d').defaults.en?.body).toContain("It's been {daysAwayText} since we last chatted");
    expect(info('streak_risk').defaults.en?.body).toContain('{streakText} of practice in a row!');
    expect(info('weekly_summary').placeholders).toEqual(expect.arrayContaining(['days', 'daysText', 'minutes', 'minutesText']));
  });

  it('fills them as "1 day" and "3 days"', () => {
    expect(fillTemplate('{daysText}, {minutesText}', textVars('weekly_summary', { week: { days: 1, minutes: 25, xp: 0, practisedDays: [], from: '', to: '' } }))).toBe('1 day, 25 minutes');
    expect(fillTemplate('{daysAwayText} · {streakText}', textVars('winback_3d', { daysAway: 3, streak: 1 }))).toBe('3 days · 1 day');
    expect(fillTemplate('{minutesText}', textVars('weekly_summary', { week: { days: 2, minutes: 1, xp: 0, practisedDays: [], from: '', to: '' } }))).toBe('1 minute');
  });

  it('finds English that writes the word after the number itself', () => {
    expect(countedWordProblems('{days} days and {minutes} minute')).toEqual([
      { wrote: '{days} days', use: '{daysText}' },
      { wrote: '{minutes} minute', use: '{minutesText}' },
    ]);
    expect(countedWordProblems('{streak}-day streak, {daysText}')).toEqual([]);
    expect(countedWordProblems('{daysAway} Days')).toEqual([{ wrote: '{daysAway} Days', use: '{daysAwayText}' }]);
  });
});
