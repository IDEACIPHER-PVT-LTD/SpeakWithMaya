/**
 * Runs `fn` once there is a sign-in token: at once if there is one, otherwise when the saved
 * sign-in finishes loading (a notification tap can start the app before that). Gives up after
 * `timeoutMs` so a signed-out device doesn't keep listening.
 */
export function runWhenSignedIn(
  getToken: () => string | null | undefined,
  subscribe: (listener: () => void) => () => void,
  fn: () => void,
  timeoutMs = 30_000,
): void {
  if (getToken()) {
    fn();
    return;
  }
  let done = false;
  const finish = () => {
    done = true;
    unsubscribe();
    clearTimeout(timer);
  };
  const unsubscribe = subscribe(() => {
    if (done || !getToken()) return;
    finish();
    fn();
  });
  const timer = setTimeout(() => {
    if (!done) finish();
  }, timeoutMs);
}
