import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initialLanguage, LANGUAGES } from './LanguageContext'

// A non-English visitor's dictionary is fetched alongside the entry bundle and
// waited for before the first render.
//
// Before this, only English shipped in the entry and the visitor's own
// dictionary was requested by LanguageProvider after React mounted. On a
// mid-range phone over 4G (4x CPU, 1.6 Mbps, 150 ms) an Arabic visitor saw the
// whole app in English for ~2.8 s (English at ~2.5 s, Arabic at ~5.4 s), then
// a second full render. Now the chunk is requested at ~0.2 s and the app opens
// in Arabic at ~2.9 s, with no English frame.

const here = dirname(fileURLToPath(import.meta.url))
const main = readFileSync(join(here, 'main.jsx'), 'utf8')
const dist = join(here, '../dist')
const builtHtml = existsSync(join(dist, 'index.html')) ? readFileSync(join(dist, 'index.html'), 'utf8') : null
const inline = builtHtml && builtHtml.match(/<script>(\(function\(\)\{try\{var m=\{[^<]*)<\/script>/)?.[1]

/** Runs the inline index.html script against a fake browser; returns the preloaded href. */
function preloadedBy(script, { saved, browser }) {
  const added = []
  const fakeDoc = { createElement: () => ({}), head: { appendChild: (el) => added.push(el) } }
  const fakeStorage = { getItem: () => (saved === undefined ? null : saved) }
  new Function('document', 'localStorage', 'navigator', script)(fakeDoc, fakeStorage, { language: browser })
  expect(added.length).toBeLessThanOrEqual(1)
  if (added[0]) expect(added[0].rel).toBe('modulepreload')
  return added[0]?.href ?? null
}

const CASES = [
  { saved: 'ar', browser: 'en-US' },
  { saved: 'fr', browser: 'ar-EG' },
  { saved: 'en', browser: 'de-DE' },
  { saved: 'xx', browser: 'es-MX' },   // unsupported saved value: browser wins
  { saved: undefined, browser: 'it-IT' },
  { saved: undefined, browser: 'en-GB' },
  { saved: undefined, browser: 'ja-JP' }, // unsupported browser: English
  { saved: undefined, browser: 'ar' },
]

describe('initialLanguage', () => {
  afterEach(() => { localStorage.clear() })
  it('prefers a supported saved choice, then the browser language, then English', () => {
    localStorage.setItem('wl_lang', 'fr')
    expect(initialLanguage()).toBe('fr')
    localStorage.setItem('wl_lang', 'nope')
    const browser = (navigator.language || '').toLowerCase()
    const want = LANGUAGES.find(l => browser.startsWith(l.code))?.code ?? 'en'
    expect(initialLanguage()).toBe(want)
  })
})

describe('main.jsx', () => {
  it('waits (with a cap) for the dictionary before the first render', () => {
    const mount = main.slice(main.indexOf('function mountApp()'), main.indexOf('function renderApp()'))
    expect(mount).toMatch(/initialLanguage\(\)/)
    expect(mount).toMatch(/loadLanguage\(lang\)\.then\(go, go\)/)
    expect(mount).toMatch(/setTimeout\(go,/)
    // The cap must not be a top-level const declared below the mountApp() call (TDZ).
    expect(main).not.toMatch(/^const LANG_WAIT_MS/m)
  })
})

describe.skipIf(!inline)('built index.html', () => {
  it('preloads an existing chunk for every non-English language', () => {
    const map = JSON.parse(inline.match(/var m=(\{[^}]*\})/)[1])
    const codes = LANGUAGES.map(l => l.code).filter(c => c !== 'en').sort()
    expect(Object.keys(map).sort()).toEqual(codes)
    for (const href of Object.values(map)) expect(existsSync(join(dist, href))).toBe(true)
  })

  it('sits before the entry module script', () => {
    expect(builtHtml.indexOf(inline)).toBeLessThan(builtHtml.indexOf('<script type="module"'))
  })

  it('picks the same language initialLanguage() does', () => {
    const map = JSON.parse(inline.match(/var m=(\{[^}]*\})/)[1])
    for (const c of CASES) {
      // What initialLanguage() would choose for the same inputs.
      const saved = c.saved && LANGUAGES.some(l => l.code === c.saved) ? c.saved : null
      const want = saved ?? LANGUAGES.find(l => c.browser.toLowerCase().startsWith(l.code))?.code ?? 'en'
      expect(preloadedBy(inline, c), JSON.stringify(c)).toBe(want === 'en' ? null : map[want])
    }
  })

  it('never throws when storage is blocked', () => {
    const fakeDoc = { createElement: () => ({}), head: { appendChild() {} } }
    const blocked = { getItem() { throw new Error('SecurityError') } }
    expect(() => new Function('document', 'localStorage', 'navigator', inline)(fakeDoc, blocked, { language: 'fr' })).not.toThrow()
  })
})
