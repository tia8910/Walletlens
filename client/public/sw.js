// Service worker — tiered caching strategy:
// • HTML: always network-first (never stale app shell)
// • /assets/ (hashed JS/CSS): cache-first (content-hash guarantees immutability)
// • Google Fonts: cache-first (immutable font files, long-lived stylesheet)
// • Price APIs: stale-while-revalidate with 5-min TTL for offline use
// • Everything else: network with cache fallback
const SW_VERSION = 'v224'
const STATIC = `walletlens-static-${SW_VERSION}`
const API_CACHE = `walletlens-api-${SW_VERSION}`
// CDN assets (coin icons, Google Fonts) are content-addressed and never change,
// so they live in a version-independent cache that survives SW updates.
// Without this, every deployment causes ~100 coin icons to be re-fetched.
const CDN_CACHE = 'walletlens-cdn-v1'

// Static files to pre-cache at install time for instant first-load.
// '/' (the SPA shell HTML) is included so the app works offline from the
// very first install, before any navigation has been served from cache.
// The scheduled datasets are NOT precached any more. They moved off this origin
// to the data service (see DATA_ORIGIN below), and precaching a cross-origin
// URL means install fails wholesale whenever that service is briefly down —
// addAll rejects if any single entry does, taking the whole service worker
// with it. They are still cached at runtime, below, which is where the
// round-trip actually mattered.
// Icons are cached so the PWA home-screen experience works offline immediately.
// Mirrors DATA_HOST in src/apiHosts.js. sw.js is not in the module graph, so
// it cannot import the constant; apiHosts.test.js fails when the two drift.
const DATA_ORIGIN = 'https://walletlens.live'

// The datasets are served by whichever deployment the app was loaded from —
// its own _worker.js answers /market.json and the rest — so on a preview they
// are same-origin, and only on a non-Pages host (a dev server, a native shell)
// does the client fall back to the canonical origin. Matching just one of the
// two meant the other silently stopped being cached: no error, every feed poll
// round-tripping. See resolveSiteOrigin() in src/apiHosts.js.
function isDataOrigin(url) {
  return url.origin === self.location.origin || url.origin === DATA_ORIGIN
}

const PRECACHE_URLS = [
  '/',
  '/dashboard',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  // Pushes arrive with the app closed, sometimes with no usable network. A
  // badge that fails to load falls back to the platform's own glyph.
  '/badge-96.png',
]

// Price/market API origins we want to cache for offline fallback
const PRICE_API_PATTERNS = [
  'api.coingecko.com',
  'api.binance.com',
  'rest.coincap.io',
  'api.coinpaprika.com',
  // Metals & FX
  'api.gold-api.com',
  'open.er-api.com',
  'api.frankfurter.app',
  // Stock price sources
  'stooq.com',
  'min-api.cryptocompare.com',
  'blockchain.info',
  'query1.finance.yahoo.com',
  'query2.finance.yahoo.com',
  // Deno proxy — first CORS proxy tried for every external price fetch;
  // caching its responses means the SW serves repeat requests from cache
  // rather than round-tripping through the proxy on every price poll.
  'walletlens-voice.tarek-abdelhameed.workers.dev',
  // Generic CORS proxies (corsProxies in client/src/api.js) — used to relay
  // Stooq and other no-CORS price sources when the direct and proxy paths
  // both fail.
  'corsproxy.io',
  'api.allorigins.win',
  'api.codetabs.com',
]

// Static CDN assets (coin icons, images) — cached indefinitely in version-independent
// CDN cache. These are content-addressed by symbol and never change, so they should
// survive SW updates rather than being busted every deploy like the price API cache.
const STATIC_CDN_PATTERNS = [
  'cdn.jsdelivr.net/npm/cryptocurrency-icons',
  // CoinCap icon CDN — primary coin logo source
  'assets.coincap.io',
  // LiveCoinWatch CDN — first fallback for coin logos
  'lcw.nyc3.cdn.digitaloceanspaces.com',
  // spothq GitHub CDN — second fallback for coin logos
  'raw.githubusercontent.com/spothq/cryptocurrency-icons',
]

