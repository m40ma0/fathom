const CACHE_NAME = "fathom-shell-v1";
const SHELL = ["/", "/index.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("fathom-") && name !== CACHE_NAME).map((name) => caches.delete(name)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (/^\/api\/worlds\/[^/]+$/.test(url.pathname)) {
    event.respondWith(cachedVerifiedWorld(request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.match("/index.html")) || caches.match("/")));
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheStaticAsset(request));
  }
});

async function cachedVerifiedWorld(request) {
  const cache = await caches.open(CACHE_NAME);
  const existing = await cache.match(request);
  if (existing) return existing;
  const response = await fetch(request);
  if (!response.ok || !/application\/json/i.test(response.headers.get("content-type") || "")) return response;
  try {
    const payload = await response.clone().json();
    const spec = payload && payload.spec;
    const valid = spec && Array.isArray(spec.sources) && spec.sources.length > 0 && spec.sources.every((source) => source.verified === true && !String(source.publisher).startsWith("FIXTURE —"));
    if (valid) await cache.put(request, response.clone());
  } catch { /* malformed responses are never stored */ }
  return response;
}

async function cacheStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const existing = await cache.match(request);
  if (existing) return existing;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}
