// The onboarding object, without a screen: which pieces it has, how tall each
// one is, how it stands on each step, and what the words under it say.
// NativeOnboarding.jsx draws the words, onboardScene.js draws the object.

import { FIAT_PREFIX, STOCK_PREFIX } from './data/assets'
import { setupAsset, rowValue } from './components/WelcomeStart'
import { lookOf, stack } from './pieceLook'

export { lookOf }

export const STEPS = ['welcome', 'own', 'weight', 'reveal', 'line', 'glass', 'ready']
export const DRAFT_KEY = 'wl_welcome_draft'
// A taller stack than this stops reading as pieces; the rest become one.
export const MAX_PIECES = 9

/** The tiles offered first; anything else comes from the full picker. */
export function starterAssets(t = (k) => k, currency = 'USD') {
  return [
    setupAsset('crypto', 'bitcoin', t), setupAsset('crypto', 'ethereum', t), setupAsset('crypto', 'solana', t),
    setupAsset('stock', 'AAPL', t), setupAsset('stock', 'TSLA', t), setupAsset('stock', 'NVDA', t),
    setupAsset('metal', 'gold-g', t), setupAsset('cash', currency, t), setupAsset('other', 'real-estate', t),
  ]
}

export const assetKey = (a) => `${a.id}|${a.unit || ''}`

/** What a stored holding is, in the picker's own categories. */
export function catOfHolding(h) {
  const id = String(h.coin_id || '')
  if (id.startsWith(FIAT_PREFIX)) return 'cash'
  if (id.startsWith(STOCK_PREFIX)) return 'stock'
  if (id.startsWith('metal:')) return 'metal'
  if (id.startsWith('other:') || id.startsWith('bond:')) return 'other'
  return 'crypto'
}

/**
 * Everything the object is made of: what was typed here, plus whatever is
 * already saved (a screenshot import or a restored backup), largest first.
 */
export function piecesOf(rows, holdings, prices) {
  const by = new Map()
  const add = (asset, value, amt) => {
    const at = by.get(asset.id)
    if (at) { at.value += value; return }
    by.set(asset.id, { key: assetKey(asset), asset, value, amt })
  }
  for (const h of holdings || []) {
    const amt = Number(h.amount || 0)
    if (!(amt > 0)) continue
    const id = h.coin_id, cat = catOfHolding(h)
    const valued = id.startsWith('other:') || id.startsWith('bond:')
    const px = prices[id]?.usd ?? (valued || id === `${FIAT_PREFIX}usd` ? 1 : 0)
    add({ id, cat, sym: String(h.coin_symbol || '').toUpperCase(), label: h.coin_name || h.coin_symbol, unit: '', image: h.coin_image || '' }, amt * px, amt)
  }
  for (const r of rows) {
    if (parseFloat(r.amt) > 0) add(r.asset, rowValue(r, prices), parseFloat(r.amt))
  }
  return [...by.values()].sort((a, b) => b.value - a.value)
}

/** Whole percentages that add up to 100 (largest remainder). */
export function sharesOf(pieces) {
  const total = pieces.reduce((s, p) => s + p.value, 0)
  if (!(total > 0)) return pieces.map(() => 0)
  const raw = pieces.map(p => p.value / total * 100)
  const out = raw.map(Math.floor)
  let left = 100 - out.reduce((s, v) => s + v, 0)
  raw.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left-- } })
  return out
}

/**
 * The one sentence under the total. Property, vehicles, a business: anything
 * that cannot be sold in days counts as slow.
 * @returns {{ key: 'single'|'slow'|'top', name?: string, pct?: number }|null}
 */
export function insightOf(pieces) {
  const total = pieces.reduce((s, p) => s + p.value, 0)
  if (!(total > 0)) return null
  if (pieces.length === 1) return { key: 'single', name: pieces[0].asset.label }
  const slow = pieces.filter(p => p.asset.id.startsWith('other:')).reduce((s, p) => s + p.value, 0)
  const quick = Math.round((1 - slow / total) * 100)
  if (quick < 50) return { key: 'slow', pct: quick }
  return { key: 'top', name: pieces[0].asset.label, pct: sharesOf(pieces)[0] }
}

