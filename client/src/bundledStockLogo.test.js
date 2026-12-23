import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

describe('bundled stock logo', () => {
  const logo = readFileSync(join(here, 'components/CoinLogo.jsx'), 'utf8')
  it('ships the Apple mark with the app and tries it before the network, everywhere', () => {
    expect(logo).toMatch(/BUNDLED_STOCK_LOGOS = new Set\(\['AAPL'\]\)/)
    expect(logo).toMatch(/\[`\/logos\/stocks\/\$\{tk\}\.svg`, \.\.\.net\]/)
    expect(readFileSync(join(here, '../public/logos/stocks/AAPL.svg'), 'utf8')).toMatch(/^<svg/)
  })
})
