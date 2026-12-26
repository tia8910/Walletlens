// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { api } from './api'

// Home used to jump for people with holdings: the sentiment strip and a
// "Loading…" line came or went once the price request ended, moving everything
// under them.
const here = dirname(fileURLToPath(import.meta.url))
const read = (f) => readFileSync(join(here, f), 'utf8')
const dash = read('pages/Dashboard.jsx')

describe('Home stays put while prices load', () => {
  it('keeps the sentiment strip\'s place while its reading is fetched', () => {
    const src = read('components/SentimentTicker.jsx')
    const wait = src.slice(src.indexOf('if (mood === null || tips.length === 0) {'))
    expect(wait.slice(0, 200)).toMatch(/return <div className="wl-sentiment" aria-hidden="true"/)
  })

  it('shows the loading line only while there are no holdings to show', () => {
    expect(dash).toMatch(/if \(!loaded && enriched\.length === 0\) return \(\s*<div className="dvx-loading-holdings"/)
  })

  it('draws the saved holdings in the first frame', () => {
    expect(dash).toMatch(/useState\(firstHoldings\)/)
    expect(dash).toContain('useState(first.portfolio)')
    expect(dash).toContain('useState(first.prices)')
  })
})

describe('peekPortfolio', () => {
  const buy = (id, amount) => ({ id, wallet_id: 1, type: 'buy', category: 'crypto', coin_id: 'bitcoin', coin_symbol: 'btc', amount, price_per_unit: 10, total_cost: amount * 10, date: '2026-01-01' })

  it('returns at once what getPortfolio resolves to', async () => {
    localStorage.setItem('crypto_tracker_transactions', JSON.stringify([buy(1, 2), { ...buy(2, 0.5), type: 'sell' }]))
    const now = api.peekPortfolio()
    expect(now).toHaveLength(1)
    expect(now[0].amount).toBe(1.5)
    expect(await api.getPortfolio()).toEqual(now)
    localStorage.clear()
    expect(api.peekPortfolio()).toEqual([])
  })
})

// The same one-frame gap, on the pages with a 3D set at the top.
describe('page tops draw what the device knows in the first frame', () => {
  it('reads holdings while rendering, not in an effect', () => {
    expect(read('components/PageSet.jsx')).toContain('api.peekPortfolio()')
    const asset = read('pages/AssetDetail.jsx')
    expect(asset).toContain('useState(first.coin)')
    expect(asset).toContain('useState(first.holdings)')
  })

  it('holds the smart read\'s place above the chart while its candles load', () => {
    expect(read('components/SmartRead.jsx')).toMatch(/if \(!r\) return waiting[\s\S]{0,120}className="sr is-wait"/)
    expect(read('components/SmartRead.css')).toMatch(/\.sr\.is-wait \{[^}]*min-height/)
  })
})
