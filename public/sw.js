/* Lets the app open with no connection. Your data is kept separately, by Firestore.
   - The page: from the network, or the saved copy if that fails or takes too long.
   - Files in /assets/: from the saved copy, since their names change whenever their contents do. */

const CACHE = "opb-v1";
const isAsset = url => url.pathname.startsWith("/assets/");

// Save the page with the files it needs, and drop files only older versions used.
async function savePage(res){
  const cache = await caches.open(CACHE);
  const html = await res.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
  if (!files.length) return;
  const need = new Set(files);
  for (const f of files) {
    const r = await fromCacheFirst(new Request(f));
    if (!r.ok) return;
    if (f.endsWith(".css")) for (const m of (await r.text()).matchAll(/url\(["']?(\/assets\/[^"')]*-latin-(?!ext)[^"')]*\.woff2)/g)) { need.add(m[1]); await fromCacheFirst(new Request(m[1])); }
  }
  await cache.put("/", res);
  for (const req of await cache.keys()) { const u = new URL(req.url); if (isAsset(u) && !need.has(u.pathname)) await cache.delete(req); }
}
async function fromCacheFirst(req){
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req); if (hit) return hit;
  const res = await fetch(req);
  // Hosting answers a missing file with the page itself, so never save that under a file's name.
  if (res.ok && !(res.headers.get("content-type") || "").includes("text/html")) await cache.put(req, res.clone());
  return res;
}
async function page(event){
  const saved = await (await caches.open(CACHE)).match("/");
  const fresh = fetch(event.request).then(res => { if (res.ok) event.waitUntil(savePage(res.clone()).catch(() => {})); return res; });
  if (!saved) return fresh;
  const slow = new Promise(r => setTimeout(() => r(saved), 4000));
  return Promise.race([fresh.catch(() => saved), slow]);
}

self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(fetch("/", {cache: "no-cache"}).then(savePage)); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // Leave Firebase alone, including its sign-in pages under /__/.
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/__/")) return;
  if (e.request.mode === "navigate") e.respondWith(page(e));
  else if (isAsset(url)) e.respondWith(fromCacheFirst(e.request));
});
