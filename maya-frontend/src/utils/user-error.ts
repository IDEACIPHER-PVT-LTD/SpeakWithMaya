/**
 * Turns any thrown error into text that is safe to show a learner.
 *
 * Raw errors from fetch, the native layer or the JS engine
 * (e.g. "FetchRequestCanceledException ... NativeResponse.swift:63") must never reach the UI:
 * - network / timeout / cancelled requests → NETWORK_ERROR_MESSAGE
 * - other technical text (exceptions, stack frames, status codes, JSON parse errors) → the caller's fallback
 * - plain sentences written for users (e.g. backend validation messages) are kept as they are.
 */
export const NETWORK_ERROR_MESSAGE = "We couldn't connect. Please check your internet connection and try again.";
export const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.';

const NETWORK_PATTERNS: RegExp[] = [
  /fetch failed/i,
  /failed to fetch/i,
  /network ?request failed/i,
  /networkerror/i,
  /network (error|connection)/i,
  /load failed/i,
  /request has been cancel+ed/i,
  /fetchrequestcancel+edexception/i,
  /\baborted?\b/i,
  /aborterror/i,
  /timed? ?out/i,
  /timeout/i,
  /socket/i,
  /ECONN(REFUSED|RESET|ABORTED)/i,
  /ENOTFOUND|EAI_AGAIN/i,
  /internet connection appears to be offline/i,
];

const TECHNICAL_PATTERNS: RegExp[] = [
  /\b[A-Z][A-Za-z]*(Exception|Error)\b/, // TypeError, FetchRequestCanceledException, ...
  /\bat [\w$.<>]+ \(/, // stack frame "at fn ("
  /\.(swift|kt|java|m|mm|js|ts|tsx):\d+/i, // file:line
  /\bstatus code\b/i,
  /^\s*\d{3}\b/, // "500 ...", "404 Not Found"
  /internal server error/i,
  /unexpected token/i,
  /\bJSON\b/,
  /\bundefined\b|\bnull\b|\[object \w+\]/,
  /is not a function|cannot read propert/i,
  /[{}<>]/, // raw JSON / HTML
];

function extractMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return '';
}

export function isNetworkErrorText(text: string): boolean {
  return NETWORK_PATTERNS.some((re) => re.test(text));
}

export function isTechnicalErrorText(text: string): boolean {
  return TECHNICAL_PATTERNS.some((re) => re.test(text));
}

export function toUserMessage(err: unknown, fallback: string = GENERIC_ERROR_MESSAGE): string {
  const text = extractMessage(err).trim();
  if (!text) return fallback;
  if (isNetworkErrorText(text)) return NETWORK_ERROR_MESSAGE;
  if (isTechnicalErrorText(text)) return fallback;
  return text;
}

/**
 * Text AlertHost shows. Error and warning text for learners never carries raw technical errors;
 * admin pages keep the raw text for staff.
 */
export function displayMessage(
  message: string,
  type: 'success' | 'error' | 'warning' | 'info',
  isAdminRoute: boolean,
): string {
  if (isAdminRoute || (type !== 'error' && type !== 'warning')) return message;
  return toUserMessage(message);
}
