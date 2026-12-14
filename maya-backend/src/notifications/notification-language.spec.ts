import { describe, expect, it } from 'vitest';
import { LANGUAGE_MODES, isSriLankanPhone, languageFor } from './notification-language.js';

describe('languageFor', () => {
  it('gives everyone Sinhala or everyone English when the admin picked one', () => {
    expect(languageFor('si', '+447700900123')).toBe('si');
    expect(languageFor('en', '+94771234567')).toBe('en');
  });

  it('by country: Sri Lankan numbers get Sinhala, everyone else English', () => {
    expect(languageFor('country', '+94771234567')).toBe('si');
    expect(languageFor('country', '0771234567')).toBe('si');
    expect(languageFor('country', '94771234567')).toBe('si');
    expect(languageFor('country', '+447700900123')).toBe('en');
    expect(languageFor('country', '+61412345678')).toBe('en');
  });

  it('by country: a learner with no phone number gets English', () => {
    expect(languageFor('country', null)).toBe('en');
    expect(languageFor('country', '')).toBe('en');
  });

  it('lists the three modes, Sinhala first', () => {
    expect(LANGUAGE_MODES).toEqual(['si', 'en', 'country']);
  });
});

describe('isSriLankanPhone', () => {
  it('ignores spaces and dashes', () => {
    expect(isSriLankanPhone('+94 77 123-4567')).toBe(true);
    expect(isSriLankanPhone('+1 555 123 4567')).toBe(false);
  });
});
