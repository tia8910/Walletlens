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

describe('serverQuotes', () => {
  it('asks our own server by id and ticker only, and maps the answer back to ids', async () => {
    const fetchMock = vi.fn(async (url) => ({
      ok: true, status: 200,
      json: async () => ({ quotes: { 'crypto:sei-network:SEI': 0.17 } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const px = await api.serverQuotes([{ id: 'sei-network', symbol: 'sei' }, { id: 'om', symbol: 'OM' }, { id: 'bad id', symbol: 'X' }])
    expect(px).toEqual({ 'sei-network': { usd: 0.17, usd_24h_change: null } })
    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]))
    expect(url).toContain('/api/push/quotes?a=crypto:sei-network:SEI,crypto:om:OM')
    expect(url).not.toContain('bad id')
  })

  it('is empty, never an error, when the server is out of reach', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await api.serverQuotes([{ id: 'sei-network', symbol: 'SEI' }])).toEqual({})
  })
})
