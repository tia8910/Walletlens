import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.css'), 'utf8')

// These loop for as long as the page is open. Animating `left` counted as a
// layout shift on every frame, so the page's score got worse the longer it was read.
describe('the light that sweeps across the main buttons', () => {
  it('moves only transform and opacity', () => {
    for (const name of ['ade-shimmer', 'lp-cta-shimmer']) {
      const body = css.match(new RegExp(`@keyframes ${name} \\{((?:[^{}]*\\{[^{}]*\\})*)`))[1]
      const props = [...body.matchAll(/([\w-]+)\s*:/g)].map(m => m[1])
      expect(props, name).toContain('transform')
      expect(props.filter(p => p !== 'transform' && p !== 'opacity'), name).toEqual([])
    }
  })
  it('has a distance wherever the landing sweep is used', () => {
    const rules = css.match(/[^{}]*\{[^{}]*animation: lp-cta-shimmer[^{}]*\}/g)
    expect(rules).toHaveLength(2)
    for (const r of rules) expect(r).toMatch(/--sweep: [\d.]+%/)
  })
})
