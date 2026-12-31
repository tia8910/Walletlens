import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canPrefetch, onIdle, prefetchOnIdle } from './idlePrefetch'

const src = dirname(fileURLToPath(import.meta.url))

describe('canPrefetch', () => {
  it('allows prefetch when the connection is unknown or fast', () => {
    expect(canPrefetch({})).toBe(true)
    expect(canPrefetch({ connection: { effectiveType: '4g' } })).toBe(true)
  })
  it('skips prefetch with Data Saver on', () => {
    expect(canPrefetch({ connection: { saveData: true, effectiveType: '4g' } })).toBe(false)
  })
  it('skips prefetch on slow links', () => {
    for (const t of ['slow-2g', '2g', '3g']) {
      expect(canPrefetch({ connection: { effectiveType: t } })).toBe(false)
    }
  })
})

describe('onIdle without requestIdleCallback (Safari)', () => {
  const saved = globalThis.requestIdleCallback
  afterEach(() => { vi.useRealTimers(); if (saved) globalThis.requestIdleCallback = saved })

  it('falls back to a timeout instead of throwing', () => {
    delete globalThis.requestIdleCallback
    vi.useFakeTimers()
    const fn = vi.fn()
    expect(() => onIdle(fn, 500)).not.toThrow()
    vi.advanceTimersByTime(500)
    expect(fn).toHaveBeenCalledOnce()
  })

  it('can be cancelled', () => {
    delete globalThis.requestIdleCallback
    vi.useFakeTimers()
    const fn = vi.fn()
    onIdle(fn, 500)()
    vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('prefetchOnIdle', () => {
  afterEach(() => vi.useRealTimers())

  it('loads nothing on a Data Saver connection', () => {
    vi.useFakeTimers()
    const load = vi.fn(() => Promise.resolve())
    prefetchOnIdle([[load, 10]], { connection: { saveData: true } })
    vi.advanceTimersByTime(100)
    expect(load).not.toHaveBeenCalled()
  })

  it('swallows a failed chunk load', async () => {
    vi.useFakeTimers()
    const load = vi.fn(() => Promise.reject(new Error('offline')))
    prefetchOnIdle([[load, 10]], {})
    vi.advanceTimersByTime(100)
    expect(load).toHaveBeenCalledOnce()
  })
})

describe('App never reads requestIdleCallback as a bare global', () => {
  // A bare read throws ReferenceError where it is undefined, which crashed the
  // root component on every route in Safari.
  it('App.jsx routes idle prefetching through idlePrefetch.js', () => {
    const app = readFileSync(join(src, 'App.jsx'), 'utf8')
    const code = app.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1 ')
    for (const m of code.matchAll(/[\w.]*\b(requestIdleCallback|cancelIdleCallback)\b/g)) {
      const before = code.slice(Math.max(0, m.index - 7), m.index)
      expect(before.endsWith('typeof ')).toBe(true)
    }
    expect(app).toMatch(/prefetchOnIdle\(loaders\)/)
  })
})
