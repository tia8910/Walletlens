// Checks the built site the way a crawler would. Run after a build:
//   npm run build && npm run seo:audit
// Exits 1 when something is broken, so it can be used as a gate by hand. The
// deploy build does not run it: a daily post must never block a deploy.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const ORIGIN = 'https://walletlens.live'
const norm = (p) => p.replace(ORIGIN, '').replace(/[?#].*$/, '').replace(/index\.html$/, '').replace(/\/+$/, '') || '/'
const all = (s, re) => [...s.matchAll(re)].map(m => m[1])
const one = (s, re) => (s.match(re) || [])[1] || ''

const pages = new Map()
const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name)) : f.name.endsWith('.html') && add(join(d, f.name)) }
function add(file) {
  const rel = '/' + relative(DIST, file).replace(/\\/g, '/')
  if (rel === '/index.html') return // the app shell; the worker serves tour/ at /
  const s = readFileSync(file, 'utf8'), seen = s.replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, '')
  let badLd = 0
  for (const j of all(s, /<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) try { JSON.parse(j) } catch { badLd++ }
  pages.set(rel === '/tour/index.html' ? '/' : norm(rel), {
    title: one(s, /<title>([\s\S]*?)<\/title>/).replace(/&amp;/g, '&').replace(/&quot;/g, '"'),
    desc: one(s, /name="description"\s+content="([^"]*)"/).replace(/&amp;/g, '&').replace(/&quot;/g, '"'),
    canon: one(s, /rel="canonical"\s+href="([^"]*)"/), noindex: /<meta name="robots" content="[^"]*noindex/.test(s),
    h1: (seen.match(/<h1\b/g) || []).length, badLd,
    links: new Set(all(seen, /<a\b[^>]*href="((?:https:\/\/walletlens\.live)?\/[^"]*|https:\/\/walletlens\.live)"/g).map(norm)),
    lang: Object.fromEntries([...s.matchAll(/hreflang="([^"]*)"\s+href="([^"]*)"/g)].map(m => [m[1], norm(m[2])])),
  })
}
walk(DIST)
const index = new Map([...pages].filter(([, p]) => !p.noindex))
const own = new Map([...index].filter(([u, p]) => norm(p.canon) === u))
const map = all(readFileSync(join(DIST, 'sitemap.xml'), 'utf8'), /<loc>([^<]+)/g).map(norm)
const there = (u) => pages.has(u) || existsSync(join(DIST, u))
const linked = new Set(); for (const [u, p] of index) for (const l of p.links) if (l !== u) linked.add(l)

const list = (it) => [...it]
const errors = {
  'invalid JSON-LD': list(pages).filter(([, p]) => p.badLd).map(([u]) => u),
  'not exactly one h1': list(own).filter(([, p]) => p.h1 !== 1).map(([u]) => u),
  'no title or description': list(own).filter(([, p]) => !p.title || !p.desc).map(([u]) => u),
  'broken internal links': list(index).flatMap(([u, p]) => [...p.links].filter(l => !there(l)).map(l => `${u} -> ${l}`)),
  'in the sitemap but not indexable': map.filter(u => !own.has(u)),
  'indexable but not in the sitemap': list(own.keys()).filter(u => !map.includes(u)),
  'no page links here': list(own.keys()).filter(u => u !== '/' && !linked.has(u)),
  'hreflang not returned': list(own).flatMap(([u, p]) => Object.values(p.lang).filter(v => !Object.values(pages.get(v)?.lang || {}).includes(u)).map(v => `${u} -> ${v}`)),
  'dead address in llms.txt': all(readFileSync(join(DIST, 'llms.txt'), 'utf8'), /https:\/\/walletlens\.live(\/[^\s)>,"'`]*)/g).map(x => norm(x.replace(/\.$/, ''))).filter(u => !there(u)),
}
const dup = (k) => { const m = {}; for (const [u, p] of own) (m[p[k]] ||= []).push(u); return Object.values(m).filter(v => v.length > 1).map(v => v.join(' = ')) }
const warnings = {
  'title over 62 characters': list(own).filter(([, p]) => p.title.length > 62).map(([u, p]) => `${u} (${p.title.length})`),
  'description over 165 characters': list(own).filter(([, p]) => p.desc.length > 165).map(([u, p]) => `${u} (${p.desc.length})`),
  'same title': dup('title'), 'same description': dup('desc'),
}
let bad = 0
console.log(`${pages.size} pages, ${own.size} indexable, ${map.length} in the sitemap`)
for (const [kind, set] of [['ERROR', errors], ['warn', warnings]]) for (const [k, v] of Object.entries(set)) if (v.length) { if (kind === 'ERROR') bad += v.length; console.log(`${kind}: ${k} (${v.length})\n  ${v.slice(0, 15).join('\n  ')}`) }
console.log(bad ? `${bad} problems` : 'No errors')
process.exit(bad ? 1 : 0)
