/**
 * Origins allowed to call the API and open its WebSockets. Native HTTP requests send no Origin header,
 * but React Native on Android adds the server's own address as the Origin of every WebSocket, so the
 * API host must stay in this list or no Android call can connect.
 */
const PRODUCTION_ORIGINS = [
  'https://speakwithmaya.com',
  'https://www.speakwithmaya.com',
  'https://app.speakwithmaya.com',
  'https://admin.speakwithmaya.com',
  'https://api.speakwithmaya.com',
];

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d{1,5})?$/;

/** EXTRA_ALLOWED_ORIGINS: comma-separated exact origins, e.g. a staging site. Local origins never work in production. */
export function isAllowedOrigin(origin: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!origin) return true;
  if (PRODUCTION_ORIGINS.includes(origin)) return true;
  const extra = (env.EXTRA_ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
  if (extra.includes(origin)) return true;
  return env.NODE_ENV !== 'production' && LOCAL_ORIGIN.test(origin);
}