const API_TTL_MS = 5 * 60 * 1000      // 5 minutes (price APIs)
// These three TTLs previously targeted the six-hourly GitHub Actions jobs
// that used to write these files. That was replaced by workers/data/index.js,
// which now refreshes each dataset on its own DATASETS[...].maxAge cadence
// (news.json: 2h, stock-prices.json: 4h, market.json: 6h) — but these TTLs
// were left at their old, much shorter values. The mismatch meant every open
// tab kicked off a background revalidate() fetch on a schedule 9-14x tighter
// than the data could possibly have changed: pure wasted network/battery with
// zero freshness benefit. Matched to DATASETS' maxAge so the two cannot drift
// apart silently again.
const NEWS_TTL_MS = 2 * 60 * 60 * 1000    // 2h  (news.json — matches workers/data DATASETS maxAge)
const STOCK_TTL_MS = 4 * 60 * 60 * 1000   // 4h  (stock-prices.json — matches workers/data DATASETS maxAge)
const MARKET_TTL_MS = 6 * 60 * 60 * 1000  // 6h  (market.json — matches workers/data DATASETS maxAge)

// Set gives O(1) exact-hostname lookup; only fall through to subdomain scan
// when no direct hit — avoids O(n) .some() on every intercepted request.
const PRICE_API_SET = new Set(PRICE_API_PATTERNS)
function isPriceApi(url) {
  const h = url.hostname
  if (PRICE_API_SET.has(h)) return true
  // Handle subdomains: www.stooq.com → parent 'stooq.com' must be in the set.
  const dot = h.indexOf('.')
  return dot !== -1 && PRICE_API_SET.has(h.slice(dot + 1))
}

function isStaticCdn(url) {
  return STATIC_CDN_PATTERNS.some(p => url.href.includes(p))
}

// A response that came out of a redirect cannot answer a page navigation:
// Chrome and Android's WebView reject it with net::ERR_FAILED. /dashboard
// redirects to /dashboard/ on the host, so the precached shell WAS such a
// response, and every time the network was slow or briefly gone the fallback
// below served it and the app showed WebView's "Web page not available"
// instead of the cached app. Rebuilding the response drops the flag.
async function clean(res) {
  if (!res || !res.redirected) return res
  const body = await res.blob()
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
}

