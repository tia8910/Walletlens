import { emaSeries } from './technicals'
import { atrSeries } from './chartSignals'
import { pivots } from './chartPatterns'
import { ODDS } from './smartOdds'

// The smart read: what the candles can honestly say about what comes next,
// worked out on the device.
//
// Tested on Binance's public candles, 16 assets from 2018 (scripts/ta-lab).
// Guessing the next touch from indicators came out close to a coin flip on
// years the rules had not seen, so nothing here claims to do that. Two things
// did hold up, and they are what this file is built on:
//
//   Range   How far price is likely to travel. Recent volatility sets the
//           scale; the shape comes from how such moves really ended, fitted
//           on candles up to 2022 and checked on 2023 to 2026.
//   Trend   Seven plain votes on direction. Holding only while they lean up
//           cut the worst fall on every asset tested.
//
// Candles are [{ t, o, h, l, c }], oldest first.

export const BAR_MS = { '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5, '1w': 6048e5 }
/** The two horizons fitted for each candle size, in candles. */
export const HORIZONS = { '15m': [16, 96], '1h': [24, 168], '4h': [6, 42], '1d': [7, 30], '1w': [4, 13] }

/** Candles that have finished: a read that uses the one still moving would flicker. */
export function closedCandles(candles, tf, now = Date.now()) {
  const last = candles?.at(-1), t = typeof last?.t === 'number' ? last.t : Date.parse(last?.t)
  return last && BAR_MS[tf] && t + BAR_MS[tf] > now ? candles.slice(0, -1) : (candles || [])
}

const SPANS = [[10, 0.4], [40, 0.35], [150, 0.25]]

/** Volatility per candle (log), blending fast and slow memory, from closes and high-low ranges. */
export function sigmaSeries(candles) {
  const out = [], acc = SPANS.map(() => ({ s: 0, w: 0 }))
  for (let i = 1; i < candles.length; i++) {
    const r = Math.log(candles[i].c / candles[i - 1].c)
    const x = candles[i].closeOnly ? r * r : 0.5 * r * r + 0.5 * Math.log(candles[i].h / candles[i].l) ** 2 / (4 * Math.LN2)
    let v = 0
    SPANS.forEach(([span, weight], k) => {
      const keep = 1 - 2 / (span + 1), a = acc[k]
      a.s = a.s * keep + x; a.w = a.w * keep + 1
      v += weight * (a.s / a.w)
    })
    out[i] = Math.sqrt(v)
  }
  return out
}

const VOTES = ['ema8', 'ema16', 'ema32', 'chg30', 'chg90', 'range20', 'range55']

/** The seven votes at every candle: +1 up, -1 down. Undefined until 100 candles are in. */
export function voteSeries(candles) {
  const c = candles.map(k => k.c)
  const E = Object.fromEntries([8, 16, 24, 32, 48, 96].map(n => [n, emaSeries(c, n)]))
  const mid = (i, n) => {
    let hi = -Infinity, lo = Infinity
    for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, c[j]); lo = Math.min(lo, c[j]) }
    return (hi + lo) / 2
  }
  const out = []
  for (let i = 99; i < c.length; i++) {
    const d = [E[8][i] - E[24][i], E[16][i] - E[48][i], E[32][i] - E[96][i], c[i] - c[i - 30], c[i] - c[i - 90], c[i] - mid(i, 20), c[i] - mid(i, 55)]
    out[i] = d.map(Math.sign)
  }
  return out
}

/** Trend now: { score: -7..7, state: 'strongUp'|'up'|'down'|'strongDown', votes, since } or null. */
export function trendRead7(candles) {
  const all = voteSeries(candles), votes = all.at(-1)
  if (!votes) return null
  const sum = (v) => v.reduce((a, b) => a + b, 0)
  const score = sum(votes), up = score > 0
  let i = all.length - 1
  while (all[i - 1] && sum(all[i - 1]) > 0 === up) i--
  return {
    score, state: score >= 5 ? 'strongUp' : up ? 'up' : score > -5 ? 'down' : 'strongDown',
    votes: VOTES.map((k, j) => ({ k, v: votes[j] })),
    // How many candles it has leaned this way; `full` when that reaches back past the data.
    since: all.length - i, full: !all[i - 1],
  }
}

const interp = (xs, ys, x) => {
  if (x <= xs[0]) return ys[0]
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / ((xs[i] - xs[i - 1]) || 1)
  return ys.at(-1)
}
/** Reads both fitted horizons and blends them for a span in between. */
const blend = (tf, bars, read) => {
  const [a, b] = HORIZONS[tf]
  const w = Math.min(1, Math.max(0, Math.log(bars / a) / Math.log(b / a)))
  return read(ODDS[tf][0]) * (1 - w) + read(ODDS[tf][1]) * w
}

