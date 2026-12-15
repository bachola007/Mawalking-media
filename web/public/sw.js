/* Mawalking Radio service worker.
 * - Caches the app shell so the app opens offline / instantly.
 * - Shows "now playing" alerts. Pushes carry no data: on each push we fetch
 *   /api/now-playing and show the current track.
 * The build script fills in the build version and the list of app files below.
 */
const VERSION = "__BUILD_VERSION__";
const CACHE = `mawalking-${VERSION}`;
const APP_SHELL = __APP_SHELL__;
const STATIC = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/logo-256.png", "/icons/backdrop.jpg", "/favicon.ico"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Cache files one by one: a single missing file must not stop the service worker
      // from installing (that would silently break alerts).
      .then((c) => Promise.all([...APP_SHELL, ...STATIC].map((u) => c.add(u).catch(() => console.warn("not cached:", u)))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mawalking-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // stream, Google, album art: straight to network
  if (url.pathname.startsWith("/api/")) return; // live data: always network

  // Page loads: network first so releases show up, cached shell when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  // Hashed build files and icons: cache first.
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/"))) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let title = "Mawalking Radio";
      let body = "Tap to listen live.";
      let image;
      try {
        const res = await fetch("/api/now-playing", { cache: "no-store" });
        const np = await res.json();
        if (np.live && np.live.isLive) {
          // A DJ is on air: lead with the streamer, then what they're playing.
          const name = np.live.streamer || "Live broadcast";
          const song = np.track ? [np.track.title, np.track.artist].filter(Boolean).join(" – ") : "";
          title = `🔴 LIVE: ${name}`;
          body = song && song.toLowerCase() !== name.toLowerCase() ? song : "Live now on Mawalking Radio. Tap to listen.";
          image = np.live.art || (np.track && np.track.art) || undefined;
        } else if (np.track) {
          title = np.track.title || title;
          body = np.track.artist ? `${np.track.artist} · Mawalking Radio` : "Now playing on Mawalking Radio";
          image = np.track.art || undefined;
        }
      } catch (e) {
        // still show something: browsers require a notification for every push
      }
      await self.registration.showNotification(title, {
        body,
        icon: image || "/icons/icon-192.png",
        badge: "/icons/icon-48.png",
        tag: "now-playing",
        renotify: false,
        silent: true,
        data: { url: "/" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});

// The page can ask a waiting worker to take over right away.
self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});
