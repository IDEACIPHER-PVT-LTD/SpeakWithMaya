const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Same wording as the create-account form, so the app and the server say the same thing. */
export const EMAIL_REQUIRED_MESSAGE = 'Please enter your email address.';
export const EMAIL_INVALID_MESSAGE = 'Please enter a valid email address (e.g. name@example.com).';
export const EMAIL_TAKEN_MESSAGE = 'This email is already used by another account. Please use a different email.';

/** The stored form of an address: trimmed and lowercased, so one inbox is one address. */
export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

export function isValidEmail(email: string | null | undefined): boolean {
  return EMAIL_RE.test(normalizeEmail(email));
}

/** True when `after` is a valid address that differs from `before` (case and spaces ignored): a new address gets the welcome email. */
export function isNewAddress(before: string | null | undefined, after: string | null | undefined): boolean {
  const a = normalizeEmail(after);
  if (!EMAIL_RE.test(a)) return false;
  return a !== normalizeEmail(before);
}

/** Escapes LIKE wildcards so an address is matched literally by a case-insensitive ILIKE. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Whether `email` belongs to an account other than the learner's own. Accounts that already
 * shared an address before this rule are left as they are; only new sign-ups and changes are checked.
 */
export function isTakenBy(
  rows: { id: string; email?: string | null; phone_number?: string | null }[],
  email: string,
  self: { userId?: string; phones?: string[] },
): boolean {
  const want = normalizeEmail(email);
  return rows.some(
    (r) =>
      normalizeEmail(r.email) === want &&
      r.id !== self.userId &&
      !(r.phone_number && self.phones?.includes(r.phone_number)),
  );
}

/** Postgres unique-violation code (the profiles email index added in migration 047). */
export const UNIQUE_VIOLATION = '23505';
