/** Browser origins allowed to call the API and open its WebSockets. Native apps send no Origin header. */
const PRODUCTION_ORIGINS = [
  'https://speakwithmaya.com',
  'https://www.speakwithmaya.com',
  'https://app.speakwithmaya.com',
  'https://admin.speakwithmaya.com',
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
