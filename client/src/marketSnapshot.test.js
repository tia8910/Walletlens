import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { loadMarketSnapshot, marketSnapshotUrl, _resetMarketSnapshot } from './marketSnapshot.js'

const ok = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })

describe('loadMarketSnapshot', () => {
  beforeEach(() => _resetMarketSnapshot())
  afterEach(() => vi.unstubAllGlobals())

  it('shares one request between concurrent callers', async () => {
    const fetchMock = vi.fn(() => ok({ coins: [{ id: 'bitcoin' }] }))
    vi.stubGlobal('fetch', fetchMock)
    const [a, b, c] = await Promise.all([loadMarketSnapshot(), loadMarketSnapshot(), loadMarketSnapshot()])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    expect(b).toBe(c)
    expect(a.coins[0].id).toBe('bitcoin')
  })

  it('reuses the payload for later callers', async () => {
    const fetchMock = vi.fn(() => ok({ coins: [{ id: 'eth' }] }))
    vi.stubGlobal('fetch', fetchMock)
    await loadMarketSnapshot()
    await loadMarketSnapshot()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failure', async () => {
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => Promise.reject(new Error('offline')))
      .mockImplementationOnce(() => ok({ coins: [{ id: 'sol' }] }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadMarketSnapshot()).toBeNull()
    expect((await loadMarketSnapshot()).coins[0].id).toBe('sol')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('treats an empty payload as no data', async () => {
    vi.stubGlobal('fetch', vi.fn(() => ok({ coins: [] })))
    expect(await loadMarketSnapshot()).toBeNull()
  })

  it('buckets the URL by 30 minutes', () => {
    const t = 1_800_000 * 1000
    expect(marketSnapshotUrl(t)).toBe(marketSnapshotUrl(t + 1_799_999))
    expect(marketSnapshotUrl(t)).not.toBe(marketSnapshotUrl(t + 1_800_000))
  })
})

describe('market.json call sites', () => {
  // Every caller must go through the shared loader; a second hand-built
  // ?t= bucket means a second download of the same file.
  for (const f of ['api.js', 'pages/Dashboard.jsx', 'components/SentimentTicker.jsx']) {
    it(`${f} does not fetch market.json directly`, () => {
      const src = readFileSync(resolve(__dirname, f), 'utf8')
      expect(src).not.toMatch(/dataUrl\(\s*['"]market\.json['"]\s*\)/)
      expect(src).toMatch(/loadMarketSnapshot/)
    })
  }
})
