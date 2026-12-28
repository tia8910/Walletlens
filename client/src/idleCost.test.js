import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { objectKey } from './onboardModel'

// The app at rest should cost next to nothing. One animation the browser has
// to run on the main thread, or one endless frame loop, makes every other
// animation on the page restyle on every frame.
const here = dirname(fileURLToPath(import.meta.url))
const read = (f) => readFileSync(join(here, f), 'utf8')

describe('always-on animations stay off the main thread', () => {
  const css = read('v3.css')
  const always = ['pv-tile', 'pv-fill', 'pv-up', 'pv-dn', 'pv-bar', 'pv-turn', 'wl-ss-spin',
    'wl-ss-plus-glyph', 'wl-ss-asset-glyph', 'wl-ss-last-glyph', 'wl-ss-plus-fade', 'wl-ss-asset-fade', 'wl-ss-last-fade']
  it.each(always)('%s moves only transform and opacity', (name) => {
    const body = css.match(new RegExp(`@keyframes ${name} \\{([^\\n]*)\\}`))[1]
    const props = [...body.matchAll(/[{;]\s*([a-z-]+):/g)].map(m => m[1])
    expect(props.length).toBeGreaterThan(0)
    expect(props.filter(p => p !== 'transform' && p !== 'opacity')).toEqual([])
  })
})

describe('the 3D object comes to rest', () => {
  const h = (id, value) => ({ coin_id: id, value })
  it('is not rebuilt by ordinary price ticks, however large the portfolio', () => {
    expect(objectKey([h('bitcoin', 500000), h('ethereum', 300000)])).toBe(objectKey([h('bitcoin', 500900), h('ethereum', 299800)]))
  })
  it('is rebuilt when a share moves enough to see, or a holding comes or goes', () => {
    const now = objectKey([h('bitcoin', 500), h('ethereum', 300)])
    expect(objectKey([h('bitcoin', 600), h('ethereum', 300)])).not.toBe(now)
    expect(objectKey([h('bitcoin', 500)])).not.toBe(now)
    expect(objectKey([h('bitcoin', 500), h('ethereum', 300), h('solana', 1)])).not.toBe(now)
  })
  it('survives nothing held and prices not in yet', () => {
    expect(objectKey(null)).toBe('')
    expect(objectKey([h('bitcoin', 0), h('ethereum', NaN)])).toBe('')
  })
  it('asks for no frames while paused or at rest', () => {
    const src = read('onboardScene.js')
    const frame = src.slice(src.indexOf('function frame(now) {'))
    expect(frame.indexOf('T.rest && now - awake')).toBeLessThan(frame.indexOf('    run()\n'))
    for (const m of ['wake()', 'pause(on)', 'set(t)']) expect(src).toMatch(new RegExp(m.replace(/[()]/g, '\\$&') + ' \\{[^\\n]*run\\(\\)'))
  })
})

describe('the 3D object appears without freezing the page', () => {
  const src = read('onboardScene.js')
  const prime = src.slice(src.indexOf('async function prime()'), src.indexOf('function run()'))
  it('draws nothing until the pieces and shaders are ready', () => {
    const run = src.slice(src.indexOf('function run()'), src.indexOf('function frame(now)'))
    expect(run).toMatch(/if \(raf \|\| priming /)
    expect(run).toMatch(/if \(primed\) raf = requestAnimationFrame\(frame\)\s+else prime\(\)/)
    expect(prime).not.toMatch(/renderer\.render\(/)
  })
  it('can hand the page back before every piece and every shader', () => {
    const loops = prime.split(/\n      for \(const /).slice(1)
    expect(loops).toHaveLength(3)
    for (const body of loops) expect(body.split('\n')[1].trim()).toBe('await breathe()')
  })
  it('prepares only what is on show', () => {
    expect(prime).toMatch(/scene\.traverseVisible\(/)
    expect(prime).not.toMatch(/renderer\.compile\(scene, camera\)/)
  })
  it('always starts drawing in the end, and stops if the scene is closed meanwhile', () => {
    expect(prime).toMatch(/catch \{[^\n]*\}\s+primed = true; priming = false\s+awake = performance\.now\(\)\s+run\(\)/)
    expect(prime).toMatch(/performance\.now\(\) < giveUp/)
    expect(prime.match(/if \(stopped\) return/g).length).toBeGreaterThanOrEqual(3)
  })
  it('does not read shader logs in production', () => {
    expect(src).toMatch(/checkShaderErrors = import\.meta\.env\.DEV/)
  })
})
