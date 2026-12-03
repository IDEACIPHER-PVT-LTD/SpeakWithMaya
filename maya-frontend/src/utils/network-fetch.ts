/**
 * Installs a lightweight global fetch wrapper that:
 * 1. Enforces a 15s AbortController timeout when no signal is provided (preventing infinite hangs on stalled Wi-Fi).
 * 2. Retries idempotent GET requests once on network/timeout errors (recovering from stale keep-alive sockets).
 */
let installed = false;

export function installResilientFetch(defaultTimeoutMs = 15000): void {
  if (installed || typeof globalThis.fetch !== 'function') return;
  installed = true;

  const originalFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (
      init?.method ||
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    // Respect caller-provided AbortSignal (do not double-wrap)
    if (init?.signal) {
      return originalFetch(input, init);
    }

    const attempt = async (): Promise<Response> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), defaultTimeoutMs) : null;
      try {
        return await originalFetch(input, {
          ...init,
          ...(controller ? { signal: controller.signal } : {}),
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    try {
      return await attempt();
    } catch (err: any) {
      const isRetryable =
        method === 'GET' &&
        (err?.name === 'AbortError' ||
          err instanceof TypeError ||
          /network request failed|failed to fetch|networkerror|timed out/i.test(String(err?.message || '')));

      if (!isRetryable) {
        throw err;
      }

      await new Promise((r) => setTimeout(r, 250));
      return attempt();
    }
  };
}
