/* Firebase Cloud Messaging service worker (web push).
 *
 * Service workers cannot read env, so the public Firebase client config is written out here.
 * These values are public identifiers (the same ones shipped in the web bundle), not secrets.
 * Keep the SDK version in step with the `firebase` package in package.json.
 *
 * Pushes carry a `notification` payload, so the SDK shows them itself while the app is in the
 * background. Clicks are handled by our own listener below, not the SDK's: see there.
 */
importScripts('https://www.gstatic.com/firebasejs/13.5.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyAoyO5ZM6s1Ol8NfDxQptu2ZOa2Kn3zIhA',
  authDomain: 'maya-ai-7d25a.firebaseapp.com',
  projectId: 'maya-ai-7d25a',
  storageBucket: 'maya-ai-7d25a.firebasestorage.app',
  messagingSenderId: '144692874',
  appId: '1:144692874:web:9b1570a55b984d1d8aff73',
});

// Notification clicks. Registered BEFORE firebase.messaging(): the SDK adds its own click
// listener there, which only opens links on its own origin and never reuses an open tab. Ours
// runs first and stops it (stopImmediatePropagation).
// Two kinds of notification:
//  * shown by the open page itself (foreground pushes, see push.web.ts): data.mayaLink, link, logId
//  * shown by the SDK (background pushes): data.FCM_MSG.data.link / .logId
// An open tab is focused and told where to go (Safari cannot navigate a tab from here); with no
// tab open, a new one opens at the link (?push=<logId> reports the open on load).
// In-app paths only; a backslash counts as a slash in browsers, so "/\\host" is refused too.
function appPath(link) {
  return typeof link === 'string' && /^\/(?![/\\])[^\s\\]*$/.test(link) ? link : '/dashboard';
}

self.addEventListener('notificationclick', (event) => {
  const data = (event.notification && event.notification.data) || {};
  const fcm = data.FCM_MSG && data.FCM_MSG.data;
  let link;
  let logId;
  if (typeof data.mayaLink === 'string') {
    link = data.link;
    logId = data.logId;
  } else if (fcm) {
    link = fcm.link;
    logId = fcm.logId;
  } else {
    return; // not ours: leave it to anything else listening
  }
  link = appPath(link);
  logId = typeof logId === 'string' ? logId : undefined;
  event.stopImmediatePropagation();
  event.notification.close();
  let url = new URL(link, self.location.origin);
  if (url.origin !== self.location.origin) {
    link = '/dashboard';
    url = new URL(link, self.location.origin);
  }
  if (logId) url.searchParams.set('push', logId);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (!open) return self.clients.openWindow(url.href);
      open.postMessage({ type: 'maya-push-click', link, logId });
      return open.focus();
    }),
  );
});

// Creating the messaging instance is what makes the SDK display background pushes.
firebase.messaging();

// A new version of this file takes over at once, instead of waiting until every tab is closed.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
