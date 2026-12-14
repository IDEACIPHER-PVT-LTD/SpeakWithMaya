import { describe, expect, it } from 'vitest';
import { EMAIL_FROM, emailLine, SYSTEM_MESSAGES, maintenanceWindow, audienceSummary, buildAudience, hourLabel, recurringProblem, scheduleSummary, languagesSent, progressLine, textCounts, textStatus, unknownPlaceholders, type AdminTextItem } from './notifications-admin';

const item = (o: Partial<AdminTextItem> = {}): AdminTextItem => ({
  key: 'streak_risk',
  label: 'Streak at risk',
  when: '',
  category: 'reminders',
  canTurnOff: true,
  langs: ['si', 'en'],
  defaults: { si: { title: 't', body: 'b' }, en: { title: 't', body: 'b' } },
  placeholders: ['streak'],
  override: null,
  ...o,
});

describe('textStatus', () => {
  it('is default with no saved version, edited with text, off when turned off', () => {
    expect(textStatus(item())).toBe('default');
    expect(textStatus(item({ override: { key: 'k', enabled: true, si: { title: 'a', body: 'b' }, en: null, updatedAt: null } }))).toBe('edited');
    expect(textStatus(item({ override: { key: 'k', enabled: false, si: null, en: null, updatedAt: null } }))).toBe('off');
  });
});

describe('unknownPlaceholders', () => {
  it('names placeholders the message cannot fill', () => {
    expect(unknownPlaceholders('{streak} {price} {price}', ['streak'])).toEqual(['price']);
  });
});

describe('buildAudience', () => {
  it('builds each audience and checks the days and phone', () => {
    expect(buildAudience({ who: 'all', plan: 'starter', days: '', phone: '' })).toEqual({ kind: 'all', plan: 'starter' });
    expect(buildAudience({ who: 'active', plan: 'all', days: '7', phone: '' })).toEqual({ kind: 'active', days: 7, plan: 'all' });
    expect(buildAudience({ who: 'inactive', plan: 'all', days: '0', phone: '' })).toBe('Days must be a whole number from 1 to 365.');
    expect(buildAudience({ who: 'inactive', plan: 'all', days: '2.5', phone: '' })).toBe('Days must be a whole number from 1 to 365.');
    expect(buildAudience({ who: 'user', plan: 'all', days: '', phone: ' 077 123 4567 ' })).toEqual({ kind: 'user', phone: '077 123 4567' });
    expect(buildAudience({ who: 'user', plan: 'all', days: '', phone: 'abc' })).toBe('Type the learner’s phone number.');
  });
});

describe('audienceSummary', () => {
  it('reads as plain English', () => {
    expect(audienceSummary({ kind: 'all', plan: 'all' })).toBe('All learners');
    expect(audienceSummary({ kind: 'active', days: 7, plan: 'premium' })).toBe('Premium learners active in the last 7 days');
    expect(audienceSummary({ kind: 'inactive', days: 1, plan: 'starter' })).toBe('Starter learners away 1+ day');
    expect(audienceSummary({ kind: 'user', userId: 'x' })).toBe('One learner');
  });
});

describe('progressLine', () => {
  it('shows only the parts that apply', () => {
    expect(progressLine({ learners: 500, delivered: 500, waiting: 0, failed: 0, expired: 0 })).toBe('500 of 500 reached');
    expect(progressLine({ learners: 500, delivered: 118, waiting: 380, failed: 2, expired: 0 })).toBe('118 of 500 reached · 380 waiting · 2 failed');
    expect(progressLine({ learners: 3, delivered: 1, waiting: 0, failed: 0, expired: 2 })).toBe('1 of 3 reached · 2 dropped after 7 days');
  });
});

describe('textCounts', () => {
  it('counts the automatic messages: all, on, edited, off, and per group', () => {
    const edited = { key: 'k', enabled: true, si: { title: 'a', body: 'b' }, en: null, updatedAt: null };
    const off = { ...edited, enabled: false };
    const c = textCounts([
      item(),
      item({ category: 'progress', override: edited }),
      item({ category: 'progress', override: off }),
      item({ category: 'transactional' }),
    ]);
    expect(c).toEqual({ total: 4, on: 3, edited: 1, off: 1, byCategory: { reminders: 1, progress: 2, transactional: 1, offers: 0 } });
  });
});

describe('languagesSent', () => {
  it('Sinhala, English, or both by country', () => {
    expect(languagesSent('si')).toEqual(['si']);
    expect(languagesSent('en')).toEqual(['en']);
    expect(languagesSent('country')).toEqual(['si', 'en']);
  });
});