// Shown only when there is no network AND nothing cached to fall back on.
// It reloads by itself: when the browser says it is back online, and every
// few seconds after a successful ping, so the app returns without a tap.
const OFFLINE_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>WalletLens</title>
<style>html,body{margin:0;height:100%;background:#0b1220;color:#e6edf6;font-family:system-ui,sans-serif}
main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px;box-sizing:border-box;text-align:center}
h1{font-size:21px;margin:0 0 10px}p{margin:0 0 24px;line-height:1.55;color:#9fb0c3;max-width:320px}
button{border:0;border-radius:999px;padding:14px 28px;font:inherit;font-weight:800;background:#16c784;color:#04130c}</style></head>
<body><main><h1>Can’t connect right now</h1>
<p>Your data is safe on this device. WalletLens will reload as soon as the connection is back.</p>
<button onclick="location.reload()">Reload</button></main><script>
var busy=false;function ping(){if(busy)return;busy=true;fetch('/manifest.webmanifest',{cache:'no-store'})
.then(function(r){if(r.ok)location.reload();else busy=false}).catch(function(){busy=false})}
addEventListener('online',ping);setInterval(ping,4000);</script></body></html>`

self.addEventListener('install', e => {
  // Auto-apply updates: activate a freshly installed worker immediately instead
  // of leaving it "waiting" behind the old one. Paired with clients.claim() in
  // activate and the controllerchange→reload guard in main.jsx, this means users
  // pick up a new deploy on their next app open — no stale cached shell, and no
  // dependence on tapping the "update available" banner. (The SKIP_WAITING
  // message handler below is kept so an explicit banner tap still works.)
  self.skipWaiting()
  e.waitUntil(
    caches.open(STATIC)
      // fetch + put rather than cache.add, so a redirected page is stored
      // clean (see clean()) and can actually be served later.
      .then(cache => Promise.all(PRECACHE_URLS.map(url =>
        fetch(url, { cache: 'reload' })
          .then(res => (res && res.ok ? clean(res).then(c => cache.put(url, c)) : null))
          .catch(() => {})
      )))
  )
})

// The page posts this when the user taps "Refresh" on the update banner, so the
// waiting worker takes over immediately (then the page reloads on controllerchange).
self.addEventListener('message', e => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

const API_CACHE_MAX = 120 // max entries before oldest are evicted
const STATIC_CACHE_MAX = 200 // HTML + assets + misc same-origin files
const CDN_CACHE_MAX = 500 // coin icons: large but bounded (one per asset)

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== STATIC && k !== API_CACHE && k !== CDN_CACHE).map(k => caches.delete(k))
      ))
      .then(async () => {
        // Trim API cache to prevent unbounded growth across long sessions.
        const cache = await caches.open(API_CACHE)
        const keys = await cache.keys()
        if (keys.length > API_CACHE_MAX) {
          await Promise.all(keys.slice(0, keys.length - API_CACHE_MAX).map(k => cache.delete(k)))
        }
      })
      .then(async () => {
        // Trim STATIC (HTML pages + same-origin files) — grows per blog page visited.
        const st = await caches.open(STATIC)
        const stKeys = await st.keys()
        if (stKeys.length > STATIC_CACHE_MAX) {
          await Promise.all(stKeys.slice(0, stKeys.length - STATIC_CACHE_MAX).map(k => st.delete(k)))
        }
      })
      .then(async () => {
        // Trim CDN cache (coin icons, Google Fonts) — unbounded without a cap
        // as users add new assets over time.
        const cdnCache = await caches.open(CDN_CACHE)
        const cdnKeys = await cdnCache.keys()
        if (cdnKeys.length > CDN_CACHE_MAX) {
          await Promise.all(cdnKeys.slice(0, cdnKeys.length - CDN_CACHE_MAX).map(k => cdnCache.delete(k)))
        }
      })
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)

  // ── HTML: always network-first, offline fallback to cached shell
  if (req.headers.get('accept')?.includes('text/html') || url.pathname === '/' || url.pathname.endsWith('.html')) {
    e.respondWith(
      // A bare fetch() has no time limit — on a slow/hanging connection it
      // would leave the tab blank far longer than the cached-shell fallback
      // below is meant to allow. Cap it so a stalled network falls through
      // to the cache almost as fast as an outright network error would.
      fetch(req, { signal: AbortSignal.timeout(10000) })
        .then(res => { if (res?.ok && !res.redirected) caches.open(STATIC).then(c => c.put(req, res.clone())); return res })
        .catch(() =>
          caches.match(req)
            // /dashboard is the app shell; / is the static home page now.
            .then(r => r || caches.match('/dashboard'))
            .then(r => r || caches.match('/dashboard/'))
            .then(r => r || caches.match('/'))
            .then(clean)
            .then(r => r || new Response(OFFLINE_HTML, {
              status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
            }))
        )
    )
    return
  }

  // ── Hashed assets (/assets/): cache-first (content-hash guarantees immutability)
  if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.open(STATIC).then(async cache => {
        const cached = await cache.match(req)
        if (cached) return cached
        try {
          const fresh = await fetch(req)
          if (fresh?.ok) {
            cache.put(req, fresh.clone())
          } else if (fresh?.status === 404) {
            // Chunk no longer exists — new deployment. Tell the requesting tab to reload.
            if (e.clientId) self.clients.get(e.clientId).then(c => c && c.postMessage({ type: 'CHUNK_404' }))
          }
          return fresh
        } catch {
          return new Response('Asset unavailable offline', { status: 503 })
        }
      })
    )
    return
  }

  // ── Static CDN assets (e.g. coin icons): cache-first in version-independent CDN cache
  if (isStaticCdn(url)) {
    e.respondWith(
      caches.open(CDN_CACHE).then(async cache => {
        const cached = await cache.match(req)
        if (cached) return cached
        const fresh = await fetch(req)
        if (fresh?.ok) cache.put(req, fresh.clone())
        return fresh
      })
    )
    return
  }

  // ── Price/market APIs: stale-while-revalidate with TTL
  if (isPriceApi(url)) {
    e.respondWith(
      caches.open(API_CACHE).then(async cache => {
        const cached = await cache.match(req)
        const now = Date.now()

        // Serve cached if fresh enough
        if (cached) {
          const cachedAt = parseInt(cached.headers.get('sw-cached-at') || '0', 10)
          if (now - cachedAt < API_TTL_MS) return cached
        }

        // Try network, update cache
        try {
          const fresh = await fetch(req)
          if (fresh?.ok) {
            // Clone with custom header to track cache time
            const headers = new Headers(fresh.headers)
            headers.set('sw-cached-at', String(now))
            const body = await fresh.clone().arrayBuffer()
            cache.put(req, new Response(body, { status: fresh.status, statusText: fresh.statusText, headers }))
            return fresh
          }
          // Rate-limited / upstream error — prefer stale data over an error payload
          return cached || fresh
        } catch {
          // Offline — return stale cache if available, regardless of TTL
          return cached || new Response(JSON.stringify({ error: 'offline' }), {
            status: 503, headers: { 'Content-Type': 'application/json' }
          })
        }
      })
    )
    return
  }

  // ── Periodically-updated JSON feeds: stale-while-revalidate
  // These are served by the data service, which refreshes them on its own
  // schedule. Serve stale instantly then revalidate in the background.
  //
  // The origin check accepts both the deployment's own origin and the
  // canonical one, because the client picks between them at runtime.
  const feedTtl = url.pathname === '/news.json' ? NEWS_TTL_MS
    : url.pathname === '/stock-prices.json' ? STOCK_TTL_MS
    : url.pathname === '/market.json' ? MARKET_TTL_MS
    : null
  if (isDataOrigin(url) && feedTtl !== null) {
    e.respondWith(
      caches.open(API_CACHE).then(async cache => {
        const cached = await cache.match(req)
        const now = Date.now()
        async function revalidate() {
          try {
            const fresh = await fetch(req)
            if (fresh?.ok) {
              const headers = new Headers(fresh.headers)
              headers.set('sw-cached-at', String(now))
              const body = await fresh.clone().arrayBuffer()
              cache.put(req, new Response(body, { status: fresh.status, statusText: fresh.statusText, headers }))
            }
            return fresh
          } catch { return null }
        }
        if (cached) {
          const age = now - parseInt(cached.headers.get('sw-cached-at') || '0', 10)
          if (age < feedTtl) return cached  // fresh — skip network
          e.waitUntil(revalidate())         // stale — serve now, refresh in background
          return cached
        }
        // Cold cache: network first, then the install-time precopy in STATIC.
        return await revalidate()
          || await caches.match(req)
          || new Response('{}', { status: 503 })
      })
    )
    return
  }

  // ── The screenshot reader's engine and model (/ocr/, ~7 MB): left to the
  // browser's HTTP cache, and the model to the reader's own IndexedDB copy.
  // Copying them into STATIC as well would store them twice, and again on
  // every release, for a feature most visits never open.
  if (url.origin === self.location.origin && url.pathname.startsWith('/ocr/')) return

  // ── Same-origin static files (icons, manifest, etc): network with cache fallback
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then(res => { if (res?.ok) caches.open(STATIC).then(c => c.put(req, res.clone())); return res })
        .catch(() => caches.match(req))
    )
  }
})

// ── Web Push: show a notification even when the app is fully closed ──────────
// The push-api Deno service sends { title, body, tag, url, channel, sym }.
// `channel` is one of target | move | level | news | digest | retention |
// feature | test and decides how loud the notification is allowed to be.

// Channels the user asked for by name earn a buzz; the ones we initiated on
// their behalf (a daily brief, a come-back nudge) arrive silently. Same
// notification tray, very different level of consent.
//
// The dividing line is the server's own: notify-logic.js marks exactly the
// price channels `urgency: 'high'`, because a price that has already moved is
// the only thing here that goes stale in minutes. This set must stay equal to
// that one — `level` was missing from it, so the round-number alerts ("BTC
// drops below $77,000") were pushed at high urgency and then rendered mute:
// no sound, no buzz, nothing until the phone was picked up and unlocked. A
// price alert nobody hears is not a price alert. notificationSound.test.js
// now derives the set from CHANNEL_DELIVERY so the two cannot drift again.
const LOUD_CHANNELS = new Set(['target', 'signal', 'move', 'level', 'zakat', 'guardian', 'test'])

// The bell's inbox. A worker has no localStorage, so a push is kept in
// IndexedDB until a window drains it (notifyInbox.js), and any open window is
// told to drain now.
function keepForInbox(item) {
  return new Promise(resolve => {
    let req
    try { req = indexedDB.open('wl-inbox', 1) } catch { resolve(); return }
    req.onupgradeneeded = () => { try { req.result.createObjectStore('items', { autoIncrement: true }) } catch {} }
    req.onerror = () => resolve()
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction('items', 'readwrite')
        tx.objectStore('items').add(item)
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => { db.close(); resolve() }
      } catch { db.close(); resolve() }
    }
  }).then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .then(list => list.forEach(c => { try { c.postMessage({ type: 'WL_PUSH' }) } catch {} }))
    .catch(() => {})
}

self.addEventListener('push', e => {
  let data = {}
  try { data = e.data ? e.data.json() : {} } catch { data = { body: e.data && e.data.text() } }
  const title = data.title || 'WalletLens'
  const channel = data.channel || 'walletlens'
  const loud = LOUD_CHANNELS.has(channel)

  e.waitUntil(Promise.all([keepForInbox({ title, body: data.body || '', url: data.url || '/', channel, tag: data.tag || channel, at: Date.now() }),
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icon-192.png',
      // The badge is a MASK, not a picture: Android discards the colour and
      // keeps only the alpha channel, then tints what survives. icon-192.png
      // is 95% opaque — a rounded plate with the mark on top — so the mask was
      // the plate, and the status bar showed a plain grey square. badge-96.png
      // is the mark alone on transparency.
      badge: '/badge-96.png',
      tag: data.tag || channel,
      // Same tag replaces an older notification rather than stacking; renotify
      // makes the replacement still alert, so a second BTC move isn't silent.
      renotify: true,
      silent: !loud,
      vibrate: loud ? [80, 40, 80] : undefined,
      // An alarm the user set (a price target, a chart signal) stays until seen.
      requireInteraction: channel === 'target' || channel === 'signal',
      timestamp: Date.now(),
      data: { url: data.url || '/', channel, sym: data.sym || '' },
    })])
  )
})

// Tapping a notification deep-links into the app.
//
// Two things this has to get right:
//  • Payloads carry either a path ("/alerts") or an absolute URL
//    ("https://walletlens.live/alerts"). The old code compared a *pathname*
//    against whatever came in, so an absolute URL never matched an open window
//    and every tap opened a duplicate.
//  • Inside the installed Android app there is exactly one window. Calling
//    openWindow() there launches a browser tab *outside* the app instead of
//    deep-linking it, which is the "notification opens the website, not the
//    app" complaint. So navigate the window we already have whenever there is
//    one, and only open a new one as a last resort.
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const info = e.notification.data || {}
  const raw = info.url || '/'
  let target
  try { target = new URL(raw, self.location.origin) }
  catch { target = new URL('/', self.location.origin) }

  // Tag the landing URL so re-engagement is measurable. Without this a
  // win-back push that works looks identical in analytics to one that doesn't,
  // and there is no way to tell which channel is worth keeping.
  if (info.channel) {
    target.searchParams.set('utm_source', 'push')
    target.searchParams.set('utm_medium', 'notification')
    target.searchParams.set('utm_campaign', info.channel)
  }
  target = target.href

  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const mine = list.filter(c => {
        try { return new URL(c.url).origin === self.location.origin } catch { return false }
      })
      // Already on the exact page — just bring it forward.
      const exact = mine.find(c => c.url === target)
      if (exact) return 'focus' in exact ? exact.focus() : undefined

      const open = mine[0]
      if (open) {
        // navigate() is only allowed on clients this worker controls; fall back
        // to focusing the window if it refuses rather than losing the tap.
        const nav = 'navigate' in open
          ? open.navigate(target).catch(() => open)
          : Promise.resolve(open)
        return nav.then(c => {
          const win = c || open
          return win && 'focus' in win ? win.focus() : undefined
        })
      }
      return self.clients.openWindow(target)
    })
  )
})
