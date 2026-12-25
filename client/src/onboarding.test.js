import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import MARKS from './onboardLogos'
import {
  STEPS, MAX_PIECES, starterAssets, lookOf, piecesOf, sharesOf, insightOf, sliderMax, amountAt, positionOf,
  layersFor, alertLevel, interestsOf, readDraft, writeDraft,
} from './onboardModel'
import { CHORDS, materialOf } from './onboardSound'
import { dockFor } from './hooks/useKeyboardDock'
import { setupAsset } from './components/WelcomeStart'

const here = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(here, 'components/NativeOnboarding.jsx'), 'utf8')
const prices = { bitcoin: { usd: 100000 }, 'stock:aapl': { usd: 200 }, 'metal:xau': { usd: 3110.34768 } }
const btc = setupAsset('crypto', 'bitcoin'), aapl = setupAsset('stock', 'AAPL'), home = setupAsset('other', 'real-estate'), gold = setupAsset('metal', 'gold-g')
const row = (asset, amt) => ({ asset, amt: String(amt) })

describe('what the object is made of', () => {
  it('joins what was typed with what is already saved, one piece per asset', () => {
    const p = piecesOf([row(btc, 0.5), row(home, 30000)], [{ coin_id: 'bitcoin', coin_symbol: 'btc', amount: 0.1 }, { coin_id: 'stock:aapl', coin_symbol: 'AAPL', coin_name: 'Apple', amount: 10 }], prices)
    expect(p.map(x => [x.asset.id, x.value])).toEqual([['bitcoin', 60000], ['other:real-estate', 30000], ['stock:aapl', 2000]])
  })
  it('leaves out an asset with no amount, and keeps one whose price has not come', () => {
    expect(piecesOf([row(btc, '')], [], prices)).toEqual([])
    expect(piecesOf([row(btc, 1)], [], {})).toHaveLength(1)
  })
  it('gives every starter tile a mark that exists, and anything else its logo or ticker', () => {
    for (const a of starterAssets()) expect(MARKS[lookOf(a).mark], a.id).toBeTruthy()
    const doge = lookOf(setupAsset('crypto', 'dogecoin'))
    expect(doge.mark).toBeUndefined()
    expect(doge.logo.id).toBe('dogecoin')
    expect(doge.text).toBe('DOGE')
    expect(lookOf(setupAsset('cash', 'EUR')).text).toBe('EUR')
  })
})

describe('shares and the sentence', () => {
  it('adds up to 100', () => {
    expect(sharesOf([1, 1, 1].map(value => ({ value }))).reduce((a, b) => a + b)).toBe(100)
    expect(sharesOf([{ value: 0 }])).toEqual([0])
  })
  it('says the most useful thing, and nothing without a total', () => {
    expect(insightOf(piecesOf([row(btc, 1)], [], prices)).key).toBe('single')
    expect(insightOf(piecesOf([row(btc, 1), row(home, 300000)], [], prices))).toEqual({ key: 'slow', pct: 25 })
    expect(insightOf(piecesOf([row(btc, 1), row(aapl, 10)], [], prices))).toMatchObject({ key: 'top', pct: 98 })
    expect(insightOf(piecesOf([row(btc, 1)], [], {}))).toBeNull()
  })
})

describe('pulling an amount', () => {
  it('reaches about $100k whatever the price, and works before there is one', () => {
    expect(sliderMax(btc, prices)).toBe(1)
    expect(sliderMax(aapl, prices)).toBe(500)
    expect(sliderMax(gold, prices)).toBe(1000)
    expect(sliderMax(home, prices)).toBe(1e6)
    expect(sliderMax(btc, {})).toBe(100)
  })
  it('gives round amounts and finds its way back to the same place', () => {
    for (const x of [0, 0.13, 0.4, 0.77, 1]) {
      const amt = amountAt(x, 500)
      expect(String(amt).length).toBeLessThan(8)
      expect(positionOf(amt, 500)).toBeCloseTo(x, 1)
    }
    expect(positionOf('9999', 500)).toBe(1)
  })
})

