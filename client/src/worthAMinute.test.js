import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { worthAMinute, warnAt, snooze, readSnoozed } from './worthAMinute'
import { setFloorAlarm, loadPriceAlerts } from './targetAlarms'
import { homeObject } from './onboardModel'
import { SAMPLE, stack } from './pieceLook'

const read = (p) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), p), 'utf8')
const btc = { coin_id: 'bitcoin', coin_symbol: 'BTC', coin_name: 'Bitcoin', price: 90000, value: 36000, total_invested: 24800 }
const eth = { coin_id: 'ethereum', coin_symbol: 'ETH', coin_name: 'Ethereum', price: 3000, value: 15000, total_invested: 17000 }
const flat = { coin_id: 'other:real-estate', coin_symbol: 'PROPERTY', price: 1, value: 60000, total_invested: 60000 }

beforeEach(() => localStorage.clear())

describe('worth a minute', () => {
  it('prices a bad month in the user\'s own money', () => {
    const c = worthAMinute({ enriched: [btc, eth, flat], backedUp: true }).find(m => m.kind === 'crash')
    expect(c).toMatchObject({ group: 'crypto', share: 46, fall: 30, cost: 15300 })
  })
  it('never counts stablecoins, cash or property as something that crashes', () => {
    const usdt = { coin_id: 'tether', coin_symbol: 'USDT', price: 1, value: 50000, total_invested: 60000 }
    expect(worthAMinute({ enriched: [usdt, flat], backedUp: true })).toEqual([])
  })
  it('names the largest loss only while nothing watches it', () => {
    const u = worthAMinute({ enriched: [btc, eth], backedUp: true }).find(m => m.kind === 'under')
    expect(u).toMatchObject({ cost: 2000, pct: 12, at: 2700 })
    const alerts = [{ coin_id: 'ethereum', condition: 'below', targetPrice: 2700, triggered: false }]
    expect(worthAMinute({ enriched: [btc, eth], alerts, backedUp: true }).some(m => m.kind === 'under')).toBe(false)
  })
  it('has nothing to say to an empty portfolio', () => expect(worthAMinute({ enriched: [] })).toEqual([]))
  it('puts one off for a week, not for good', () => {
    snooze('backup', 1000)
    expect(readSnoozed(2000)).toHaveProperty('backup')
    expect(readSnoozed(1000 + 8 * 864e5)).toEqual({})
    expect(worthAMinute({ enriched: [flat], snoozed: { backup: 1 } })).toEqual([])
  })
  it('warns at a round price under today\'s', () => {
    expect([warnAt(3000), warnAt(90000), warnAt(0.2), warnAt(0)]).toEqual([2700, 81000, 0.18, 0])
  })
  it('sets one real price alert, once', () => {
    setFloorAlarm({ coinId: 'ethereum', symbol: 'ETH', price: 2700 })
    setFloorAlarm({ coinId: 'ethereum', symbol: 'ETH', price: 2700 })
    expect(loadPriceAlerts()).toHaveLength(1)
    expect(loadPriceAlerts()[0]).toMatchObject({ coin_id: 'ethereum', condition: 'below', targetPrice: 2700, triggered: false })
  })
})

describe('the object on Home', () => {
  it('stacks what is really held, and shrinks only what falls', () => {
    const now = homeObject([btc, flat]), then = homeObject([btc, flat], { fall: { crypto: 30 } })
    const h = (o, k) => o.layers.find(l => l.key === k).h
    expect(now.layers).toHaveLength(2)
    expect(h(then, 'bitcoin')).toBeLessThan(h(now, 'bitcoin'))
    expect(h(then, 'other:real-estate')).toBe(h(now, 'other:real-estate'))
  })
  it('folds a long list into one last piece', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ coin_id: `c${i}`, coin_symbol: `C${i}`, value: 100 - i, price: 1 }))
    const o = homeObject(many)
    expect(o.layers).toHaveLength(9)
    expect(o.layers.find(l => l.key === 'rest').look.text).toBe('+6')
  })
  it('stays up without WebGL and keeps every part of the card', () => {
    const top = read('components/HomeTop.jsx')
    expect(top).toMatch(/stage && !flat && <HomeStage/)
    for (const part of ['HoldingsDrum', 'nl-hero-cats', 'nl-wallet', 'nl-cur', 'onBuy', 'onSell', 'onHistory', 'nl-banner']) expect(top).toContain(part)
  })
})

describe('the lock screen', () => {
  it('shows the same sample to everyone, never the holdings behind the lock', () => {
    expect(stack(SAMPLE).layers).toHaveLength(5)
    const lock = read('components/BiometricLock.jsx')
    expect(lock).toContain('stack(SAMPLE)')
    expect(lock).not.toMatch(/crypto_tracker_transactions|enriched|homeObject/)
  })
})

describe('no partner ads', () => {
  it('no page carries the old exchange offer', () => {
    for (const p of ['App.jsx', 'pages/Dashboard.jsx', 'pages/AssetDetail.jsx', 'components/TechChartPanel.jsx', 'i18n/en.js']) expect(read(p), p).not.toMatch(/bybit/i)
  })
})