/** The range price should close inside `bars` candles from now: 8 times in 10, or 5 in 10 for 'mid'. */
export function rangeAhead(sigma, price, tf, bars, band = 'end') {
  if (!(sigma > 0) || !(price > 0) || !ODDS[tf]) return null
  const s = sigma * Math.sqrt(bars), q = (i) => blend(tf, bars, T => T[band][i])
  return { lo: price * Math.exp(q(0) * s), hi: price * Math.exp(q(1) * s) }
}

/** Chance (0 to 1) that price touches `target` at any time in the next `bars` candles. */
export function touchOdds(sigma, price, target, tf, bars) {
  if (!(sigma > 0) || !(price > 0) || !(target > 0) || !ODDS[tf]) return null
  if (target === price) return 1
  const z = Math.abs(Math.log(target / price)) / (sigma * Math.sqrt(bars))
  return blend(tf, bars, T => interp(T.z, target > price ? T.up : T.down, z))
}

/**
 * Prices where turns have gathered: the nearest above and below.
 * { support: { price, touches } | null, resistance: … }
 */
export function keyLevels(candles, price, { k = 3, minTouches = 2 } = {}) {
  const atr = atrSeries(candles, 14).at(-1)
  if (!(atr > 0) || !(price > 0)) return { support: null, resistance: null }
  const { highs, lows } = pivots(candles, k)
  const pts = [...highs, ...lows].map(p => p.v).sort((a, b) => a - b)
  const groups = []
  for (const v of pts) {
    const g = groups.at(-1)
    if (g && v - g.from <= atr * 0.8) { g.sum += v; g.n++ } else groups.push({ from: v, sum: v, n: 1 })
  }
  const lv = groups.filter(g => g.n >= minTouches).map(g => ({ price: g.sum / g.n, touches: g.n }))
  const far = atr * 0.3
  return { support: lv.filter(l => l.price < price - far).at(-1) || null, resistance: lv.find(l => l.price > price + far) || null }
}

const DAY = 864e5

/** Candles in `days` calendar days: exchanges close at night and on weekends, crypto does not. */
export function barsIn(days, tf, alwaysOpen = true) {
  if (alwaysOpen || tf === '1w') return Math.max(1, Math.round(days * DAY / BAR_MS[tf]))
  const perDay = { '15m': 26, '1h': 7, '4h': 2, '1d': 1 }[tf]
  return Math.max(1, Math.round(days * 5 / 7)) * perDay
}
/** The span the odds beside a chart's targets speak for, in days. */
export const ODDS_DAYS = { '15m': 1, '1h': 7, '4h': 7, '1d': 30, '1w': 91 }

/**
 * How often the default Buy / Sell signal reached its first target before its
 * stop, from the lab: [percent, signals]. Half is a coin flip.
 */
export const SIGNAL_RECORD = {
  '15m': { buy: [48, 42437], sell: [49, 42848] },
  '1h': { buy: [49, 13091], sell: [50, 13151] },
  '4h': { buy: [52, 7830], sell: [51, 7823] },
  '1d': { buy: [57, 1240], sell: [47, 1183] },
  '1w': { buy: [59, 176], sell: [34, 136] },
}

/** Everything the card shows, from daily candles and, when known, 4 hour and weekly ones. */
export function smartRead({ day, week, h4, price, alwaysOpen = true, now = Date.now() }) {
  const d = closedCandles(day, '1d', now)
  if (d.length < 60 || !(price > 0)) return null
  const sigma = sigmaSeries(d).at(-1)
  if (!(sigma > 0)) return null
  const ahead = (days) => barsIn(days, '1d', alwaysOpen)
  return {
    price, sigma, candles: d,
    trend: { '4h': trendRead7(closedCandles(h4, '4h', now)), '1d': trendRead7(d), '1w': trendRead7(closedCandles(week, '1w', now)) },
    range: (days) => rangeAhead(sigma, price, '1d', ahead(days)),
    likely: (days) => rangeAhead(sigma, price, '1d', ahead(days), 'mid'),
    odds: (target, days) => touchOdds(sigma, price, target, '1d', ahead(days)),
    levels: keyLevels(d.slice(-320), price),
  }
}

/** A chance as people read it: never a flat 0% or 100%. */
export const pctOf = (p) => (p < 0.01 ? '<1%' : p > 0.99 ? '>99%' : `${Math.round(p * 100)}%`)