describe('how it stands', () => {
  const rows = [row(btc, 1), row(aapl, 50), row(home, 100000)]
  const pieces = piecesOf(rows, [], prices)
  it('keeps one order on every step, so no piece jumps past another', () => {
    const order = (s) => layersFor(s, { pieces, rows, prices }).layers.map(l => l.key)
    expect(order('own')).toEqual(['other:real-estate', 'stock:aapl', 'bitcoin'])
    expect(order('weight')).toEqual(order('own'))
    expect(order('reveal')).toEqual(order('own'))
  })
  it('stacks without overlaps and stays inside the glass on every step', () => {
    for (const s of STEPS) {
      const { layers, height } = layersFor(s, { pieces, rows, prices, hero: starterAssets().slice(0, 5) })
      layers.reduce((y, l) => { expect(l.y).toBeGreaterThanOrEqual(y - 1e-6); return l.y + l.h }, 0)
      expect(height).toBeLessThan(270)
      for (const l of layers) expect(Number.isFinite(l.h) && l.h >= 6).toBe(true)
    }
  })
  it('folds a long portfolio into one last piece', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ asset: { ...btc, id: `c${i}` }, value: 100 - i }))
    const { layers } = layersFor('reveal', { pieces: many, rows: [] })
    expect(layers).toHaveLength(MAX_PIECES)
    expect(layers[0].look.text).toBe('+6')
  })
  it('stands empty without breaking', () => {
    for (const s of STEPS) expect(layersFor(s, { pieces: [], rows: [] }).layers).toEqual([])
  })
})

