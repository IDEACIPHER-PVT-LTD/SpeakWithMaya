import { Platform } from 'react-native';

export type InAppBrowser = 'instagram' | 'facebook' | 'tiktok' | 'messenger' | null;

/**
 * Detects common social-app embedded browsers (WKWebView / Android WebView) from a user-agent.
 * These frequently mute or suspend Web Audio playback (especially on iOS when Silent mode is on).
 */
export function detectInAppBrowser(userAgent?: string | null): InAppBrowser {
  if (!userAgent) return null;
  const ua = userAgent;
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/FBAN\/Messenger|MessengerForiOS|Orca-Android/i.test(ua)) return 'messenger';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'facebook';
  if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) return 'tiktok';
  return null;
}

/** True when the user-agent looks like an iPhone / iPad / iPod. */
export function isIosUserAgent(userAgent?: string | null): boolean {
  if (!userAgent) return false;
  return /iPhone|iPad|iPod/i.test(userAgent);
}

/** Returns a short non-PII platform summary suitable for session diagnostics. */
export function getWebAudioEnvSummary(userAgent?: string | null): string {
  if (!userAgent) return 'unknown';
  const iab = detectInAppBrowser(userAgent);
  const osMatch =
    userAgent.match(/iPhone OS ([\d_]+)/i) ||
    userAgent.match(/CPU OS ([\d_]+)/i) ||
    userAgent.match(/Android ([\d.]+)/i);
  const osLabel = osMatch
    ? `${/Android/i.test(osMatch[0]) ? 'android' : 'ios'}-${osMatch[1].replace(/_/g, '.')}`
    : /Macintosh/i.test(userAgent)
      ? 'macos'
      : /Windows/i.test(userAgent)
        ? 'windows'
        : 'other';
  return `os=${osLabel} iab=${iab ?? 'none'}`;
}

function getBrowserUserAgent(): string | null {
  if (Platform.OS !== 'web') return null;
  if (typeof navigator === 'undefined') return null;
  return navigator.userAgent || null;
}

export function getCurrentInAppBrowser(): InAppBrowser {
  return detectInAppBrowser(getBrowserUserAgent());
}

export function isCurrentIosInAppBrowser(): boolean {
  const ua = getBrowserUserAgent();
  return isIosUserAgent(ua) && detectInAppBrowser(ua) !== null;
}

export function getCurrentWebAudioEnvSummary(): string {
  if (Platform.OS !== 'web') return `os=${Platform.OS} iab=none`;
  return getWebAudioEnvSummary(getBrowserUserAgent());
}
