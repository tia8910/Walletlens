// What the prerender writes besides HTML: honest "last changed" dates, a
// Markdown copy of every indexable page, a fact file, and the study data.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, resolve, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MARKETS } from '../src/data/markets.js'

const HERE = dirname(fileURLToPath(import.meta.url))
export const LEDGER = resolve(HERE, 'seo-dates.json')
const norm = (p) => (p === '/' ? '/' : p.replace(/\/+$/, ''))

// ── Dates ────────────────────────────────────────────────────────────────────
// Every page used to claim it changed on the day of the build, so the date
// meant nothing and search engines learn to ignore it. The ledger remembers a
// fingerprint of each page's content and the day it last changed. A page whose
// content moved on is dated today until `npm run seo:dates` records it.
const fingerprint = (content) => createHash('sha256').update(String(content).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12)

export function makeLedger(saved, today) {
  const next = {}
  return {
    /** The day `path` last changed, given its content now. */
    date(path, content) {
      const hash = fingerprint(content), key = norm(path), old = saved[key]
      next[key] = { hash, date: old && old.hash === hash ? old.date : today }
      return next[key].date
    },
    get: (path) => next[norm(path)]?.date || today,
    entries: () => Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1))),
  }
}
export const loadLedger = () => (existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : {})
export const saveLedger = (l) => writeFileSync(LEDGER, '{\n' + Object.entries(l.entries()).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n}\n')

// ── HTML to Markdown ─────────────────────────────────────────────────────────
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', rarr: '→', larr: '←', middot: '·', copy: '©', times: '×', minus: '−', euro: '€' }
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m))
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

