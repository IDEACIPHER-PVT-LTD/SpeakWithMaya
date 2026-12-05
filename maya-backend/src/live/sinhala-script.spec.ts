import { describe, it, expect } from 'vitest';
import { hasForeignIndicScript, toSinhalaScript } from './sinhala-script.js';

describe('toSinhalaScript', () => {
  it('fixes the real transcripts from 2026-12-05 calls', () => {
    expect(toSinhalaScript('මම කොහොమද ඒකට උത്തരം දෙන්න ඕన? මට തേരെന്നෑනේ.')).toBe('මම කොහොමද ඒකට උත්තරං දෙන්න ඕන? මට තේරෙන්නෑනේ.');
    expect(toSinhalaScript('මම එහෙම රෙസ്റ്റോറന്റ് වලට ගිහින් නැහැ.')).toBe('මම එහෙම රෙස්ටෝරන්ට් වලට ගිහින් නැහැ.');
  });

  it('maps Malayalam chillu letters and keeps virama', () => {
    expect(toSinhalaScript('അവൻ')).toBe('අවන්');
  });

  it('leaves Sinhala, English, digits and punctuation unchanged', () => {
    const text = 'Hello there, ආයුබෝවන්! 123 - ok?';
    expect(toSinhalaScript(text)).toBe(text);
    expect(hasForeignIndicScript(text)).toBe(false);
  });

  it('converts Indic digits and drops marks with no Sinhala counterpart', () => {
    expect(toSinhalaScript('൧൨')).toBe('12');
    expect(toSinhalaScript('क़')).toBe('ක'); // nukta dropped
  });

  it('detects foreign Indic letters', () => {
    expect(hasForeignIndicScript('මට തേരെ')).toBe(true);
    expect(hasForeignIndicScript('மண்')).toBe(true);
  });
});
