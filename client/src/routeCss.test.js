// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import postcss from 'postcss'
import { planRouteCss, projectPlan, specificity } from '../scripts/routeCssPlugin.mjs'

const pad = (cls, n = 40) => Array.from({ length: n }, (_, i) => `.${cls} { --pad-${i}: ${i}; }`).join('\n')
const plan = (css, files, more = {}) => planRouteCss({
  sources: [{ name: 'a.css', css }], files, eager: new Set(['App.jsx']), ...more,
})
const PAGE = { 'App.jsx': '<div className="shell" />', 'Page.jsx': '<i className="pg-box" />' }

describe('which rules leave the entry stylesheet', () => {
  it('moves a rule only one lazy file can use, with its media query', () => {
    const { entry, routes } = plan(`.shell { color: red }\n${pad('pg-box')}\n@media (min-width: 9px) { .pg-box { margin: 1px } }`, PAGE)
    expect(entry['a.css']).toContain('.shell')
    expect(entry['a.css']).not.toContain('pg-box')
    expect(routes.get('Page.jsx')).toMatch(/@media \(min-width: 9px\) \{\s*\.pg-box/)
  })

  it('keeps a class the entry, two files, or nobody writes', () => {
    const css = [pad('pg-box'), pad('nobody'), '.shell .x {}'].join('\n')
    expect(plan(css, { ...PAGE, 'Two.jsx': '"pg-box"' }).routes.size).toBe(0)
    expect(plan(css, PAGE, { extra: ['<b class="pg-box">'] }).routes.size).toBe(0)
    expect(plan(css, PAGE).entry['a.css']).toContain('.nobody')
  })

  it('keeps a class another file may build from a prefix', () => {
    const files = { ...PAGE, 'Two.jsx': '<i className={`pg-${kind}`} />' }
    expect(plan(pad('pg-box'), files).routes.size).toBe(0)
  })

  it('does not count a class inside :not() as a class the rule needs', () => {
    const { entry } = plan(`${pad('pg-box')}\n.shell:not(.pg-box) { color: red }`, PAGE)
    expect(entry['a.css']).toContain('.shell:not(.pg-box)')
  })
})

describe('the cascade', () => {
  const files = { 'App.jsx': '<div className="shell" />', 'Page.jsx': '<i className="pg-box btn" />', 'Two.jsx': '"btn"' }

  it('keeps a rule that loses to a later rule on the same element', () => {
    const { entry, routes } = plan(`.pg-box { color: red }\n${pad('pg-box')}\n.btn { color: blue }`, files)
    expect(entry['a.css']).toMatch(/\.pg-box \{ color: red \}/)
    expect(routes.get('Page.jsx')).not.toContain('color: red')
  })

  it('moves it when it already won, or the later rule sets something else', () => {
    expect(plan(`.btn { color: blue }\n.pg-box { color: red }\n${pad('pg-box')}`, files).routes.get('Page.jsx')).toContain('color: red')
    expect(plan(`.pg-box { color: red }\n${pad('pg-box')}\n.btn { margin: 0 }`, files).routes.get('Page.jsx')).toContain('color: red')
  })

  it('counts specificity as the browser does', () => {
    expect(specificity('.a .b:hover::before')).toEqual([0, 3, 1])
    expect(specificity('html[dir="rtl"] #x > a')).toEqual([1, 1, 2])
    expect(specificity(':where(.a.b) p:not(.c, #d)')).toEqual([1, 0, 1])
    expect(specificity('li:nth-child(2n + 1)')).toEqual([0, 1, 1])
  })
})

describe('the real stylesheets', () => {
  let real
  const root = resolve(__dirname, '..')
  // One entry per selector, media query and declaration, order aside.
  const decls = (list) => {
    const out = []
    for (const css of list) postcss.parse(css).walkDecls((d) => {
      const at = []
      for (let p = d.parent; p && p.type !== 'root'; p = p.parent) at.unshift(p.selector || `@${p.name} ${p.params}`)
      out.push(`${at.join(' | ')} { ${d.prop}: ${d.value}${d.important ? ' !important' : ''} }`)
    })
    return out.sort()
  }
  beforeAll(async () => { real = await projectPlan(root) })

  it('loses and duplicates nothing', () => {
    const before = decls(Object.keys(real.entry).map((f) => readFileSync(resolve(root, f), 'utf8')))
    expect(decls([...Object.values(real.entry), ...real.routes.values()])).toEqual(before)
  })

  it('sees every stylesheet the entry imports, in the order they load', () => {
    const names = Object.keys(real.entry)
    const imported = (f) => [...readFileSync(resolve(root, f), 'utf8').matchAll(/^import '\.\/([^']+\.css)'/gm)].map((m) => `src/${m[1]}`)
    const named = [...imported('src/App.jsx'), ...imported('src/main.jsx')]
    expect(named).toContain('src/alive.css')
    expect(names.filter((n) => named.includes(n))).toEqual(named)
  })

  it('does not let a moved rule beat a later sheet that overrides it', () => {
    // v3.css sets both gaps and alive.css changes them. In load order, the
    // last one still has to be alive.css's.
    const loaded = [...Object.values(real.entry), ...real.routes.values()].join('\n')
    for (const [c, gap] of [['nl-wc-h', '9px'], ['nl-hline', '2px']]) {
      const gaps = [...loaded.matchAll(new RegExp(`^\\s*\\.${c} \\{[^}]*gap: ([^;}]+)`, 'gm'))].map((m) => m[1].trim())
      expect(gaps.length).toBeGreaterThan(1)
      expect(gaps.at(-1)).toBe(gap)
    }
  })

  it('takes a real share off the entry, and nothing the shell draws', () => {
    const moved = [...real.routes.values()].join('').length
    expect(moved).toBeGreaterThan(100_000)
    for (const f of ['src/App.jsx', 'src/components/BottomNav.jsx', 'src/components/Logo.jsx']) expect(real.routes.has(f)).toBe(false)
    for (const c of ['.wl-page-fallback', '.wl-bottom-nav', '.pv-tile']) expect(Object.values(real.entry).join('')).toContain(c)
  })
})
