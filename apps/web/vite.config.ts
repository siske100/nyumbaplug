import { createHash } from "node:crypto";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

// Anything prefixed VITE_ is copied into the public JavaScript bundle.
// Fail the build if a variable name suggests a secret was exposed by mistake.
const FORBIDDEN = /(SECRET|SERVICE_ROLE|PRIVATE|PASSKEY|CONSUMER_KEY|CELCOM|DARAJA)/i;

function pwaPlugin(): Plugin {
  return {
    name: "houseplug-pwa",
    apply: "build",
    generateBundle(_options, bundle) {
      const bundleFiles = Object.keys(bundle).sort();
      const version = createHash("sha256").update(bundleFiles.join("\n")).digest("hex").slice(0, 12);
      const precacheUrls = [
        "/",
        "/index.html",
        "/manifest.webmanifest",
        "/favicon.svg",
        "/houseplug-kenya-mark.png",
        "/houseplug-kenya-logo.png",
        "/houseplug-kenya-wordmark.png",
        "/apartment-building.jpg",
        "/pwa-192.png",
        "/pwa-512.png",
        ...bundleFiles.map((file) => `/${file}`),
      ];
      const source = [
        `const CACHE_PREFIX = "houseplug-shell-";`,
        `const CACHE_NAME = ${JSON.stringify(`houseplug-shell-${version}`)};`,
        `const PRECACHE_URLS = ${JSON.stringify([...new Set(precacheUrls)])};`,
        `const PRECACHE_PATHS = new Set(PRECACHE_URLS.map((asset) => new URL(asset, self.location.origin).pathname));`,
        `self.addEventListener("install", (event) => {`,
        `  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting()));`,
        `});`,
        `self.addEventListener("activate", (event) => {`,
        `  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));`,
        `});`,
        `self.addEventListener("fetch", (event) => {`,
        `  const request = event.request;`,
        `  if (request.method !== "GET") return;`,
        `  const url = new URL(request.url);`,
        `  if (url.origin !== self.location.origin) return;`,
        `  if (request.mode === "navigate") {`,
        `    event.respondWith(fetch(request).catch(async () => (await caches.open(CACHE_NAME)).match("/index.html") ?? Response.error()));`,
        `    return;`,
        `  }`,
        `  if (!PRECACHE_PATHS.has(url.pathname)) return;`,
        `  event.respondWith((async () => {`,
        `    const cache = await caches.open(CACHE_NAME);`,
        `    return await cache.match(request, { ignoreSearch: true, ignoreVary: true }) ?? fetch(request);`,
        `  })());`,
        `});`,
        `self.addEventListener("push", (event) => {`,
        `  let data = {};`,
        `  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() ?? "" }; }`,
        `  event.waitUntil(self.registration.showNotification(data.title ?? "HousePlug Kenya", {`,
        `    body: data.body ?? "You have a new reminder.",`,
        `    silent: false,`,
        `    icon: "/pwa-192.png",`,
        `    badge: "/favicon.svg",`,
        `    tag: data.tag ?? "houseplug-reminder",`,
        `    data: { url: data.href ?? "/" },`,
        `  }));`,
        `});`,
        `self.addEventListener("notificationclick", (event) => {`,
        `  event.notification.close();`,
        `  event.waitUntil((async () => {`,
        `    const url = new URL(event.notification.data?.url ?? "/", self.location.origin);`,
        `    if (url.origin !== self.location.origin) return;`,
        `    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });`,
        `    const client = windows[0];`,
        `    if (client) { if (client.navigate) await client.navigate(url.href); await client.focus(); }`,
        `    else await self.clients.openWindow(url.href);`,
        `  })());`,
        `});`,
      ].join("\n");
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  for (const key of Object.keys(env)) {
    if (FORBIDDEN.test(key)) {
      throw new Error(
        `Refusing to build: ${key} would be exposed in the browser bundle. ` +
          `Secrets belong in server functions, never in VITE_ variables.`,
      );
    }
  }
  return {
    plugins: [react(), tailwindcss(), pwaPlugin()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    build: { sourcemap: false, target: "es2022" },
  };
});
