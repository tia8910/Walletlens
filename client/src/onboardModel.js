// The onboarding object, without a screen: which pieces it has, how tall each
// one is, how it stands on each step, and what the words under it say.
// NativeOnboarding.jsx draws the words, onboardScene.js draws the object.

import { FIAT_PREFIX, STOCK_PREFIX } from './data/assets'
import { setupAsset, rowValue } from './components/WelcomeStart'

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

// Body colour, metalness, roughness, ink colour, and the mark in relief.
const LOOKS = {
  bitcoin: ['#ff8a12', .75, .26, '#fff4e2', 'btc'],
  ethereum: ['#6f7ff0', .8, .24, '#eef0ff', 'eth'],
  solana: ['#8b45ff', .78, .24, '#7dffd6', 'sol'],
  'stock:aapl': ['#5a6067', .9, .34, '#f4f6f8', 'aapl'],
  'stock:tsla': ['#b80f1c', .7, .2, '#fff1f1', 'tsla'],
  'stock:nvda': ['#5f9c00', .75, .28, '#f6ffe4', 'nvda'],
  'metal:xau': ['#ffd257', .82, .24, '#5a3900', 'gold', '#8a5600'],
  'metal:xag': ['#dfe5e8', 1, .22, '#39444a', 'gold'],
  'metal:xpt': ['#c9d2da', 1, .18, '#2d3b48', 'gold'],
  'metal:xcu': ['#d9804a', .9, .28, '#4d1f08', 'gold'],
  'other:real-estate': ['#f2eee6', 0, .22, '#b98a2c', 'home'],
}
const KIND_COLOR = { crypto: '#c98a3a', stable: '#1f9a7c', stock: '#3f6fd8', local: '#1c86b8', cash: '#d3dcd8', metal: '#c9d2da', other: '#8d6bd6' }

/** How one asset's piece is made. Assets without a mark of ours carry their own logo as a picture, or their ticker. */
export function lookOf(a) {
  const k = LOOKS[a.id]
  if (k) return { c: k[0], m: k[1], r: k[2], l: k[3], mark: k[4], glow: k[5] || null, stone: k[4] === 'home' }
  if (a.id?.startsWith(FIAT_PREFIX)) return { c: '#d3dcd8', m: 1, r: .26, l: '#0f5a3c', ...(a.id === `${FIAT_PREFIX}usd` ? { mark: 'cash' } : { text: a.sym }) }
  return { c: KIND_COLOR[a.cat] || KIND_COLOR.other, m: .75, r: .26, l: '#ffffff', text: String(a.sym || a.label || '?').slice(0, 5), logo: a.cat === 'other' || a.cat === 'metal' ? null : { id: a.id, sym: a.sym, image: a.image || '' } }
}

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
