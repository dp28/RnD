const CACHE = "rnd-__VERSION__";
const FILES = __FILES__;
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Reject authentication redirects instead of ever caching a login page.
      for (const path of FILES) {
        const response = await fetch(
          new Request(path, { cache: "reload", credentials: "same-origin" }),
        );
        if (
          !response.ok ||
          response.redirected ||
          new URL(response.url).origin !== self.location.origin
        )
          throw new Error("Sign in before installing offline files.");
        await cache.put(path, response);
      }
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("rnd-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/cdn-cgi/")
  )
    return;
  if (
    event.request.mode === "navigate" &&
    (url.pathname === "/" || url.pathname === "/index.html")
  ) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(event.request, {
            signal: AbortSignal.timeout(4000),
          });
          if (
            response.ok &&
            !response.redirected &&
            new URL(response.url).origin === self.location.origin
          )
            return response;
          // Live authentication failures must go through sign-in; do not conceal them with the cache.
          return response;
        } catch {
          return (
            (await caches.match("/", { ignoreVary: true })) || Response.error()
          );
        }
      })(),
    );
    return;
  }
  if (FILES.includes(url.pathname)) {
    event.respondWith(
      (async () =>
        (await caches.match(event.request, { ignoreVary: true })) ||
        fetch(event.request))(),
    );
  }
});
