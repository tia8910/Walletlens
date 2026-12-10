// public/_headers: the Cache-Control each kind of file actually ends up with.
//
// Cloudflare Pages applies every rule whose path matches, in file order: a
// `! Name` line removes the header, and a second rule setting the same header
// is joined onto the first with a comma. So /assets/* sitting under a /* that
// says `no-cache` shipped `no-cache, public, max-age=31536000, immutable`, and
// every hashed chunk was revalidated on every visit. This test resolves the
// file the same way and checks the final value per path.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(resolve(here, '../public/_headers'), 'utf8')

function parse(text) {
  const rules = []
  let cur = null
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    if (!/^\s/.test(raw)) { cur = { path: raw.trim(), set: [], unset: [] }; rules.push(cur); continue }
    const line = raw.trim()
    if (line.startsWith('!')) cur.unset.push(line.slice(1).trim().toLowerCase())
    else { const i = line.indexOf(':'); cur.set.push([line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]) }
  }
  return rules
}

const toRe = (p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')

function headersFor(path) {
  const h = new Map()
  const seen = new Set()
  for (const r of parse(src)) {
    if (!toRe(r.path).test(path)) continue
    for (const k of r.unset) h.delete(k)
    for (const [k, v] of r.set) {
      h.set(k, seen.has(k) && h.has(k) ? `${h.get(k)}, ${v}` : v)
      seen.add(k)
    }
  }
  return h
}

const cc = (p) => headersFor(p).get('cache-control')

describe('_headers Cache-Control', () => {
  it('hashed bundles are cached for a year, with no inherited no-cache', () => {
    expect(cc('/assets/react-vendor-abc123.js')).toBe('public, max-age=31536000, immutable')
    expect(cc('/assets/index-abc123.css')).toBe('public, max-age=31536000, immutable')
  })

  it('fonts are cached for a year exactly once', () => {
    expect(cc('/fonts/dm-mono-400-latin.woff2')).toBe('public, max-age=31536000, immutable')
  })

  it('images and data feeds carry only their own policy', () => {
    expect(cc('/og-image.png')).toBe('public, max-age=2592000, stale-while-revalidate=604800')
    expect(cc('/stocks.json')).toBe('public, max-age=1800, stale-while-revalidate=3600')
    expect(cc('/economy.json')).toBe('public, max-age=1800, stale-while-revalidate=3600')
  })

  it('pages and the service worker still revalidate', () => {
    expect(cc('/app')).toBe('no-cache')
    expect(cc('/sw.js')).toBe('no-cache, no-store, must-revalidate')
    expect(cc('/offers.json')).toBe('no-cache, must-revalidate')
  })

  it('no resolved Cache-Control mixes no-cache with a max-age', () => {
    for (const r of parse(src)) {
      const v = cc(r.path.replace(/\*/g, 'x'))
      if (v && /max-age=[1-9]/.test(v)) expect(v, r.path).not.toMatch(/no-cache/)
    }
  })

  it('the other /* headers (CSP, HSTS) still reach every path', () => {
    const h = headersFor('/assets/index-abc123.js')
    expect(h.get('content-security-policy')).toMatch(/default-src 'self'/)
    expect(h.get('strict-transport-security')).toMatch(/max-age=/)
  })
})
