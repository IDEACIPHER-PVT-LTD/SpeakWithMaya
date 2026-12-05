/**
 * Gemini's speech recognition sometimes writes Sinhala speech partly in another Indic alphabet,
 * e.g. "මට තേരെന്නෑනේ" (Malayalam letters inside Sinhala). The words were heard correctly, only
 * the script is wrong. These alphabets share one letter system with Sinhala, and Unicode lays out
 * the Indian blocks (Devanagari ... Malayalam) in the same order, so one table keyed by the
 * position inside the block maps all of them to the matching Sinhala letter.
 *
 * Sinhala itself (U+0D80-U+0DFF) does not follow that layout, hence the explicit table.
 * The app only speaks Sinhala and English, so any Indic letter in a transcript is a script slip.
 */

// Indic blocks that share the ISCII-derived layout (each 0x80 long).
const INDIC_BLOCK_STARTS = [0x0900, 0x0980, 0x0a00, 0x0a80, 0x0b00, 0x0b80, 0x0c00, 0x0c80, 0x0d00];

// Position inside an Indic block -> Sinhala text. Missing positions are dropped.
const OFFSET_TO_SINHALA: Record<number, string> = {
  0x02: 'ං', // anusvara  ං
  0x03: 'ඃ', // visarga   ඃ
  // independent vowels
  0x05: 'අ', // a   අ
  0x06: 'ආ', // aa  ආ
  0x07: 'ඉ', // i   ඉ
  0x08: 'ඊ', // ii  ඊ
  0x09: 'උ', // u   උ
  0x0a: 'ඌ', // uu  ඌ
  0x0b: 'ඍ', // r   ඍ
  0x0e: 'එ', // short e (Dravidian)  එ
  0x0f: 'ඒ', // e   ඒ
  0x10: 'ඓ', // ai  ඓ
  0x12: 'ඔ', // short o (Dravidian)  ඔ
  0x13: 'ඕ', // o   ඕ
  0x14: 'ඖ', // au  ඖ
  // consonants
  0x15: 'ක', // ka  ක
  0x16: 'ඛ', // kha ඛ
  0x17: 'ග', // ga  ග
  0x18: 'ඝ', // gha ඝ
  0x19: 'ඞ', // nga ඞ
  0x1a: 'ච', // ca  ච
  0x1b: 'ඡ', // cha ඡ
  0x1c: 'ජ', // ja  ජ
  0x1d: 'ඣ', // jha ඣ
  0x1e: 'ඤ', // nya ඤ
  0x1f: 'ට', // tta ට
  0x20: 'ඨ', // ttha ඨ
  0x21: 'ඩ', // dda ඩ
  0x22: 'ඪ', // ddha ඪ
  0x23: 'ණ', // nna ණ
  0x24: 'ත', // ta  ත
  0x25: 'ථ', // tha ථ
  0x26: 'ද', // da  ද
  0x27: 'ධ', // dha ධ
  0x28: 'න', // na  න
  0x29: 'න', // nnna (Tamil ன, Malayalam ഩ) -> න
  0x2a: 'ප', // pa  ප
  0x2b: 'ඵ', // pha ඵ
  0x2c: 'බ', // ba  බ
  0x2d: 'භ', // bha භ
  0x2e: 'ම', // ma  ම
  0x2f: 'ය', // ya  ය
  0x30: 'ර', // ra  ර
  0x31: 'ර', // rra (Tamil ற, Malayalam റ) -> ර
  0x32: 'ල', // la  ල
  0x33: 'ළ', // lla ළ
  0x34: 'ළ', // llla (Tamil ழ, Malayalam ഴ) -> ළ
  0x35: 'ව', // va  ව
  0x36: 'ශ', // sha ශ
  0x37: 'ෂ', // ssa ෂ
  0x38: 'ස', // sa  ස
  0x39: 'හ', // ha  හ
  // dependent vowel signs
  0x3e: 'ා', // aa  ා
  0x3f: 'ි', // i   ි
  0x40: 'ී', // ii  ී
  0x41: 'ු', // u   ු
  0x42: 'ූ', // uu  ූ
  0x43: 'ෘ', // r   ෘ
  0x46: 'ෙ', // short e sign  ෙ
  0x47: 'ේ', // e sign        ේ
  0x48: 'ෛ', // ai sign       ෛ
  0x4a: 'ො', // short o sign  ො
  0x4b: 'ෝ', // o sign        ෝ
  0x4c: 'ෞ', // au sign       ෞ
  0x4d: '්', // virama        ්
  // digits
  0x66: '0', 0x67: '1', 0x68: '2', 0x69: '3', 0x6a: '4', 0x6b: '5', 0x6c: '6', 0x6d: '7', 0x6e: '8', 0x6f: '9',
};

// Malayalam chillu letters (consonant with built-in virama)
const MALAYALAM_CHILLU: Record<number, string> = {
  0x0d7a: 'ණ්', // ൺ -> ණ්
  0x0d7b: 'න්', // ൻ -> න්
  0x0d7c: 'ර්', // ർ -> ර්
  0x0d7d: 'ල්', // ൽ -> ල්
  0x0d7e: 'ළ්', // ൾ -> ළ්
  0x0d7f: 'ක්', // ൿ -> ක්
};

const INDIC_RE = /[ऀ-ൿ]/;

function indicBlockStart(code: number): number | null {
  for (const start of INDIC_BLOCK_STARTS) if (code >= start && code < start + 0x80) return start;
  return null;
}

/** True if the text has letters from another Indic alphabet (not Sinhala). */
export function hasForeignIndicScript(text: string): boolean {
  return INDIC_RE.test(text);
}

/**
 * Rewrites letters from other Indic alphabets as the matching Sinhala letters; anything in those
 * blocks without a Sinhala counterpart is dropped. All other characters are kept unchanged.
 */
export function toSinhalaScript(text: string): string {
  if (!text || !INDIC_RE.test(text)) return text;
  // Malayalam spellings that letter-by-letter mapping gets wrong: റ്റ is a "t" sound and ന്റ is
  // "nt" (e.g. റെസ്റ്റോറന്റ് "restaurant"). Rewritten first; Sinhala output passes the loop unchanged.
  const pre = text
    .replace(/റ്റ/g, 'ට') // റ്റ -> ට
    .replace(/ന്റ/g, 'න්ට'); // ന്റ -> න්ට
  let out = '';
  for (const ch of pre) {
    const code = ch.codePointAt(0)!;
    const chillu = MALAYALAM_CHILLU[code];
    if (chillu) {
      out += chillu;
      continue;
    }
    const start = indicBlockStart(code);
    if (start === null) {
      out += ch;
      continue;
    }
    out += OFFSET_TO_SINHALA[code - start] ?? '';
  }
  return out;
}
