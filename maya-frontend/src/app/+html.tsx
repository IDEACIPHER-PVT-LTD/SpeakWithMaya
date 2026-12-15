import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

/**
 * Root HTML template for Expo Router Web.
 * Matches the modern AI-Voice DesktopLoadingScreen structure pixel-for-pixel.
 */
export default function RootHtml({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1.00001, viewport-fit=cover"
        />
        <meta name="theme-color" content="#0D4EFD" />
        <meta name="facebook-domain-verification" content="78qfs00exvb1c95o4ctbms7pq1c0wc" />
        <title>SpeakwithMaya - Your Personal AI English Speaking Coach</title>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s);j.async=true;j.src="https://x7k.speakwithmaya.com/atvdvvtcfy.js?"+i;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','d2yndh=EAJeMyI7STsvKCsjOkA8UA9bUVpHUAAYRBUTERcdEx8NDg4VDxdKFRYL');`,
          }}
        />

        {/* Favicons & Brand Icons matching maya-landing */}
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
        <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
        <link rel="icon" type="image/png" sizes="512x512" href="/icon-512.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icon-192.png" />
        <link rel="shortcut icon" href="/favicon.ico" />
        {/* Web app manifest: lets iPhone users "Add to Home Screen", which iOS needs for web push */}
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Maya" />

        {/* Primary SEO Meta Tags */}
        <meta
          name="description"
          content="Practice real spoken English conversations with Maya. Gain fluency, get instant sentence corrections, and speak with confidence without fear of judgment. Try it free today."
        />
        <meta
          name="keywords"
          content="SpeakwithMaya, AI English speaking coach, learn spoken English Sri Lanka, spoken English practice, English conversation practice app, AI English tutor, IELTS speaking practice AI, English fluency trainer"
        />
        <meta name="author" content="IDEACIPHER (PVT) LTD" />
        <meta name="robots" content="index, follow" />
        <link rel="canonical" href="https://app.speakwithmaya.com" />

        {/* Open Graph / Facebook */}
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://app.speakwithmaya.com" />
        <meta property="og:title" content="SpeakwithMaya - Your Personal AI English Speaking Coach" />
        <meta
          property="og:description"
          content="Practice real spoken English conversations with Maya. Gain fluency, get instant sentence corrections, and speak naturally without fear. Join thousands practicing in Sri Lanka."
        />
        <meta property="og:image" content="https://app.speakwithmaya.com/og-image.png" />
        <meta property="og:site_name" content="SpeakwithMaya" />
        <meta property="og:locale" content="en_US" />

        {/* Twitter Cards */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:url" content="https://app.speakwithmaya.com" />
        <meta name="twitter:title" content="SpeakwithMaya - Your Personal AI English Speaking Coach" />
        <meta
          name="twitter:description"
          content="Practice real spoken English conversations with Maya. Improve your fluency, build confidence, and speak naturally."
        />
        <meta name="twitter:image" content="https://app.speakwithmaya.com/og-image.png" />

        {/* Mobile App & PWA Meta */}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="SpeakwithMaya" />
        <meta name="format-detection" content="telephone=no" />

        {/* Google Rich Snippet Structured Data (JSON-LD) */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'SoftwareApplication',
              name: 'SpeakwithMaya',
              applicationCategory: 'EducationalApplication',
              operatingSystem: 'Web, iOS, Android',
              url: 'https://app.speakwithmaya.com',
              image: 'https://app.speakwithmaya.com/maya-avatar.png',
              description:
                'Real-time AI voice coach for practicing English conversation, grammar, and pronunciation.',
              inLanguage: ['en', 'si', 'ta'],
              offers: {
                '@type': 'Offer',
                price: '0',
                priceCurrency: 'LKR',
              },
              author: {
                '@type': 'Organization',
                name: 'SpeakwithMaya',
                url: 'https://app.speakwithmaya.com',
              },
            }),
          }}
        />

        {/* Preload mascot cutout so the pre-bundle splash paints immediately */}
        <link rel="preload" as="image" href="/maya-cutout.webp" />

        {/* Preconnect & High-Speed Google Fonts CDN (WOFF2 instant browser caching) */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />

        {/* Expo Router style reset */}
        <ScrollViewStyleReset />

        {/* Global base styles & Instant Zero-JS Pre-Bundle Loading Screen */}
        <style
          dangerouslySetInnerHTML={{
            __html: `
              html, body {
                height: 100%;
                height: 100dvh;
                margin: 0;
                padding: 0;
                background-color: #FFFFFF;
                -webkit-font-smoothing: antialiased;
                -moz-osx-font-smoothing: grayscale;
                -webkit-tap-highlight-color: transparent;
                overscroll-behavior: none;
                overflow: hidden;
              }
              #root {
                display: flex;
                flex-direction: column;
                height: 100%;
                height: 100dvh;
                max-height: 100dvh;
                min-height: 100%;
                overflow: hidden;
                background-color: #FFFFFF;
              }
              #app-initial-loader {
                position: fixed;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                width: 100vw;
                height: 100dvh;
                min-height: -webkit-fill-available;
                background-color: #FFFFFF;
                display: flex;
                align-items: center;
                justify-content: center;
                overflow: hidden;
                z-index: 99999;
                transition: opacity 0.28s cubic-bezier(0.22, 1, 0.36, 1), visibility 0.28s;
                pointer-events: auto;
                user-select: none;
                -webkit-user-select: none;
                font-family: "Inter", "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
              }
              .maya-boot-grid {
                width: 100%;
                max-width: 1120px;
                height: 100%;
                padding: 40px 48px;
                box-sizing: border-box;
                display: flex;
                flex-direction: row;
                align-items: center;
                justify-content: space-between;
                gap: 32px;
                position: relative;
              }
              .maya-boot-left {
                flex: 1;
                display: flex;
                flex-direction: column;
                justify-content: center;
                align-items: flex-start;
                text-align: left;
              }
              .maya-boot-wordmark {
                font-family: "Outfit", sans-serif;
                font-weight: 800;
                font-size: 46px;
                line-height: 1.1;
                letter-spacing: -0.8px;
                color: #0F172A;
                margin-bottom: 8px;
              }
              .maya-boot-wordmark span {
                color: #0D4EFD;
              }
              .maya-boot-tagline {
                font-size: 16px;
                font-weight: 500;
                color: #64748B;
                margin-bottom: 34px;
              }
              .maya-boot-loader-row {
                display: flex;
                align-items: center;
              }
              .maya-boot-star {
                width: 34px;
                height: 34px;
                border-radius: 50%;
                background: #F59E0B;
                border: 2px solid #FEF3C7;
                box-shadow: 0 4px 12px rgba(245, 158, 11, 0.32);
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 2;
                margin-right: -10px;
                flex-shrink: 0;
              }
              .maya-boot-track {
                width: 260px;
                height: 10px;
                border-radius: 999px;
                background: #E2E8F0;
                overflow: hidden;
              }
              .maya-boot-bar {
                width: 72px;
                height: 100%;
                border-radius: 999px;
                background: #0D4EFD;
                animation: mayaProgress 1.4s ease-in-out infinite;
              }
              .maya-boot-status {
                margin-top: 12px;
                font-size: 12.5px;
                color: #64748B;
                min-height: 18px;
              }
              .loader-retry-box {
                display: none;
                flex-direction: column;
                align-items: flex-start;
                gap: 10px;
                margin-top: 14px;
              }
              .loader-retry-sub {
                font-size: 13px;
                color: #64748B;
                max-width: 300px;
                line-height: 1.4;
              }
              .loader-retry-btn {
                border: none;
                border-radius: 999px;
                padding: 10px 20px;
                background: #0D4EFD;
                color: #FFFFFF;
                font-family: "Inter", sans-serif;
                font-weight: 600;
                font-size: 13.5px;
                cursor: pointer;
              }
              .maya-boot-footer {
                position: absolute;
                bottom: 36px;
                left: 48px;
                font-size: 12px;
                color: #64748B;
                letter-spacing: 0.3px;
              }
              .maya-boot-right {
                position: relative;
                width: 420px;
                height: min(680px, 88dvh);
                display: flex;
                align-items: flex-end;
                justify-content: center;
                flex-shrink: 0;
              }
              .maya-boot-disc {
                position: absolute;
                width: 340px;
                height: 340px;
                border-radius: 50%;
                background: #E8EEFF;
                bottom: 72px;
              }
              .maya-boot-cutout-wrap {
                position: relative;
                width: 360px;
                height: 100%;
                max-height: 614px;
                display: flex;
                align-items: flex-end;
                overflow: hidden;
              }
              .maya-boot-cutout {
                width: 100%;
                height: 100%;
                object-fit: contain;
                object-position: bottom center;
              }
              .maya-boot-fade {
                position: absolute;
                left: 0;
                right: 0;
                bottom: 0;
                height: 22%;
                background: linear-gradient(to bottom, rgba(255,255,255,0), #FFFFFF);
                pointer-events: none;
              }
              .maya-boot-chip {
                position: absolute;
                display: flex;
                align-items: center;
                gap: 8px;
                background: #FFFFFF;
                border: 1px solid #E2E8F0;
                border-radius: 999px;
                padding: 7px 14px 7px 8px;
                box-shadow: 0 6px 14px rgba(15, 23, 42, 0.08);
                font-size: 14px;
                font-weight: 600;
                color: #0F172A;
                animation: mayaBob 2.6s ease-in-out infinite alternate;
              }
              .maya-boot-chip-xp { left: 0; top: 42%; }
              .maya-boot-chip-streak { right: 12px; top: 6%; animation-delay: 0.4s; }
              .maya-boot-chip-icon {
                width: 24px;
                height: 24px;
                border-radius: 12px;
                display: flex;
                align-items: center;
                justify-content: center;
              }
              @media (max-width: 767px) {
                .maya-boot-grid {
                  flex-direction: column;
                  justify-content: space-between;
                  padding: 36px 20px 56px;
                  gap: 8px;
                }
                .maya-boot-left {
                  flex: 0 0 auto;
                  align-items: center;
                  text-align: center;
                }
                .maya-boot-wordmark { font-size: 28px; }
                .maya-boot-tagline { font-size: 13px; margin-bottom: 16px; }
                .maya-boot-track { width: 220px; }
                .loader-retry-box { align-items: center; }
                .maya-boot-right {
                  width: 100%;
                  max-width: 360px;
                  flex: 1;
                  height: auto;
                  max-height: 62dvh;
                }
                .maya-boot-disc { width: 280px; height: 280px; bottom: 24px; }
                .maya-boot-cutout-wrap { width: 300px; max-height: 58dvh; }
                .maya-boot-chip {
                  font-size: 13px;
                  padding: 6px 12px 6px 7px;
                }
                .maya-boot-chip-xp { left: 4px; top: 40%; }
                .maya-boot-chip-streak { right: 4px; top: 4%; }
                .maya-boot-footer { left: 0; right: 0; bottom: 22px; text-align: center; }
              }
              @keyframes mayaBob {
                0% { transform: translateY(0); }
                100% { transform: translateY(-6px); }
              }
              @keyframes mayaProgress {
                0% { transform: translateX(-72px); }
                100% { transform: translateX(260px); }
              }
            `,
          }}
        />
      </head>
      <body>
        <noscript>
          <iframe
            src="https://x7k.speakwithmaya.com/ns.html?id=GTM-MVNHWL6X"
            height="0"
            width="0"
            style={{ display: 'none', visibility: 'hidden' }}
          />
        </noscript>
        <div
          id="app-initial-loader"
          role="progressbar"
          aria-label="Loading SpeakwithMaya..."
        >
          <div className="maya-boot-grid">
            <div className="maya-boot-left">
              <div className="maya-boot-wordmark">
                Speakwith<span>Maya</span>
              </div>
              <div className="maya-boot-tagline">
                Practice &nbsp;·&nbsp; Improve &nbsp;·&nbsp; Be Confident
              </div>

              <div className="maya-boot-loader-row">
                <div className="maya-boot-star" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="#FFFFFF">
                    <path d="M12 2l2.9 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.1-1.01L12 2z" />
                  </svg>
                </div>
                <div className="maya-boot-track">
                  <div className="maya-boot-bar" />
                </div>
              </div>

              <div id="app-loader-status-text" className="maya-boot-status" />

              <div id="app-loader-retry-box" className="loader-retry-box">
                <div className="loader-retry-sub">
                  Your connection is taking longer than expected or a new update is available.
                </div>
                <button
                  type="button"
                  id="app-loader-retry-btn"
                  className="loader-retry-btn"
                >
                  Refresh &amp; Reconnect
                </button>
              </div>
            </div>

            <div className="maya-boot-right">
              <div className="maya-boot-disc" />
              <div className="maya-boot-cutout-wrap">
                <img
                  src="/maya-cutout.webp"
                  alt="Maya AI"
                  className="maya-boot-cutout"
                  decoding="async"
                  fetchPriority="high"
                />
                <div className="maya-boot-fade" />
              </div>

              <div className="maya-boot-chip maya-boot-chip-xp">
                <div className="maya-boot-chip-icon" style={{ background: '#FEF3C7' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="#F59E0B">
                    <path d="M12 2l2.9 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.1-1.01L12 2z" />
                  </svg>
                </div>
                <span>+10 XP</span>
              </div>

              <div className="maya-boot-chip maya-boot-chip-streak">
                <div className="maya-boot-chip-icon" style={{ background: '#FFEDD5' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="#F97316">
                    <path d="M13.5 2c.3 2.5-.9 4.5-2.5 6-.9.8-1.5 1.9-1.5 3.1 0 1.2.6 2.3 1.6 2.9-.2-1 .3-2.1 1.2-2.7.9-.6 1.5-1.5 1.7-2.6 1.8 1.4 3 3.6 3 6.1 0 3.9-3.1 7.2-7 7.2s-7-3.3-7-7.2c0-4.2 3.1-7.8 6.5-10.3C11.1 3.3 12.4 2.5 13.5 2z" />
                  </svg>
                </div>
                <span>7 day streak</span>
              </div>
            </div>

            <div className="maya-boot-footer">AI English Speaking Coach</div>
          </div>
        </div>

        {/* Resilient Boot Watchdog: smooth dismissal, slow-network handling, zero reload-loops */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                var isDismissed = false;

                function setStatus(text) {
                  var el = document.getElementById('app-loader-status-text');
                  if (el) el.textContent = text;
                }

                function showRetry(msg) {
                  if (isDismissed) return;
                  if (msg) setStatus(msg);
                  var box = document.getElementById('app-loader-retry-box');
                  if (box) box.style.display = 'flex';
                }

                // Manual retry on click
                var retryBtn = document.getElementById('app-loader-retry-btn');
                if (retryBtn) {
                  retryBtn.addEventListener('click', function() {
                    setStatus('Reconnecting...');
                    window.location.reload();
                  });
                }

                // If loading takes > 8 seconds on slow mobile data, inform user without breaking in-flight download
                var slowTimer = setTimeout(function() {
                  if (!isDismissed && !window.__mayaAppMounted) {
                    setStatus('Connecting to Maya...');
                  }
                }, 8000);

                // If loading takes > 18 seconds, offer manual retry button (never force auto-reload loop)
                var timeoutTimer = setTimeout(function() {
                  if (!isDismissed && !window.__mayaAppMounted) {
                    showRetry('Connection is taking longer than usual');
                  }
                }, 18000);

                function dismiss() {
                  if (isDismissed) return;
                  isDismissed = true;
                  window.__mayaAppMounted = true;
                  clearTimeout(slowTimer);
                  clearTimeout(timeoutTimer);

                  var loader = document.getElementById('app-initial-loader');
                  if (loader) {
                    loader.style.transition = 'opacity 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
                    loader.style.opacity = '0';
                    loader.style.pointerEvents = 'none';
                    setTimeout(function() {
                      if (loader && loader.parentNode) {
                        loader.parentNode.removeChild(loader);
                      }
                    }, 260);
                  }
                }

                window.__dismissAppLoader = dismiss;

                // Handle browser back-forward cache (bfcache)
                window.addEventListener('pageshow', function(event) {
                  if (event && event.persisted && !isDismissed && !window.__mayaAppMounted) {
                    window.location.reload();
                  }
                });
              })();
            `,
          }}
        />
        {children}
      </body>
    </html>
  );
}