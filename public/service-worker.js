const CACHE_PREFIX = "judo-pwa-";
const CURRENT_CACHE = `${CACHE_PREFIX}v6`;
const APP_ASSETS = [
  "/offline.html",
  "/manifest.webmanifest",
  "/admin-manifest.webmanifest",
  "/icons/judo-christmas-180.png",
  "/icons/judo-christmas-192.png",
  "/icons/judo-christmas-512.png",
  "/icons/judo-admin-180.png",
  "/icons/judo-admin-192.png",
  "/icons/judo-admin-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CURRENT_CACHE);
    await cache.addAll(APP_ASSETS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CURRENT_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET"
    || url.origin !== self.location.origin
    || url.pathname.startsWith("/v1/")
    || url.pathname.startsWith("/__local-payment-api")) {
    return;
  }

  if (["localhost", "127.0.0.1"].includes(url.hostname) && request.mode !== "navigate") {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request, { cache: "no-store" }).catch(async () => (
      await caches.match("/offline.html")
      ?? new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain" } })
    )));
    return;
  }

  if (!["script", "style", "image", "font", "manifest"].includes(request.destination)) {
    return;
  }

  const cachePromise = caches.open(CURRENT_CACHE);
  const refreshPromise = cachePromise.then((cache) => fetch(request, { cache: "reload" }).then(async (response) => {
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone());
    }
    return response;
  }));
  event.waitUntil(refreshPromise.then(() => undefined, () => undefined));
  event.respondWith(cachePromise
    .then(async (cache) => (await cache.match(request)) ?? refreshPromise)
    .catch(() => refreshPromise.catch(() => new Response("", { status: 503 }))));
});

self.addEventListener("push", (event) => {
  let notification = {};
  try {
    notification = event.data ? event.data.json() : {};
  } catch {
    notification = { title: "JUDO Admin", body: "You have a new admin notification." };
  }
  event.waitUntil(self.registration.showNotification(notification.title || "JUDO Admin", {
    body: notification.body || "You have a new admin notification.",
    icon: "/icons/judo-admin-192.png",
    data: { url: notification.url || "/admin.html" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const requestedUrl = new URL(event.notification.data?.url || "/admin.html", self.location.origin);
  const target = requestedUrl.origin === self.location.origin ? requestedUrl.href : "/admin.html";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    const client = clients.find((candidate) => candidate.url.split("#")[0] === target.split("#")[0]);
    if (client && "navigate" in client) {
      return client.navigate(target).then((navigatedClient) => navigatedClient?.focus());
    }
    return client && client.url === target && "focus" in client
      ? client.focus()
      : self.clients.openWindow(target);
  }));
});
