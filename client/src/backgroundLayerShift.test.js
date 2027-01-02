import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// body::before is a fixed, full-screen decorative wash. When the app mounts,
// v2.css re-pins it with its own inset. If the base rule's inset differs, the
// pseudo-element's box moves, and Chrome scores that as a layout shift of the
// whole viewport: inset:-20% -> 0 measured 0.2 CLS on every cold load of every
// app route on a phone. The oversize the blur needs must come from a transform,
// which is never a layout shift.

const src = dirname(fileURLToPath(import.meta.url))
const rule = (css, selector) => {
  const at = css.indexOf(`${selector} {`)
  expect(at, `${selector} rule exists`).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at))
}

describe('the body background layer does not move when the app mounts', () => {
  const base = rule(readFileSync(join(src, 'index.css'), 'utf8'), '\nbody::before')
  const v2 = rule(readFileSync(join(src, 'v2.css'), 'utf8'), 'html.wl-v2 body::before')
  const inset = (r) => (r.match(/(?:^|[\s;{])inset:\s*([^;]+);/) || [])[1]?.trim()

  it('base and v2 rules share the same inset', () => {
    expect(inset(base)).toBe('0')
    expect(inset(v2)).toBe('0')
  })

  it('the base layer is oversized with a transform, and v2 undoes it', () => {
    expect(base).toMatch(/transform:\s*scale\(/)
    expect(v2).toMatch(/transform:\s*none/)
  })
})
