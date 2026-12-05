/**
 * @google/genai 3.x changed the default Gemini Developer API version to `v1`, but the Live API
 * (and some model aliases/features we use) are only served on `v1beta` (docs/facts.md,
 * "Gemini 4 Live"). Every GoogleGenAI client pins this so the SDK upgrade changes nothing.
 */
export const GENAI_API_VERSION = 'v1beta';
