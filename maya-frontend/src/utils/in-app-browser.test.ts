import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

import { detectInAppBrowser, getWebAudioEnvSummary, isIosUserAgent } from './in-app-browser';

describe('in-app-browser', () => {
  const shehInstagramUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/23A330 Instagram 457.0.0.34.70 (iPhone18,2; iOS 26_0; en_GB; en-GB; scale=3.00; 1320x2868; IABMV/1; 1120547232) Safari/604.1';
  const fbIosUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/24B156 Safari/604.1 [FBAN/FBIOS;FBAV/588.1.0.66.71]';
  const safariIosUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1';
  const androidChromeUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

  it('detects Instagram, Facebook, Messenger, and TikTok in-app browsers', () => {
    expect(detectInAppBrowser(shehInstagramUa)).toBe('instagram');
    expect(detectInAppBrowser(fbIosUa)).toBe('facebook');
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone) FBAN/MessengerForiOS')).toBe('messenger');
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone) BytedanceWebview')).toBe('tiktok');
    expect(detectInAppBrowser(safariIosUa)).toBeNull();
    expect(detectInAppBrowser(androidChromeUa)).toBeNull();
    expect(detectInAppBrowser(null)).toBeNull();
  });

  it('detects iOS user agents', () => {
    expect(isIosUserAgent(shehInstagramUa)).toBe(true);
    expect(isIosUserAgent(safariIosUa)).toBe(true);
    expect(isIosUserAgent(androidChromeUa)).toBe(false);
  });

  it('builds a compact non-PII env summary', () => {
    expect(getWebAudioEnvSummary(shehInstagramUa)).toBe('os=ios-26.0 iab=instagram');
    expect(getWebAudioEnvSummary(fbIosUa)).toBe('os=ios-27.2.1 iab=facebook');
    expect(getWebAudioEnvSummary(safariIosUa)).toBe('os=ios-18.7 iab=none');
    expect(getWebAudioEnvSummary(androidChromeUa)).toBe('os=android-14 iab=none');
    expect(getWebAudioEnvSummary('')).toBe('unknown');
  });
});
