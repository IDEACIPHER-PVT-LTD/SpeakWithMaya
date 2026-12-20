/**
 * Web account deletion (Google Play's "delete without the app" requirement), using the same
 * backend endpoints as the app:
 *   POST /v1/auth/otp/send    { phoneNumber, isLoginMode: true }   (login mode: never creates an account)
 *   POST /v1/auth/otp/verify  { phoneNumber, code, isLoginMode: true } → { accessToken }
 *   DELETE /v1/auth/me        Authorization: Bearer <accessToken>   (also cancels billing, removes recordings)
 * The browser calls the API directly so the backend's per-IP limits apply per visitor.
 * The token lives only in memory for this one action.
 */

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_MAYA_API_URL || "https://api.speakwithmaya.com"
).replace(/\/+$/, "");

export const NETWORK_MESSAGE = "We couldn't connect. Please check your internet connection and try again.";
export const GENERIC_MESSAGE = "Something went wrong. Please try again, or email us to delete your account.";
const EXPIRED_MESSAGE = "Your verification has expired. Please start again.";

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type SendResult =
  | { kind: "sent" }
  | { kind: "not_registered" }
  | { kind: "not_allowed" }
  | { kind: "error"; message: string };
export type VerifyResult = { kind: "verified"; token: string } | { kind: "error"; message: string };
export type DeleteResult = { kind: "deleted" } | { kind: "error"; message: string };

/** "0771234567", "771234567", "+94 77 123 4567" → "+94771234567". Other countries need their "+code". */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  let e164: string;
  if (trimmed.startsWith("+")) e164 = `+${digits}`;
  else if (digits.startsWith("94") && digits.length === 11) e164 = `+${digits}`;
  else if (digits.startsWith("0") && digits.length === 10) e164 = `+94${digits.slice(1)}`;
  else if (digits.length === 9) e164 = `+94${digits}`;
  else return null;
  const n = e164.length - 1;
  return n >= 9 && n <= 15 ? e164 : null;
}

const TECHNICAL = /exception|error\b|internal|stack|\bat \w|\.(js|ts|swift|kt):\d|undefined|null|[{}<>]|bearer|token/i;

/** A backend message that reads as a sentence for people is shown; anything technical is replaced. */
function userText(message: unknown, fallback: string): string {
  const text = (Array.isArray(message) ? message.join(" ") : typeof message === "string" ? message : "").trim();
  if (!text || TECHNICAL.test(text) || text.length > 200) return fallback;
  return text;
}

async function call(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> } | null> {
  try {
    const res = await fetchFn(url, init);
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    return { ok: res.ok, status: res.status, body };
  } catch {
    return null; // network failure, CORS, timeout
  }
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function sendDeletionCode(api: string, phone: string, fetchFn: FetchFn = fetch): Promise<SendResult> {
  const res = await call(fetchFn, `${api}/v1/auth/otp/send`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: phone, isLoginMode: true }),
  });
  if (!res) return { kind: "error", message: NETWORK_MESSAGE };
  if (!res.ok) return { kind: "error", message: userText(res.body.message, GENERIC_MESSAGE) };
  // Admin test numbers sign in without a code; never act on that here.
  if (res.body.isTestAccount) return { kind: "not_allowed" };
  if (res.body.notRegistered) return { kind: "not_registered" };
  if (res.body.success === false) return { kind: "error", message: userText(res.body.message, GENERIC_MESSAGE) };
  return { kind: "sent" };
}

export async function verifyDeletionCode(
  api: string,
  phone: string,
  code: string,
  fetchFn: FetchFn = fetch,
): Promise<VerifyResult> {
  const res = await call(fetchFn, `${api}/v1/auth/otp/verify`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: phone, code, isLoginMode: true }),
  });
  if (!res) return { kind: "error", message: NETWORK_MESSAGE };
  if (!res.ok) return { kind: "error", message: userText(res.body.message, "That code didn't work. Please try again.") };
  const token = typeof res.body.accessToken === "string" ? res.body.accessToken : "";
  if (!token) return { kind: "error", message: GENERIC_MESSAGE };
  return { kind: "verified", token };
}

export async function deleteAccount(api: string, token: string, fetchFn: FetchFn = fetch): Promise<DeleteResult> {
  const res = await call(fetchFn, `${api}/v1/auth/me`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res) return { kind: "error", message: NETWORK_MESSAGE };
  if (res.status === 401 || res.status === 403) return { kind: "error", message: EXPIRED_MESSAGE };
  if (!res.ok) return { kind: "error", message: GENERIC_MESSAGE };
  return { kind: "deleted" };
}
