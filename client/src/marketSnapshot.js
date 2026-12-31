import { dataUrl } from './apiHosts.js'

// ── One market.json per page load ─────────────────────────────────────────
//
// market.json (~250 KB, ~50 KB gzip: the top 250 coins with sparklines) used
// to be fetched by three callers, each building its own cache-buster:
//
//   api.js            ?t = now / 30 min   (prices fallback)
//   Dashboard.jsx     ?t = now / 1 h      (7-day arrows, sparklines)
//   SentimentTicker   ?t = now / 1 h      (market mood)
//
// The 30-minute and hourly buckets never produce the same number, so the
// browser treated them as different URLs and downloaded the file at least
// twice on every Home load — and three times when the two hourly callers
// raced, since an in-flight request is not shared through the HTTP cache.
//
// Every caller now goes through here: one URL, one request in flight at a
// time, and the parsed payload reused for ten minutes. The 30-minute bucket
// matches the cron that rewrites the file.
const FRESH_MS = 10 * 60_000
const BUCKET_MS = 30 * 60_000
const TIMEOUT_MS = 5000

let _data = null
let _at = 0
let _inflight = null

export function marketSnapshotUrl(now = Date.now()) {
  return dataUrl('market.json') + '?t=' + Math.floor(now / BUCKET_MS)
}

/**
 * The parsed market.json payload, or null when it could not be loaded.
 * Concurrent callers share one request; a failure is not cached, so the next
 * caller tries again.
 */
export function loadMarketSnapshot() {
  const now = Date.now()
  if (_data && now - _at < FRESH_MS) return Promise.resolve(_data)
  if (_inflight) return _inflight
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null
  _inflight = fetch(marketSnapshotUrl(now), ctrl ? { signal: ctrl.signal } : undefined)
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (Array.isArray(d?.coins) && d.coins.length > 0) {
        _data = d
        _at = Date.now()
        return d
      }
      return null
    })
    .catch(() => null)
    .finally(() => {
      if (timer) clearTimeout(timer)
      _inflight = null
    })
  return _inflight
}

/** Test hook: forget the cached payload. */
export function _resetMarketSnapshot() {
  _data = null
  _at = 0
  _inflight = null
}
