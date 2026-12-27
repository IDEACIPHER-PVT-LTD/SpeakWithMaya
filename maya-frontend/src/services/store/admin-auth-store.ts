import { Platform } from 'react-native';
import { getBackendBaseUrl } from '@/utils/backend-url';
import { isUsableAdminToken } from './admin-token';

const ADMIN_AUTH_STORAGE_KEY = 'maya_admin_auth_session_v1';

type Listener = (isAuthenticated: boolean) => void;

class AdminAuthStoreClass {
  private authenticated = false;
  private adminToken: string | null = null;
  private hydrated = false;
  private listeners = new Set<Listener>();

  constructor() {
    this.hydrate();
    this.installAdminFetchInterceptor();
  }

  private installAdminFetchInterceptor() {
    if (typeof globalThis.fetch !== 'function' || (globalThis as any).__mayaAdminFetchPatched) {
      return;
    }
    (globalThis as any).__mayaAdminFetchPatched = true;
    const originalFetch = globalThis.fetch.bind(globalThis);

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : (input as Request)?.url || '';

      // Only our own API ever gets the admin token
      if (urlStr.startsWith(`${getBackendBaseUrl()}/v1/admin`) && !urlStr.includes('/v1/admin/login')) {
        const token = this.getToken();
        if (token) {
          const headers = new Headers(init?.headers || {});
          if (!headers.has('x-admin-token')) {
            headers.set('x-admin-token', token);
          }
          const res = await originalFetch(input, { ...init, headers });
          // Expired or revoked admin token: sign out so the portal shows the login page.
          if (res.status === 401 && this.authenticated) this.logout();
          return res;
        }
      }
      return originalFetch(input, init);
    };
  }

  private hydrate() {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(ADMIN_AUTH_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.isAuthenticated === true && isUsableAdminToken(parsed.token)) {
            this.authenticated = true;
            this.adminToken = parsed.token;
          } else {
            // Old unsigned or expired session: forget it and ask for a fresh login.
            window.localStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
          }
        }
      } catch {
        this.authenticated = false;
        this.adminToken = null;
      }
    }
    this.hydrated = true;
  }

  getToken(): string | null {
    if (!this.hydrated) {
      this.hydrate();
    }
    return this.adminToken;
  }

  isAuthenticated(): boolean {
    if (!this.hydrated) {
      this.hydrate();
    }
    return this.authenticated;
  }

  /** Signs in with POST /v1/admin/login; the server checks the credentials and returns a signed token. */
  async login(usernameInput: string, passwordInput: string): Promise<boolean> {
    const username = (usernameInput || '').trim();
    let token: string | null = null;
    try {
      const res = await fetch(`${getBackendBaseUrl()}/v1/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: passwordInput || '' }),
      });
      if (!res.ok) return false;
      const body = await res.json();
      token = typeof body?.token === 'string' ? body.token : null;
    } catch {
      return false;
    }
    if (!isUsableAdminToken(token)) return false;

    this.authenticated = true;
    this.adminToken = token;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(
          ADMIN_AUTH_STORAGE_KEY,
          JSON.stringify({
            isAuthenticated: true,
            username: username.toLowerCase(),
            token,
            loggedInAt: new Date().toISOString(),
          }),
        );
      } catch {}
    }
    this.notify();
    return true;
  }

  logout(): void {
    this.authenticated = false;
    this.adminToken = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
      } catch {}
    }
    this.notify();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    this.listeners.forEach((listener) => listener(this.authenticated));
  }
}

export const AdminAuthStore = new AdminAuthStoreClass();
