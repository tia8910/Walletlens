import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// The app shell used to mount DynamicBackground: a fixed, full-screen canvas
// at z-index -3 that redrew a particle field on every animation frame. v2 and
// v3 paint <body> with an opaque `!important` background, which sits above a
// negative-z-index child in the root stacking context, so the canvas was never
// visible — yet it kept a requestAnimationFrame loop, a canvas redraw and a
// composite running on every app page for as long as the app was open.
//
// If a background effect comes back, it has to be one that can be seen: this
// test fails while body is opaque in v2/v3 and something animates behind it.
const src = dirname(fileURLToPath(import.meta.url))
const read = (f) => readFileSync(join(src, f), 'utf8')

describe('no animation behind an opaque body', () => {
  it('the app shell does not mount the hidden particle canvas', () => {
    const app = read('App.jsx').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\/.*$/gm, '')
    expect(app).not.toMatch(/<DynamicBackground\b/)
    expect(app).not.toMatch(/from '\.\/components\/DynamicBackground'/)
    expect(existsSync(join(src, 'components/DynamicBackground.jsx'))).toBe(false)
  })

  it('body is still opaque in v2 and v3 (the reason the canvas was invisible)', () => {
    expect(read('v2.css')).toMatch(/html\.wl-v2 body \{ background: [^;]+!important; \}/)
    expect(read('v3.css')).toMatch(/html\.wl-v3 body \{ background: [^;]+!important; \}/)
  })
})