describe('the first alert', () => {
  it('watches a figure below today that reads like one', () => {
    expect(alertLevel(123456, 15)).toBe(105000)
    expect(alertLevel(842, 10)).toBe(758)
    expect(alertLevel(0, 10)).toBe(0)
  })
  it('is saved only after the balances, so it cannot ring on an empty portfolio', () => {
    expect(src.indexOf('await seedBalances(')).toBeGreaterThan(0)
    expect(src.indexOf('await seedBalances(')).toBeLessThan(src.indexOf('saveProAlerts(['))
    expect(src).toMatch(/kind: 'value_below', target: alert\.target/)
  })
  it('is not drawn from a total that is missing a price', () => {
    expect(src).toMatch(/const priced = pieces\.length > 0 && pieces\.every\(p => p\.value > 0\)/)
    expect(src).toMatch(/go\(priced \? 'line' : 'glass'\)/)
  })
  it('asks Android only from the tap that sets the line', () => {
    expect(src.match(/requestNotifyPermission\(/g)).toHaveLength(1)
    expect(src).toMatch(/async function setLine\(\)[\s\S]{0,400}requestNotifyPermission\(\)/)
  })
})

describe('leaving and coming back', () => {
  beforeEach(() => localStorage.clear())
  it('keeps what was typed through a reload, and forgets it once saved', () => {
    writeDraft({ rows: [row(btc, 2)], fall: 20 })
    expect(readDraft()).toMatchObject({ fall: 20, rows: [{ amt: '2', asset: { id: 'bitcoin' } }] })
    writeDraft(null)
    expect(readDraft()).toEqual({})
    localStorage.setItem('wl_welcome_draft', '{bad')
    expect(readDraft()).toEqual({})
    // Cleared straight after the save, before anything else can fail.
    expect(src).toMatch(/seedBalances\(seeds[^\n]*\n\s*writeDraft\(null\)/)
  })
  it('lets the phone\'s Back step back instead of leaving the app, and tidies up after', () => {
    expect(src).toMatch(/window\.history\.pushState\(\{ \.\.\.\(window\.history\.state \|\| \{\}\), wlOnboard: true \}, ''\)/)
    expect(src).toMatch(/if \(stepRef\.current > 0\) \{\s*backRef\.current\(\)/)
    expect(src).toMatch(/if \(window\.history\.state\?\.wlOnboard\) window\.history\.back\(\)/)
  })
  it('hands the dashboard a finished setup, so the old setup screens do not follow', () => {
    for (const k of ['wl_interests_done', 'wl_started']) expect(src.indexOf(`localStorage.setItem('${k}', '1')`)).toBeLessThan(src.indexOf("new Event('wl-welcome-done')"))
    expect(interestsOf(piecesOf([row(btc, 1), row(aapl, 1), row(gold, 1), row(home, 1)], [], prices)).sort()).toEqual(['crypto', 'gold', 'realestate', 'stocks'])
  })
})

describe('the language', () => {
  it('is chosen on the first screen, every one of them in view', () => {
    const welcome = src.slice(src.indexOf("{id === 'welcome' && (\n          <>\n            <h1"), src.indexOf("{id === 'own' && ("))
    expect(welcome).toMatch(/role="radiogroup" aria-label=\{t\('obSecLanguage'\)\}/)
    expect(welcome).toMatch(/LANGUAGES\.map\(l =>/)
    expect(src).toMatch(/setLang\(code\)/)
  })
})

describe('only offers what this phone can do', () => {
  it('hides the lock, the Drive copy and the widget where they cannot work', () => {
    expect(src).toMatch(/canLock && !locked \? \{ label: t\('nbSeal'\)/)
    expect(src).toMatch(/\{driveOk && \(/)
    expect(src).toMatch(/\{canPin && </)
  })
  it('loads the 3D on demand and has a flat object where there is no WebGL', () => {
    expect(src).toMatch(/import\('\.\.\/onboardScene'\)/)
    expect(src).toMatch(/setFlat\(true\)/)
    for (const f of readdirSync(here).filter(f => /\.jsx?$/.test(f) && !f.includes('.test.') && f !== 'onboardScene.js')) {
      expect(readFileSync(join(here, f), 'utf8'), f).not.toMatch(/from 'three/)
    }
  })
})

describe('typing an amount', () => {
  const css = readFileSync(join(here, 'components/NativeOnboarding.css'), 'utf8')
  it('lays the screen out above the keyboard, sheets included', () => {
    expect(src).toMatch(/useKeyboardDock\(setTyping\)/)
    expect(src).toMatch(/onFocus=\{dock\.onFocus\} onBlur=\{dock\.onBlur\}/)
    expect(css).toMatch(/\.onb\.kb-dock \{[^}]*padding-bottom: calc\(100vh - var\(--kb-vvh/)
    expect(css).toMatch(/\.onb\.kb-dock \.onb-sheet \{ bottom/)
    // Measured again when the keyboard comes and goes, so the object moves too.
    expect(src).toMatch(/\}, \[id, typing\]\)/)
  })
  it('does not dock twice when the page itself was made shorter', () => {
    expect(dockFor({ rest: 800, full: 800, vvHeight: 800, typing: true, touch: true })).toEqual({ height: 448, top: 0 })
    expect(dockFor({ rest: 800, full: 460, vvHeight: 460, typing: true, touch: true })).toBeNull()
  })
})

describe('the sound', () => {
  it('has a chord for every step and a voice for every kind of asset', () => {
    for (const s of STEPS) expect(CHORDS[s]?.[0], s).toHaveLength(5)
    expect(['crypto', 'stock', 'metal', 'cash', 'other'].map(materialOf)).toEqual(['metal', 'glass', 'gold', 'paper', 'stone'])
  })
  it('can be switched off there and then, and goes quiet in the background', () => {
    expect(src).toMatch(/onClick=\{toggleSound\} aria-pressed=\{sound\}/)
    expect(src).toMatch(/visibilitychange/)
    expect(readFileSync(join(here, 'sfx.js'), 'utf8')).toMatch(/if \(!enabled\) return silent/)
  })
})
