import { describe, it, expect, vi, afterEach } from 'vitest'
import { api } from './api'

// Search results in the Market prices sheet are priced with one CoinGecko
// request (raced over the proxies) before the slower sources are tried.

afterEach(() => { vi.unstubAllGlobals() })

describe('quickPrices', () => {
  it('returns what CoinGecko prices, and leaves out what it does not', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ 'sei-network': { usd: 0.1702, usd_24h_change: -2.5 }, om: { usd: 0 } }),
    })))
    const px = await api.quickPrices(['sei-network', 'om', 'base-is-for-everyone'])
    expect(px).toEqual({ 'sei-network': { usd: 0.1702, usd_24h_change: -2.5 } })
  })

  it('is empty, never an error, when nothing answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await api.quickPrices(['sei-network'])).toEqual({})
    expect(await api.quickPrices([])).toEqual({})
  })
})
