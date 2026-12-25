import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fitInside, toSaved, fromSaved } from './drumPlace'
import { drumFaces, frontFace, drumTicker, drumWidth } from './components/HoldingsDrum'

// The balance card's three logos and "+N" became a drum that rolls through
// every holding with today's move.
const here = dirname(fileURLToPath(import.meta.url))
const read = (p) => readFileSync(join(here, p), 'utf8')
const hs = (n) => Array.from({ length: n }, (_, i) => ({ coin_id: `c${i}`, coin_symbol: `C${i}`, pct24h: i - 2 }))

describe('the holdings drum', () => {
  it('shows every holding, each a button that opens it', () => {
    expect(drumFaces(hs(4))).toHaveLength(4)
    expect(drumFaces(hs(25))).toHaveLength(25)
    expect(drumFaces([null, { coin_symbol: 'X' }])).toHaveLength(0)
    const src = read('components/HoldingsDrum.jsx')
    expect(src).toMatch(/onClick=\{open\(f\)\}/)
    expect(src).toMatch(/onAsset\?\.\(f\)/)
    expect(read('components/HomeTop.jsx')).toMatch(/onAsset=\{onAsset\}/)
  })
  it('shows every ticker in full, and widens to fit the longest', () => {
    expect(drumTicker({ coin_symbol: 'COMI.CA' })).toBe('COMI.CA')
    expect(drumTicker({ coin_symbol: 'aapl' })).toBe('AAPL')
    expect(drumTicker({ coin_symbol: 'STONKBROKER' })).toBe('STONKBROKER')
    expect(drumWidth([{ coin_symbol: 'ETH' }])).toBe(112)
    expect(drumWidth([{ coin_symbol: 'STONKBROKER' }])).toBe(117)
    expect(drumWidth([{ coin_symbol: 'US TREASURY 10Y' }])).toBe(144)
    expect(read('v3.css')).not.toMatch(/\.nl-drum-face b \{[^}]*text-overflow/)
  })
  it('spins by drag and does not open a holding at the end of a drag', () => {
    const src = read('components/HoldingsDrum.jsx')
    expect(src).toMatch(/angle\.current = d\.a - \(dy \/ faceH\) \* step/)
    expect(src).toMatch(/if \(box\.current\?\.dataset\.dragged\)/)
  })
  it('can be carried anywhere, never off the edge, and is remembered across widths', () => {
    const phone = { w: 120, h: 210, W: 390, H: 3000 }
    expect(fitInside(-50, 9999, phone)).toEqual({ x: 6, y: 2784 })
    expect(fitInside(100, 500, phone)).toEqual({ x: 100, y: 500 })
    expect(fitInside(100, -999, { ...phone, air: 60 }).y).toBe(-54)
    const right = toSaved({ x: 264, y: 700 }, phone)
    expect(right).toEqual({ x: 1, y: 700 })
    expect(fromSaved(right, { ...phone, W: 600 })).toEqual({ x: 474, y: 700 })
    // a page that has not filled in yet holds it inside for now
    expect(fromSaved(right, { ...phone, H: 400 }).y).toBe(184)
  })
  it('moves by its grip or a press and hold, without pulling the page to refresh', () => {
    const src = read('components/HoldingsDrum.jsx')
    expect(src).toMatch(/place\.lift\(d\.x, d\.y\)\s*\}, HOLD_MS\)/)
    expect(src).toMatch(/aria-label=\{t\('nlDrumMove'\)\}/)
    expect(read('components/PullToRefresh.jsx')).toMatch(/\.nl-drum-at/)
  })
  it('knows which face is in front, to stop square on it', () => {
    expect(frontFace(0, 6)).toBe(0)
    expect(frontFace(61, 6)).toBe(1)
    expect(frontFace(359, 6)).toBe(0)
    expect(frontFace(-60, 6)).toBe(5)
  })
  it('replaces the old logo stack on the balance card', () => {
    const top = read('components/HomeTop.jsx')
    expect(top).toMatch(/<HoldingsDrum holdings=\{enriched\} label=\{t\('nlHoldings'\)\} onAsset=\{onAsset\}/)
    expect(top).not.toMatch(/className="nl-stack"/)
  })
  it('rests off screen and respects reduced motion', () => {
    const src = read('components/HoldingsDrum.jsx')
    expect(src).toMatch(/visible && !document\.hidden && idle/)
    expect(src).toMatch(/prefers-reduced-motion: reduce/)
  })
  it('shows each holding\'s price under its ticker, in the card\'s currency', () => {
    const src = read('components/HoldingsDrum.jsx')
    expect(src).toMatch(/<span className="nl-drum-l2">\s*\{px && <small>\{px\}<\/small>\}/)
    expect(read('components/HomeTop.jsx')).toMatch(/priceOf=\{\(h\) => \(h\.price > 0 \? price\(h\.price, cv\) : ''\)\}/)
    // a long price widens the drum like a long ticker does
    expect(drumWidth([{ coin_symbol: 'ETH' }], () => '$12,345.67')).toBe(125)
    expect(drumWidth([{ coin_symbol: 'ETH' }], () => '')).toBe(112)
  })
  it('is larger and sharp on a wide screen', () => {
    const src = read('components/HoldingsDrum.jsx')
    expect(src).toMatch(/const faceH = wide \? FACE_H_WIDE : FACE_H/)
    const css = read('v3.css')
    expect(css).toMatch(/\.nl-drum\.wide \{ height: 212px;/)
    // no will-change: it rasterised the turning faces and blurred the text
    expect(css).not.toMatch(/\.nl-drum-cyl \{[^}]*will-change/)
  })
})
