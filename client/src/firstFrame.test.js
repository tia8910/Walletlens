import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useNewLookClass } from './newLook'
import { useV2Class } from './v2Preview'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, 'index.css'), 'utf8')
const frames = (name) => css.match(new RegExp(`@keyframes ${name} \\{((?:[^{}]*\\{[^{}]*\\})*)`))[1]

describe('the first frame of an app page', () => {
  it('is already in the current design', () => {
    const html = document.documentElement
    function Page() {
      useV2Class(true)
      useNewLookClass(true)
      return null
    }
    const root = createRoot(document.createElement('div'))
    flushSync(() => root.render(createElement(Page)))
    expect(html.classList.contains('wl-v2')).toBe(true)
    expect(html.classList.contains('wl-v3')).toBe(true)
    root.unmount()
    for (const f of ['newLook.js', 'v2Preview.js']) {
      const src = readFileSync(join(here, f), 'utf8')
      expect(src, f).toMatch(/Class\(active\) \{\n(?:\s*\/\/.*\n)*\s*useLayoutEffect\(/)
    }
  })
  it('holds the Alpha score card for people with holdings, not a hint to add some', () => {
    const src = readFileSync(join(here, 'pages/Alpha.jsx'), 'utf8')
    expect(src).toMatch(/api\.peekPortfolio\(\)/)
    expect(src).toMatch(/calcAlphaScore\(enriched, prices\) \|\| \(loading \|\| holds \? pending : null\)/)
  })
})

describe('looping animations on Alpha and Goals', () => {
  it('move only transform and opacity, so an idle page stays idle', () => {
    for (const name of ['alpha-pulse', 'vp-gen-shift', 'vp-gen-shine']) {
      const props = [...frames(name).matchAll(/([\w-]+)\s*:/g)].map(m => m[1])
      expect(props.length, name).toBeGreaterThan(0)
      expect(props.filter(p => p !== 'transform' && p !== 'opacity'), name).toEqual([])
    }
  })
})
