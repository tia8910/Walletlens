import { describe, it, expect } from 'vitest'
import { sigmaSeries, voteSeries, trendRead7, rangeAhead, touchOdds, closedCandles, barsIn, keyLevels, smartRead, pctOf, HORIZONS } from './smartRead'
import { ODDS } from './smartOdds'

const walk = (n, step, start = 100, t0 = Date.UTC(2025, 0, 1)) => {
  const out = []; let c = start
  for (let i = 0; i < n; i++) { const o = c; c *= 1 + step(i); out.push({ t: t0 + i * 864e5, o, h: Math.max(o, c) * 1.01, l: Math.min(o, c) * 0.99, c }) }
  return out
}
const wavy = walk(320, i => Math.sin(i) * 0.02)

describe('smart read', () => {
  it('ships odds for every timeframe, falling with distance', () => {
    for (const tf of Object.keys(HORIZONS)) for (const T of ODDS[tf]) {
      expect(T.end[0]).toBeLessThan(T.mid[0]); expect(T.end[1]).toBeGreaterThan(T.mid[1])
      for (const k of ['up', 'down']) { expect(T[k].length).toBe(T.z.length); T[k].forEach((v, i) => i && expect(v).toBeLessThanOrEqual(T[k][i - 1])) }
    }
  })
  it('reads a steady climb as strong up and a slide as strong down', () => {
    expect(trendRead7(walk(200, () => 0.01)).state).toBe('strongUp')
    expect(trendRead7(walk(200, () => -0.01)).score).toBe(-7)
    expect(trendRead7(walk(60, () => 0.01))).toBeNull()
  })
  it('never looks ahead: adding candles leaves earlier values alone', () => {
    const cut = wavy.slice(0, 250)
    expect(sigmaSeries(wavy)[249]).toBe(sigmaSeries(cut)[249])
    expect(voteSeries(wavy)[249]).toEqual(voteSeries(cut)[249])
  })
  it('nearer prices and longer waits are likelier', () => {
    const s = 0.03, o = (p, bars) => touchOdds(s, 100, p, '1d', bars)
    expect(o(105, 7)).toBeGreaterThan(o(120, 7)); expect(o(120, 30)).toBeGreaterThan(o(120, 7)); expect(o(95, 7)).toBeGreaterThan(o(80, 7))
    expect(o(100, 7)).toBe(1); expect(touchOdds(0, 100, 105, '1d', 7)).toBeNull()
    const wide = rangeAhead(s, 100, '1d', 30), mid = rangeAhead(s, 100, '1d', 30, 'mid')
    expect(wide.lo).toBeLessThan(mid.lo); expect(wide.hi).toBeGreaterThan(mid.hi)
  })
  it('leaves out the candle still moving, and counts trading days for stocks', () => {
    const end = wavy.at(-1).t
    expect(closedCandles(wavy, '1d', end + 1000).length).toBe(319)
    expect(closedCandles(wavy, '1d', end + 864e5).length).toBe(320)
    expect(barsIn(7, '1d')).toBe(7); expect(barsIn(7, '1d', false)).toBe(5); expect(barsIn(1, '1h', false)).toBe(7)
  })
  it('finds a floor below and a ceiling above', () => {
    const { support, resistance } = keyLevels(walk(200, i => Math.sin(i / 5) * 0.02), 100)
    if (support) expect(support.price).toBeLessThan(100)
    if (resistance) expect(resistance.price).toBeGreaterThan(100)
    expect(support || resistance).toBeTruthy()
  })
  it('puts it together, and stays quiet without enough history', () => {
    const r = smartRead({ day: wavy, price: 100, now: wavy.at(-1).t + 9e7 })
    expect(r.range(7).lo).toBeLessThan(100); expect(r.trend['1w']).toBeNull(); expect(r.odds(101, 30)).toBeGreaterThan(0.5)
    expect(smartRead({ day: wavy.slice(0, 20), price: 100 })).toBeNull()
    expect(pctOf(0.001)).toBe('<1%'); expect(pctOf(0.264)).toBe('26%')
  })
})
