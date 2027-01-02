// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { api } from './api'

const rows = Array.from({ length: 60 }, (_, i) => [i * 864e5, '10', '11', '9', '10', '5'])
const klines = (f) => f.mock.calls.filter(([u]) => String(u).includes('/klines')).length

describe('candles asked for twice at once', () => {
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

  it('are downloaded once', async () => {
    const f = vi.fn(async () => ({ ok: true, json: async () => rows }))
    vi.stubGlobal('fetch', f)
    const [a, b] = await Promise.all([api.getCandles('bitcoin', 'BTC'), api.getCandles('bitcoin', 'BTC')])
    expect(a.candles).toHaveLength(60)
    expect(b.candles).toEqual(a.candles)
    expect(klines(f)).toBe(2) // one request to each of the two hosts
  })

  it('are asked for again after a failure', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }))
    vi.stubGlobal('fetch', f)
    await api.getCandles('ethereum', 'ETH').catch(() => {})
    f.mockImplementation(async () => ({ ok: true, json: async () => rows }))
    expect((await api.getCandles('ethereum', 'ETH')).candles).toHaveLength(60)
  })
})
