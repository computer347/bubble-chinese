// The service worker: lets Squish open and play without a connection. scripts/sw-plugin.mjs fills in
// the two constants at build time and writes the result to dist/sw.js.
const VERSION = '__VERSION__';
const SHELL = __SHELL__;

const SHELL_CACHE = `squish-shell-${VERSION}`;
/** Sounds and stroke data, kept across versions: their URLs change when their content does. */
const MEDIA_CACHE = 'squish-media';
const FONT_CACHE = 'squish-fonts';
/** How long to wait for a fresh page before opening the kept one. */
const PATIENCE = 3000;

const at = path => new URL(path, self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL.map(p => new Request(at(p), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('squish-shell-') && k !== SHELL_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

/** The newest page when the network answers in time, the kept one otherwise. */
async function page(request) {
  const kept = () => caches.match(at('./'), { cacheName: SHELL_CACHE });
  const fresh = fetch(request);
  fresh.catch(() => {});
  try {
    return await Promise.race([fresh, new Promise((_, no) => setTimeout(() => no(new Error('slow')), PATIENCE))]);
  } catch {
    return (await kept()) ?? fresh;
  }
}

async function kept(request, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === 'opaque') await cache.put(request, res.clone());
  return res;
}

/** Audio elements ask for byte ranges (Safari insists on them), but a cache only holds whole files. */
async function media(request) {
  const cache = await caches.open(MEDIA_CACHE);
  let res = await cache.match(request.url);
  if (!res) {
    res = await fetch(request.url);
    if (res.status !== 200 || (res.headers.get('content-type') ?? '').includes('text/html')) return res;
    await cache.put(request.url, res.clone());
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!range) return res;
  const body = await res.blob();
  const from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : Infinity, body.size - 1);
  if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${body.size}` } });
  return new Response(body.slice(from, to + 1), {
    status: 206,
    headers: { 'content-type': res.headers.get('content-type') ?? 'audio/mpeg', 'content-length': String(to - from + 1), 'content-range': `bytes ${from}-${to}/${body.size}`, 'accept-ranges': 'bytes' }
  });
}

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') { if (url.href.startsWith(self.registration.scope)) e.respondWith(page(request)); return; }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') { e.respondWith(kept(request, FONT_CACHE)); return; }
  if (!url.href.startsWith(self.registration.scope)) return;
  const path = url.href.slice(self.registration.scope.length);
  if (/^(audio|strokes)\//.test(path)) e.respondWith(media(request));
  else e.respondWith(caches.match(request, { cacheName: SHELL_CACHE }).then(hit => hit ?? fetch(request)));
});