/** The top of the slider, as a round amount worth about $100k (or $1m for property). */
export function sliderMax(asset, prices) {
  const reach = asset.id === 'other:real-estate' ? 1e6 : 1e5
  const px = asset.valued ? 1 : rowValue({ asset, amt: '1' }, prices)
  if (!(px > 0)) return 100
  const raw = reach / px
  const p = 10 ** Math.floor(Math.log10(raw))
  const n = raw / p
  return Number(((n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p).toPrecision(2))
}

/** Slider position 0..1 to an amount: fine steps near zero, round figures throughout. */
export function amountAt(pos, max) {
  const x = Math.min(1, Math.max(0, pos)) ** 2 * max
  if (x <= 0) return 0
  const step = 10 ** (Math.floor(Math.log10(x)) - 1)
  return Number((Math.round(x / step) * step).toPrecision(6))
}
export const positionOf = (amt, max) => Math.sqrt(Math.min(1, Math.max(0, (parseFloat(amt) || 0) / max)))

const RANK = ['rest', 'other', 'metal', 'cash', 'stable', 'local', 'stock', 'crypto']
const rank = (e) => RANK.indexOf(e.cat || 'rest')

/**
 * How the pieces stand on one step. Heights are in the object's own units:
 * the whole stack is about 200 tall once it is proportional.
 */
export function layersFor(step, { pieces, rows, at = 0, focus = '', prices = {}, hero = [] }) {
  const entry = (asset, share = 0) => ({ key: asset.id, cat: asset.cat, look: lookOf(asset), share })
  let list
  if (step === 'welcome') list = hero.map(a => entry(a))
  else if (step === 'own' || step === 'weight') list = rows.map(r => ({ ...entry(r.asset), row: r }))
  else {
    const total = pieces.reduce((s, p) => s + p.value, 0)
    const shown = pieces.length > MAX_PIECES ? pieces.slice(0, MAX_PIECES - 1) : pieces
    list = shown.map(p => entry(p.asset, total > 0 ? p.value / total : 1 / pieces.length))
    if (shown.length < pieces.length) {
      const rest = pieces.slice(shown.length)
      list.push({ key: 'rest', look: { c: '#39524a', m: .6, r: .35, l: '#ffffff', text: `+${rest.length}` }, share: total > 0 ? rest.reduce((s, p) => s + p.value, 0) / total : rest.length / pieces.length })
    }
  }
  // One order for every step, so a piece never jumps past another: the heavy,
  // slow things at the foot, coins at the top. The welcome order is its own.
  if (step !== 'welcome') list = list.map((e, i) => [e, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || y[1] - x[1]).map(x => x[0])
  const n = list.length
  const current = rows[at]
  let y = 0
  const out = list.map((e, i) => {
    const now = step === 'weight' && e.row === current
    const h = step === 'welcome' ? 34
      : step === 'own' ? Math.min(40, 190 / n - 4)
      : step === 'weight' ? (now ? 30 + 66 * positionOf(e.row.amt, sliderMax(e.row.asset, prices)) : Math.min(30, 104 / Math.max(1, n - 1) - 4))
      : 9 + e.share * (200 - 9 * n)
    const layer = {
      key: e.key, look: e.look, h: Math.max(6, h), y,
      twist: step === 'welcome' ? i * 15 - 30 : step === 'own' || step === 'weight' ? (i % 2 ? 10 : -8) : 0,
      out: step === 'reveal' && focus === e.key ? 40 : 0,
      dim: (step === 'weight' && !now) || (step === 'reveal' && !!focus && focus !== e.key),
    }
    y += layer.h + (step === 'welcome' ? 18 : step === 'own' || step === 'weight' ? 4 : .6)
    return layer
  })
  return { layers: out, height: y }
}

/** The figure the first alert watches for: `fall` percent under today, rounded to something you would say aloud. */
export function alertLevel(total, fall) {
  const x = total * (1 - fall / 100)
  if (!(x > 0)) return 0
  const step = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 2)
  return Math.round(x / step) * step
}

/** The interests the rest of the app orders itself by. */
export function interestsOf(pieces) {
  const m = { crypto: 'crypto', stable: 'stablecoins', stock: 'stocks', local: 'stocks', cash: 'cash' }
  const out = pieces.map(({ asset: a }) => a.id === 'metal:xau' ? 'gold' : a.id === 'metal:xag' ? 'silver' : a.cat === 'metal' ? 'commodities'
    : a.id.startsWith('bond:') ? 'bonds' : a.id === 'other:real-estate' ? 'realestate' : m[a.cat])
  return [...new Set(out.filter(Boolean))]
}

export function readDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
    if (!d || !Array.isArray(d.rows)) return {}
    return { ...d, rows: d.rows.filter(r => r?.asset?.id) }
  } catch { return {} }
}
export function writeDraft(d) {
  try { d ? localStorage.setItem(DRAFT_KEY, JSON.stringify(d)) : localStorage.removeItem(DRAFT_KEY) } catch { /* private mode */ }
}

/**
 * Changes when the object should be rebuilt: something was bought or sold, or
 * a piece's share of the whole moved by half a percent (1px of the object).
 * Not on dollar amounts. The object draws for 20 s after every change and
 * prices refresh every 30 to 60 s, so in a large portfolio, where any tick
 * moves some holding by a few dollars, it never came to rest.
 */
export function objectKey(enriched) {
  const rows = (enriched || []).filter(h => h?.coin_id && h.value > 0)
  const total = rows.reduce((s, h) => s + h.value, 0)
  return rows.map(h => `${h.coin_id}:${Math.round(h.value / total * 200)}`).sort().join()
}

/**
 * Home's object: what is really held, by value, with the smallest folded into
 * one piece. `fall` ({ crypto: 30 }) shows it as it would be after a fall, on
 * the same scale, so a loss is seen as a loss.
 */
export function homeObject(enriched, { fall = null, tall = 200 } = {}) {
  const rows = (enriched || []).filter(h => h?.coin_id && h.value > 0).sort((a, b) => b.value - a.value)
  const total = rows.reduce((s, h) => s + h.value, 0)
  if (!(total > 0)) return { layers: [], height: 0 }
  const shown = rows.length > MAX_PIECES ? rows.slice(0, MAX_PIECES - 1) : rows
  const list = shown.map(h => {
    const cat = catOfHolding(h)
    return { key: h.coin_id, cat, look: lookOf({ id: h.coin_id, cat, sym: String(h.coin_symbol || '').toUpperCase(), label: h.coin_name, image: h.coin_image }), share: h.value / total }
  })
  if (shown.length < rows.length) {
    const rest = rows.slice(shown.length)
    list.push({ key: 'rest', look: { c: '#39524a', m: .6, r: .35, l: '#ffffff', text: `+${rest.length}` }, share: rest.reduce((s, h) => s + h.value, 0) / total })
  }
  list.sort((a, b) => rank(a) - rank(b) || a.share - b.share)
  const whole = stack(list, tall)
  if (!fall) return whole
  let y = 0
  const layers = whole.layers.map((l, i) => {
    const h = Math.max(6, l.h * (1 - (fall[list[i].cat] || 0) / 100)), out = { ...l, h, y }
    y += h + .6
    return out
  })
  return { layers, height: y }
}