describe('maintenanceWindow', () => {
  it('reads Colombo times and gives the start and end with the +05:30 offset', () => {
    expect(maintenanceWindow('2026-12-20 22:00', '2026-12-20 23:30')).toEqual({ startsAt: '2026-12-20T22:00:00+05:30', endsAt: '2026-12-20T23:30:00+05:30' });
  });

  it('says what to fix', () => {
    expect(maintenanceWindow('20 Dec 10pm', '2026-12-20 23:30')).toBe('Write the start as YYYY-MM-DD HH:MM, for example 2026-12-20 22:00.');
    expect(maintenanceWindow('2026-12-20 22:00', '')).toBe('Write the end as YYYY-MM-DD HH:MM, for example 2026-12-20 22:00.');
    expect(maintenanceWindow('2026-12-20 22:00', '2026-12-20 21:00')).toBe('The end must be after the start.');
    expect(maintenanceWindow('2026-02-30 22:00', '2026-03-01 01:00')).toBe('Write the start as YYYY-MM-DD HH:MM, for example 2026-12-20 22:00.');
  });
});

describe('SYSTEM_MESSAGES', () => {
  it('lists each message once, each with why it is not edited here', () => {
    const keys = SYSTEM_MESSAGES.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const m of SYSTEM_MESSAGES) expect(m.why, m.key).toBeTruthy();
    expect(keys).not.toContain('new_conversations'); // the same as Send message
    expect(SYSTEM_MESSAGES.find((m) => m.key === 'maintenance')?.why).toContain('Maintenance & SMS');
  });
});

describe('scheduleSummary and hourLabel', () => {
  it('says when it goes in plain words', () => {
    expect(hourLabel(8)).toBe('8 AM');
    expect(hourLabel(12)).toBe('12 PM');
    expect(hourLabel(18)).toBe('6 PM');
    expect(scheduleSummary({ frequency: 'daily', hour: 18, weekday: null, monthDay: null })).toBe('Every day at 6 PM');
    expect(scheduleSummary({ frequency: 'weekly', hour: 9, weekday: 1, monthDay: null })).toBe('Every Monday at 9 AM');
    expect(scheduleSummary({ frequency: 'monthly', hour: 10, weekday: null, monthDay: 1 })).toBe('Every month on the 1st at 10 AM');
    expect(scheduleSummary({ frequency: 'monthly', hour: 10, weekday: null, monthDay: 22 })).toBe('Every month on the 22nd at 10 AM');
    expect(scheduleSummary({ frequency: 'monthly', hour: 10, weekday: null, monthDay: 13 })).toBe('Every month on the 13th at 10 AM');
  });
});

describe('recurringProblem', () => {
  const ok = {
    name: 'Evening',
    si: { title: 'අද', body: 'chat' },
    en: { title: 'Today', body: 'chat' },
    frequency: 'weekly' as const,
    weekday: 1 as number | null,
    monthDay: '' as string,
  };
  it('is null when everything is filled in', () => {
    expect(recurringProblem(ok)).toBeNull();
  });
  it('says what is missing', () => {
    expect(recurringProblem({ ...ok, name: ' ' })).toBe('Give it a name, so you can find it in the list.');
    expect(recurringProblem({ ...ok, si: { title: '', body: 'x' } })).toBe('Write the Sinhala title and message.');
    expect(recurringProblem({ ...ok, en: { title: 'x', body: ' ' } })).toBe('Write the English title and message.');
    expect(recurringProblem({ ...ok, weekday: null })).toBe('Pick the day of the week.');
    expect(recurringProblem({ ...ok, frequency: 'monthly', monthDay: '31' })).toBe('Pick a day of the month from 1 to 28.');
    expect(recurringProblem({ ...ok, frequency: 'monthly', monthDay: '15' })).toBeNull();
  });
});

describe('emailLine', () => {
  it('says how the emails of a send went, leaving out what is zero', () => {
    expect(emailLine({ queued: 0, sent: 120, skipped: 30, failed: 0 })).toBe('Email: 120 sent · 30 not sent (no address, turned off or limit reached)');
    expect(emailLine({ queued: 5, sent: 1, skipped: 0, failed: 2 })).toBe('Email: 1 sent · 5 waiting · 2 failed');
  });

  it('says when nothing has gone yet', () => {
    expect(emailLine({ queued: 0, sent: 0, skipped: 0, failed: 0 })).toBe('Email: none yet');
  });

  it('news comes from newsletter@ and offers from marketing@', () => {
    expect(EMAIL_FROM).toEqual({ news: 'newsletter@speakwithmaya.com', offer: 'marketing@speakwithmaya.com' });
  });
});
