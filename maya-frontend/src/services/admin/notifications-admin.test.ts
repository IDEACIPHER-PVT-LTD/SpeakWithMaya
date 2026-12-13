import { describe, expect, it } from 'vitest';
import { audienceSummary, buildAudience, textStatus, unknownPlaceholders, type AdminTextItem } from './notifications-admin';

const item = (o: Partial<AdminTextItem> = {}): AdminTextItem => ({
  key: 'streak_risk',
  label: 'Streak at risk',
  when: '',
  category: 'reminders',
  canTurnOff: true,
  langs: ['si', 'en'],
  defaults: { si: { title: 't', body: 'b' } },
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
