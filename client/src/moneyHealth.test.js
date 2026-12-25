import { describe, it, expect } from 'vitest'
import { moneyHealth } from './moneyHealth'
import { rungAt } from './components/PriceLadder'

const h = (coin_id, value, more) => ({ coin_id, value, coin_symbol: 'X', coin_name: coin_id, ...more })

describe('the Analyze score', () => {
  it('says nothing about an unpriced portfolio', () => {
    expect(moneyHealth({ enriched: [] })).toBe(null)
    expect(moneyHealth({ enriched: [h('bitcoin', 0)] })).toBe(null)
  })
  it('is zero for one volatile asset with no copy, alert or cash', () => {
    expect(moneyHealth({ enriched: [h('bitcoin', 100)] }).score).toBe(0)
  })
  it('is full for a spread, copied, watched portfolio with cash', () => {
    const now = Date.now()
    const rows = ['bitcoin', 'stock:aapl', 'metal:xau', 'other:flat', 'fiat:usd'].map(id => h(id, 100))
    expect(moneyHealth({ enriched: rows, alerts: 5, copyAt: now - 864e5, now }).score).toBe(100)
  })
  it('counts an old copy as less than a fresh one, and a stablecoin as cash', () => {
    const now = Date.now()
    const m = moneyHealth({ enriched: [h('bitcoin', 90), h('tether', 10, { coin_symbol: 'USDT' })], copyAt: now - 90 * 864e5, now })
    expect(m.parts.find(p => p.id === 'backup')).toMatchObject({ score: 60, state: 'old' })
    expect(m.parts.find(p => p.id === 'cash').score).toBe(100)
  })
})

describe('the price ladder', () => {
  it('places today between its rungs for a buy and for a sell', () => {
    expect(rungAt([80, 100, 120, 140], 110)).toBeCloseTo(.5)
    expect(rungAt([120, 100, 80, 60], 90)).toBeCloseTo(.5)
  })
  it('stays on the ladder past either end, and off it without a price', () => {
    expect(rungAt([80, 100, 120], 50)).toBe(0)
    expect(rungAt([80, 100, 120], 500)).toBe(1)
    expect(rungAt([80, 100, 120], 0)).toBe(null)
  })
})
