import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chartBoxHeight } from './components/SignalChart.jsx'

// The asset page reserves the chart's finished height while candles load.
// Without it, everything under the chart dropped by about 330px when they
// arrived: a layout shift of 0.9, against a "good" limit of 0.1.

const here = dirname(fileURLToPath(import.meta.url))
const read = (p) => readFileSync(join(here, p), 'utf8')

describe('space held for the chart while it loads', () => {
  it('is the candles plus the RSI strip, the dates and the readout line', () => {
    expect(chartBoxHeight(300)).toBe('calc(374px + 1.4rem)')
  })

  it('counts the readout at the size v2.css draws it', () => {
    const css = read('v2.css')
    expect(css).toMatch(/\.sc-readout \{[^}]*min-height: 1\.1rem/)
    expect(css).toMatch(/\.sc-wrap \{[^}]*gap: 0\.3rem/)
  })

  it('is applied while loading and when a load comes back empty', () => {
    const chart = read('components/IndicatorChart.jsx')
    expect(chart.match(/className="sc-empty" style=\{emptyBox\(height\)\}/g)).toHaveLength(2)
    expect(chart).toContain('ac-sig is-wait')
  })
})
