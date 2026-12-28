// Route CSS: keep a page's rules out of the stylesheet every page waits for.
//
// index.css, v2.css, v3.css and alive.css are imported by the entry, so all of
// their rules block the first paint of every page, although most of them style one
// lazily loaded page or component. Moving rules by hand means a diff of
// thousands of lines that conflicts with every later edit of index.css, so the
// source files stay as they are and the build does the split.
//
// A rule leaves the entry stylesheet only when it provably cannot matter until
// a particular lazy .jsx file has loaded:
//   1. every selector needs a class that is written in that one file and
//      nowhere else (scripts, index.html and `prefix-${x}` patterns included);
//   2. moving it cannot change who wins the cascade: no rule it would now come
//      after has the same specificity, sets the same property, and could match
//      the same element.
// Anything uncertain, a class nobody mentions included, stays in the entry.
//
// The moved rules are imported by the owning file. Vite loads a lazy chunk's
// CSS before the chunk runs, so nothing is ever drawn unstyled.
import { readFileSync, readdirSync, existsSync } from 'fs'
import { resolve, relative, dirname } from 'path'
import postcss from 'postcss'

const SUFFIX = '.route.css'
// Below this a separate request costs more than the bytes it saves.
const MIN_BYTES = 800

const TOKEN = /[A-Za-z_][\w-]*/g
const slash = (p) => p.replace(/\\/g, '/')

// ── Selectors ────────────────────────────────────────────────────────────

// Split `s` at top-level characters matched by `sep`, ignoring () and [].
function splitTop(s, sep) {
  const out = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    if (!depth && sep.test(ch)) { out.push(cur); cur = '' } else cur += ch
  }
  out.push(cur)
  return out.map((x) => x.trim()).filter(Boolean)
}

// Pull `:name(args)` groups out of a selector.
function takeFunctions(sel) {
  const fns = []
  let out = ''
  for (let i = 0; i < sel.length; i++) {
    const m = sel[i] === ':' && /^:{1,2}([\w-]+)\(/.exec(sel.slice(i))
    if (!m) { out += sel[i]; continue }
    let depth = 1, j = i + m[0].length
    const from = j
    while (j < sel.length && depth) { if (sel[j] === '(') depth++; if (sel[j] === ')') depth--; j++ }
    fns.push({ name: m[1], args: sel.slice(from, j - 1) })
    i = j - 1
  }
  return { plain: out, fns }
}

export function specificity(sel) {
  const { plain, fns } = takeFunctions(sel)
  const s = [0, 0, 0]
  const add = (o) => o.forEach((n, i) => { s[i] += n })
  for (const f of fns) {
    if (f.name === 'where') continue
    if (['is', 'not', 'has', 'matches'].includes(f.name)) {
      add(splitTop(f.args, /,/).map(specificity)
        .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0] || [0, 0, 0])
    } else add([0, 1, 0])
  }
  let rest = plain.replace(/\[[^\]]*\]/g, () => { s[1]++; return '' })
  rest = rest.replace(/::[\w-]+|:(before|after|first-line|first-letter)\b/g, () => { s[2]++; return '' })
  rest = rest.replace(/:[\w-]+/g, () => { s[1]++; return '' })
  rest = rest.replace(/#[\w-]+/g, () => { s[0]++; return '' })
  rest = rest.replace(/\.[\w-]+/g, () => { s[1]++; return ' ' })
  s[2] += (rest.match(/[A-Za-z][\w-]*/g) || []).length
  return s
}

const classesIn = (s) => [...s.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1])

// The element a selector finally styles: its own classes, tag, pseudo-element.
function subject(sel) {
  const last = splitTop(sel, /[\s>+~]/).pop() || ''
  const { plain, fns } = takeFunctions(last)
  return {
    classes: classesIn(plain),
    // A class list or tag inside :is() widens what can match: treat as anything.
    open: fns.some((f) => ['is', 'where', 'matches'].includes(f.name)),
    tag: (/^[A-Za-z][\w-]*/.exec(plain) || [''])[0].toLowerCase(),
    pseudo: (/::([\w-]+)|:(before|after)\b/.exec(plain) || []).slice(1).find(Boolean) || '',
  }
}

