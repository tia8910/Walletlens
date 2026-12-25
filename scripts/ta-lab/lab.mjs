// Fits and checks the smart read (client/src/smartRead.js) with the very code
// the app ships. See README.md. Prints the checks; --write saves the odds.
import fs from 'node:fs'
import path from 'node:path'
import * as SR from '../../client/src/smartRead.js'
import { weeklyFromDaily, computeChartSignals } from '../../client/src/chartSignals.js'

const HERE = process.env.LAB_DIR
const ALL = 'BTC ETH SOL BNB XRP ADA DOGE LINK AVAX LTC DOT TRX ATOM UNI NEAR PAXG'.split(' ')
const SETS = { '15m': 'BTC ETH SOL XRP LTC PAXG'.split(' '), '1h': 'BTC ETH SOL XRP DOGE LINK LTC PAXG'.split(' '), '4h': ALL, '1d': ALL, '1w': ALL }
const STEP = { '15m': 16, '1h': 6, '4h': 3, '1d': 1, '1w': 1 }
const CUT = Date.UTC(2023, 0, 1) // fitted before, checked after
const Z = [0, 0.1, 0.2, 0.35, 0.5, 0.7, 0.9, 1.2, 1.5, 2, 2.5, 3.2, 4.5]
const load = (s, tf) => {
  const rows = JSON.parse(fs.readFileSync(path.join(HERE, 'data', `${s}-${tf === '1w' ? '1d' : tf}.json`))).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4] }))
  return tf === '1w' ? weeklyFromDaily(rows) : rows
}
const at = (xs, ys, x) => { let i = 1; while (xs[i] < x) i++; return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]) }
const p0 = (x) => (100 * x).toFixed(0)
const worst = (rs) => { let e = 1, top = 1, m = 0; for (const r of rs) { e *= 1 + r; top = Math.max(top, e); m = Math.min(m, e / top - 1) } return m }

const odds = {}
for (const tf in SETS) {
  const series = SETS[tf].map(s => ({ s, cs: load(s, tf) }))

  // Range and touch odds.
  odds[tf] = SR.HORIZONS[tf].map(H => {
    const train = [], test = []
    for (const { s, cs } of series) {
      const sg = SR.sigmaSeries(cs)
      for (let i = tf === '1w' ? 60 : 150; i + H < cs.length; i += STEP[tf]) {
        let hi = 0, lo = Infinity
        for (let j = i + 1; j <= i + H; j++) { hi = Math.max(hi, cs[j].h); lo = Math.min(lo, cs[j].l) }
        const k = sg[i] * Math.sqrt(H), c = cs[i].c
        const row = { s, e: Math.log(cs[i + H].c / c) / k, u: Math.log(hi / c) / k, d: -Math.log(lo / c) / k }
        if (cs[i + H].t < CUT) train.push(row); else if (cs[i].t >= CUT) test.push(row)
      }
    }
    const ends = train.map(r => r.e).sort((a, b) => a - b)
    const q = (p) => +ends[Math.floor(p * (ends.length - 1))].toFixed(3)
    const share = (rows, k, z) => rows.filter(r => r[k] >= z).length / rows.length
    const T = { end: [q(0.1), q(0.9)], mid: [q(0.25), q(0.75)], z: Z, up: Z.map(z => z ? +share(train, 'u', z).toFixed(3) : 1), down: Z.map(z => z ? +share(train, 'd', z).toFixed(3) : 1) }
    const inside = (rows, [a, b]) => rows.filter(r => r.e >= a && r.e <= b).length / rows.length
    const said = [0.3, 0.6, 1, 1.6, 2.2].map(z => `${p0(at(Z, T.up, z))}/${p0(share(test, 'u', z))} ${p0(at(Z, T.down, z))}/${p0(share(test, 'd', z))}`).join('  ')
    console.log(`${tf} ${H} candles: ${test.length} checks, 80% range held ${p0(inside(test, T.end))}%, 50% range ${p0(inside(test, T.mid))}%. Touch odds said/was, up then down: ${said}`)
    return T
  })

  // Trend score (0.1% per trade) and the Buy / Sell signals.
  let hold = 0, trend = 0, smaller = 0
  const won = { buy: [0, 0], sell: [0, 0] }
  for (const { cs } of series) {
    const v = SR.voteSeries(cs), h = [], t = []
    let pos = 0
    for (let i = 100; i < cs.length; i++) {
      const r = cs[i].c / cs[i - 1].c - 1, want = v[i - 1].reduce((a, b) => a + b, 0) > 0 ? 1 : 0
      h.push(r); t.push(want * r - 0.001 * Math.abs(want - pos)); pos = want
    }
    const a = worst(h), b = worst(t)
    hold += a; trend += b; if (b > a) smaller++
    for (const g of computeChartSignals(cs, { cross: { on: false } }).signals) {
      const buy = g.side === 'buy'
      for (let j = g.i + 1; j < cs.length && j < g.i + 60; j++) {
        const st = buy ? cs[j].l <= g.stop : cs[j].h >= g.stop, tp = buy ? cs[j].h >= g.targets[0] : cs[j].l <= g.targets[0]
        if (st || tp) { won[g.side][st ? 1 : 0]++; break }
      }
    }
  }
  const n = series.length, rate = (w) => `${p0(w[0] / (w[0] + w[1]))}% of ${w[0] + w[1]}`
  console.log(`${tf} trend: worst fall ${p0(hold / n)}% held, ${p0(trend / n)}% with the score, smaller on ${smaller} of ${n}. TP1 before stop: buy ${rate(won.buy)}, sell ${rate(won.sell)}`)
}

if (process.argv.includes('--write')) {
  const head = `// Fitted by scripts/ta-lab on Binance's public candles up to the end of 2022,
// checked on 2023 to November 2026. Generated: do not edit by hand.
// For each candle size, the short and the long horizon:
//   end, mid    where the middle 80% and 50% of moves ended, in volatility units
//   z           distance to a price, in volatility units
//   up, down    share of moves that touched a price that far above, below
export const ODDS = {\n`
  const line = (T) => '    { ' + Object.entries(T).map(([k, v]) => `${k}: [${v.join(', ')}]`).join(', ') + ' },\n'
  fs.writeFileSync(path.join(HERE, '../../client/src/smartOdds.js'), head + Object.entries(odds).map(([k, v]) => `  '${k}': [\n${v.map(line).join('')}  ],\n`).join('') + '}\n')
}
