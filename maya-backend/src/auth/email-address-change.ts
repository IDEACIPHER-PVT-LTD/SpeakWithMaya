const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** True when `after` is a valid address that differs from `before` (case and spaces ignored): a new address gets the welcome email. */
export function isNewAddress(before: string | null | undefined, after: string | null | undefined): boolean {
  const a = (after ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(a)) return false;
  return a !== (before ?? '').trim().toLowerCase();
}