// Properties that can overwrite one another share a family.
const FAMILY = { left: 'inset', right: 'inset', top: 'inset', bottom: 'inset', line: 'font',
  row: 'gap', column: 'gap', place: 'align', justify: 'align', 'min': 'min', 'max': 'max' }
function family(prop) {
  if (prop.startsWith('--')) return prop
  if (prop === 'all') return '*'
  const p = prop.replace(/^-(webkit|moz|ms|o)-/, '')
  if (/^(min|max)-/.test(p)) return p
  const head = p.split('-')[0]
  return FAMILY[head] || head
}

// ── The split ────────────────────────────────────────────────────────────

/**
 * @param sources  [{ name, css }] entry stylesheets, in cascade order
 * @param files    { id: code } every module; `eager` ids are in the entry graph
 * @param eager    Set of ids loaded with the entry
 * @param imports  { id: [ids] } what each module imports, dynamically or not
 * @param extra    other text that can put a class on the page (html, scripts)
 * @param lateCss  stylesheets lazy modules already import, which must stay last
 */
export function planRouteCss({ sources, files, eager, imports = {}, extra = [], lateCss = [] }) {
  // Who writes each word, and who builds class names from a prefix.
  const owners = new Map()
  const own = (t, id) => { if (!owners.has(t)) owners.set(t, new Set()); owners.get(t).add(id) }
  const prefixes = []
  const near = new Map() // class -> words written within two lines of it
  const styled = new Set() // class names an entry or late rule could use
  const parsed = sources.map(({ name, css }) => ({ name, root: postcss.parse(css) }))
  const late = lateCss.map((css) => postcss.parse(css))
  for (const root of [...parsed.map((p) => p.root), ...late]) {
    root.walkRules((r) => classesIn(r.selector).forEach((c) => styled.add(c)))
  }
  // Classes of components that take a className: they can sit on an element
  // together with whatever class the caller passes in.
  const composed = new Set()
  const passed = new Set() // …and the classes written in such a prop

  const scan = (code, id) => {
    // Comments only: a rule nobody but a comment mentions is not used there.
    const text = code.replace(/^[ \t]*\{?\/\*[\s\S]*?\*\//gm, '').replace(/^[ \t]*\/\/.*$/gm, '')
    for (const t of new Set(text.match(TOKEN) || [])) own(t, id)
    // A prefix in a file that never touches a class (push.js: notification
    // tags) builds ids, not class names.
    const classy = /\.jsx$/.test(id) || /class(Name|List)|class=/.test(text)
    for (const m of text.matchAll(/([A-Za-z_][\w-]*-)(?=\$\{|['"`]\s*\+)/g)) prefixes.push([m[1], id, classy])
    const raw = text.split('\n')
    for (const m of text.matchAll(/\b\w*(?:[cC]lassName|[cC]ls|Class)\s*[=:]/g)) {
      // On a component rather than a plain tag? Looking back for any
      // capitalised tag over-counts, which only makes the split more careful.
      if (!/<[A-Z]|createElement|cloneElement/.test(text.slice(Math.max(0, m.index - 400), m.index))) continue
      for (const t of text.slice(m.index, m.index + 200).match(TOKEN) || []) passed.add(t)
    }
    // `className` read as a value, not named as an attribute; {...props} can
    // carry one too.
    const passes = raw.map((l) => /\b(className|cls|cssClass|extraClass)\b(?!\s*=\s*["'{`])/.test(l) || /\{\s*\.\.\.\w+\s*\}/.test(l))
    const lines = raw.map((l) => (l.match(TOKEN) || []).filter((t) => styled.has(t)))
    lines.forEach((words, i) => {
      const around = lines.slice(Math.max(0, i - 2), i + 3).flat()
      if (passes[i]) around.forEach((w) => composed.add(w))
      for (const w of words) {
        if (!near.has(w)) near.set(w, new Set())
        for (const a of around) near.get(w).add(a)
      }
    })
  }
  for (const [id, code] of Object.entries(files)) scan(code, eager.has(id) ? '*' : id)
  for (const code of extra) scan(code, '*')

  // Every file that can write a class; '*' means the entry, or unknown.
  const memo = (fn) => { const m = new Map(); return (k) => { if (!m.has(k)) m.set(k, fn(k)); return m.get(k) } }
  const writers = memo((c) => [...new Set([...(owners.get(c) || ['*']),
    ...prefixes.filter(([p, , classy]) => classy && c.startsWith(p)).map(([, id]) => id)])])
  const classOwner = memo((c) => {
    // Unlike writers(), any prefix at all is enough to keep a rule in the entry.
    const ids = new Set([...writers(c), ...prefixes.filter(([p]) => c.startsWith(p)).map(([, id]) => id)])
    const [only] = ids
    return ids.size === 1 && /\.jsx$/.test(only) ? only : '*'
  })
  const selectorOwner = (sel) => {
    for (const c of classesIn(takeFunctions(sel).plain)) {
      const o = classOwner(c)
      if (o !== '*') return o
    }
    return '*'
  }

  // Can markup from file `a` and file `b` be nested or merged? Only when one
  // imports the other, however indirectly, or draws children handed to it.
  const reach = new Map()
  const reaches = (id) => {
    if (!reach.has(id)) {
      const seen = new Set(), queue = [id]
      while (queue.length) for (const n of imports[queue.pop()] || []) if (!seen.has(n)) { seen.add(n); queue.push(n) }
      reach.set(id, seen)
    }
    return reach.get(id)
  }
  // A file that takes children is wrapped around others by whoever imports it
  // and writes a closing tag for it.
  const wrappers = new Map()
  const wrappedBy = (id) => {
    if (!wrappers.has(id)) {
      const tags = [...(files[id] || '').matchAll(/export\s+(?:default\s+)?(?:function|const|class)\s+(\w+)/g)].map((m) => m[1])
      tags.push(id.split('/').pop().replace(/\.\w+$/, ''))
      wrappers.set(id, /\bchildren\b/.test(files[id] || '')
        ? Object.keys(imports).filter((p) => imports[p].includes(id) && tags.some((t) => files[p]?.includes(`</${t}>`))) : [])
    }
    return wrappers.get(id)
  }
  const wraps = (a, b) => wrappedBy(a).some((p) => p === b || reaches(p).has(b))
  const related = (a, b) => a === '*' || b === '*' || a === b ||
    reaches(a).has(b) || reaches(b).has(a) || wraps(a, b) || wraps(b, a)

  // Every style rule, in cascade order, with where it would like to live.
  const rules = []
  const collect = (root, fixed) => root.walkRules((node) => {
    for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
      if (p.type === 'rule' || /keyframes$/.test(p.name)) return
    }
    let home = fixed
    if (!home) {
      const homes = new Set(node.selectors.map(selectorOwner))
      home = homes.size === 1 && !node.some((n) => n.type !== 'decl' && n.type !== 'comment') ? [...homes][0] : '*'
    }
    const props = new Set()
    node.walkDecls((d) => { props.add((d.important ? '!' : '') + family(d.prop)) })
    rules.push({
      node, home, props, order: rules.length,
      sels: node.selectors.map((s) => ({ spec: specificity(s).join(), needs: [...new Set(classesIn(takeFunctions(s).plain))], ...subject(s) })),
    })
  })
  parsed.forEach((p) => collect(p.root))
  late.forEach((root) => collect(root, 'late'))

  const together = (a, b) => {
    if (a.pseudo !== b.pseudo) return false
    if (a.tag && b.tag && a.tag !== b.tag) return false
    if (a.open || b.open || !a.classes.length || !b.classes.length) return true
    // Same element means every pair of classes was written side by side, or one
    // came in through a className prop.
    return a.classes.some((x) => b.classes.some((y) =>
      x === y || near.get(x)?.has(y) || (composed.has(x) && passed.has(y)) || (composed.has(y) && passed.has(x))))
  }
  const relatedMemo = new Map()
  const canMeet = (x, y) => {
    const k = `${x}|${y}`
    if (!relatedMemo.has(k)) relatedMemo.set(k, writers(x).some((f) => writers(y).some((g) => related(f, g))))
    return relatedMemo.get(k)
  }
  // Both selectors need all of their classes on the page, nested together.
  const meet = (a, b) => a.needs.every((x) => b.needs.every((y) => canMeet(x, y)))
  const clash = (m, r) => {
    let shared = m.props.has('*') || r.props.has('*')
    if (!shared) for (const p of m.props) if (r.props.has(p)) { shared = true; break }
    return shared && m.sels.some((a) => r.sels.some((b) => a.spec === b.spec && together(a, b) && meet(a, b)))
  }
  // A moved rule loads after everything in the entry. If it used to lose to a
  // later rule that does not move with it, it has to stay. Going backwards
  // settles each rule after all the ones that could pin it, in one pass.
  const bySpec = new Map()
  for (let i = rules.length - 1; i >= 0; i--) {
    const m = rules[i]
    if (m.home !== '*' && m.home !== 'late') {
      const rivals = new Set(m.sels.flatMap((s) => bySpec.get(s.spec) || []))
      for (const r of rivals) if (r.home !== m.home && clash(m, r)) { m.home = '*'; break }
    }
    for (const spec of new Set(m.sels.map((s) => s.spec))) {
      if (!bySpec.has(spec)) bySpec.set(spec, [])
      bySpec.get(spec).push(m)
    }
  }

  const size = new Map()
  for (const r of rules) size.set(r.home, (size.get(r.home) || 0) + r.node.toString().length)

  // Write the moved rules out, each inside a copy of its @media/@supports.
  // Dropping a small group back into the entry is always safe for that group,
  // but an earlier moved rule may then sit after it, so recheck those.
  const small = new Set([...size].filter(([, n]) => n < MIN_BYTES).map(([h]) => h))
  for (let i = rules.length - 1; i >= 0; i--) {
    const m = rules[i]
    if (m.home === '*' || m.home === 'late') continue
    if (small.has(m.home)) { m.home = '*'; continue }
    for (let j = i + 1; j < rules.length; j++) {
      if (rules[j].home === '*' && clash(m, rules[j])) { m.home = '*'; break }
    }
  }

  const out = new Map()
  for (const { node, home } of rules) {
    if (home === '*' || home === 'late') continue
    if (!out.has(home)) out.set(home, postcss.root())
    let copy = node.clone()
    for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
      const wrap = p.clone({ nodes: [] })
      wrap.append(copy)
      copy = wrap
    }
    out.get(home).append(copy)
  }
  for (const { node, home } of rules) if (home !== '*' && home !== 'late') node.remove()

  // @keyframes go with the one group that plays them.
  const seen = new Map()
  for (const { root } of parsed) root.walkAtRules(/keyframes$/, (k) => { seen.set(k.params, [...(seen.get(k.params) || []), k]) })
  const words = (root) => { const w = new Set(); root.walkDecls((d) => { for (const t of d.value.match(TOKEN) || []) w.add(t) }); return w }
  const stay = new Set([...parsed.map((p) => p.root), ...late].flatMap((r) => [...words(r)]))
  const groups = [...out].map(([home, root]) => [root, words(root), home])
  for (const [name, nodes] of seen) {
    if (nodes.length !== 1 || nodes[0].parent.type !== 'root' || stay.has(name) || owners.has(name)) continue
    const users = groups.filter(([, w]) => w.has(name))
    if (users.length === 1) { users[0][0].append(nodes[0].clone()); nodes[0].remove() }
  }

  return {
    entry: Object.fromEntries(parsed.map((p) => [p.name, p.root.toString()])),
    routes: new Map([...out].map(([home, root]) => [home, root.toString()])),
  }
}

// ── Reading the project ──────────────────────────────────────────────────

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
  .flatMap((e) => (e.isDirectory() ? walk(resolve(dir, e.name)) : [slash(resolve(dir, e.name))]))

// The real import graph, from esbuild, and what loads with main.jsx statically.
async function moduleGraph(root) {
  const { build } = await import('esbuild')
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['src/main.jsx'],
    bundle: true, write: false, metafile: true, logLevel: 'silent',
    format: 'esm', splitting: true, outdir: 'unused', packages: 'external',
    loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty', '.webp': 'empty' },
    // Files in public/ and other plugins' virtual modules are not on disk here.
    // A plugin, not `external`: that also matches the resolved absolute paths.
    plugins: [{
      name: 'outside',
      setup(b) { b.onResolve({ filter: /^(\/|virtual:)/ }, (a) => (a.kind === 'entry-point' ? null : { path: a.path, external: true })) },
    }],
  })
  const eager = new Set(), imports = {}
  // The entry's stylesheets, in the order the bundle joins them: a module's
  // imports come before it, in source order. Read from the graph, never listed
  // by hand: a sheet missing here is one whose overrides the split cannot see,
  // and the rules it moved then beat them (alive.css, when Home was redesigned).
  const entryCss = []
  for (const [id, m] of Object.entries(metafile.inputs)) imports[id] = m.imports.filter((i) => !i.external).map((i) => i.path)
  const visit = (id) => {
    if (eager.has(id) || !metafile.inputs[id]) return
    eager.add(id)
    for (const i of metafile.inputs[id].imports) if (i.kind !== 'dynamic-import' && !i.external) visit(i.path)
    if (id.endsWith('.css')) entryCss.push(id)
  }
  visit('src/main.jsx')
  // An entry graph that comes out too small would strip CSS the shell needs.
  if (!eager.has('src/App.jsx')) throw new Error('route-css: the entry import graph is incomplete')
  if (!entryCss.includes('src/index.css')) throw new Error('route-css: the entry stylesheets were not found')
  return { eager, imports, entryCss }
}

export async function projectPlan(root) {
  const read = (id) => readFileSync(resolve(root, id), 'utf8')
  const rel = (f) => slash(relative(root, f))
  const src = walk(resolve(root, 'src')).map(rel)
  const code = src.filter((f) => /\.(jsx?|mjs)$/.test(f) && !/\.test\.\w+$/.test(f))
  const { eager, imports, entryCss } = await moduleGraph(root)
  const files = Object.fromEntries(code.map((f) => [f, read(f)]))
  const late = new Set()
  for (const f of code) {
    if (eager.has(f)) continue
    for (const m of files[f].matchAll(/import\s*['"]([^'"]+\.css)['"]/g)) {
      const css = rel(resolve(root, dirname(f), m[1]))
      if (!entryCss.includes(css)) late.add(css)
    }
  }
  return planRouteCss({
    sources: entryCss.map((name) => ({ name, css: read(name) })),
    files, eager, imports,
    extra: [read('index.html'), ...walk(resolve(root, 'scripts')).filter((f) => /\.(m?js|html)$/.test(f) && !f.endsWith('routeCssPlugin.mjs')).map((f) => readFileSync(f, 'utf8'))],
    lateCss: [...late].map(read),
  })
}

export default function routeCssPlugin(root) {
  let plan
  const idOf = (id) => slash(relative(root, id.split('?')[0]))
  return {
    name: 'route-css',
    apply: 'build',
    enforce: 'pre',
    async buildStart() { plan = await projectPlan(root) },
    resolveId(id) { if (id.endsWith(SUFFIX)) return id },
    load(id) {
      if (id.endsWith(SUFFIX)) return plan.routes.get(idOf(id).slice(0, -SUFFIX.length))
      return plan.entry[idOf(id)]
    },
    transform(code, id) {
      // First, so a stylesheet the file or its children import still wins.
      if (plan.routes.has(idOf(id))) return { code: `import ${JSON.stringify(slash(id) + SUFFIX)};${code}`, map: null }
    },
  }
}
