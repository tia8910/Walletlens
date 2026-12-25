// How each asset's piece of the 3D object is made. Small on purpose: the lock
// screen needs it before the rest of the app has loaded.

const FIAT = 'fiat:'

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
  if (a.id?.startsWith(FIAT)) return { c: '#d3dcd8', m: 1, r: .26, l: '#0f5a3c', ...(a.id === `${FIAT}usd` ? { mark: 'cash' } : { text: a.sym }) }
  return { c: KIND_COLOR[a.cat] || KIND_COLOR.other, m: .75, r: .26, l: '#ffffff', text: String(a.sym || a.label || '?').slice(0, 5), logo: a.cat === 'other' || a.cat === 'metal' ? null : { id: a.id, sym: a.sym, image: a.image || '' } }
}

/** The object shown before anyone is let in: the same for everybody, so a locked phone says nothing about what its owner holds. */
export const SAMPLE = ['other:real-estate', 'metal:xau', 'stock:aapl', 'ethereum', 'bitcoin'].map((id, i) => ({ key: id, look: lookOf({ id }), share: [.34, .14, .12, .14, .26][i] }))

/** Pieces with shares, stacked: `tall` units high in all, each at least 6. */
export function stack(list, tall = 200) {
  const n = list.length
  let y = 0
  const layers = list.map(p => {
    const h = Math.max(6, 6 + p.share * (tall - 6 * n))
    const l = { key: p.key, look: p.look, h, y, twist: 0, out: 0, dim: false }
    y += h + .6
    return l
  })
  return { layers, height: y }
}