export function htmlToMd(html, origin) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|noscript|button|form|template|video|canvas|select)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, t) => {
    const rows = [...t.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r => [...r[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c => text(c[1]).replace(/\|/g, '\\|')))
    if (!rows.length) return ''
    const line = (r) => `| ${r.join(' | ')} |`
    return `\n\n${[line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)].join('\n')}\n\n`
  })
  s = s
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => {
      const label = text(t)
      if (!label || h.startsWith('#')) return label
      return `[${label}](${h.startsWith('/') ? origin + h : h})`
    })
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, t, c) => (text(c) ? `**${text(c)}**` : ''))
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, c) => `\n\n${'#'.repeat(n)} ${text(c)}\n\n`)
    .replace(/<summary\b[^>]*>([\s\S]*?)<\/summary>/gi, (_, c) => `\n\n### ${text(c)}\n\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|ul|ol|section|article|header|footer|figure|figcaption|details|dl|dd|dt|blockquote|aside|nav|main|span)>/gi, (_, t) => (t === 'span' ? ' ' : '\n\n'))
    .replace(/<[^>]+>/g, '')
  return decode(s).split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim())
    // Status bars and player clocks from phone mock-ups say nothing on their own.
    .filter(l => !/^[\d:.●%/ ]+$/.test(l)).join('\n')
    .replace(/^-\s*\n+(?=\S)/gm, '- ').replace(/\n{3,}/g, '\n\n').trim()
}

const pick = (s, re) => (s.match(re) || [])[1]

/** Writes index.md beside every indexable index.html, and links to it from the head. */
export function writeMarkdownTwins(dist, origin) {
  const files = []
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name)) : f.name === 'index.html' && files.push(join(d, f.name)) }
  walk(dist)
  let n = 0
  for (const f of files) {
    const html = readFileSync(f, 'utf8')
    const canon = pick(html, /<link rel="canonical" href="([^"]*)"/)
    let dir = relative(dist, dirname(f)).replace(/\\/g, '/')
    // The site root is served from tour/ (see the Pages worker).
    if (dir === 'tour') dir = ''
    else if (dir === '') continue
    const url = `${origin}/${dir ? dir + '/' : ''}`
    if (canon !== url || /<meta name="robots" content="[^"]*noindex/.test(html)) continue
    const main = pick(html, /<main\b[^>]*>([\s\S]*?)<\/main>/)
    if (!main) continue
    const title = decode(pick(html, /<title>([\s\S]*?)<\/title>/) || ''), desc = decode(pick(html, /<meta name="description" content="([^"]*)"/) || '')
    writeFileSync(join(dist, dir, 'index.md'), `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(desc)}\nurl: ${url}\n---\n\n${htmlToMd(main, origin)}\n`)
    writeFileSync(f, html.replace('</head>', () => `  <link rel="alternate" type="text/markdown" href="${url}index.md" />\n</head>`))
    n++
  }
  return n
}

// ── Facts and research data ──────────────────────────────────────────────────
export function writeFacts(dist, origin, updated) {
  writeFileSync(resolve(dist, 'facts.json'), JSON.stringify({
    name: 'WalletLens', url: `${origin}/`, updated,
    category: 'Investment management and portfolio tracking app',
    price: { amount: 0, currency: 'USD', paid_tier: false },
    account_required: false,
    source_licence: 'MIT',
    languages: ['en', 'ar', 'fr', 'es', 'de', 'it'],
    platforms: {
      web: `${origin}/dashboard`,
      android: 'https://play.google.com/store/apps/details?id=live.walletlens.twa',
      windows: 'https://apps.microsoft.com/detail/9pkvkn0p9dx2',
      chrome_extension: 'https://chromewebstore.google.com/detail/walletlens-portfolio/ajmjdeobjjmabgonhaeaaehoepfafhbn',
    },
    assets: ['crypto', 'stocks', 'ETFs', 'gold', 'silver', 'platinum', 'copper', 'cash and currencies', 'bonds', 'property', 'custom assets'],
    stock_markets: MARKETS.map(m => ({ country: m.code, exchange: m.exchange, currency: m.currency })),
    ways_to_add_holdings: ['screenshot, read on the device', 'voice in English or Arabic', 'Excel or CSV', 'by hand'],
    does: ['live net worth', 'profit and loss', 'buy and sell signals', 'price alerts', 'risk analysis', 'rebalancing', 'zakat calculation', 'Portfolio Guardian inheritance switch', 'CSV export for tax tools'],
    does_not: ['hold money or crypto', 'place trades', 'sync automatically with banks, brokers or exchanges', 'give licensed financial advice', 'file taxes'],
    data: { portfolio_stored: 'on the user\'s device', what_each_optional_feature_sends: `${origin}/privacy/` },
    contact: 'contact@walletlens.live',
  }, null, 2) + '\n')
}

export function writeStudy(dist, origin, page) {
  const s = JSON.parse(readFileSync(resolve(HERE, '../src/data/signalStudy.json'), 'utf8'))
  const dir = resolve(dist, 'research')
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, 'signal-study.json'), JSON.stringify({
    title: 'How often buy and sell signals reach their target before their stop',
    page, publisher: 'WalletLens', reuse: 'Free to quote and reuse with a link to the page',
    method: 'Signal: EMA 5 above or below EMA 13 with RSI 14 on the same side of 50, sides alternating. Stop: extreme of the last 5 candles and the signal candle, plus or minus 0.5 x ATR(3). Target: the same distance as the stop. Decided within 60 candles, and a candle touching both counts as the stop. every_candle_win_rate_pct is the same stop and target entered on every candle. avg_result_after_fees_r is in units of the amount risked, after 0.1% per side. ci95_pct is a Wilson interval that assumes independent cases, which overlapping crypto markets are not.',
    source: 'Public Binance spot candles', ...s,
  }, null, 1) + '\n')
  const cols = ['timeframe', 'side', 'from', 'to', 'assets', 'signals', 'reached_target_first', 'win_rate_pct', 'ci95_low', 'ci95_high', 'every_candle_win_rate_pct', 'avg_result_after_fees_r', 'since_2023_signals', 'since_2023_win_rate_pct']
  const rows = s.results.map(r => [r.timeframe, r.side, r.from, r.to, r.assets.join(' '), r.signals, r.reached_target_first, r.win_rate_pct, ...r.ci95_pct, r.every_candle_win_rate_pct, r.avg_result_after_fees_r, r.since_2023.signals, r.since_2023.win_rate_pct])
  writeFileSync(resolve(dir, 'signal-study.csv'), [cols, ...rows].map(r => r.join(',')).join('\n') + '\n')
  return {
    '@context': 'https://schema.org', '@type': 'Dataset',
    name: 'How often crypto buy and sell signals reach their target before their stop',
    description: `Win rates of EMA 5/13 and RSI 14 buy and sell signals on 16 crypto assets across five timeframes, ${s.from} to ${s.to}, with a control that enters on every candle.`,
    url: page, creator: { '@id': `${origin}/#org` }, license: `${origin}/terms/`,
    isAccessibleForFree: true, temporalCoverage: `${s.from}/${s.to}`,
    variableMeasured: ['win rate', 'control win rate', 'average result after fees'],
    distribution: [
      { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${origin}/research/signal-study.json` },
      { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${origin}/research/signal-study.csv` },
    ],
  }
}
