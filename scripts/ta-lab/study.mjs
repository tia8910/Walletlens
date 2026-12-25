// The numbers behind the published signal study: how often the app's default
// Buy and Sell signals reached their first target (1R) before the stop.
// Uses the very code the app ships. A candle that touches both counts as a stop.
// Run: esbuild scripts/ta-lab/study.mjs --bundle --platform=node --format=esm --outfile=/tmp/s.mjs, then LAB_DIR=scripts/ta-lab node /tmp/s.mjs --write
import fs from 'node:fs'
import path from 'node:path'
import { weeklyFromDaily, computeChartSignals, atrSeries, DEFAULT_CHART_PARAMS } from '../../client/src/chartSignals.js'

const HERE = process.env.LAB_DIR
const ALL = 'BTC ETH SOL BNB XRP ADA DOGE LINK AVAX LTC DOT TRX ATOM UNI NEAR PAXG'.split(' ')
const SETS = { '15m': 'BTC ETH SOL XRP LTC PAXG'.split(' '), '1h': 'BTC ETH SOL XRP DOGE LINK LTC PAXG'.split(' '), '4h': ALL, '1d': ALL, '1w': ALL }
const NAMES = { '15m': '15 minutes', '1h': '1 hour', '4h': '4 hours', '1d': '1 day', '1w': '1 week' }
const CUT = Date.UTC(2023, 0, 1), FEE = 0.001 // per side
const load = (s, tf) => {
  const rows = JSON.parse(fs.readFileSync(path.join(HERE, 'data', `${s}-${tf === '1w' ? '1d' : tf}.json`))).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }))
  return tf === '1w' ? weeklyFromDaily(rows) : rows
}
const day = (t) => new Date(t).toISOString().slice(0, 10)
// Wilson 95% interval, in percent.
const ci = (k, n) => { const z = 1.96, p = k / n, d = 1 + z * z / n, m = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [+(100 * (m - h)).toFixed(1), +(100 * (m + h)).toFixed(1)] }
const sum = (rows) => { const n = rows.length, k = rows.filter(r => r.win).length; return { signals: n, reached_target_first: k, win_rate_pct: +(100 * k / n).toFixed(1), ci95_pct: ci(k, n), avg_result_after_fees_r: +(rows.reduce((a, r) => a + (r.win ? 1 : -1) - r.fee, 0) / n).toFixed(3) } }

// true: 1R target first. false: stop first, or both in one candle. null: neither in 60 candles.
const race = (cs, i, buy, entry, stop) => {
  const tgt = 2 * entry - stop
  for (let j = i + 1; j < cs.length && j < i + 60; j++) {
    if (buy ? cs[j].l <= stop : cs[j].h >= stop) return false
    if (buy ? cs[j].h >= tgt : cs[j].l <= tgt) return true
  }
  return null
}

const out = []; let from = Infinity, to = 0
for (const tf in SETS) {
  const rows = { buy: [], sell: [] }, base = { buy: [0, 0], sell: [0, 0] }; let a = Infinity, z = 0
  for (const s of SETS[tf]) {
    const cs = load(s, tf)
    a = Math.min(a, cs[0].t); z = Math.max(z, cs.at(-1).t); from = Math.min(from, a); to = Math.max(to, z)
    for (const g of computeChartSignals(cs, { cross: { on: false } }).signals) {
      const buy = g.side === 'buy'
      const r = race(cs, g.i, buy, g.entry, g.stop)
      if (r != null) rows[g.side].push({ s, t: cs[g.i].t, win: r, fee: 2 * FEE * g.entry / Math.abs(g.entry - g.stop) })
    }
    // The control: the same stop and target on every candle, signal or not.
    const { swing, atrMult, atrPeriod } = DEFAULT_CHART_PARAMS.signals, atr = atrSeries(cs, atrPeriod)
    for (let i = 14; i < cs.length; i++) for (const side of ['buy', 'sell']) {
      const buy = side === 'buy'; let e = buy ? Infinity : -Infinity
      for (let j = Math.max(0, i - swing); j <= i; j++) e = buy ? Math.min(e, cs[j].l) : Math.max(e, cs[j].h)
      const stop = buy ? e - atrMult * atr[i] : e + atrMult * atr[i]
      if (!(Math.abs(cs[i].c - stop) > 0)) continue
      const r = race(cs, i, buy, cs[i].c, stop)
      if (r != null) { base[side][0]++; base[side][1] += r }
    }
  }
  for (const side of ['buy', 'sell']) out.push({ timeframe: tf, timeframe_label: NAMES[tf], side, assets: SETS[tf], from: day(a), to: day(z), ...sum(rows[side]), every_candle_win_rate_pct: +(100 * base[side][1] / base[side][0]).toFixed(1), since_2023: sum(rows[side].filter(r => r.t >= CUT)) })
}
const study = { from: day(from), to: day(to), results: out }
for (const r of out) console.log(r.timeframe, r.from, r.to, r.side, 'every', r.every_candle_win_rate_pct, r.signals, r.win_rate_pct, r.ci95_pct.join('-'), 'R', r.avg_result_after_fees_r, '| 2023+', r.since_2023.signals, r.since_2023.win_rate_pct, r.since_2023.ci95_pct.join('-'), 'R', r.since_2023.avg_result_after_fees_r)
console.log(study.from, study.to)
if (process.argv.includes('--write')) fs.writeFileSync(path.join(HERE, '../../client/src/data/signalStudy.json'), JSON.stringify(study, null, 1) + '\n')
