/**
 * Picks the event fields that may go to Firebase Analytics.
 *
 * The web events also carry personal data for the ad platforms (name, email, phone in
 * `user_data`). Google's terms forbid sending personal data to Firebase/Google Analytics,
 * so this is an allowlist: anything not named here is dropped.
 */
const ALLOWED_PARAMS = new Set([
  'plan_name',
  'content_name',
  'content_type',
  'billing_period',
  'value',
  'currency',
  'transaction_id',
  'session_id',
  'session_duration',
  'method',
]);

/** Firebase limits: 100 characters per string value (and at most 25 parameters). */
const MAX_STRING_LENGTH = 100;

export function toFirebaseParams(params: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!ALLOWED_PARAMS.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'string' && value !== '') {
      out[key] = value.slice(0, MAX_STRING_LENGTH);
    }
  }
  return out;
}

/**
 * Firebase reserves some event names for its own automatic events (`session_start` is its app
 * session), and rejects them from code. Our practice-session events are renamed for Firebase only;
 * GTM on the web keeps the original names.
 */
const RENAMED_EVENTS: Record<string, string> = {
  session_start: 'practice_session_start',
  session_complete: 'practice_session_complete',
};

export function toFirebaseEventName(name: string): string {
  return RENAMED_EVENTS[name] ?? name;
}
