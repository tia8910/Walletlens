// The Analyze page's score out of 100: how well what you own is looked after,
// not how much it made. Four plain parts, each out of 100, averaged. Worked
// out on the device; nothing is sent anywhere.

import { isStablecoin } from './stablecoins'

const DAY = 864e5
const isCash = (h) => /^(fiat|cash):/.test(h.coin_id || '') || h.category === 'fiat' || isStablecoin(h.coin_id, h.coin_symbol)
const round = (v) => Math.round(Math.max(0, Math.min(100, v)))

/** When the last copy was made (ms), 0 for never. */
export const lastCopyAt = () => {
  try { return Math.max(0, ...['wl_drive_backup_at', 'wl_drive_remote_at'].map(k => Number(localStorage.getItem(k)) || 0)) } catch { return 0 }
}

/**
 * @returns null with nothing valued, else { score, parts: [{ id, score, ... }] }
 *  backup: a copy in the last month 100, an older one 60, none 0
 *  alerts: 25 for each live alert, up to 100
 *  spread: 100 when no single asset is above 20%, 0 when one is everything
 *  cash:   100 at 10% of the total or more in cash and stablecoins
 */
export function moneyHealth({ enriched = [], alerts = 0, copyAt = 0, now = Date.now() }) {
  const rows = enriched.filter(h => h.value > 0)
  const total = rows.reduce((s, h) => s + h.value, 0)
  if (!(total > 0)) return null
  const top = rows.reduce((a, b) => (b.value > a.value ? b : a))
  const share = top.value / total
  const cash = rows.filter(isCash).reduce((s, h) => s + h.value, 0) / total
  const age = copyAt > 0 ? now - copyAt : Infinity
  const parts = [
    { id: 'backup', score: age <= 31 * DAY ? 100 : copyAt > 0 ? 60 : 0, state: age <= 31 * DAY ? 'ok' : copyAt > 0 ? 'old' : 'none' },
    { id: 'alerts', score: round(alerts * 25), count: alerts },
    { id: 'spread', score: round((1 - share) / .8 * 100), name: top.coin_name || top.coin_symbol || '', pct: Math.round(share * 100) },
    { id: 'cash', score: round(cash / .1 * 100), pct: Math.round(cash * 100) },
  ]
  return { score: Math.round(parts.reduce((s, p) => s + p.score, 0) / parts.length), parts }
}
