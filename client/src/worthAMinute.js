// "Worth a minute": at most three things on Home that matter today, each with
// what it costs in the user's own money and one action. All worked out on the
// device from what the app already shows; nothing is sent anywhere.

import { isStablecoin } from './stablecoins'

const SNOOZE_KEY = 'wl_minute_later'
const WEEK = 7 * 864e5
// Falls that have really happened within a month or so, per kind of asset.
export const BAD_MONTH = { crypto: 30, stock: 20 }

const kindOf = (id = '') => /^stock:/.test(id) ? 'stock' : /^(fiat|metal|other|bond):/.test(id) ? null : 'crypto'

function readSnoozed(now = Date.now()) {
  try {
    const v = JSON.parse(localStorage.getItem(SNOOZE_KEY) || '{}')
    return Object.fromEntries(Object.entries(v).filter(([, at]) => now - at < WEEK))
  } catch { return {} }
}
export function snooze(id, now = Date.now()) {
  try { localStorage.setItem(SNOOZE_KEY, JSON.stringify({ ...readSnoozed(now), [id]: now })) } catch { /* private mode */ }
}

/** A price to be warned at: about 10% under, as a figure you would say aloud. */
export function warnAt(price) {
  const x = price * .9
  if (!(x > 0)) return 0
  const step = 10 ** (Math.floor(Math.log10(x)) - 1)
  return Number((Math.floor(x / step) * step).toPrecision(6))
}

/**
 * @param enriched Home's own rows (value, price, amount, total_invested)
 * @returns [{ id, kind: 'crash'|'under'|'backup', cost?, ... }] most costly first, the backup last
 */
export function worthAMinute({ enriched = [], alerts = [], backedUp = false, snoozed = {} }) {
  const rows = enriched.filter(h => h.value > 0)
  const total = rows.reduce((s, h) => s + h.value, 0)
  const out = []
  if (total > 0) {
    // The kind of asset whose bad month would hurt the most, if it is a real share of everything.
    const by = {}
    for (const h of rows) {
      const k = kindOf(h.coin_id)
      if (k && !isStablecoin(h.coin_id, h.coin_symbol)) by[k] = (by[k] || 0) + h.value
    }
    const [k, v] = Object.entries(by).sort((a, b) => b[1] * BAD_MONTH[b[0]] - a[1] * BAD_MONTH[a[0]])[0] || []
    if (k && v / total >= .25) out.push({ id: `crash:${k}`, kind: 'crash', group: k, share: Math.round(v / total * 100), fall: BAD_MONTH[k], cost: v * BAD_MONTH[k] / 100 })
    // The largest loss nothing is watching.
    const watched = new Set(alerts.filter(a => !a.triggered).map(a => a.coin_id))
    const under = rows.filter(h => kindOf(h.coin_id) && h.price > 0 && h.total_invested > h.value * 1.05 && !watched.has(h.coin_id) && !isStablecoin(h.coin_id, h.coin_symbol))
      .map(h => ({ h, loss: h.total_invested - h.value })).sort((a, b) => b.loss - a.loss)[0]
    if (under && under.loss >= total * .005) out.push({ id: `under:${under.h.coin_id}`, kind: 'under', coin: under.h, cost: under.loss, pct: Math.round(under.loss / under.h.total_invested * 100), at: warnAt(under.h.price) })
  }
  if (rows.length && !backedUp) out.push({ id: 'backup', kind: 'backup', count: rows.length })
  return out.filter(m => !snoozed[m.id])
}

export { readSnoozed }
