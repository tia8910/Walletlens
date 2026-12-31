import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { applySettings } from './settingsUtils'

const src = dirname(fileURLToPath(import.meta.url))
const html = readFileSync(resolve(src, '../index.html'), 'utf8')
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(js => js.includes('wl_settings') && js.includes('style.fontSize'))

// The app is sized in rem. Setting the root font size after the first paint
// lays every page out twice and shows as a layout shift on each load.
describe('root font size', () => {
  let stored
  const run = (fn) => {
    const root = { style: { setProperty() {} }, toggleAttribute() {} }
    const doc = { documentElement: root }
    const storage = { getItem: () => stored }
    const before = [globalThis.document, globalThis.localStorage]
    const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
    set('document', doc); set('localStorage', storage)
    try { fn() } finally { set('document', before[0]); set('localStorage', before[1]) }
    return root.style.fontSize
  }
  beforeEach(() => { stored = null })

  it('is set by an inline script in <head>', () => {
    expect(script).toBeTruthy()
    expect(html.indexOf(script)).toBeLessThan(html.indexOf('</head>'))
  })

  it.each([null, '{}', '{"fontSize":"sm"}', '{"fontSize":"md"}', '{"fontSize":"lg"}', '{"fontSize":"huge"}'])(
    'matches applySettings() for %s', value => {
      stored = value
      const inline = run(() => new Function(script)())
      expect(inline).toMatch(/^\d+px$/)
      expect(inline).toBe(run(applySettings))
    })

  it('falls back to the default when the saved settings are corrupt', () => {
    stored = '{not json'
    expect(run(() => new Function(script)())).toBe('14px')
  })

  it('has settings applied before React mounts', () => {
    const main = readFileSync(resolve(src, 'main.jsx'), 'utf8')
    const at = main.search(/^\s*applySettings\(\)/m)
    expect(at).toBeGreaterThan(-1)
    expect(at).toBeLessThan(main.indexOf('ReactDOM.createRoot('))
  })
})
