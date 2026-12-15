/**
 * Client-side sanity check of the admin token from POST /v1/admin/login. It cannot verify the
 * signature (the server does that on every request); it only drops tokens that are obviously
 * unusable, such as expired ones or the old unsigned "maya-admin-portal-v1:" format.
 */
export function isUsableAdminToken(token: string | null | undefined, nowMs: number = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    return claims?.role === 'admin' && typeof claims.exp === 'number' && claims.exp * 1000 > nowMs;
  } catch {
    return false;
  }
}
