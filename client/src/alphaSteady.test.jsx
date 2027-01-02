// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// When prices failed to load, the space held for the score closed and pulled
// every card below it up: a layout shift of 0.19, against a "good" limit of 0.1.
const held = vi.hoisted(() => ({ rows: [] }))
vi.mock('./LanguageContext', () => ({ useLanguage: () => ({ t: (k) => (k === 'axUpdated' ? () => k : k) }) }))
vi.mock('./analytics', () => ({ track: () => {} }))
vi.mock('./components/CoinLogo', () => ({ default: () => null }))
vi.mock('./api', async (orig) => ({
  ...(await orig()),
  api: {
    peekPortfolio: () => held.rows, getPortfolio: async () => held.rows,
    getTransactions: async () => [], getWallets: async () => [],
    getPrices: async () => { throw new Error('offline') }, getCoinImages: async () => ({}),
    getWhaleMarketSnapshot: async () => [],
  },
}))

import Alpha from './pages/Alpha'

let host, root
const open = async () => {
  await act(async () => { root.render(<Alpha />) })
  // The refresh button is off for as long as the page is loading.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(r => setTimeout(r, 5)) })
    expect(host.querySelector('.alpha-refresh-btn').disabled).toBe(false)
  })
}

describe('Alpha when prices cannot load', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal('fetch', async () => { throw new Error('offline') })
    host = document.createElement('div'); root = createRoot(host)
  })
  afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals() })

  it('keeps the space it held for the score and says why it is empty', async () => {
    held.rows = [{ coin_id: 'bitcoin', coin_symbol: 'BTC', amount: 1, total_invested: 1 }]
    await open()
    expect(host.querySelector('.alpha-score-body.is-pending')).toBeTruthy()
    expect(host.querySelector('.alpha-score-failed').textContent).toBe('axMarketUnavailable')
    expect(host.textContent).not.toContain('axEmptyHint')
  })

  it('still invites someone with nothing held to add a holding', async () => {
    held.rows = []
    await open()
    expect(host.querySelector('.alpha-score-failed')).toBeNull()
    expect(host.textContent).toContain('axEmptyHint')
  })
})
