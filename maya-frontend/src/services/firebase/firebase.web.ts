/** Web: React Native Firebase does not run in the browser. Web analytics goes through GTM. */
export function initFirebase(): void {}

export function logFirebaseEvent(_name: string, _params?: Record<string, unknown>): void {}

export function setFirebaseUserId(_userId: string | null): void {}

export function recordFirebaseError(_error: unknown, _context?: string): void {}
