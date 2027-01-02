import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Everything reachable by a STATIC import from main.jsx lands in the entry
// chunk's graph, and Vite modulepreloads that graph in every prerendered page.
// So one `import x from './y'` at the top of App.jsx is paid for by every
// visitor to all ~230 marketing pages, before first paint, whether or not the
// feature is ever used.
//
// Not hypothetical: App.jsx statically imported startAutoBackup, which reached
// driveSync -> backupCore -> qrcode, putting the 156 KB qr-libs chunk on the
// critical path to run a background task that no-ops until the user has made a
// manual backup. manualChunks had already split qr-libs out with a comment
// saying it loads "only when the user opens the backup/scan panel" — splitting
// a chunk does not make a static import lazy, and nothing caught the gap
// between that intent and the built output.

const src = resolve(dirname(fileURLToPath(import.meta.url)))

/** Static (non-`import()`) specifiers of one file. */
function staticImports(file) {
  const code = readFileSync(file, 'utf8')
    // Strip comments first: this file's own prose names 'qrcode', and a
    // specifier mentioned in a comment is not an import.
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1 ')
  const out = []
  for (const m of code.matchAll(/(?:^|\n)\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
    out.push(m[1])
  }
  return out
}

function resolveLocal(spec, fromFile) {
  if (!spec.startsWith('.')) return null
  const base = resolve(dirname(fromFile), spec)
  for (const c of [base, `${base}.js`, `${base}.jsx`, join(base, 'index.js'), join(base, 'index.jsx')]) {
    if (existsSync(c) && statSync(c).isFile()) return c
  }
  return null
}

/** Every local module and bare package reachable statically from an entry. */
function staticGraph(entry) {
  const files = new Set()
  const packages = new Set()
  const stack = [entry]
  while (stack.length) {
    const file = stack.pop()
    if (files.has(file)) continue
    files.add(file)
    for (const spec of staticImports(file)) {
      if (spec.startsWith('.')) {
        const next = resolveLocal(spec, file)
        if (next) stack.push(next)
      } else if (!spec.startsWith('/')) {
        packages.add(spec.replace(/^(@[^/]+\/[^/]+|[^/]+).*$/, '$1'))
      }
    }
  }
  return { files, packages }
}

describe('the critical path stays lean', () => {
  const graph = staticGraph(join(src, 'main.jsx'))

  // Each of these is genuinely needed somewhere. The point is that "somewhere"
  // must sit behind a dynamic import or a lazy route, not in the graph every
  // visitor downloads before first paint.
  const heavy = {
    qrcode: 'QR encoding — backup/transfer panel only',
    jsqr: 'QR decoding — scan panel only',
    xlsx: 'spreadsheet export — Import/Export only',
    recharts: 'charts — Dashboard and analysis pages only',
  }

  for (const [pkg, why] of Object.entries(heavy)) {
    it(`does not statically reach ${pkg} (${why})`, () => {
      expect(graph.packages.has(pkg)).toBe(false)
    })
  }

  it('walks a real graph, so the assertions above are not vacuous', () => {
    expect(graph.files.size).toBeGreaterThan(15)
    expect(graph.packages.has('react')).toBe(true)
    expect(graph.packages.has('react-router-dom')).toBe(true)
  })

  it('keeps recharts off the Dashboard chunk\'s static imports', () => {
    // A static import made the Dashboard wait for the whole charts chunk
    // (~440 KB raw) before it could render anything, although the default
    // Home shows no recharts chart at all. It loads when a chart mounts.
    const dash = join(src, 'pages', 'Dashboard.jsx')
    expect(staticImports(dash)).not.toContain('recharts')
    expect(readFileSync(dash, 'utf8')).toMatch(/import\('recharts'\)/)
  })

  it('loads the Drive auto-backup dynamically', () => {
    const app = readFileSync(join(src, 'App.jsx'), 'utf8')
    expect(app).toMatch(/import\('\.\/driveAutoBackup'\)/)
    expect(app).not.toMatch(/^import .*from '\.\/driveAutoBackup'/m)
  })
})

// The other half of "critical path": what the first painted frame is allowed
// to be missing. Leanness is worth nothing if the app paints before its CSS.
describe('the app never paints before its stylesheet', () => {
  // Comments stripped for the same reason staticImports does it: the config's
  // own prose explains the pattern this test forbids, and prose is not code.
  const config = readFileSync(resolve(src, '..', 'vite.config.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1 ')

  it('leaves the entry stylesheet render-blocking', () => {
    // The build used to rewrite <link rel="stylesheet"> into the preload+swap
    // pattern to keep ~90 KB of mostly-unused CSS off the critical path, on
    // the reasoning that index.html's inline boot screen needs no CSS.
    //
    // That stops being true the moment React mounts. The bundle and the
    // stylesheet are two independent downloads racing, and the JS regularly
    // wins: React replaces the boot screen with the entire app while `rel` is
    // still "preload" and no rule has been applied. What the user sees is the
    // real app — header, ticker, nav, dashboard — in the browser's default
    // serif on a white page, until the CSS catches up. Delaying the .css
    // response by ~1.5s reproduces it every time.
    //
    // A render-blocking link costs one round-trip the preload scanner starts
    // immediately anyway. An unstyled render of the whole app costs the user's
    // belief that the app works.
    expect(config).not.toMatch(/rel=['"]preload['"]\s+as=['"]style['"]/)
    expect(config).not.toMatch(/this\.rel\s*=\s*['"]stylesheet['"]/)
  })
})

// The market snapshot has two sources that can both answer. Which one the
// dashboard waits for is the difference between prices appearing at once and
// prices appearing "after a while".
describe('the market snapshot paints from whichever source answers first', () => {
  const api = readFileSync(join(src, 'api.js'), 'utf8')

  it('races CoinGecko against the same-origin snapshot rather than awaiting both', () => {
    // Promise.all here meant paying CoinGecko's latency even when market.json
    // had already been served from our own origin — the data arrived early and
    // sat unused behind a slower request.
    const fn = api.slice(api.indexOf('async function _loadMarketSnapshotUncached'))
      .slice(0, 3000)
    expect(fn).toContain('Promise.any([')
    expect(fn).not.toMatch(/await Promise\.all\(\[\s*fetchJSONFast/)
  })

  it('still upgrades to the live rows when the snapshot won the race', () => {
    // market.json carries the same fields, only older; letting CoinGecko
    // overwrite the cache means the next 60s poll reads the fresher rows.
    const fn = api.slice(api.indexOf('async function _loadMarketSnapshotUncached'))
      .slice(0, 3000)
    expect(fn).toMatch(/first\.label === 'snapshot'/)
    expect(fn).toMatch(/cgPromise\.then\(/)
  })
})

// Home's lesson card imports the Academy catalog with import() so the
// catalog — every lesson's text in every app language, ~23 KB gzip — loads
// after Home has painted. A static import anywhere else in Dashboard's graph
// silently undoes that: VideoThumb took `youtubeId` from the catalog, which
// put the whole of it on the Dashboard's critical path.
describe('Home loads the Academy catalog lazily', () => {
  const graph = staticGraph(join(src, 'pages', 'Dashboard.jsx'))

  it('does not statically reach data/academyVideos from Dashboard', () => {
    expect(graph.files.has(join(src, 'components', 'LatestLesson.jsx'))).toBe(true)
    expect(graph.files.has(join(src, 'data', 'academyVideos.js'))).toBe(false)
  })
})
