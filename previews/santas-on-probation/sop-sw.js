// Minimal pass-through service worker. It exists so browsers offer "Install app"; it caches nothing,
// so the ?v=N cache-busting of the game files keeps working exactly as before.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => { e.respondWith(fetch(e.request)); });
