import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// Home used to jump for people with holdings: the sentiment strip, the pulse
// card and a "Loading…" line each came or went once the price request ended,
// moving everything under them.
const here = dirname(fileURLToPath(import.meta.url))
const read = (f) => readFileSync(join(here, f), 'utf8')
const dash = read('pages/Dashboard.jsx')

describe('Home stays put while prices load', () => {
  it('keeps the sentiment strip\'s place while its reading is fetched', () => {
    const src = read('components/SentimentTicker.jsx')
    const wait = src.slice(src.indexOf('if (mood === null || tips.length === 0) {'))
    expect(wait.slice(0, 200)).toMatch(/return <div className="wl-sentiment" aria-hidden="true"/)
  })

  it('shows the loading line only while there are no holdings to show', () => {
    expect(dash).toMatch(/if \(!loaded && enriched\.length === 0\) return \(\s*<div className="dvx-loading-holdings"/)
  })

  it('draws the pulse card from saved quotes without recording them', () => {
    const early = dash.slice(dash.indexOf('const pulseEarly'), dash.indexOf('const pulseCard'))
    expect(early).toContain('loadPulseHistory()')
    expect(early).not.toContain('recordPulse')
    expect(dash).toContain('pulseSlot={pulseCard && !isDemo')
  })
})
