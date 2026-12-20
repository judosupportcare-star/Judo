const CACHE_PREFIX = "judo-admin-pwa-";
const CURRENT_CACHE = `${CACHE_PREFIX}v1`;
const APP_ASSETS = [
  "/admin.html",
  "/admin-manifest.webmanifest",
  "/icons/judo-admin-180.png",
  "/icons/judo-admin-192.png",
  "/icons/judo-admin-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CURRENT_CACHE);
    await cache.addAll(APP_ASSETS);
    const shell = await cache.match("/admin.html");
    const shellAssets = [...(await shell.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)]
      .map(([, asset]) => asset);
    await cache.addAll(shellAssets);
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

  if (request.mode === "navigate") {
    event.respondWith(fetch(request, { cache: "no-store" }).then(async (response) => {
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(CURRENT_CACHE);
        await cache.put("/admin.html", response.clone());
      }
      return response;
    }).catch(async () => {
      const cache = await caches.open(CURRENT_CACHE);
      return await cache.match("/admin.html")
        ?? new Response("JUDO Admin is offline. Reconnect and try again.", {
          status: 503,
          headers: { "Content-Type": "text/plain" },
        });
    }));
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
  const target = requestedUrl.origin === self.location.origin && requestedUrl.pathname === "/admin.html"
    ? requestedUrl.href
    : new URL("/admin.html", self.location.origin).href;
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
