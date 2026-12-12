/* Firebase Cloud Messaging service worker (web push).
 *
 * Service workers cannot read env, so the public Firebase client config is written out here.
 * These values are public identifiers (the same ones shipped in the web bundle), not secrets.
 * Keep the SDK version in step with the `firebase` package in package.json.
 *
 * Pushes carry a `notification` payload, so the SDK shows them itself while the app is in the
 * background, and opens webpush.fcmOptions.link (with ?push=<logId>) when tapped.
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

// Creating the messaging instance is what makes the SDK display background pushes.
firebase.messaging();

// Clicks on notifications the open page showed itself (foreground pushes, see push.web.ts).
// Pushes shown by the Firebase SDK carry its own data and are handled by the SDK.
self.addEventListener('notificationclick', (event) => {
  const link = event.notification && event.notification.data && event.notification.data.mayaLink;
  if (typeof link !== 'string' || new URL(link).origin !== self.location.origin) return;
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) return open.navigate(link).then((w) => (w || open).focus());
      return self.clients.openWindow(link);
    }),
  );
});
