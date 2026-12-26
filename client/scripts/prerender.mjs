// Build-time prerender — runs after `vite build`.
//
// WalletLens is a client-side SPA, so the raw HTML for every route is the same
// near-empty #root shell. Search crawlers and ad-network reviewers (e.g. Google
// AdSense) that don't fully execute JS therefore see "no content" → the site
// gets flagged as thin / low-value.
//
// This script injects REAL static HTML (full article text, homepage copy,
// titles, meta, canonical, JSON-LD) into per-route index.html files so crawlers
// get the actual content. React still mounts normally and replaces #root on
// load, so users get the full interactive app.

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { POSTS, relatedPosts } from '../src/data/blogPosts.js'
import { TRACK_COINS, TRACK_STOCKS, TRACK_METALS, ALL_TRACK_ASSETS } from '../src/data/trackCoins.js'
import { CALCULATORS } from '../src/data/calculators.js'
import { GLOSSARY } from '../src/data/glossary.js'
import { COMPARISONS } from '../src/data/comparisons.js'
import { PRICE_ASSETS } from '../src/data/priceAssets.js'
import { AR_FEATURES, AR_LANDING, AR_COMPARISONS, AR_VS } from '../src/data/arabic.js'
import { AR_POSTS } from '../src/data/arabicBlog.js'
import { buildLandings, LANDING_ROUTES } from './landings/build.mjs'
import { publishedVideos } from '../src/data/academyVideos.js'
import { videoHub, llmsVideoSection } from './videoSeo.mjs'
import { makeLedger, loadLedger, saveLedger, writeMarkdownTwins, writeFacts, writeStudy } from './seoOutput.mjs'
import { privacy } from '../src/legal/privacy.js'
import { terms } from '../src/legal/terms.js'
import { BODY_MAP_PATH } from './blogSplitPlugin.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(__dirname, '..', 'dist')
const PUBLIC = resolve(__dirname, '..', 'public')
const ORIGIN = 'https://walletlens.live'
const OG_IMAGE = `${ORIGIN}/og-image.png`
const TODAY = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
const ledger = makeLedger(loadLedger(), TODAY)

const template = readFileSync(resolve(DIST, 'index.html'), 'utf8')

// Top 25 track pages to index — the highest-traffic assets across crypto,
// stocks and metals.  Remaining track pages stay noindex to avoid scaled-
// content flags while still passing link equity (follow).
const TOP_INDEXED_SLUGS = new Set([
  // Crypto — top 15 by market cap
  'bitcoin', 'ethereum', 'solana', 'xrp', 'bnb', 'cardano', 'dogecoin',
  'polkadot', 'chainlink', 'litecoin', 'avalanche', 'polygon', 'tron',
  'uniswap', 'near',
  // Stocks — top 5 names + 3 ETFs
  'apple-stock', 'microsoft-stock', 'nvidia-stock', 'tesla-stock', 'amazon-stock',
  'sp500-etf', 'nasdaq-etf', 'voo-etf',
  // Metals — all 3
  'gold', 'silver', 'platinum',
])
// Each article's body is its own chunk (scripts/blogSplitPlugin.mjs). Its
// page names that chunk up front, so the body downloads alongside the app
// bundle instead of after the Blog page has mounted and asked for it.
let BLOG_BODIES = {}
try { BLOG_BODIES = JSON.parse(readFileSync(resolve(__dirname, '..', BODY_MAP_PATH), 'utf8')) } catch { /* prerender run without a build: no preloads */ }
const bodyPreload = (html, slug) => BLOG_BODIES[slug]
  ? html.replace('</head>', () => `  <link rel="modulepreload" crossorigin href="${BLOG_BODIES[slug]}" />\n  </head>`)
  : html

// ── helpers ────────────────────────────────────────────────────────────────
const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

// Parse a loose post date like "May 2026" → ISO "2026-05-01" for structured
// data. Falls back to the build date if it can't be parsed.
const MONTHS = { january:1, february:2, march:3, april:4, may:5, june:6, july:7, august:8, september:9, october:10, november:11, december:12 }
const AR_MONTHS = { 'يناير':1, 'فبراير':2, 'مارس':3, 'أبريل':4, 'ابريل':4, 'مايو':5, 'يونيو':6, 'يوليو':7, 'أغسطس':8, 'اغسطس':8, 'سبتمبر':9, 'أكتوبر':10, 'اكتوبر':10, 'نوفمبر':11, 'ديسمبر':12 }
// "مايو 2026" → "2026-05-01"; falls back to the build date if unparseable.
function arPostIsoDate(date) {
  const m = String(date || '').match(/(\S+)\s+(\d{4})/)
  if (m && AR_MONTHS[m[1]]) return `${m[2]}-${String(AR_MONTHS[m[1]]).padStart(2, '0')}-01`
  return TODAY
}
function postIsoDate(date) {
  if (!date) return TODAY
  // "Month DD, YYYY" (daily recaps) — keep the exact day.
  const dm = String(date).match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/)
  if (dm && MONTHS[dm[1].toLowerCase()]) {
    return `${dm[3]}-${String(MONTHS[dm[1].toLowerCase()]).padStart(2, '0')}-${String(dm[2]).padStart(2, '0')}`
  }
  // "Month YYYY" (evergreen guides) — default to the 1st.
  const m = String(date).match(/([A-Za-z]+)\s+(\d{4})/)
  if (!m) return TODAY
  const mon = MONTHS[m[1].toLowerCase()]
  if (!mon) return TODAY
  return `${m[2]}-${String(mon).padStart(2, '0')}-01`
}

// Inline markdown: **bold** and [text](url)
function inline(text) {
  let out = esc(text)
  out = out.replace(/\*\*([^*]+)\*\*/g, (_, b) => `<strong>${b}</strong>`)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => `<a href="${esc(u)}">${t}</a>`)
  return out
}

// Strip the markdown subset to plain text (for JSON-LD answer text).
function stripMd(s) {
  return s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Convert the post markdown subset (## h2, **bold** lines, - lists, | tables)
// into an HTML string — mirrors renderMarkdown() in Blog.jsx.
function mdToHtml(text) {
  const lines = text.trim().split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith('### ')) {
      out.push(`<h3>${inline(line.slice(4))}</h3>`)
    } else if (line.startsWith('## ')) {
      out.push(`<h2>${inline(line.slice(3))}</h2>`)
    } else if (line.startsWith('- ')) {
      const items = []
      while (i < lines.length && lines[i].startsWith('- ')) { items.push(`<li>${inline(lines[i].slice(2))}</li>`); i++ }
      out.push(`<ul>${items.join('')}</ul>`); continue
    } else if (line.startsWith('| ')) {
      const rows = []
      // Match any pipe-led line so the |---| separator (which starts with "|-",
      // not "| ") doesn't break the group; the separator row is skipped below.
      while (i < lines.length && lines[i].trimStart().startsWith('|')) {
        if (!lines[i].includes('---')) rows.push(lines[i].split('|').filter(c => c.trim()).map(c => c.trim()))
        i++
      }
      if (rows.length) {
        const head = `<tr>${rows[0].map(c => `<th>${inline(c)}</th>`).join('')}</tr>`
        const body = rows.slice(1).map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')
        out.push(`<table class="blog-table"><thead>${head}</thead><tbody>${body}</tbody></table>`)
      }
      continue
    } else if (line.trim() !== '') {
      out.push(`<p>${inline(line)}</p>`)
    }
    i++
  }
  return out.join('\n')
}

// Build a page from the template: swap title/description/canonical/OG/Twitter
// and inject the static content as the first child of #root (React wipes it on
// mount, so it's purely for crawlers / no-JS fetches).
// alternates: [{ hreflang, path }] — emits <link rel="alternate" hreflang>
// for international SEO (tells Google which URLs are language variants of each
// other). Pass for any page that has an English↔Arabic counterpart.
// GitHub Pages serves every route as a directory (route/index.html) and 301s
// /route → /route/. Canonical, og:url, hreflang, sitemap and internal links
// must therefore all use the trailing-slash form — otherwise Google reports
// "Page with redirect" and "Duplicate, Google chose different canonical".
const withSlash = (p) => (p === '/' || p.endsWith('/') ? p : p + '/')

// Keep meta descriptions within Google's ~160-char display window so the
// snippet shown in search results ends cleanly instead of being truncated
// mid-word by the engine. Prefers a sentence boundary; falls back to the last
// word boundary + ellipsis. Anything already within budget is returned as-is.
// Append the " | WalletLens" brand suffix to a title only when the result
// still fits Google's ~60-char title display. For long editorial titles the
// brand is dropped so the keyword-rich part shows in full instead of the brand
// being truncated mid-word. (Brand is still conveyed via og:site_name + JSON-LD.)
const BRAND_SUFFIX = ' | WalletLens'
const brandTitle = (t) => (t.length + BRAND_SUFFIX.length <= 60 ? t + BRAND_SUFFIX : t)

function clampDesc(s, max = 158) {
  if (!s || s.length <= max) return s
  const slice = s.slice(0, max + 1)
  const sentEnd = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '))
  if (sentEnd >= 100) return s.slice(0, sentEnd + 1).trim()
  const sp = slice.lastIndexOf(' ')
  // Trim a dangling word and any trailing connector punctuation so the snippet
  // reads "fully free…" rather than "fully free,…".
  return (sp > 0 ? s.slice(0, sp) : s.slice(0, max)).replace(/[\s,;:.—–-]+$/, '') + '…'
}

// canonicalOverride: use a different URL for the canonical tag than `path`
//   (e.g. Arabic /ar/vs/ pages → English /vs/ canonical to avoid "Duplicate,
//   Google chose different canonical").
// ogType: 'article' | 'website' (default). Blog posts pass 'article'.
// published / modified: ISO date strings for article:published_time /
//   article:modified_time — only emitted when ogType === 'article'.
function buildPage({ path, canonicalOverride, title, description, bodyHtml, jsonLd, lang = 'en', dir = 'ltr', alternates, noindex = false, ogType = 'website', published, modified, heroImage = false }) {
  const canonUrl = ORIGIN + withSlash(canonicalOverride || path)
  const pageUrl  = ORIGIN + withSlash(path)
  description = clampDesc(description)
  modified = modified || ledger.date(path, [title, description, bodyHtml].join('\n'))
  let html = template
  if (lang !== 'en' || dir !== 'ltr') {
    html = html.replace(/<html[^>]*>/, `<html lang="${lang}" dir="${dir}">`)
  }
  // og:type — "article" for blog posts gives social platforms (Facebook,
  // LinkedIn, Discord, Slack) a rich article card and lets Google read the
  // publish/modify dates from the page head as well as from JSON-LD.
  if (ogType !== 'website') {
    html = html.replace(/(<meta property="og:type" content=")[^"]*(")/, (_, a, b) => a + esc(ogType) + b)
  }
  if (ogType === 'article') {
    const tags = []
    if (published) tags.push(`  <meta property="article:published_time" content="${esc(published)}" />`)
    if (modified)  tags.push(`  <meta property="article:modified_time" content="${esc(modified)}" />`)
    tags.push(`  <meta property="article:publisher" content="${ORIGIN}/" />`)
    if (tags.length) html = html.replace('</head>', () => `${tags.join('\n')}\n  </head>`)
  }
  // Templated SEO pages (track/price/calculator) are kept live for users but
  // excluded from Google's index to avoid "scaled content" / low-value flags
  // (AdSense + Search quality). follow lets crawlers still pass link equity.
  if (noindex) {
    html = html.replace(
      /<meta name="robots" content="[^"]*"\s*\/?>/,
      '<meta name="robots" content="noindex, follow" />'
    )
  }
  html = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`)
  html = html.replace(/(<meta name="description" content=")[^"]*(")/,  (_, a, b) => a + esc(description) + b)
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/,         (_, a, b) => a + esc(canonUrl) + b)
  html = html.replace(/(<meta property="og:title" content=")[^"]*(")/,  (_, a, b) => a + esc(title) + b)
  html = html.replace(/(<meta property="og:description" content=")[^"]*(")/,  (_, a, b) => a + esc(description) + b)
  html = html.replace(/(<meta property="og:url" content=")[^"]*(")/,    (_, a, b) => a + esc(pageUrl) + b)
  html = html.replace(/(<meta name="twitter:title" content=")[^"]*(")/,  (_, a, b) => a + esc(title) + b)
  html = html.replace(/(<meta name="twitter:description" content=")[^"]*(")/,  (_, a, b) => a + esc(description) + b)
  if (alternates && alternates.length) {
    const links = alternates.map(a =>
      `  <link rel="alternate" hreflang="${a.hreflang}" href="${esc(ORIGIN + withSlash(a.path))}" />`
    ).join('\n')
    html = html.replace('</head>', () => `${links}\n  </head>`)
  }
  // These pages render Landing.jsx, whose hero <img> (the LCP element) only
  // enters the DOM once the Landing chunk lazy-loads and React hydrates —
  // several steps after the browser could otherwise start the fetch. A
  // preload discovered by the HTML parser starts that fetch immediately,
  // in parallel with the JS bundle, instead of waiting on hydration.
  if (heroImage) {
    html = html.replace(
      '</head>',
      '  <link rel="preload" as="image" href="/shots/app-phone.webp" fetchpriority="high" />\n  </head>'
    )
  }
  // Freshness: every page states when it was last modified. Article pages
  // already carry their own dates in their Article JSON-LD.
  if (ogType !== 'article') {
    const page = { '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${canonUrl}#page`, url: canonUrl, name: title, inLanguage: lang, dateModified: modified.slice(0, 10), isPartOf: { '@id': `${ORIGIN}/#site` }, publisher: { '@id': `${ORIGIN}/#org` } }
    jsonLd = [...(jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : []), page]
  }
  if (jsonLd) {
    const blocks = Array.isArray(jsonLd) ? jsonLd : [jsonLd]
    // Escape "<" so content containing "</script>" can't break out of the JSON-LD block.
    const scripts = blocks.map(b => `  <script type="application/ld+json">${JSON.stringify(b).replace(/</g, '\\u003c')}</script>`).join('\n')
    html = html.replace('</head>', () => `${scripts}\n  </head>`)
  }
  // Hidden-but-crawlable content block, injected as first child of #root.
  // z-index:0 + first-child: the loading splash (fixed, z-index:0, later in the
  // DOM) paints over this for real users, while crawlers/no-JS fetches still
  // read the full text. React wipes #root (and this block) on mount.
  // Internal links get a trailing slash so crawlers never follow a 301 hop
  // (only bare paths like /track/bitcoin — anchors/queries/files untouched).
  const slashedBody = bodyHtml.replace(/href="(\/[a-z0-9\-\/]*[a-z0-9\-])"/gi, 'href="$1/"')
  // Semantic landmarks, so crawlers and AI readers see a page with a site
  // nav, one article split into titled sections, and a dated footer rather
  // than a run of loose headings in a div.
  const updated = modified.slice(0, 10)
  const ar = lang === 'ar'
  const seoNav = `<header><nav aria-label="WalletLens"><a href="/">WalletLens</a> · <a href="/dashboard/">${ar ? 'لوحة التحكم' : 'Dashboard'}</a> · <a href="/blog/">${ar ? 'المدونة' : 'Blog'}</a> · <a href="/faq/">${ar ? 'الأسئلة الشائعة' : 'FAQ'}</a> · <a href="/about/">${ar ? 'من نحن' : 'About'}</a></nav></header>`
  const seoFooter = `<footer><p>${ar ? 'آخر تحديث' : 'Last updated'} <time datetime="${updated}">${humanDate(updated, ar)}</time> · WalletLens</p></footer>`
  const seo = `<div id="prerender-content" dir="${dir}" style="position:absolute;left:0;top:0;width:100%;z-index:0;padding:2rem 1.25rem;color:#e7eaf0;font-family:system-ui,-apple-system,sans-serif;line-height:1.7">${seoNav}<main>${articled(slashedBody)}</main>${seoFooter}</div>`
  html = html.replace('<div id="root">', () => `<div id="root">${seo}`)
  return html
}

const humanDate = (iso, ar = false) => new Date(iso + 'T00:00:00Z').toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

// Wrap each top-level <h2> and what follows it in a <section>. An <h2> nested
// inside another element (a related-articles <nav>, say) is not a cut point,
// and a body whose tags don't balance is returned untouched rather than risk
// broken markup.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
function sectioned(html) {
  const cuts = []
  let depth = 0
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*?(\/?)>/gi)) {
    const [, close, tag, selfClose] = m
    const t = tag.toLowerCase()
    if (!close && t === 'h2' && depth === 0) cuts.push(m.index)
    if (VOID.has(t) || selfClose) continue
    depth += close ? -1 : 1
  }
  if (!cuts.length || depth !== 0) return html
  const parts = [html.slice(0, cuts[0])]
  cuts.forEach((c, i) => parts.push(`<section>${html.slice(c, cuts[i + 1] ?? html.length)}</section>`))
  return parts.join('')
}

// Blog bodies already arrive as one <article>; section its inside rather than
// nesting a second article around it.
function articled(html) {
  const m = html.match(/^(\s*<article\b[^>]*>)([\s\S]*)(<\/article>)([\s\S]*)$/)
  return m ? m[1] + sectioned(m[2]) + m[3] + m[4] : `<article>${sectioned(html)}</article>`
}

// Convenience: hreflang set for an EN/AR pair (+ x-default → English).
function hreflangPair(enPath, arPath) {
  return [
    { hreflang: 'en', path: enPath },
    { hreflang: 'ar', path: arPath },
    { hreflang: 'x-default', path: enPath },
  ]
}

// Build a visible FAQ section + matching FAQPage JSON-LD from one source, so
// the structured data always matches the on-page text (a Google requirement)
// and AI answer engines can extract clean, citable Q&A.
//   faqs: [{ q, a }]  →  { html, jsonLd }
function faqBlock(faqs) {
  const heading = /[\u0600-\u06ff]/.test(faqs[0]?.q || '') ? 'الأسئلة الشائعة' : 'Frequently asked questions'
  const html = `<h2>${heading}</h2>\n` + faqs.map(f =>
    `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`
  ).join('\n')
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  }
  return { html, jsonLd }
}

// HowTo JSON-LD from a title + ordered steps (string[]). Answer engines and
// Google surface HowTo steps directly for "how to …" queries.
function howToJsonLd(name, steps) {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    step: steps.map((s, i) => ({
      '@type': 'HowToStep', position: i + 1, name: s, text: s,
    })),
  }
}

// ── Route chunk preloads ────────────────────────────────────────────────────
// Every page component is a lazy() import in App.jsx, so the HTML only names
// the entry graph. The page's own chunk is discovered after the entry has
// downloaded, parsed and rendered — a full extra round of downloads before the
// page can paint. On a cold /dashboard over slow 4G that was ~3 s between the
// first paint (the shell) and the dashboard itself, most of it spent waiting
// for Dashboard-*.js and the chunks it statically imports (recharts included)
// to even start.
//
// So each prerendered route modulepreloads its own page chunk and that chunk's
// static imports, and preloads its CSS, right next to the entry's. Vite's
// runtime sees the modulepreload links and does not fetch twice.
//
// The route → page mapping is read from App.jsx itself (lazy() declarations
// and <Route path element>), so a new route needs no edit here.
const routePreloads = (() => {
  const manifestPath = resolve(DIST, '.vite', 'manifest.json')
  if (!existsSync(manifestPath)) return () => ''
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  // Read once, then dropped from the deploy: nothing at runtime needs it.
  rmSync(resolve(DIST, '.vite'), { recursive: true, force: true })
  const entry = manifest['index.html']
  if (!entry) return () => ''
  const app = readFileSync(resolve(__dirname, '..', 'src', 'App.jsx'), 'utf8')
  const lazyFile = {}
  for (const m of app.matchAll(/const\s+(\w+)\s*=\s*lazy\(\s*\(\)\s*=>\s*import\(\s*['"]\.\/([^'"]+)['"]\s*\)\s*\)/g)) {
    const base = 'src/' + m[2]
    const key = [base, base + '.jsx', base + '.js'].find(k => manifest[k])
    if (key) lazyFile[m[1]] = key
  }
  const routes = []
  for (const m of app.matchAll(/<Route\s+path="([^"]+)"\s+element=\{<(\w+)\s*\/>\}/g)) {
    if (!lazyFile[m[2]] || routes.some(r => r.path === m[1])) continue
    const re = new RegExp('^' + m[1].replace(/:[^/]+/g, '[^/]+') + '/?$')
    routes.push({ path: m[1], re, key: lazyFile[m[2]] })
  }
  const already = new Set(['index.html', ...(entry.imports || [])])
  return (routePath) => {
    const route = routes.find(r => r.re.test(routePath))
    if (!route) return ''
    const keys = [route.key]
    for (let i = 0; i < keys.length; i++) {
      for (const k of manifest[keys[i]].imports || []) {
        if (!already.has(k) && !keys.includes(k)) keys.push(k)
      }
    }
    const css = [...new Set(keys.flatMap(k => manifest[k].css || []))]
      .filter(f => !(entry.css || []).includes(f))
    return [
      ...keys.map(k => `  <link rel="modulepreload" crossorigin href="/${manifest[k].file}">`),
      ...css.map(f => `  <link rel="preload" as="style" crossorigin href="/${f}">`),
    ].join('\n')
  }
})()

function write(routePath, html) {
  // Only pages that boot the SPA (the static tour pages do not).
  if (html.includes('<script type="module" crossorigin src="/assets/')) {
    const links = routePreloads(routePath)
    if (links) html = html.replace('</head>', () => `${links}\n</head>`)
  }
  const dir = routePath === '/' ? DIST : resolve(DIST, routePath.replace(/^\//, ''))
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, 'index.html'), html, 'utf8')
  console.log('prerendered', routePath)
}

// ── Homepage ─────────────────────────────────────────────────────────────────
const homeBody = `
<h2>WalletLens: the complete management tool for crypto and digital assets</h2>
<p>WalletLens is a <strong>complete management tool for crypto and digital assets</strong>, covering <strong>crypto, US stocks, gold, silver, bonds, cash and FX</strong> in one dashboard. Add holdings by <em>voice</em> or straight from a <em>screenshot</em>, track <em>and manage</em> everything in one place, and get AI analysis, risk scanning and price alerts on top. Free, with no account and no subscription. A free alternative to Kubera, CoinStats, and Personal Capital.</p>
<h2>Why WalletLens is the best management tool for crypto and digital assets</h2>
<ul>
<li><strong>No account required</strong> — open the app and start tracking instantly. No sign-up, no email, no password.</li>
<li><strong>Track crypto and stocks together</strong> — Bitcoin, Ethereum, and 10,000+ coins alongside Apple, Tesla, Nvidia, ETFs, gold, silver, and cash in one net-worth total.</li>
<li><strong>100% free</strong> — no paid tier, no premium paywall, no subscription. Every feature is free forever.</li>
<li><strong>Smart money flow</strong> — see which tokens large wallets are moving in and out of, live in the header.</li>
<li><strong>AI portfolio analysis</strong> — portfolio health score A–F, diversification grade, risk scanner, stress test, and rebalance planner — all on your device.</li>
<li><strong>Import from screenshot</strong> — <a href="/import-portfolio-from-screenshot">photograph any exchange, broker or wallet screen</a>; it is read on your device into your portfolio, never uploaded.</li>
<li><strong>Voice import (English &amp; Arabic)</strong> — <a href="/add-holdings-by-voice">speak your trades hands-free</a>, AI logs them instantly.</li>
<li><strong>Excel / CSV import &amp; export</strong> — <a href="/export-portfolio-to-excel">download your portfolio as a CSV</a> for Excel, Google Sheets, or your accountant; import a spreadsheet to bulk-add holdings.</li>
<li><strong>Crypto tax report export</strong> — <a href="/crypto-portfolio-tax-report">export your full transaction history</a> as a CSV for Koinly, CoinTracker, TurboTax, or your tax professional.</li>
</ul>
<h2>What you can do with WalletLens</h2>
<ul>
<li><strong>Track your whole net worth</strong> across every asset class in a single dashboard with live prices.</li>
<li><strong>Investment performance tracker</strong> — see your P&amp;L, ROI, and cost basis in dollars and percentage, broken down by asset and category.</li>
<li><strong>AI portfolio analysis</strong> — health score, personalised Fear &amp; Greed gauge, stress tests, entry quality, and a rebalance planner, all computed on your device.</li>
<li><strong>Multi-target sell plans</strong> — set crypto price targets and the percentage of each holding to sell, with live progress bars.</li>
<li><strong>Smart money flow</strong> — Nansen smart-money inflow and outflow on each crypto holding.</li>
<li><strong>Private by design</strong> — portfolio tracker with no bank account link required; no exchange API keys needed.</li>
</ul>
<h2>Free portfolio tracker vs paid alternatives</h2>
<p>WalletLens is a free alternative to every paid portfolio tracker:</p>
<ul>
<li><strong>Free alternative to Kubera</strong> — Kubera costs $199–$249/yr. WalletLens is free forever, covers the same asset classes, and keeps data on your device.</li>
<li><strong>Free alternative to CoinStats</strong> — WalletLens is free with no account; CoinStats requires sign-up and a paid plan for full features.</li>
<li><strong>Free alternative to Personal Capital / Empower</strong> — WalletLens requires no bank login and no account; Empower upsells wealth-management services.</li>
<li><strong>Free alternative to CoinTracker / Delta</strong> — WalletLens tracks stocks, gold and FX too, not just crypto, and stores everything locally.</li>
</ul>
<h2>Track popular cryptocurrencies free</h2>
<ul>
${TRACK_COINS.map(c => `<li><a href="/track/${c.slug}">Track ${esc(c.name)} (${esc(c.symbol)})</a></li>`).join('\n')}
</ul>
<h2>Track US stocks &amp; ETFs free</h2>
<ul>
${TRACK_STOCKS.map(c => `<li><a href="/track/${c.slug}">Track ${esc(c.name)} (${esc(c.symbol)})</a></li>`).join('\n')}
</ul>
<h2>Track precious metals free</h2>
<ul>
${TRACK_METALS.map(c => `<li><a href="/track/${c.slug}">Track ${esc(c.name)} (${esc(c.symbol)})</a></li>`).join('\n')}
</ul>
<h2>Free profit &amp; ROI calculators</h2>
<ul>
${CALCULATORS.filter(c => c.type !== 'general').map(c => `<li><a href="/calculator/${c.slug}">${esc(c.name)}${c.type === 'stock' ? ' stock' : ''} profit calculator</a></li>`).join('\n')}
<li><a href="/calculator/crypto-profit-calculator">Crypto profit calculator (any coin)</a></li>
<li><a href="/calculator/investment-profit-calculator">Investment profit calculator (any asset)</a></li>
<li><a href="/rebalancing-calculator">Portfolio rebalancing calculator</a></li>
</ul>
<h2>Live prices</h2>
<ul>
${PRICE_ASSETS.map(a => `<li><a href="/price/${a.slug}">${esc(a.name)} price today (${esc(a.symbol)})</a></li>`).join('\n')}
</ul>
<h2>Compare WalletLens</h2>
<ul>
${COMPARISONS.map(c => `<li><a href="/vs/${c.slug}">WalletLens vs ${esc(c.competitor)}</a></li>`).join('\n')}
</ul>
<h2>Investing &amp; crypto glossary</h2>
<ul>
${GLOSSARY.map(t => `<li><a href="/learn/${t.slug}">What is ${esc(t.term)}?</a></li>`).join('\n')}
</ul>
<h2>Guides &amp; articles</h2>
<ul>
${POSTS.map(p => `<li><a href="/blog/${p.slug}">${esc(p.title)}</a> — ${esc(p.summary)}</li>`).join('\n')}
</ul>
<p><a href="/dashboard">Open the WalletLens dashboard</a> · <a href="/free-net-worth-tracker">Free net worth tracker comparison</a> · <a href="/blog">Read the blog</a> · <a href="/about">About</a></p>
`
// ── Ecosystem (/ecosystem) ───────────────────────────────────────────────────
// The one page that argues the whole product: three surfaces, one local store,
// and a named list of exactly which traffic leaves the device. The React route
// is client/src/pages/EcosystemPage.jsx — the copy below has to stay in step
// with it, because the FAQPage JSON-LD must match what a visitor can read.
const ecoFaq = faqBlock([
  { q: "Is WalletLens really free?",
    a: "Yes. No paid tier, no subscription, no holding limit and no feature behind a paywall. The expensive part of a tracker is the server that stores your portfolio, and WalletLens does not have one." },
  { q: "Is this only for crypto?",
    a: "No. WalletLens is a net worth tracker and crypto is one line in it. Property, any US stock or ETF, gold, silver and platinum by weight, cash in any currency, bonds, and anything you value yourself all sit in the same figure." },
  { q: "Does WalletLens connect to my bank or brokerage?",
    a: "No. There is no Plaid-style connection, no credentials are asked for and nothing is linked. You enter holdings yourself, or photograph a screen, or speak them, or paste a public wallet address." },
  { q: "Can I track things with no market price, like a house?",
    a: "Yes. Enter your own valuation for property, a car, a business stake, art or watches, and update it whenever you like. It counts towards your net worth and towards zakat alongside everything priced live." },
  { q: "Do I have to create an account?",
    a: "No. There is nothing to sign up for and no password to lose. Open it and start entering holdings, which are written to your own device." },
  { q: "Where is my portfolio actually stored?",
    a: "In your browser or phone storage. No server holds a copy by default, which is why there is nothing to breach, nothing to sell and nothing to hand over. Features you switch on yourself can send specific data, and each one is named on this page." },
  { q: "What happens to my portfolio if I die?",
    a: "Portfolio Guardian is a dead man’s switch. You nominate the people who should reach your holdings, and every time you open WalletLens the countdown resets. If it ever runs out, you are warned by email for two weeks first, and only then are they sent a snapshot of what you hold. They receive a picture of the portfolio, never a login and never anything that can move funds." },
  { q: "How do I leave my crypto and investments to my family?",
    a: "Without handing anyone a seed phrase or an exchange password. Portfolio Guardian sends your nominated people a readable snapshot of everything you hold across every asset class, so they know what exists and where to look. Custody stays exactly where it already is." },
  { q: "Does WalletLens calculate zakat?",
    a: "Yes, on your live portfolio, against a nisab priced from current gold and silver. Gold or silver standard, lunar or solar year, long-term shares counted at the usual portion, and property and cash included. It tracks the hawl and reminds you before it completes." },
  { q: "How does screenshot import work?",
    a: "It reads the holdings off a picture of any broker, exchange or wallet screen. Because it reads a picture rather than connecting to an API, it works with institutions that have no integration at all, and it never needs a login of yours. The image you choose is sent for reading and is not kept." },
  { q: "Do the three apps share one portfolio?",
    a: "The web app and the Android app read the same store on the device. The Chrome extension keeps a mirrored copy so it can show your total without loading a page, refreshed whenever you open walletlens.live. Moving between devices goes through the encrypted Google Drive backup, which WalletLens keeps current for you." },
  { q: "Do I have to remember to back up?",
    a: "No. Connect Google Drive once and WalletLens keeps the backup current by itself, shortly after you make a change and again when you open the app after time away. It skips the upload when nothing has changed, and it renews its own access in the background so it never quietly stops. The file is encrypted on your device before it is uploaded, into a folder you own, and you hold the passphrase. If you ask for a backup by email instead, that email contains your whole portfolio." },
  { q: "Will it tell me when something moves?",
    a: "The Android app sends price moves, round-number levels, your own targets, seven-day trend switches on your crypto, news naming what you hold, a daily digest and zakat reminders. Notifications arrive with the app closed, and each opens straight to that asset." },
  { q: "Is there an iPhone app?",
    a: "Not in the App Store yet. Open walletlens.live in Safari and add it to your home screen: it installs and runs like an app, offline included, and it is the same portfolio the other surfaces read." },
  { q: "Does it work offline?",
    a: "Net worth, allocation, profit and loss and history all render from data already on the device. Only fresh prices need a network connection." },
])
const ecoBody = `
<h1>The net worth tracker that never asks who you are</h1>
<p>Property, stocks, gold, cash, crypto and anything else you value, in <strong>one figure</strong>, on every screen you use. Your holdings are written to your own device, and nothing is uploaded unless you switch on a feature that needs it. Free, no paid tier, no account, works offline.</p>
<p><a href="/dashboard">Open the WalletLens web app &rarr;</a></p>

<h2>The app itself</h2>
<p><img src="/screens/app-three-screens.webp" width="1031" height="877" alt="WalletLens on Android: a portfolio analysis screen with allocation by asset class, the dashboard showing total portfolio value and a candlestick chart, and a goals screen splitting net worth into funded buckets." /></p>
<p><strong>Analysis</strong> — allocation by asset class, and a wallet evaluation that names the gaps rather than scoring you and leaving it there. <strong>Dashboard</strong> — net worth in any currency, over any window, with the asset classes broken out beneath it. <strong>Goals</strong> — every dollar assigned to a purpose, with a target, a deadline and the runway left on each. Real screens, example portfolio.</p>

<h2>One store, three ways in</h2>
<p>Your holdings are written once, to your own device. The <strong>web app</strong> is where you build the portfolio. The <strong>Android app</strong> watches while you are not looking and sends alerts with the app closed. The <strong>Chrome extension</strong> keeps a mirrored copy so it can show your net worth from any tab without loading a page. Nothing is reconciled through an account and nothing sits in the middle.</p>

<h2>Exactly what leaves your device</h2>
<p><strong>Sent by default:</strong> a ticker symbol, so a public price feed can quote it. BTC, ETH, AAPL, XAU, and nothing beside it.</p>
<p><strong>Sent only if you switch it on:</strong> AI analysis sends your holdings and their values to be analysed, with no name attached; voice entry sends the sentence you spoke; price alerts send the assets you watch and your targets; Portfolio Guardian sends your heirs&rsquo; email addresses and a snapshot for them; the weekly email sends your address, your total and your largest holdings. Each is off until you turn it on, each can be turned back off, and none is needed to use WalletLens as a tracker.</p>
<p><strong>Never asked for:</strong> a password, a bank or brokerage connection, or an account, because there isn&rsquo;t one. A backup goes to your own Google Drive, encrypted on the device before it leaves, and you hold the passphrase. If you ask for a backup by email instead, that email contains your whole portfolio. Every feature above that sends anything is named, and each one can be turned back off.</p>

<h2>What most trackers leave out</h2>
<p>Your net worth is a house, a pension, some shares, a little gold and whatever crypto you hold, and it only means anything once it sits in one figure. Trackers like Kubera and Empower charge a subscription for that all-asset view; CoinStats and Delta cover crypto and stop there.</p>
<ul>
<li><strong>Every asset in one number.</strong> Property and land, any US stock or ETF, gold and silver by the gram, cash in any currency, bonds, crypto, and anything you value yourself: art, watches, a car, a stake in a business. Most trackers make you pick a category. This one is the whole balance sheet.</li>
<li><strong>Portfolio Guardian.</strong> Name the people who should reach your portfolio if something happens to you. Opening the app resets the countdown, and WalletLens warns you by email for two weeks before it ever contacts anyone, so it only fires when you have genuinely stopped. What they receive is a snapshot of what you hold, never access to an account and never anything that can move funds. It is a rare thing in a portfolio tracker, and it works here because there is no account for anyone to inherit.</li>
<li><strong>Photograph your holdings in.</strong> Point your camera at any broker, exchange or wallet screen, or even a handwritten list, and WalletLens reads the rows off the picture. It works with institutions that have no API at all, and it never needs a login of yours.</li>
<li><strong>Or just say it out loud.</strong> “I bought half a Bitcoin at 65K and twenty Apple shares.” One sentence, several trades, parsed in English or Arabic. Typing rows on a phone is where most portfolios go stale.</li>
<li><strong>Paste a wallet address.</strong> An ETH, BTC or Solana address is enough. Balances arrive on their own, with no API key to generate, no exchange login and no read-only permission to hand over.</li>
<li><strong>One signal per holding.</strong> The Magic Indicator weighs eight pillars for a coin and seven for a share into one reading, from strong buy through to distribute: technical and momentum always, then whale flow, on-chain activity, sentiment and cycle for crypto, or earnings, sector, dividend and market for equities. Comparable signals usually sit behind a paid tier.</li>
<li><strong>Alerts that name what you hold.</strong> Price moves, round-number levels, your own targets, seven-day trend switches on your crypto, news that names something you own, a daily digest and a reminder when zakat falls due. Each one opens straight to the holding it is about.</li>
<li><strong>Zakat, calculated on the real thing.</strong> Your live net worth against a nisab priced from current gold and silver. Gold or silver standard, lunar or solar year, long-term shares handled properly. It tracks the hawl and reminds you before it completes.</li>
<li><strong>Tax-ready without the upgrade.</strong> A full transaction CSV your accountant can work from, or that you map into Koinly, CoinTracker or TurboTax in a couple of clicks, plus an Excel export of your holdings whenever you want your own numbers out. Tax export is a paid feature in most trackers.</li>
<li><strong>A Drive backup that keeps itself current.</strong> Connect Google Drive once and WalletLens backs itself up from then on: shortly after you add a trade, on a slow sweep for edits nothing announced, and again when you open the app after a while away. It uploads only when something actually changed, it renews its own access quietly so it never stops working or asks you to sign in again, and every backup is encrypted on your device before it leaves. Open WalletLens on a new phone and the portfolio restores itself.</li>
<li><strong>Free with nothing held back.</strong> No paid tier, no holding limit, no paywalled chart, no trial that ends. The parts that usually cost money are the parts that need a server holding your portfolio, and there is not one.</li>
<li><strong>Reads fine on a plane.</strong> Net worth, allocation, profit and loss and history all render from data already on the device. Only fresh prices need a network connection.</li>
</ul>
<p>WalletLens reports what you hold and what public markets say it is worth. Nothing here is financial advice.</p>

${ecoFaq.html}

<p><a href="/dashboard">Open the free net worth tracker &rarr;</a> &middot; <a href="/zakat-calculator">Zakat calculator</a> &middot; <a href="/rebalancing-calculator">Rebalancing calculator</a> &middot; <a href="/privacy">Privacy</a></p>
`

// dist/index.html is, in production, almost never the home page: the Pages
// worker answers "/" with the static tour, so this file is what the SPA
// fallback (`/* /index.html 200` in _redirects) hands to every deep link
// without a prerendered shell of its own, /asset/<id> included. Whatever it
// fetches, every one of those app loads fetches too.
//
// So no hero preload (that image belongs to Landing.jsx, which "/" never
// renders: StaticHome falls back to EcosystemPage) and no <img> in the
// crawlable block. Together they were ~133 KB of landing-page screenshots,
// one of them at fetchpriority=high, competing with the app's own JS on
// every fallback route. The text stays for crawlers.
write('/', buildPage({
  path: '/',
  title: 'WalletLens — Private Investment Management App',
  description: 'Manage crypto, stocks, gold, cash and property in one private portfolio, with buy and sell signals, risk scans, alerts and AI analysis. Free, no account. Web, Android, Windows, Chrome.',
  bodyHtml: (ecoBody + homeBody).replace(/<p><img\b[^>]*><\/p>\s*|<img\b[^>]*>/g, ''),
  jsonLd: [
    // WebApplication + Organization are emitted once site-wide from the global
    // JSON-LD in index.html (single canonical instance, one aggregateRating).
    // The homepage adds only its FAQPage. These are the fifteen the visitor can
    // actually open on the page; the previous eighteen were schema-only and
    // matched nothing rendered, which is the mismatch Google penalises.
    ecoFaq.jsonLd,
  ],
}))

// ── Free Net Worth Tracker (comparison landing) ──────────────────────────────
const compareRow = (feat, cells) =>
  `<tr><th scope="row">${esc(feat)}</th>${cells.map((c, i) => `<td${i === 0 ? ' class="us"' : ''}>${esc(c)}</td>`).join('')}</tr>`
const fnwtBody = `
<h1>Free Net Worth Tracker — Track All Your Investments in One Place</h1>
<p>WalletLens is a <strong>free net worth tracker</strong> for managing every asset you own — crypto, US stocks &amp; ETFs, gold, silver, cash and FX — in one private dashboard. No account, no subscription, and no bank logins. Your data stays on your device.</p>
<p><a href="/dashboard">Track your net worth free →</a></p>
<h2>WalletLens vs the popular net worth trackers</h2>
<table>
<thead><tr><th>Feature</th><th>WalletLens</th><th>Empower (Personal Capital)</th><th>Kubera</th><th>CoinStats</th><th>Spreadsheet</th></tr></thead>
<tbody>
${compareRow('Price', ['Free forever', 'Free*', '$199–$249/yr', 'Freemium', 'Free'])}
${compareRow('No account required', ['Yes', 'No', 'No', 'No', 'Yes'])}
${compareRow('Crypto + stocks + metals + cash', ['Yes', 'Yes', 'Yes', 'Crypto-led', 'Manual'])}
${compareRow('Data stays on your device', ['Yes', 'No', 'No', 'No', 'Yes'])}
${compareRow('No bank / exchange login required', ['Yes', 'No', 'Optional', 'No', 'Yes'])}
${compareRow('Built-in AI analysis', ['Yes', 'Limited', 'No', 'Limited', 'No'])}
${compareRow('Live prices & auto-update', ['Yes', 'Yes', 'Yes', 'Yes', 'No'])}
${compareRow('Installable app (PWA)', ['Yes', 'Yes', 'Web', 'Yes', 'No'])}
</tbody>
</table>
<p><small>*Empower (formerly Personal Capital) is free to use but markets paid wealth-management services. Comparison reflects publicly documented features and is for general guidance, not endorsement.</small></p>
<h2>Why choose a free, local-first net worth tracker?</h2>
<ul>
<li><strong>It is genuinely free</strong> — no paid tier and no upsells.</li>
<li><strong>Every asset class</strong> — crypto, stocks, precious metals, cash and FX combine into one live net-worth total.</li>
<li><strong>Private by design</strong> — holdings are stored only in your browser — never on a server — and no bank credentials are linked.</li>
<li><strong>AI analysis included</strong> — a portfolio health score, risk scan and the Magic Indicator, computed on your device.</li>
</ul>
<h2>Frequently asked questions</h2>
<h3>What is the best free net worth tracker?</h3>
<p>WalletLens is a strong choice: it tracks your entire net worth across crypto, stocks, gold, cash and FX, needs no account, and keeps data private on your device — all for free.</p>
<h3>Can I manage all my investments in one app for free?</h3>
<p>Yes. WalletLens combines every asset class into a single free dashboard with a live net-worth total, allocation breakdown and AI analysis, with no account or subscription.</p>
<p><a href="/dashboard">Open WalletLens free</a> · <a href="/about">About</a> · <a href="/blog/best-free-net-worth-tracker">Read the full guide</a></p>
`
write('/free-net-worth-tracker', buildPage({
  path: '/free-net-worth-tracker',
  title: 'Free Net Worth Tracker — All Your Investments | WalletLens',
  description: 'A free net worth tracker and investment management app for all your investments in one place — crypto, stocks, gold, silver, cash & FX. No account, no bank logins, data stays on your device. See how WalletLens compares to Empower, Kubera and CoinStats.',
  bodyHtml: fnwtBody,
  jsonLd: [
    // WebApplication is emitted once globally from index.html — not repeated
    // here, to avoid a duplicate/conflicting entity for the same app.
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: 'Free Net Worth Tracker', item: ORIGIN + '/free-net-worth-tracker/' },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        { '@type': 'Question', name: 'What is the best free net worth tracker?', acceptedAnswer: { '@type': 'Answer', text: 'WalletLens is a top choice: it tracks your entire net worth across crypto, stocks, gold, cash and FX, needs no account, keeps data private on your device, and is completely free with no paid tier.' } },
        { '@type': 'Question', name: 'Is there a free net worth tracker with no account?', acceptedAnswer: { '@type': 'Answer', text: 'Yes — WalletLens requires no sign-up or email. Open it and start tracking immediately. All your portfolio data stays in your browser and never reaches a server.' } },
        { '@type': 'Question', name: 'How does WalletLens compare to Empower and Kubera?', acceptedAnswer: { '@type': 'Answer', text: 'WalletLens is free with no paid tier. Kubera costs $199–$249/year. Empower is free but upsells wealth management. Both Empower and Kubera require account creation and store data on their servers. WalletLens stores everything locally.' } },
      ],
    },
  ],
  alternates: hreflangPair('/free-net-worth-tracker', '/ar/free-net-worth-tracker'),
  heroImage: true,
}))

// ── Long-tail landing pages ──────────────────────────────────────────────────
// Two genuinely unique, high-intent pages a new domain can realistically rank
// for (far less competition than the "free net worth tracker" head term):
//   1. crypto + stocks together — most trackers do one OR the other
//   2. no-account / no-sign-up — WalletLens's strongest differentiator
// Each is substantial, hand-written content (NOT templated) with its own
// Breadcrumb + FAQ schema, so it adds indexed quality instead of diluting it.

const cryptoStockBody = `
<h1>Crypto &amp; Stock Portfolio Tracker — Track Both in One App</h1>
<p>Most portfolio trackers force a choice: a crypto app for your coins, a separate broker app for your stocks, and a spreadsheet to glue them together. <strong>WalletLens tracks crypto and stocks side by side</strong> — Bitcoin, Ethereum and 10,000+ coins next to Apple, Tesla, Nvidia and any US stock or ETF — in one live dashboard with a single net-worth total. It's <strong>free</strong>, needs <strong>no account</strong>, and keeps your data on your device.</p>
<h2>Why track crypto and stocks together</h2>
<ul>
<li><strong>One real net-worth number.</strong> Your true financial picture isn't "crypto P&amp;L" and "stock P&amp;L" in two apps — it's both combined. WalletLens adds crypto, stocks, gold, cash and FX into one total.</li>
<li><strong>See your real allocation.</strong> Most people don't realise they're 90% crypto until a crash. A combined view shows your crypto-vs-stocks split instantly so you can rebalance.</li>
<li><strong>One P&amp;L, one cost basis.</strong> Track profit, loss and ROI in dollars and percent across every asset class, not per-app.</li>
<li><strong>Uncorrelated by design.</strong> Stocks and crypto don't always move together — seeing them in one place makes diversification obvious.</li>
</ul>
<h2>How WalletLens tracks both</h2>
<ul>
<li><strong>Crypto:</strong> 10,000+ coins with live prices — <a href="/track/bitcoin">Bitcoin</a>, <a href="/track/ethereum">Ethereum</a>, <a href="/track/solana">Solana</a> and more.</li>
<li><strong>US stocks &amp; ETFs:</strong> live quotes for <a href="/track/apple-stock">Apple</a>, <a href="/track/tesla-stock">Tesla</a>, <a href="/track/nvidia-stock">Nvidia</a> and thousands more.</li>
<li><strong>Gold, silver, cash &amp; FX:</strong> round out your full net worth in the same dashboard.</li>
<li><strong>Fast import:</strong> <a href="/import-portfolio-from-screenshot">snap a screenshot</a> of your exchange or broker, or <a href="/add-holdings-by-voice">add holdings by voice</a> — no typing.</li>
<li><strong>AI analysis:</strong> a health score, diversification grade and risk scan across crypto and stocks together, computed on your device.</li>
</ul>
<h2>Track one asset</h2>
<ul>
${ALL_TRACK_ASSETS.filter(c => TOP_INDEXED_SLUGS.has(c.slug)).map(c => `<li><a href="/track/${c.slug}">${esc(c.name)}${c.name.includes(`(${c.symbol})`) ? '' : ` (${esc(c.symbol)})`}</a></li>`).join('\n')}
</ul>
<h2>Free, private, no account</h2>
<p>WalletLens is 100% free with no paid tier, requires no sign-up or email, and stores your portfolio in your browser — never on a server. It's a private alternative to CoinStats, Delta, Kubera and Empower that covers <em>both</em> crypto and stocks.</p>
<p><strong>Related:</strong> <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/portfolio-tracker-no-account">Portfolio tracker with no account</a> · <a href="/dashboard">Open WalletLens free</a> · <a href="/">Home</a></p>
`
write('/crypto-and-stock-portfolio-tracker', buildPage({
  path: '/crypto-and-stock-portfolio-tracker',
  title: 'Crypto & Stock Portfolio Tracker in One App',
  description: 'Manage crypto and stocks together in one free portfolio — Bitcoin, Ethereum & 10,000+ coins next to Apple, Tesla, Nvidia and any stock or ETF, with buy and sell signals. No account, data stays on your device.',
  bodyHtml: cryptoStockBody,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: 'Crypto & Stock Portfolio Tracker', item: ORIGIN + '/crypto-and-stock-portfolio-tracker/' },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        { '@type': 'Question', name: 'Can I track crypto and stocks in the same app?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. WalletLens tracks Bitcoin, Ethereum and 10,000+ crypto coins alongside US stocks and ETFs like Apple, Tesla and Nvidia — plus gold, silver, cash and FX — in one free dashboard with a single net-worth total.' } },
        { '@type': 'Question', name: 'Is there a free app that tracks both crypto and stocks?', acceptedAnswer: { '@type': 'Answer', text: 'Yes — WalletLens is completely free with no paid tier and no account. It combines crypto and stock holdings into one live portfolio with combined P&L, ROI and allocation.' } },
        { '@type': 'Question', name: 'Do I need a broker or exchange API to track stocks and crypto?', acceptedAnswer: { '@type': 'Answer', text: 'No. WalletLens needs no API keys and no bank or broker login. Add holdings manually, by voice, or by screenshot. Your data stays in your browser on your device.' } },
      ],
    },
  ],
  heroImage: true,
}))

const noAccountBody = `
<h1>Portfolio Tracker With No Account — No Sign-Up Required</h1>
<p>Every other portfolio tracker wants your email, a password, and often a bank or exchange login before you can see a single number. <strong>WalletLens needs none of it.</strong> Open it and start tracking instantly — no account, no sign-up, no email. Your portfolio lives in your browser on your device and is never uploaded to a server.</p>
<h2>Why a no-account tracker matters</h2>
<ul>
<li><strong>Nothing to hack or leak.</strong> There's no account database, so there's no honeypot of users' net worth for attackers to steal.</li>
<li><strong>Your holdings stay private.</strong> Your portfolio is stored locally in your browser — WalletLens has no backend that can see what you own.</li>
<li><strong>No lock-outs.</strong> No forgotten passwords, no email verification, no two-factor dance. Just open and track.</li>
<li><strong>Start in seconds.</strong> Add your first holding the moment the app loads.</li>
</ul>
<h2>What you can do without an account</h2>
<ul>
<li><strong>Track everything:</strong> crypto, US stocks &amp; ETFs, gold, silver, cash and FX in one net-worth dashboard.</li>
<li><strong>AI portfolio analysis:</strong> health score, diversification grade, risk scan and stress test — all computed on your device.</li>
<li><strong>Import fast:</strong> <a href="/import-portfolio-from-screenshot">from a screenshot</a> or <a href="/add-holdings-by-voice">by voice</a> — no typing.</li>
<li><strong>Back up &amp; restore:</strong> export your portfolio as a single shareable backup code or an Excel/CSV file — you own your data, not us.</li>
</ul>
<h2>How is it free <em>and</em> private?</h2>
<p>WalletLens has no servers storing your data, so there's nothing to monetise from your holdings and no subscription to charge. It's a genuinely free, no-sign-up alternative to CoinStats, Kubera and Empower — all of which require accounts and store your data on their servers.</p>
<p><strong>Related:</strong> <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/crypto-and-stock-portfolio-tracker">Crypto &amp; stock tracker</a> · <a href="/dashboard">Open WalletLens free</a> · <a href="/">Home</a></p>
`
write('/portfolio-tracker-no-account', buildPage({
  path: '/portfolio-tracker-no-account',
  title: 'Portfolio Tracker With No Account — No Sign-Up',
  description: 'A free portfolio tracker and investment management app with no account and no sign-up. Crypto, stocks, gold and cash, with signals and risk tools; your data stays private on your device. No email, no bank login.',
  bodyHtml: noAccountBody,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: 'Portfolio Tracker With No Account', item: ORIGIN + '/portfolio-tracker-no-account/' },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        { '@type': 'Question', name: 'Is there a portfolio tracker that needs no account?', acceptedAnswer: { '@type': 'Answer', text: 'Yes — WalletLens requires no account, no sign-up and no email. Open it and start tracking immediately. Your portfolio is stored in your browser, and optional features send only what they need.' } },
        { '@type': 'Question', name: 'Is a no-account portfolio tracker safe?', acceptedAnswer: { '@type': 'Answer', text: 'It is safer in one key way: with no account database, there is no central store of users\\u2019 net worth for attackers to breach. Your data stays on your own device.' } },
        { '@type': 'Question', name: 'Can I back up my portfolio if there is no account?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. WalletLens lets you export your whole portfolio as a single shareable backup code or an Excel/CSV file, and import it on any device — so you keep your data without an account.' } },
      ],
    },
  ],
  heroImage: true,
}))

// The page for the search the product now leads with. WalletLens is an
// investment management app: the keyword pages above still rank for "tracker"
// searches, this one answers "investment management app" directly.
const investmentAppBody = `
<h1>Investment Management App — Free, Private, Every Asset</h1>
<p><strong>WalletLens is a free investment management app</strong> for everything you own: crypto, stocks and ETFs, gold and silver, cash and property, in one portfolio. It values it live, tells you how it is spread and where the risk is, and shows buy and sell signals with a stop and three targets on every chart. No account, no bank or exchange login, and your portfolio stays on your device.</p>
<h2>What WalletLens does for your investments</h2>
<ul>
<li><strong>Build your portfolio in minutes:</strong> <a href="/import-portfolio-from-screenshot">from a screenshot</a> of any exchange or broker, <a href="/add-holdings-by-voice">by voice</a> in English or Arabic, or from Excel or CSV.</li>
<li><strong>See everything in one place:</strong> live net worth, profit and loss, cost basis and allocation across every asset class and 15 display currencies.</li>
<li><strong>Decide when to buy, sell or hold:</strong> buy and sell signals with an entry, a stop loss and three targets, golden and death crosses, RSI, and a decision engine for the whole portfolio.</li>
<li><strong>Manage risk:</strong> a risk scanner, a portfolio health score from A to F, a diversification grade, a correlation matrix and price alerts.</li>
<li><strong>Plan and grow:</strong> an investment coach, a growth projection built on your own mix, a <a href="/rebalancing-calculator">rebalancing calculator</a> and a <a href="/zakat-calculator">zakat calculator</a>.</li>
<li><strong>Protect what you have:</strong> encrypted Google Drive backup and <a href="/portfolio-guardian/">Portfolio Guardian</a>, which hands your heirs a map of your portfolio, never your keys.</li>
</ul>
<h2>How it differs from wealth managers and robo-advisers</h2>
<p>Wealth managers and robo-advisers manage money you move to them, for a fee. WalletLens manages the investments you already hold, wherever they are, without moving anything, linking anything or charging anything. You stay in control of every decision.</p>
<h2>Who it is for</h2>
<ul>
<li>Investors who hold crypto <em>and</em> stocks <em>and</em> gold or cash, across several apps.</li>
<li>Anyone who wants signals and risk checks without handing over logins or paying a subscription.</li>
<li>People who want their portfolio private: no account, nothing stored on a server.</li>
</ul>
<h2>Questions</h2>
<h3>What is an investment management app?</h3>
<p>An investment management app keeps everything you invest in, in one place, and helps you decide what to do with it: what it is worth, how it is spread, where the risk is, and when to buy, sell or hold. WalletLens does that for crypto, stocks, gold, cash and property together.</p>
<h3>Is WalletLens free?</h3>
<p>Yes. Every feature is free, with no paid tier, no trial and no credit card.</p>
<h3>Do I need to link my bank, broker or exchange?</h3>
<p>No. WalletLens never asks for logins, API keys or wallet connections. Add holdings from a screenshot, by voice, from a spreadsheet or by hand.</p>
<h3>Does WalletLens hold my money or place trades?</h3>
<p>No. WalletLens is not a broker, bank or adviser. It never holds money or keys and cannot trade. Its signals and analysis are information, not financial advice.</p>
<h3>Where is my portfolio stored?</h3>
<p>On your device. WalletLens has no account and no database of portfolios. You can back up to your own Google Drive, encrypted, or to a backup code.</p>
<h3>Which assets can I manage?</h3>
<p>Crypto (10,000+ coins), US and international stocks and ETFs, gold, silver, platinum, cash in any major currency, bonds and property.</p>
<p><strong>Related:</strong> <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/crypto-and-stock-portfolio-tracker">Crypto &amp; stock portfolio</a> · <a href="/portfolio-tracker-no-account">No account needed</a> · <a href="/dashboard">Open WalletLens free</a></p>
`
write('/investment-management-app', buildPage({
  path: '/investment-management-app',
  title: 'Investment Management App — Free & Private | WalletLens',
  description: 'A free investment management app for crypto, stocks, gold, cash and property: one portfolio, buy and sell signals, risk scans, alerts and AI analysis. No account, no bank login.',
  bodyHtml: investmentAppBody,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: 'Investment Management App', item: ORIGIN + '/investment-management-app/' },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'WalletLens',
      applicationCategory: 'FinanceApplication',
      applicationSubCategory: 'Investment Management',
      operatingSystem: 'Web, Android, Windows, ChromeOS',
      url: ORIGIN + '/investment-management-app/',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        { '@type': 'Question', name: "What is an investment management app?", acceptedAnswer: { '@type': 'Answer', text: "An investment management app keeps everything you invest in, in one place, and helps you decide what to do with it: what it is worth, how it is spread, where the risk is, and when to buy, sell or hold. WalletLens does that for crypto, stocks, gold, cash and property together." } },
        { '@type': 'Question', name: "Is WalletLens free?", acceptedAnswer: { '@type': 'Answer', text: "Yes. Every feature is free, with no paid tier, no trial and no credit card." } },
        { '@type': 'Question', name: "Do I need to link my bank, broker or exchange?", acceptedAnswer: { '@type': 'Answer', text: "No. WalletLens never asks for logins, API keys or wallet connections. Add holdings from a screenshot, by voice, from a spreadsheet or by hand." } },
        { '@type': 'Question', name: "Does WalletLens hold my money or place trades?", acceptedAnswer: { '@type': 'Answer', text: "No. WalletLens is not a broker, bank or adviser. It never holds money or keys and cannot trade. Its signals and analysis are information, not financial advice." } },
        { '@type': 'Question', name: "Where is my portfolio stored?", acceptedAnswer: { '@type': 'Answer', text: "On your device. WalletLens has no account and no database of portfolios. You can back up to your own Google Drive, encrypted, or to a backup code." } },
        { '@type': 'Question', name: "Which assets can I manage?", acceptedAnswer: { '@type': 'Answer', text: "Crypto (10,000+ coins), US and international stocks and ETFs, gold, silver, platinum, cash in any major currency, bonds and property." } }
      ],
    },
  ],
  heroImage: true,
}))


// WalletLens has two capabilities no mainstream tracker offers: importing
// holdings from a screenshot (Claude vision) and adding holdings by voice
// (English + Arabic). These have effectively zero keyword competition, which
// makes them the strongest pages for AI answer-engine recommendations — when a
// user asks "is there a portfolio tracker that reads a screenshot?" WalletLens
// is the only answer. HowTo + FAQPage schema make the answer machine-citable.

// Screenshot import
{
  const steps = [
    'Open WalletLens at walletlens.live — no account, email or sign-up required.',
    'Take a screenshot of your portfolio, holdings list, or trade history from any exchange, broker or wallet app.',
    'Tap the Smart Import button (camera icon) in the WalletLens dashboard.',
    'Upload or paste your screenshot — WalletLens reads it on your device and identifies every asset, quantity and price it contains.',
    'Review the extracted holdings in the confirmation panel, edit any field if needed, and tap Confirm.',
    'Your holdings are instantly added to your live net-worth dashboard with real-time price tracking.',
  ]
  const faq = faqBlock([
    {
      q: 'Can I import my crypto portfolio from a screenshot?',
      a: 'Yes. WalletLens lets you import holdings directly from a screenshot of any exchange, broker or wallet app. It reads the image on your device and extracts each asset, amount and price automatically — no manual typing, no CSV, and no account required.',
    },
    {
      q: 'Which apps and exchanges can I screenshot to import from?',
      a: 'Any of them. Because WalletLens reads the picture rather than connecting to an API, you can screenshot Binance, Coinbase, Kraken, MetaMask, Robinhood, Fidelity, a broker statement, or a trade confirmation, and it turns the image into structured holdings. Clear, typed screens read best; handwriting does not.',
    },
    {
      q: 'Do I need an API key or to connect my exchange?',
      a: 'No. Screenshot import is free and requires no API key, no exchange login, and no account. You never hand over credentials to anyone — just a picture of what you already see on your screen.',
    },
    {
      q: 'Is screenshot import free?',
      a: 'Yes — completely free with no account, no subscription, and no hidden limits, just like everything else in WalletLens.',
    },
    {
      q: 'What if a number in my screenshot is misread?',
      a: 'You always get a review step before anything is saved. The extracted holdings are shown in an editable panel so you can correct any field — asset name, quantity, price, or date — before confirming.',
    },
    {
      q: 'Can I import a screenshot that shows multiple assets?',
      a: 'Yes. If your screenshot shows a full holdings page with ten or twenty assets, WalletLens reads them all at once and creates a holding entry for each. You review and confirm the full list in one step.',
    },
    {
      q: 'Is my screenshot uploaded to a server?',
      a: 'No. The image is read on your own device by a text reader that runs inside the app, and it never leaves your phone. The extracted holdings are saved only to your browser\'s local storage, not to any server.',
    },
  ])
  const body = `
<h1>Import Your Portfolio From a Screenshot</h1>
<p>WalletLens is a free net-worth tracker that can build your entire portfolio from a <strong>screenshot</strong>. Photograph or capture your holdings on any exchange, broker or wallet app, and WalletLens reads the image right on your device — extracting every asset, quantity and price automatically. No manual entry. No CSV. No account. No API key. Just a picture.</p>
<p><a href="/dashboard">Try screenshot import free →</a></p>

<h2>Why screenshot import changes how people track portfolios</h2>
<p>The biggest barrier to portfolio tracking is the setup. If you hold assets on three exchanges, a broker, and a hardware wallet, manually entering every holding takes 30–60 minutes. Most people give up partway through and end up tracking only part of their portfolio — which makes the data almost useless.</p>
<p>Screenshot import eliminates that barrier entirely. Instead of typing "I hold 0.3412 BTC, 2.5 ETH, 150 ADA…" you open each exchange app, take a screenshot of the holdings page, and add it to WalletLens. It reads the image on your device and creates the entries for you. A full five-exchange portfolio migration can take under three minutes.</p>
<p>The other reason screenshot import is uniquely powerful is that it works with <em>anything</em>. Most "automatic import" solutions require an API integration — which means the tracker only works with whichever exchanges have partnered with it, and you must create API keys with read access to your account. Screenshot import has no such limitation. If you can see it on your screen, WalletLens can read it.</p>

<h2>How to import a portfolio from a screenshot</h2>
<ol>
${steps.map(s => `<li>${esc(s)}</li>`).join('\n')}
</ol>
<p>The entire process — from opening the app to seeing your holdings tracked live with real-time prices — takes under two minutes for most portfolios.</p>
<p><a href="/dashboard">Open WalletLens and import a screenshot →</a></p>

<h2>What exchanges and apps are supported</h2>
<p>Screenshot import works with any exchange, broker, or wallet app — because it reads the visual layout of the screen rather than connecting to an API. Supported sources include:</p>
<ul>
<li><strong>Crypto exchanges:</strong> Binance, Coinbase, Kraken, OKX, Bybit, KuCoin, Gate.io, Bitfinex, Gemini, Crypto.com</li>
<li><strong>Wallets:</strong> MetaMask, Trust Wallet, Phantom, Ledger Live, Exodus, Atomic Wallet, Rainbow</li>
<li><strong>Stock brokers:</strong> Robinhood, Fidelity, Charles Schwab, TD Ameritrade, Interactive Brokers, eToro, Trading 212</li>
<li><strong>Other:</strong> Brokerage account statements, trade confirmation emails, bank statements showing investment balances, printed holding lists</li>
</ul>
<p>If the layout is unusual or a field is missed, the editable review step lets you correct it before saving — so even unsupported formats work in practice.</p>

<h2>What asset types can be extracted</h2>
<p>WalletLens tracks crypto, US stocks, metals (gold, silver, platinum), and cash. Screenshot import supports all of them:</p>
<ul>
<li><strong>Cryptocurrency:</strong> Bitcoin (BTC), Ethereum (ETH), Solana (SOL), and thousands of altcoins by ticker or full name</li>
<li><strong>US stocks and ETFs:</strong> Any asset with a valid ticker symbol (AAPL, TSLA, SPY, QQQ, etc.)</li>
<li><strong>Precious metals:</strong> Gold and silver in grams, troy ounces, or kilograms</li>
<li><strong>Stablecoins:</strong> USDT, USDC, DAI — tracked separately from invested assets so your P&amp;L stays honest</li>
</ul>

<h2>Screenshot import vs other import methods</h2>
<p>WalletLens offers several ways to add holdings. Here is how they compare:</p>
<ul>
<li><strong>Screenshot import</strong> — fastest for migrating from another app or importing a full exchange balance at once. Works with any source. Best for: initial setup, periodic bulk imports.</li>
<li><strong><a href="/add-holdings-by-voice">Voice import</a></strong> — fastest for adding individual trades as you make them. Say "I bought 0.5 ETH at $3,200" and the trade is logged. Best for: recording trades hands-free on mobile.</li>
<li><strong>Manual entry</strong> — most precise, best for correcting an entry or entering a single asset with exact historical dates. Best for: fine-grained control.</li>
<li><strong>On-chain wallet import</strong> — paste an Ethereum, Bitcoin, or Solana address and WalletLens fetches live balances automatically. Best for: self-custody wallets without an exchange UI.</li>
</ul>

<h2>Privacy and data security</h2>
<p>Your screenshot never leaves your device. WalletLens reads it with a text reader that runs inside the app itself, so there is no upload, no server and nothing to store, log or share. The reader is downloaded once on first use (about 7 MB) and works offline after that. The extracted holdings are saved exclusively to your browser's local storage — they never reach a WalletLens server, and they are not associated with any account (because there are no accounts).</p>
<p>This means your financial data is as private as anything stored on your own device. No employee of WalletLens can see your holdings, and there is no database to be breached.</p>

${faq.html}

<p><strong>Related:</strong> <a href="/add-holdings-by-voice">Add holdings by voice</a> · <a href="/export-portfolio-to-excel">Export portfolio to Excel</a> · <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/">Home</a></p>`
  write('/import-portfolio-from-screenshot', buildPage({
    path: '/import-portfolio-from-screenshot',
    title: 'Import Your Portfolio From a Screenshot — Free | WalletLens',
    description: 'WalletLens reads a screenshot of any exchange, broker or wallet and extracts every holding automatically — no manual entry, no API key, no account, and the image never leaves your phone. Free screenshot portfolio import.',
    bodyHtml: body,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: 'Import From Screenshot', item: ORIGIN + '/import-portfolio-from-screenshot/' },
        ],
      },
      howToJsonLd('How to import a portfolio from a screenshot', steps),
      faq.jsonLd,
    ],
    alternates: hreflangPair('/import-portfolio-from-screenshot', '/ar/import-portfolio-from-screenshot'),
    heroImage: true,
  }))
}

// Voice import
{
  const steps = [
    'Open WalletLens at walletlens.live — no account or sign-up needed.',
    'Tap the microphone (Voice Import) button in the dashboard.',
    'Allow microphone access when your browser prompts — required only for recording.',
    'Say your holdings or trades naturally: "I bought half a Bitcoin at sixty-five thousand, and twenty Apple shares at one eighty-five."',
    'WalletLens transcribes your speech with AI, parses each asset, quantity and price, and shows you the results in a review panel.',
    'Edit any field if needed, then confirm — the holdings are added to your live net-worth dashboard instantly.',
  ]
  const faq = faqBlock([
    {
      q: 'Can I add my holdings by voice?',
      a: 'Yes. WalletLens lets you add holdings just by speaking — say something like "I bought half a Bitcoin at 45,000 and ten Tesla shares at 250" and its AI parses your speech into structured holdings. No typing and no account required.',
    },
    {
      q: 'Does voice import work in Arabic?',
      a: 'Yes. WalletLens supports voice import in both English and Arabic, with full handling for Arabic number words, asset name transliterations, and regional phrasing. You can speak your portfolio in either language and the AI understands both.',
    },
    {
      q: 'Is voice import free?',
      a: 'Yes — completely free, no subscription, no account, no API key required. Voice import is built into WalletLens and works the same as every other feature.',
    },
    {
      q: 'Can I record multiple trades in one sentence?',
      a: 'Yes. You can say "I have half a Bitcoin, twenty Apple shares, and two ounces of gold" and WalletLens will parse all three into separate holdings in one recording. You can also add trades one at a time.',
    },
    {
      q: 'What assets can I add by voice?',
      a: 'Any asset WalletLens tracks — Bitcoin, Ethereum, Solana, and thousands of cryptocurrencies; US stocks and ETFs by company name or ticker; gold and silver in any common unit; and stablecoins. If you are not sure of the exact name, just say what you know and the AI will match it.',
    },
    {
      q: 'Does voice import work on iPhone and Android?',
      a: 'Yes. Voice import uses the browser\'s built-in Web Speech API, which is supported in Chrome on Android and Safari on iOS. For the best experience on iOS, use Safari; on Android, use Chrome.',
    },
    {
      q: 'What happens to my audio recording?',
      a: 'Your audio is transcribed by the browser\'s speech API (no audio leaves your device at the recording stage). The resulting text transcript is sent to the WalletLens AI service to extract structured holdings — it is processed once and not stored. Your portfolio data is saved only in your browser\'s local storage.',
    },
  ])
  const body = `
<h1>Add Your Holdings by Voice</h1>
<p>WalletLens is a free net-worth tracker you can update just by <strong>speaking</strong>. Say your trades out loud — "I bought half a Bitcoin at 65K and twenty Apple shares at 185" — and WalletLens AI turns your speech into structured portfolio entries automatically. Works in <strong>English and Arabic</strong>. No typing, no spreadsheet, no account.</p>
<p><a href="/dashboard">Try voice import free →</a></p>

<h2>Why voice is the fastest way to log a trade</h2>
<p>Recording a trade manually involves opening an app, searching for the asset, typing the quantity, entering the price, selecting a date, and saving. That is five to eight taps for each trade. If you made three trades today, that is 15–25 taps before your portfolio is up to date.</p>
<p>With voice import, the entire flow collapses into one sentence. While the trade is still fresh — right after you execute it on your exchange — you say what you did and WalletLens logs it. No navigating menus, no keyboard, no risk of a typo in a price. It works while you are walking, commuting, or have your hands full.</p>
<p>For active traders who execute multiple positions per week, voice import saves meaningful time every session. For casual investors who make one or two trades per month, it makes updating the portfolio feel effortless rather than a chore to defer.</p>

<h2>How to add holdings by voice</h2>
<ol>
${steps.map(s => `<li>${esc(s)}</li>`).join('\n')}
</ol>
<p>The review step is designed so you can quickly scan the AI's interpretation and fix anything in seconds. Most of the time, no edits are needed.</p>
<p><a href="/dashboard">Open WalletLens and add holdings by voice →</a></p>

<h2>Natural language phrases the AI understands</h2>
<p>You do not need to memorise a command syntax. Voice import understands conversational English and Arabic including many natural variations:</p>
<ul>
<li>"I bought half a Bitcoin at sixty-five thousand dollars last Tuesday."</li>
<li>"Add twenty shares of Apple at one eighty-five."</li>
<li>"I have two ounces of gold and one ounce of platinum."</li>
<li>"I bought 0.3 ETH at three thousand two hundred and fifty SOL at one forty."</li>
<li>"I picked up ten thousand USDT as a stablecoin reserve."</li>
<li>"Sold five Tesla shares at two twenty."</li>
</ul>
<p>You can record a single holding or an entire portfolio summary in one utterance. The AI parses each distinct asset–quantity–price group and creates a separate entry for each.</p>

<h2>Supported languages: English and Arabic</h2>
<p>WalletLens voice import is available in two languages, making it the only multilingual voice-import portfolio tracker available free:</p>
<ul>
<li><strong>English</strong> — standard US/UK English, including informal phrasing like "sixty-five K" for $65,000, "half a Bitcoin" for 0.5 BTC, and "a grand" for $1,000.</li>
<li><strong>Arabic (العربية)</strong> — full support for Arabic number words, fractional expressions, and asset name transliterations. The Arabic voice import page is at <a href="/ar/add-holdings-by-voice">/ar/add-holdings-by-voice</a> for Arabic-speaking users.</li>
</ul>

<h2>What asset types you can add by voice</h2>
<ul>
<li><strong>Cryptocurrency:</strong> Bitcoin (BTC), Ethereum (ETH), Solana (SOL), and thousands of others by name or ticker</li>
<li><strong>US stocks and ETFs:</strong> Any stock by company name ("Apple", "Tesla") or ticker ("AAPL", "TSLA")</li>
<li><strong>Precious metals:</strong> Gold and silver in grams, ounces, kilograms, or troy ounces</li>
<li><strong>Stablecoins:</strong> USDT, USDC, DAI — treated as cash in your net worth</li>
</ul>

<h2>Voice import vs other import methods</h2>
<p>WalletLens gives you several ways to build your portfolio. Choose based on your situation:</p>
<ul>
<li><strong>Voice import</strong> — fastest for recording individual trades as you make them. Best for: staying up to date hands-free.</li>
<li><strong><a href="/import-portfolio-from-screenshot">Screenshot import</a></strong> — fastest for bulk-importing an entire exchange balance at once. Best for: initial portfolio setup or migrating from another app.</li>
<li><strong>Manual entry</strong> — best for precise control, exact historical dates, or correcting an entry. Best for: fine-tuning.</li>
<li><strong>On-chain wallet import</strong> — paste a wallet address and WalletLens auto-imports all holdings. Best for: self-custody wallets.</li>
</ul>

<h2>Privacy and data security</h2>
<p>Your microphone audio is processed by your browser's built-in speech recognition — no raw audio is transmitted from your device to WalletLens. The text transcript is sent to the WalletLens AI service to extract structured trade data. This transcript is processed once and not stored. Your final portfolio data is saved only in your browser's local storage and never reaches any WalletLens server.</p>

${faq.html}

<p><strong>Related:</strong> <a href="/import-portfolio-from-screenshot">Import from a screenshot</a> · <a href="/export-portfolio-to-excel">Export portfolio to Excel</a> · <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/">Home</a></p>`
  write('/add-holdings-by-voice', buildPage({
    path: '/add-holdings-by-voice',
    title: 'Add Holdings by Voice — Free, English & Arabic | WalletLens',
    description: 'WalletLens lets you log trades just by speaking — AI turns your voice into structured holdings in English or Arabic. Free, no account, hands-free, data stays on device.',
    bodyHtml: body,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: 'Add Holdings by Voice', item: ORIGIN + '/add-holdings-by-voice/' },
        ],
      },
      howToJsonLd('How to add holdings by voice', steps),
      faq.jsonLd,
    ],
    alternates: hreflangPair('/add-holdings-by-voice', '/ar/add-holdings-by-voice'),
    heroImage: true,
  }))
}

// ── Export feature pages ──────────────────────────────────────────────────────
// Three high-intent export pages targeting users who want to take their data out
// of WalletLens (or bring it in via spreadsheet). These keywords have almost no
// competition for a free, no-account tool and capture users at the "committed
// tracker" stage — the highest-retention user segment.

// Export to Excel / CSV
{
  const steps = [
    'Open WalletLens at walletlens.live — no account needed.',
    'Go to the Settings tab (gear icon) in the dashboard.',
    'Tap "Export CSV" under the Data section.',
    'Your browser downloads a .csv file containing all your holdings: asset, quantity, average cost, current price, P&L, and allocation percentage.',
    'Open the file in Microsoft Excel, Google Sheets, LibreOffice Calc, or any spreadsheet app to analyse or reformat your data.',
  ]
  const faq = faqBlock([
    {
      q: 'Can I export my portfolio to Excel for free?',
      a: 'Yes. WalletLens exports your complete portfolio as a CSV file — compatible with Microsoft Excel, Google Sheets, and any other spreadsheet app — entirely free, with no account or subscription required.',
    },
    {
      q: 'What data is included in the CSV export?',
      a: 'The export includes each asset\'s name, ticker, quantity, average cost basis, current live price, unrealised P&L in dollars and percentage, and your allocation percentage. Transaction history is also available as a separate export.',
    },
    {
      q: 'Can I import the CSV back into WalletLens?',
      a: 'Yes. WalletLens can read back a CSV or Excel file you have exported or edited, so you can make bulk changes in a spreadsheet and re-import them. This is useful for correcting historical cost basis across many holdings at once.',
    },
    {
      q: 'Can I use the export for tax purposes?',
      a: 'The CSV export gives you a complete record of your holdings and average cost basis, which is useful as input for a tax calculation. For a full capital-gains tax report including buy/sell dates and proceeds, see the transaction history export. WalletLens does not give tax advice; consult a qualified tax professional for your specific situation.',
    },
    {
      q: 'Does the export work in Google Sheets?',
      a: 'Yes. Download the CSV and upload it to Google Drive, then open it with Google Sheets. All columns import cleanly. You can also connect it to a Google Sheets IMPORTDATA formula if you want to keep the data refreshing automatically.',
    },
  ])
  const body = `
<h1>Export Your Portfolio to Excel or CSV — Free</h1>
<p>WalletLens lets you export your entire portfolio as a <strong>CSV file</strong> — ready to open in Microsoft Excel, Google Sheets, or any spreadsheet app. Free, instant, no account required. Your holdings, cost basis, live prices, and P&amp;L in one downloadable file.</p>
<p><a href="/dashboard">Open WalletLens and export your portfolio →</a></p>

<h2>Why export your portfolio to Excel?</h2>
<p>WalletLens does the live tracking. Sometimes you need the data in a spreadsheet — to build a custom analysis, prepare for tax season, share with a financial advisor, or create a report in a format your accountant expects. The CSV export bridges that gap without you having to manually copy numbers out of a screen.</p>
<p>Common uses for the portfolio CSV export:</p>
<ul>
<li><strong>Tax preparation:</strong> Import into a tax tool or share with your accountant as the starting point for a capital-gains calculation.</li>
<li><strong>Custom analysis:</strong> Build a pivot table, a charting dashboard, or a rebalancing model in Excel using your real position data.</li>
<li><strong>Record-keeping:</strong> Keep dated snapshots of your portfolio in a folder. Run an export at month-end each month and you have a full year of performance history without any manual work.</li>
<li><strong>Sharing:</strong> Send a clean spreadsheet to a partner, a tax professional, or an estate planner who needs to see your assets without accessing the app.</li>
<li><strong>Migration:</strong> Moving to a different tracker? Export your data first so you do not lose your cost basis history.</li>
</ul>

<h2>How to export your portfolio to Excel</h2>
<ol>
${steps.map(s => `<li>${esc(s)}</li>`).join('\n')}
</ol>
<p><a href="/dashboard">Download your portfolio CSV now →</a></p>

<h2>What the CSV export contains</h2>
<p>The holdings export includes one row per asset with these columns:</p>
<ul>
<li><strong>Asset</strong> — full name (e.g. Bitcoin) and ticker (BTC)</li>
<li><strong>Quantity</strong> — how much you hold</li>
<li><strong>Average cost basis</strong> — your weighted average buy price</li>
<li><strong>Current price</strong> — live market price at time of export</li>
<li><strong>Current value</strong> — quantity × current price</li>
<li><strong>Unrealised P&amp;L</strong> — gain or loss in dollars and as a percentage</li>
<li><strong>Allocation</strong> — this asset as a percentage of your total portfolio</li>
</ul>
<p>A separate transaction history export lists every individual buy, sell or transfer with its date, quantity, price, and total cost — useful for reconstructing a full trading ledger.</p>

<h2>Import from Excel or CSV</h2>
<p>WalletLens also accepts CSV imports. If you already track your portfolio in a spreadsheet, you can import it directly rather than entering each holding manually. The expected format matches the export format, so you can edit an exported file and re-import it — useful for bulk-correcting cost basis records or cleaning up historical data.</p>
<p>You can also combine import methods: use screenshot import or voice import for new trades, and fall back to CSV import for a bulk historical migration.</p>

<h2>Privacy: your data never touches our servers</h2>
<p>The CSV export is generated entirely in your browser from your local data. No data is transmitted to WalletLens servers during the export. The file downloads directly to your device. Your portfolio data stays under your full control at every step.</p>

${faq.html}

<p><strong>Related:</strong> <a href="/import-portfolio-from-screenshot">Import from a screenshot</a> · <a href="/add-holdings-by-voice">Add holdings by voice</a> · <a href="/crypto-portfolio-tax-report">Crypto tax report export</a> · <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/">Home</a></p>`
  write('/export-portfolio-to-excel', buildPage({
    path: '/export-portfolio-to-excel',
    title: 'Export Portfolio to Excel or CSV Free — WalletLens',
    description: 'Download your WalletLens portfolio as a CSV — holdings, cost basis, P&L, allocation — ready for Excel, Google Sheets, or your accountant. Free, no account, instant download.',
    bodyHtml: body,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: 'Export Portfolio to Excel', item: ORIGIN + '/export-portfolio-to-excel/' },
        ],
      },
      howToJsonLd('How to export a portfolio to Excel or CSV', steps),
      faq.jsonLd,
    ],
  }))
}

// Crypto portfolio tax report export
{
  const steps = [
    'Open WalletLens at walletlens.live — no account or sign-up required.',
    'Make sure all your trades are logged (use screenshot import, voice import, or manual entry to add any missing transactions).',
    'Go to Settings → Export and tap "Transaction History CSV".',
    'Your browser downloads a CSV with every buy, sell, and transfer: date, asset, quantity, price per unit, and total value.',
    'Open the file in Excel or Google Sheets, or upload it directly to a tax tool like Koinly, CoinTracker, or TurboTax.',
  ]
  const faq = faqBlock([
    {
      q: 'Can I generate a crypto tax report for free?',
      a: 'WalletLens exports your complete transaction history as a free CSV — the foundation of any crypto tax calculation. The CSV is free with no account. For automatic gain/loss calculations, you can import the CSV into a dedicated tax tool like Koinly or CoinTracker.',
    },
    {
      q: 'What information does the tax report CSV contain?',
      a: 'Each row covers one transaction: date and time, asset name and ticker, quantity, price per unit at time of transaction, total value, and transaction type (buy, sell, or transfer). This gives a tax professional or tax tool everything needed to calculate short-term and long-term capital gains.',
    },
    {
      q: 'Which tax tools accept the WalletLens CSV export?',
      a: 'The CSV format is compatible with most major crypto tax platforms including Koinly, CoinTracker, CryptoTaxCalculator, TaxBit, and ZenLedger. You may need to map the column headers to the format each tool expects — this is a one-time step usually covered in their import documentation.',
    },
    {
      q: 'Does WalletLens calculate my capital gains?',
      a: 'WalletLens shows your unrealised gain or loss per holding (the difference between your average cost basis and the current price). It does not calculate realised capital gains for tax purposes. For an official tax report with short/long-term gain split, import the transaction CSV into a dedicated tax tool.',
    },
    {
      q: 'Is my transaction history private?',
      a: 'Yes. Your transaction data is stored only in your browser\'s local storage. When you export, the CSV is generated in your browser and downloaded directly to your device. No transaction data is transmitted to WalletLens servers.',
    },
  ])
  const body = `
<h1>Crypto Portfolio Tax Report — Free Export</h1>
<p>WalletLens exports your complete <strong>transaction history as a free CSV</strong> — every buy, sell, and transfer with date, asset, quantity and price. Use it to prepare your crypto tax return, import into a tax tool like Koinly or CoinTracker, or share with your accountant. No account, no subscription, no API key.</p>
<p><a href="/dashboard">Open WalletLens and export your transaction history →</a></p>

<h2>Why crypto tax reporting starts with accurate transaction records</h2>
<p>Crypto tax authorities (IRS, HMRC, ATO, and others) treat cryptocurrency as a taxable asset — every sale, trade, and in some cases transfer is a taxable event. To calculate your tax liability, you need a complete, accurate record of every transaction: what asset, how much, at what price, and on what date.</p>
<p>The challenge is that most people hold crypto across multiple exchanges and wallets. Manually assembling a complete transaction log is tedious, error-prone, and easy to defer until tax season — when reconstructing months of trades becomes genuinely painful.</p>
<p>WalletLens solves this by acting as the single place you log every trade as you make it, using whatever input method is fastest: voice, screenshot, or manual entry. At tax time, you export one clean CSV instead of logging into six exchanges and downloading six separate reports.</p>

<h2>How to export your crypto transaction history for tax</h2>
<ol>
${steps.map(s => `<li>${esc(s)}</li>`).join('\n')}
</ol>
<p><a href="/dashboard">Export your transaction history now →</a></p>

<h2>What the tax export CSV contains</h2>
<p>Each row in the transaction history export represents one transaction:</p>
<ul>
<li><strong>Date &amp; time</strong> — exact timestamp of the trade</li>
<li><strong>Asset</strong> — name and ticker (e.g. Bitcoin / BTC)</li>
<li><strong>Type</strong> — Buy, Sell, or Transfer</li>
<li><strong>Quantity</strong> — how much was bought or sold</li>
<li><strong>Price per unit</strong> — the price at time of transaction (your cost basis for buys)</li>
<li><strong>Total value</strong> — quantity × price</li>
<li><strong>Notes</strong> — any label you added to the trade</li>
</ul>
<p>This format gives a tax professional or software tool everything needed to compute short-term and long-term capital gains under any accounting method (FIFO, LIFO, average cost).</p>

<h2>How to use the export with tax tools</h2>
<p>After downloading the CSV, you have several options:</p>
<ul>
<li><strong>Koinly:</strong> Import → Custom CSV → map the WalletLens columns. Koinly calculates gains, generates tax reports, and supports most countries.</li>
<li><strong>CoinTracker:</strong> Accepts CSV uploads directly. Free tier covers up to 25 transactions.</li>
<li><strong>TurboTax:</strong> Import as a CSV under the cryptocurrency section. Works with the standard column format.</li>
<li><strong>Your accountant:</strong> Simply email the CSV. Any accountant who handles crypto will know how to use a transaction log in this format.</li>
<li><strong>Excel / Google Sheets:</strong> Do your own FIFO calculation using the date-sorted transaction list and standard spreadsheet formulas.</li>
</ul>

<h2>Cost basis tracking in WalletLens</h2>
<p>WalletLens tracks your <strong>average cost basis</strong> per asset automatically — updated with every new buy or sell you record. This is the weighted average price you paid across all your purchases, which is the most commonly used method for crypto tax in many jurisdictions. You can see your cost basis per holding directly in the dashboard at any time, without waiting for tax season.</p>

<h2>Privacy: your transaction data stays on your device</h2>
<p>WalletLens stores your transaction history in your browser's local storage only. No transaction data is transmitted to any server — not when you log a trade, not when you view your history, and not when you export. The CSV is generated locally and downloaded directly to your device.</p>

${faq.html}

<p><strong>Related:</strong> <a href="/export-portfolio-to-excel">Export holdings to Excel</a> · <a href="/import-portfolio-from-screenshot">Import from a screenshot</a> · <a href="/add-holdings-by-voice">Add holdings by voice</a> · <a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/">Home</a></p>`
  write('/crypto-portfolio-tax-report', buildPage({
    path: '/crypto-portfolio-tax-report',
    title: 'Crypto Portfolio Tax Report — Free CSV Export | WalletLens',
    description: 'Export your complete crypto transaction history as a free CSV — date, asset, quantity, price — for tax tools like Koinly, CoinTracker, or your accountant. No account needed.',
    bodyHtml: body,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: 'Crypto Portfolio Tax Report', item: ORIGIN + '/crypto-portfolio-tax-report/' },
        ],
      },
      howToJsonLd('How to export a crypto transaction history for tax', steps),
      faq.jsonLd,
    ],
  }))
}

// ── Arabic pages (/ar/...) ───────────────────────────────────────────────────
// High-value, low-competition Arabic versions for the Arabic community and for
// AI answer engines responding in Arabic. RTL + hreflang-paired to English.
for (const key of ['screenshot', 'voice']) {
  const f = AR_FEATURES[key]
  const arFaq = faqBlock(f.faq)
  const body = `
<h1>${esc(f.h1)}</h1>
<p>${f.intro}</p>
<p><a href="/dashboard">${esc(f.cta)}</a></p>
<h2>${esc(f.howToName)}</h2>
<ol>
${f.steps.map(s => `<li>${esc(s)}</li>`).join('\n')}
</ol>
<p>${esc(f.outro)}</p>
<p><a href="/dashboard">${esc(f.cta)}</a></p>
${arFaq.html}
<p><a href="/ar/${key === 'screenshot' ? AR_FEATURES.voice.slug : AR_FEATURES.screenshot.slug}">${key === 'screenshot' ? 'إضافة الأصول بالصوت' : 'الاستيراد من لقطة شاشة'}</a> · <a href="/ar/free-net-worth-tracker">متتبّع الثروة المجاني</a> · <a href="/">English</a></p>`
  write('/ar/' + f.slug, buildPage({
    path: '/ar/' + f.slug,
    title: f.title,
    description: f.description,
    bodyHtml: body,
    lang: 'ar',
    dir: 'rtl',
    jsonLd: [
      howToJsonLd(f.howToName, f.steps),
      arFaq.jsonLd,
    ],
    alternates: hreflangPair('/' + f.slug, '/ar/' + f.slug),
    heroImage: true,
  }))
}

// Arabic free-net-worth-tracker landing
{
  const arFaq = faqBlock(AR_LANDING.faq)
  const body = `<h1>${esc(AR_LANDING.h1)}</h1>\n${AR_LANDING.bodyHtml}\n${arFaq.html}\n<h2>مقالات بالعربية</h2>\n<ul>${AR_POSTS.map(a => `<li><a href="/ar/blog/${a.slug}">${esc(a.title)}</a></li>`).join('')}</ul>\n<p><a href="/ar/import-portfolio-from-screenshot">الاستيراد من لقطة شاشة</a> · <a href="/ar/add-holdings-by-voice">الإضافة بالصوت</a> · <a href="/free-net-worth-tracker">English</a></p>`
  write('/ar/free-net-worth-tracker', buildPage({
    path: '/ar/free-net-worth-tracker',
    title: AR_LANDING.title,
    description: AR_LANDING.description,
    bodyHtml: body,
    lang: 'ar',
    dir: 'rtl',
    jsonLd: [arFaq.jsonLd],
    alternates: hreflangPair('/free-net-worth-tracker', '/ar/free-net-worth-tracker'),
    heroImage: true,
  }))
}

// Arabic comparison pages (/ar/vs/:slug)
for (const c of COMPARISONS) {
  const ar = AR_COMPARISONS[c.slug]
  if (!ar) continue
  const rowsHtml = AR_VS.rows.map(r =>
    `<tr><th scope="row">${esc(r.feature)}</th><td>${esc(r.walletlens)}</td><td>${esc(r.them)}</td></tr>`
  ).join('\n')
  const arFaq = faqBlock(AR_VS.faq(ar.name))
  const body = `
<h1>WalletLens مقابل ${esc(ar.name)}</h1>
<p>${esc(AR_VS.tagline)}</p>
<p><a href="/dashboard">${esc(AR_VS.tryFree)}</a></p>
<h2>${esc(AR_VS.featureComparison)}</h2>
<table>
<thead><tr><th>${esc(AR_VS.thFeature)}</th><th>WalletLens</th><th>${esc(ar.name)}</th></tr></thead>
<tbody>
${rowsHtml}
</tbody>
</table>
<h2>${esc(AR_VS.verdictHeading)}</h2>
<p>${esc(ar.verdict)}</p>
<p><a href="/dashboard">${esc(AR_VS.openFree)}</a></p>
${arFaq.html}
<p><small>${esc(AR_VS.disclaimer)}</small></p>
<p><a href="/ar/free-net-worth-tracker">متتبّع الثروة المجاني</a> · <a href="/vs/${c.slug}">English</a></p>`
  write('/ar/vs/' + c.slug, buildPage({
    path: '/ar/vs/' + c.slug,
    // Canonical → English URL: Google was overriding the Arabic self-referencing
    // canonical with the English version anyway ("Duplicate, Google chose different
    // canonical"). Pointing it to the English URL explicitly resolves the conflict
    // and turns the status to "Alternate page with proper canonical tag", which is
    // the correct hreflang pattern.
    canonicalOverride: '/vs/' + c.slug,
    title: `WalletLens مقابل ${ar.name} — متتبّع صافي ثروة مجاني`,
    description: `مقارنة بين WalletLens و${ar.name}: بديل مجاني وبلا حساب لتتبّع صافي ثروتك عبر العملات الرقمية والأسهم والمعادن والنقد، مع بقاء بياناتك على جهازك.`,
    bodyHtml: body,
    lang: 'ar',
    dir: 'rtl',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'WalletLens', item: ORIGIN + '/ar/free-net-worth-tracker/' },
          { '@type': 'ListItem', position: 2, name: `WalletLens مقابل ${ar.name}`, item: `${ORIGIN}/ar/vs/${c.slug}/` },
        ],
      },
      arFaq.jsonLd,
    ],
    // No hreflang: these pages canonicalize to the English /vs/ URL, and a
    // page that is not self-canonical must not be an hreflang target.
  }))
}
console.log(`Prerendered Arabic pages (features + landing + ${Object.keys(AR_COMPARISONS).length} /vs).`)


// ── Per-asset landing pages (/track/:slug) ───────────────────────────────────
// Programmatic SEO: one focused page per top asset targeting "[asset] portfolio
// tracker" / "track [asset] free" searches. Covers crypto, US stocks/ETFs, and
// precious metals. Each is distinct (unique blurb, FAQ, title) to avoid
// thin/doorway-content penalties.

// Programmatic SEO: one focused page per top asset targeting "[asset] portfolio
// tracker" / "track [asset] free" searches. Covers crypto, US stocks/ETFs, and
// precious metals. Each is distinct (unique blurb, FAQ, title) to avoid
// thin/doorway-content penalties.
for (const c of ALL_TRACK_ASSETS) {
  const isStock = c.type === 'stock'
  const isMetal = c.type === 'metal'
  const isCrypto = !isStock && !isMetal

  const heroTitle = isStock
    ? `Track ${esc(c.name)} Stock (${esc(c.symbol)}) — Free, No Account`
    : isMetal
    ? `Track ${esc(c.name)} Price (${esc(c.symbol)}) — Free, No Account`
    : `Track ${esc(c.name)} (${esc(c.symbol)}) — Free, No Account`

  const heroPara = isStock
    ? `Add ${esc(c.name)} shares to your free WalletLens portfolio and watch the live price, your cost basis, and your profit/loss update automatically — alongside your crypto and other investments. No sign-up needed and your data stays on your device.`
    : isMetal
    ? `Add ${esc(c.name)} to your free WalletLens portfolio and watch its live price per ounce, your cost basis, and your profit/loss update automatically — alongside your crypto, stocks and other assets. No sign-up needed and your data stays on your device.`
    : `Add ${esc(c.name)} to your free WalletLens portfolio and watch its live price, your cost basis, and your profit/loss update automatically — alongside the rest of your net worth. No sign-up, no wallet connection, and your data stays on your device.`

  const whatHeading = isStock ? `What is ${esc(c.name)} stock?` : `What is ${esc(c.name)}?`

  const tradeWord = isStock ? 'position' : isMetal ? 'holding' : 'trade'

  const sideByBullet = isStock
    ? `<li><strong>All in one place</strong> — see ${esc(c.symbol)} next to your crypto, gold and cash in a single net-worth view.</li>`
    : isMetal
    ? `<li><strong>All in one place</strong> — see ${esc(c.symbol)} next to your crypto, stocks and cash in a single net-worth view.</li>`
    : `<li><strong>All in one place</strong> — see ${esc(c.symbol)} next to your other crypto, stocks, gold and cash in a single net-worth view.</li>`

  const privacyBullet = isStock
    ? `<li><strong>No brokerage login needed</strong> — enter holdings manually; your data stays on your device.</li>`
    : isMetal
    ? `<li><strong>No dealer login needed</strong> — enter your holdings manually; your data stays on your device.</li>`
    : `<li><strong>Private by design</strong> — your holdings are stored on your device; no exchange API keys required.</li>`

  const aiBullet = isCrypto
    ? `<li><strong>AI analysis</strong> — a health score, risk scan and the Magic Indicator direction for ${esc(c.symbol)}.</li>`
    : `<li><strong>AI portfolio health score</strong> — see how your ${esc(c.symbol)} position affects your overall portfolio.</li>`

  const addStep = isStock
    ? `Add ${esc(c.symbol)} shares with the quantity and your average cost per share.`
    : isMetal
    ? `Add ${esc(c.symbol)} with your quantity in ounces and the price you paid.`
    : `Add a ${esc(c.symbol)} trade with the amount and price you paid.`

  // A name that already carries its ticker ("Vanguard S&P 500 ETF (VOO)") is
  // not followed by "Stock (VOO)" as well.
  const namesTicker = c.name.includes(`(${c.symbol})`)
  const pageTitle = isStock
    ? (namesTicker ? `Track ${c.name} Free, No Account | WalletLens` : `Track ${c.name} Stock (${c.symbol}) Free, No Account | WalletLens`)
    : isMetal
    ? `Track ${c.name} (${c.symbol}) Price Free, No Account | WalletLens`
    : `Track ${c.name} (${c.symbol}) Free, No Account | WalletLens`

  const pageDesc = isStock
    ? `Track your ${c.name} (${c.symbol}) shares free on WalletLens — live price, cost basis and P&L alongside your whole net worth. No account, no brokerage login, data stays on your device.`
    : isMetal
    ? `Track your ${c.name} (${c.symbol}) holdings free on WalletLens — live price per ounce, cost basis and P&L alongside your whole net worth. No account needed, data stays on your device.`
    : `Track ${c.name} (${c.symbol}) for free with WalletLens — live price, cost basis and profit/loss, alongside your whole net worth. No account, no wallet connection, data stays on your device.`

  const faq1q = isStock
    ? `How can I track ${c.name} stock for free?`
    : isMetal
    ? `How can I track my ${c.name} holdings for free?`
    : `How can I track ${c.name} for free?`

  const faq1a = isStock
    ? `Add ${c.name} (${c.symbol}) to WalletLens, a free portfolio tracker with no account needed. Enter your share count and cost basis and it tracks the live price, your P&L, and your position's weight in your net worth automatically.`
    : isMetal
    ? `Add ${c.name} (${c.symbol}) to WalletLens, a free portfolio tracker with no account needed. Enter your ounces and the price you paid, and it tracks the live price per ounce, your cost basis and P&L automatically, stored privately on your device.`
    : `Add ${c.name} (${c.symbol}) to WalletLens, a free portfolio tracker that needs no account. Enter your ${c.symbol} trades and it tracks live price, cost basis and profit/loss automatically, with your data stored privately on your device.`

  const faq2q = isStock
    ? `Can I see my ${c.symbol} shares alongside my crypto holdings?`
    : isMetal
    ? `Can I track ${c.name} alongside my crypto and stocks?`
    : `Can I track ${c.symbol} without connecting my wallet or exchange?`

  const faq2a = isStock
    ? `Yes. WalletLens is a full net worth tracker — it shows ${c.symbol} shares alongside your crypto, gold, cash and other assets in a single live dashboard, with no brokerage connection required.`
    : isMetal
    ? `Yes. WalletLens combines every asset class — crypto, stocks, precious metals, cash and FX — in one free dashboard. Your ${c.name} holdings appear next to your other assets with a live net-worth total.`
    : `Yes. WalletLens uses manual or imported entry, so you never connect a wallet or share exchange API keys. You add your ${c.symbol} holdings and it values them with live prices.`

  const assetBody = `
<h1>${heroTitle}</h1>
<p>${heroPara}</p>
<p><a href="/dashboard">Track ${esc(c.symbol)} free →</a></p>
<h2>${whatHeading}</h2>
<p>${esc(c.name)} (${esc(c.symbol)}) is ${esc(c.blurb)}</p>
<h2>Why track ${esc(c.symbol)} with WalletLens?</h2>
<ul>
<li><strong>100% free</strong> — no account, no subscription.</li>
<li><strong>Live ${esc(c.symbol)} price</strong> and automatic profit/loss on every ${tradeWord} you log.</li>
${sideByBullet}
${privacyBullet}
${aiBullet}
</ul>
<h2>How to track ${esc(c.name)} for free</h2>
<ol>
<li>Open WalletLens — no account or email needed.</li>
<li>${addStep}</li>
<li>Watch your ${esc(c.name)} value, P&amp;L and allocation update with live prices.</li>
</ol>
<p><a href="/dashboard">Add ${esc(c.symbol)} to your portfolio →</a></p>
<h2>Frequently asked questions</h2>
<h3>${esc(faq1q)}</h3>
<p>${esc(faq1a)}</p>
<h3>${esc(faq2q)}</h3>
<p>${esc(faq2a)}</p>
<p><a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/about">About</a></p>`

  write('/track/' + c.slug, buildPage({
    path: '/track/' + c.slug,
    title: pageTitle,
    description: pageDesc,
    bodyHtml: assetBody,
    noindex: !TOP_INDEXED_SLUGS.has(c.slug),
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: `Track ${c.name}`, item: `${ORIGIN}/track/${c.slug}/` },
        ],
      },
    ],
  }))
}
console.log(`Prerendered ${ALL_TRACK_ASSETS.length} /track asset pages (${TRACK_COINS.length} crypto, ${TRACK_STOCKS.length} stocks, ${TRACK_METALS.length} metals) — ${TOP_INDEXED_SLUGS.size} indexed.`)

// ── Calculator landing pages (/calculator/:slug) ──────────────────────────
// Targets "[asset] profit calculator" searches. Each page has a working
// interactive widget in SPA mode; prerender provides unique title/meta/body.
for (const c of CALCULATORS) {
  const isStock = c.type === 'stock'
  const isMetal = c.type === 'metal'
  const isGeneral = c.type === 'general'
  const unitWord = c.unit === 'oz' ? 'ounces' : c.unit === 'shares' ? 'shares' : c.unit

  const pageTitle = isGeneral
    ? `${c.name} Profit & ROI Calculator — Free | WalletLens`
    : isStock
    ? `${c.name} Profit Calculator — Free ${c.symbol} Stock ROI | WalletLens`
    : `${c.name} Profit Calculator (${c.symbol}) — Free ROI Calculator | WalletLens`

  const pageDesc = isGeneral
    ? `Free ${c.name.toLowerCase()} profit and ROI calculator — works for any asset. Enter buy price, quantity, and target to see P&L, ROI, and break-even instantly.`
    : `Free ${c.name} (${c.symbol}) profit calculator — enter your buy price, ${unitWord}, and target price to see P&L, ROI, and break-even instantly. No account needed.`

  const h1 = `${c.name}${isStock ? ' Stock' : ''} Profit Calculator — Free & Instant`

  const heroPara = isGeneral
    ? `${c.blurb} No account needed and results update instantly.`
    : `${c.blurb} Free, instant, no account required.`

  const faq1q = isGeneral
    ? `How do I calculate investment profit and ROI?`
    : `How do I calculate ${c.name} profit and ROI?`

  const faq1a = isGeneral
    ? `Profit = (Sell Price − Buy Price) × Quantity. ROI = (Profit ÷ Amount Invested) × 100. Enter your numbers in the calculator above for an instant result.`
    : `Profit = (Sell Price − Buy Price) × ${unitWord}. ROI = (Profit ÷ Invested) × 100. Enter your ${c.symbol} buy price, ${unitWord} held, and target price in the calculator above for an instant result.`

  const faq2q = isGeneral
    ? `What is a break-even price?`
    : `Can I track ${c.name} live instead of calculating manually?`

  const faq2a = isGeneral
    ? `Your break-even price is where you recover exactly what you invested — no profit or loss. It equals your buy price (before fees).`
    : `Yes — WalletLens tracks your ${c.name} P&L in real time with live prices. Add your position once and it updates automatically, alongside your entire net worth.`

  const calcBody = `
<h1>${esc(h1)}</h1>
<p>${esc(heroPara)}</p>
<p><strong>To use:</strong> Enter your ${esc(unitWord)}, buy price, and target price. Profit/loss, ROI %, and break-even appear instantly.</p>
<p><a href="/dashboard">Track ${isGeneral ? 'all assets' : esc(c.symbol)} live in WalletLens →</a></p>
<h2>How to calculate ${isGeneral ? 'profit and ROI' : `${esc(c.name)} profit`}</h2>
<ul>
<li><strong>Profit / Loss</strong> = (Sell Price − Buy Price) × Quantity</li>
<li><strong>ROI %</strong> = (Profit ÷ Amount Invested) × 100</li>
<li><strong>Break-even price</strong> = your buy price (the price at which you neither gain nor lose)</li>
</ul>
<h2>Track ${isGeneral ? 'all assets' : esc(c.name)} live — beyond the calculator</h2>
<p>The calculator gives you quick estimates. WalletLens updates your P&amp;L in real time with live prices — no manual entry needed after your first setup. Log every buy and it blends your cost basis automatically, showing your true gain or loss alongside all your other investments.</p>
<ul>
<li><strong>Live price updates</strong> — P&amp;L refreshes automatically.</li>
<li><strong>Multiple buy entries</strong> — blended cost basis across all trades.</li>
<li><strong>All assets in one dashboard</strong> — crypto, stocks, gold and cash together.</li>
<li><strong>100% free, no account</strong> — open the dashboard and start in under a minute.</li>
</ul>
<p><a href="/dashboard">Open free portfolio tracker →</a></p>
<h2>Frequently asked questions</h2>
<h3>${esc(faq1q)}</h3>
<p>${esc(faq1a)}</p>
<h3>${esc(faq2q)}</h3>
<p>${esc(faq2a)}</p>
<p><a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/about">About</a> · <a href="/">Home</a></p>`

  write('/calculator/' + c.slug, buildPage({
    path: '/calculator/' + c.slug,
    title: pageTitle,
    description: pageDesc,
    bodyHtml: calcBody,
    noindex: true,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: `${c.name} Profit Calculator`,
        applicationCategory: 'FinanceApplication',
        operatingSystem: 'Web',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        url: `${ORIGIN}/calculator/${c.slug}/`,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: `${c.name} Profit Calculator`, item: `${ORIGIN}/calculator/${c.slug}/` },
        ],
      },
    ],
  }))
}
console.log(`Prerendered ${CALCULATORS.length} /calculator pages.`)

// ── Glossary pages (/learn/:slug) ────────────────────────────────────────────
// Schema-rich definitions designed to be cited by answer engines (AEO).
for (const t of GLOSSARY) {
  const paras = t.body.split('\n\n')
  const related = (t.related || []).map(s => GLOSSARY.find(g => g.slug === s)).filter(Boolean)
  const articlePrefix = t.article ? `${t.article} ` : ''
  const pageTitle = `What Is ${articlePrefix}${t.term}?`
  const faqHtml = t.faqs?.length ? `
<h2>Frequently Asked Questions</h2>
${t.faqs.map(f => `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`).join('\n')}` : ''
  const featuredLinkHtml = t.featuredLink ? `<p><a href="${t.featuredLink.href}">${esc(t.featuredLink.label)}</a></p>` : ''
  const keyPointsHtml = t.keyPoints?.length ? `
<h2>Key takeaways</h2>
<ul>\n${t.keyPoints.map(k => `<li>${esc(k)}</li>`).join('\n')}\n</ul>` : ''
  const exampleHtml = t.example ? `
<h2>Example</h2>
<p>${esc(t.example)}</p>` : ''
  const learnBody = `
<h1>${esc(pageTitle)}</h1>
<p>${esc(t.short)}</p>
${featuredLinkHtml}
<h2>Definition</h2>
${paras.map(p => `<p>${esc(p)}</p>`).join('\n')}
${keyPointsHtml}
${exampleHtml}
${faqHtml}
<h2>Track it in WalletLens</h2>
<p>WalletLens is a free, private net-worth tracker that puts concepts like this into practice — it tracks your crypto, stocks, gold and cash in one dashboard, computing cost basis, P&amp;L and allocation automatically with live prices. No account, and your data stays on your device.</p>
<p><a href="/dashboard">Open the free tracker →</a></p>
${related.length ? `<h2>Related terms</h2>\n<ul>\n${related.map(r => `<li><a href="/learn/${r.slug}">${esc(r.term)}</a></li>`).join('\n')}\n</ul>` : ''}
<p><a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/about">About</a> · <a href="/">Home</a></p>`
  const faqJsonLd = t.faqs?.length ? [{
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: t.faqs.map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  }] : []
  write('/learn/' + t.slug, buildPage({
    path: '/learn/' + t.slug,
    title: `${pageTitle} Definition & Guide`,
    description: t.short,
    bodyHtml: learnBody,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'DefinedTerm',
        name: t.term,
        description: t.short,
        inDefinedTermSet: `${ORIGIN}/learn`,
        url: `${ORIGIN}/learn/${t.slug}/`,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: pageTitle, item: `${ORIGIN}/learn/${t.slug}/` },
        ],
      },
      ...faqJsonLd,
    ],
  }))
}
console.log(`Prerendered ${GLOSSARY.length} /learn glossary pages.`)

// ── Comparison pages (/vs/:slug) ─────────────────────────────────────────────
// High commercial-intent "WalletLens vs <competitor>" pages.
for (const c of COMPARISONS) {
  const rowsHtml = c.rows.map(r =>
    `<tr><th scope="row">${esc(r.feature)}</th><td>${esc(r.walletlens)}</td><td>${esc(r.them)}</td></tr>`
  ).join('\n')
  // AI-targeted Q&A — mirrors how people phrase queries to answer engines
  // ("is there a free alternative to X?", "do I need an account?").
  const vsFaq = faqBlock([
    {
      q: `Is WalletLens a free alternative to ${c.competitor}?`,
      a: `Yes. WalletLens is a 100% free, no-account alternative to ${c.competitor} that tracks your whole net worth — crypto, US stocks and ETFs, precious metals, fiat and cash — in one dashboard, with no subscription and no credit card.`,
    },
    {
      q: `Do I need an account or a bank login to use WalletLens?`,
      a: `No. Unlike ${c.competitor}, WalletLens needs no sign-up, email, password, or bank/exchange login. Open it and start tracking immediately; you enter your holdings yourself.`,
    },
    {
      q: `Is my financial data private with WalletLens?`,
      a: `Yes. WalletLens stores all of your portfolio data locally in your browser (localStorage). Your holdings are never stored on any server; optional AI features process a transient snapshot and retain nothing.`,
    },
    {
      q: `What assets can WalletLens track?`,
      a: `Cryptocurrencies (Bitcoin, Ethereum and 10,000+ coins via CoinGecko), US stocks and ETFs, precious metals (gold, silver, platinum), fiat currencies and cash — your complete net worth in a single view.`,
    },
  ])
  const vsBody = `
<h1>WalletLens vs ${esc(c.competitor)}</h1>
<p>${esc(c.tagline)}</p>
<p><a href="/dashboard">Try WalletLens free →</a></p>
<h2>Feature comparison</h2>
<table>
<thead><tr><th>Feature</th><th>WalletLens</th><th>${esc(c.competitor)}</th></tr></thead>
<tbody>
${rowsHtml}
</tbody>
</table>
<h2>The verdict</h2>
<p>${esc(c.verdict)}</p>
<p><a href="/dashboard">Open WalletLens free →</a></p>
${vsFaq.html}
<p><small>Comparison reflects publicly documented features and is for general guidance, not endorsement or financial advice.</small></p>
<p><a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/about">About</a> · <a href="/">Home</a></p>`
  write('/vs/' + c.slug, buildPage({
    path: '/vs/' + c.slug,
    title: `WalletLens vs ${c.competitor} — Free Comparison`,
    description: c.summary,
    bodyHtml: vsBody,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: `WalletLens vs ${c.competitor}`, item: `${ORIGIN}/vs/${c.slug}/` },
        ],
      },
      vsFaq.jsonLd,
    ],
    // No ar alternate: /ar/vs/* canonicalizes here, so it can't be an hreflang target.
  }))
}
console.log(`Prerendered ${COMPARISONS.length} /vs comparison pages.`)

// ── Live-price pages (/price/:slug) ──────────────────────────────────────────
// "X price today" — very high recurring volume. Price is fetched live in the
// SPA; the prerender provides crawlable evergreen context (no stale numbers).
for (const a of PRICE_ASSETS) {
  const priceFaq = faqBlock([
    {
      q: `How much is ${a.name} worth today?`,
      a: `The live ${a.name} (${a.symbol}) price updates from market data when you open the page. For continuously updating prices and your own profit/loss, track ${a.symbol} in WalletLens.`,
    },
    {
      q: `Where can I track ${a.name} for free?`,
      a: `WalletLens tracks ${a.name} for free with no account — add your holding once and it values it with live prices alongside your entire net worth, with data kept on your device.`,
    },
  ])
  const priceBody = `
<h1>${esc(a.name)} Price Today (${esc(a.symbol)})</h1>
<p>Live ${esc(a.name)} (${esc(a.symbol)}) price and your personal profit/loss — free in WalletLens, no account required. ${esc(a.name)} is ${esc(a.blurb)}</p>
<p><a href="/dashboard">Track ${esc(a.symbol)} free →</a></p>
<h2>How to track ${esc(a.name)} live</h2>
<ol>
<li>Open WalletLens — no account or email needed.</li>
<li>Add your ${esc(a.symbol)} holding with the amount and price you paid.</li>
<li>Watch the live ${esc(a.name)} price, your P&amp;L and allocation update automatically.</li>
</ol>
<p><a href="/dashboard">Track ${esc(a.symbol)} in your portfolio →</a></p>
${priceFaq.html}
<p><a href="/free-net-worth-tracker">Free net worth tracker</a> · <a href="/blog">Blog</a> · <a href="/about">About</a> · <a href="/">Home</a></p>`
  write('/price/' + a.slug, buildPage({
    path: '/price/' + a.slug,
    title: `${a.name} Price Today (${a.symbol}) — Live Price & Free Tracker | WalletLens`,
    description: `Live ${a.name} (${a.symbol}) price today, plus a free way to track your ${a.symbol} profit and loss in WalletLens — no account, data stays on your device.`,
    bodyHtml: priceBody,
    noindex: true,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: `${a.name} Price`, item: `${ORIGIN}/price/${a.slug}/` },
        ],
      },
      priceFaq.jsonLd,
    ],
  }))
}
console.log(`Prerendered ${PRICE_ASSETS.length} /price pages.`)

// ── Blog index ───────────────────────────────────────────────────────────────
const blogBody = `
<h1>WalletLens Blog</h1>
<p>Guides and insights on portfolio tracking, crypto investing, and market analysis.</p>
${POSTS.map(p => `
<article>
  <h2><a href="/blog/${p.slug}">${esc(p.title)}</a></h2>
  <p><em>${esc(p.date)} · ${esc(p.readTime)}</em></p>
  <p>${esc(p.summary)}</p>
</article>`).join('\n')}
<h2>Investing terms, explained</h2>
<ul>
${GLOSSARY.map(t => `<li><a href="/learn/${t.slug}">${esc(t.term)}</a></li>`).join('\n')}
</ul>
`
write('/blog', buildPage({
  path: '/blog',
  title: 'WalletLens Blog — Crypto & Investing Guides',
  description: 'Crypto fear and greed index explained, DCA strategy, gold vs Bitcoin, portfolio diversification, net worth tracking — free investing guides from WalletLens.',
  bodyHtml: blogBody,
}))

const STUDY_SLUG = 'do-buy-sell-signals-work-backtest'
// ── Individual posts ─────────────────────────────────────────────────────────
for (const p of POSTS) {
  const articleHtml = `
<article>
  <p><em>${esc(p.date)} · ${esc(p.readTime)}</em></p>
  <h1>${esc(p.title)}</h1>
  <p>${esc(p.summary)}</p>
  ${mdToHtml(p.content)}
  <p><a href="/dashboard">Start tracking your portfolio for free with WalletLens →</a></p>
  ${AR_POSTS.some(a => a.slug === p.slug) ? `<p><a href="/ar/blog/${p.slug}" hreflang="ar" lang="ar">اقرأ هذا المقال بالعربية</a></p>` : ''}
  <nav aria-label="Related articles">
    <h2>Keep reading</h2>
    <ul>
${relatedPosts(p.slug, 3).map(r => `      <li><a href="/blog/${r.slug}">${esc(r.title)}</a> — ${esc(r.summary)}</li>`).join('\n')}
    </ul>
  </nav>
  <p><a href="/blog">← All articles</a></p>
</article>`
  const iso = postIsoDate(p.date)
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: p.title,
      description: p.summary,
      image: OG_IMAGE,
      datePublished: iso,
      dateModified: iso,
      author: { '@type': 'Organization', '@id': `${ORIGIN}/#org`, name: 'WalletLens', url: ORIGIN },
      publisher: {
        '@type': 'Organization',
        '@id': `${ORIGIN}/#org`,
        name: 'WalletLens',
        url: ORIGIN,
        logo: { '@type': 'ImageObject', url: `${ORIGIN}/icon-512.png` },
      },
      mainEntityOfPage: `${ORIGIN}/blog/${p.slug}/`,
      url: `${ORIGIN}/blog/${p.slug}/`,
      // Speakable: lets voice assistants read the headline + lead paragraph aloud.
      speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', 'article > p:nth-of-type(1)'] },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: ORIGIN + '/blog/' },
        { '@type': 'ListItem', position: 3, name: p.title, item: `${ORIGIN}/blog/${p.slug}/` },
      ],
    },
  ]
  const hasAr = AR_POSTS.some(a => a.slug === p.slug)
  if (p.slug === STUDY_SLUG) jsonLd.push(writeStudy(DIST, ORIGIN, `${ORIGIN}/blog/${p.slug}/`))
  write('/blog/' + p.slug, bodyPreload(buildPage({
    path: '/blog/' + p.slug,
    title: brandTitle(p.seoTitle || p.title),
    description: p.summary,
    bodyHtml: articleHtml,
    jsonLd,
    ogType: 'article',
    published: iso,
    modified: iso,
    alternates: hasAr ? hreflangPair('/blog/' + p.slug, '/ar/blog/' + p.slug) : undefined,
  }), p.slug))
}

// The next four Arabic articles, wrapping round, so every one is linked.
const arNext = (slug) => { const i = AR_POSTS.findIndex(a => a.slug === slug); return [1, 2, 3, 4].map(k => AR_POSTS[(i + k) % AR_POSTS.length]) }
// Arabic blog articles (/ar/blog/:slug) — net-worth guides translated to Arabic.
for (const p of AR_POSTS) {
  const articleHtml = `
<article>
  <p><em>${esc(p.date)} · ${esc(p.readTime)}</em></p>
  <h1>${esc(p.title)}</h1>
  <p>${esc(p.summary)}</p>
  ${mdToHtml(p.content)}
  <p><a href="/dashboard">ابدأ تتبّع محفظتك مجاناً مع WalletLens ←</a></p>
  <p><a href="/ar/free-net-worth-tracker">متتبّع الثروة المجاني</a> · <a href="/blog/${p.slug}">English</a></p>
  <nav aria-label="مقالات أخرى">
    <h2>مقالات أخرى</h2>
    <ul>
${arNext(p.slug).map(r => `      <li><a href="/ar/blog/${r.slug}">${esc(r.title)}</a></li>`).join('\n')}
    </ul>
  </nav>
</article>`
  // Stable real date — regenerating datePublished every build reads as
  // fake-freshness spam to Google.
  const iso = arPostIsoDate(p.date)
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      inLanguage: 'ar',
      headline: p.title,
      description: p.summary,
      image: OG_IMAGE,
      datePublished: iso,
      dateModified: iso,
      author: { '@type': 'Organization', '@id': `${ORIGIN}/#org`, name: 'WalletLens', url: ORIGIN },
      publisher: {
        '@type': 'Organization',
        '@id': `${ORIGIN}/#org`,
        name: 'WalletLens',
        url: ORIGIN,
        logo: { '@type': 'ImageObject', url: `${ORIGIN}/icon-512.png` },
      },
      mainEntityOfPage: `${ORIGIN}/ar/blog/${p.slug}/`,
      url: `${ORIGIN}/ar/blog/${p.slug}/`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'WalletLens', item: ORIGIN + '/ar/free-net-worth-tracker/' },
        { '@type': 'ListItem', position: 2, name: p.title, item: `${ORIGIN}/ar/blog/${p.slug}/` },
      ],
    },
  ]
  write('/ar/blog/' + p.slug, buildPage({
    path: '/ar/blog/' + p.slug,
    title: brandTitle(p.title),
    description: p.summary,
    bodyHtml: articleHtml,
    lang: 'ar',
    dir: 'rtl',
    jsonLd,
    ogType: 'article',
    published: iso,
    modified: iso,
    alternates: hreflangPair('/blog/' + p.slug, '/ar/blog/' + p.slug),
  }))
}
console.log(`Prerendered ${AR_POSTS.length} Arabic blog articles.`)

// ── About ────────────────────────────────────────────────────────────────────
const aboutFaqs = [
  { q: 'Is WalletLens really free?',
    a: 'Yes. WalletLens is 100% free with no paid tiers, no premium paywall, and no freemium limits. Track unlimited assets, use the AI analysis, and export backups without ever paying. There is no advertising in the app.' },
  { q: 'Do I need an account or email to use it?',
    a: 'No. There is no sign-up, no email, and no password. You open the app and start tracking immediately, so there is nothing to hack, leak, or lock you out of.' },
  { q: 'Where is my portfolio data stored?',
    a: "In your own browser's storage, on your device. WalletLens keeps no database of user portfolios. Data leaves the device only when you use an optional feature that needs it, such as AI analysis, voice entry, email reports, alerts, Portfolio Guardian or a backup, and the privacy policy lists what each one sends." },
  { q: 'What assets can I track in one place?',
    a: 'Crypto (10,000+ coins), US stocks and ETFs, gold, silver, platinum, fiat currencies, cash, and bonds — all in a single net worth dashboard with live prices, cost basis, and profit/loss.' },
  { q: 'How is WalletLens different from CoinStats, Empower, or Kubera?',
    a: 'Most trackers focus only on crypto, charge a subscription, require exchange or bank logins, or store your data on their servers. WalletLens covers every asset class, is free forever, needs no logins, and stores your portfolio on your device.' },
  { q: 'Can I use WalletLens on my phone?',
    a: 'Yes. WalletLens is a Progressive Web App (PWA) — install it to your home screen on iOS, Android, or desktop for a fast, app-like experience that works offline.' },
]
write('/about', buildPage({
  path: '/about',
  title: 'About WalletLens — Free Private Investment Management App',
  description: 'WalletLens is a free, private investment management app — crypto, stocks, gold, silver, cash & FX in one portfolio, with signals, risk tools and AI analysis. No account. Learn what it does, who it is for, and how it compares.',
  bodyHtml: `
<h1>About WalletLens — The Free, Private Net Worth Tracker</h1>
<p>WalletLens is a free net worth tracker and all-asset portfolio manager that runs entirely in your browser. Track every investment you own — crypto, US stocks, ETFs, gold, silver, fiat currencies, cash, and bonds — in one unified dashboard, with no account, no email and no bank link. Your portfolio is stored on your device.</p>
<h2>What we built</h2>
<p>A single dashboard for your entire net worth: crypto, US stocks &amp; ETFs, gold, silver, platinum, fiat currencies, bonds, and any other asset. Live prices, cost-basis tracking, profit &amp; loss, allocation donut, multi-target sell plans, a Bitcoin whale tracker, and on-device AI analysis — all free, forever.</p>
<h2>Who WalletLens is for</h2>
<ul>
<li>Multi-asset investors who hold crypto and stocks and precious metals and are tired of juggling separate apps.</li>
<li>Privacy-conscious people who don't want to connect bank logins or hand their holdings to a cloud server.</li>
<li>Anyone who wants a free net worth tracker with no subscription, trial, or credit card.</li>
<li>DIY investors who want cost-basis tracking, profit targets, and clear P&amp;L without a spreadsheet.</li>
</ul>
<p>See also <a href="/vision">our vision</a> and <a href="/blog/do-buy-sell-signals-work-backtest">our own test of buy and sell signals</a>.</p>
<h2>Why local-first?</h2>
<p>Every portfolio tracker we tried asked us to hand over our holdings to a server, connect exchange API keys, or create an account. We didn't want to make that trade-off. WalletLens stores your data in your browser's localStorage and exports it as a single backup code you control.</p>
<h2>Privacy by design</h2>
<p>There is no login and no database of portfolios. To show prices the app asks public price services about the assets you view. Optional features that need a server, such as AI analysis, voice entry, alerts and Portfolio Guardian, send only what they need. The <a href="/privacy">privacy policy</a> lists exactly what each one sends.</p>
<h2>Frequently asked questions</h2>
${aboutFaqs.map(f => `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`).join('\n')}
<p><a href="/dashboard">Open WalletLens free</a> · <a href="/free-net-worth-tracker">Free net worth tracker comparison</a> · <a href="/blog/best-free-net-worth-tracker">Best free net worth tracker guide</a> · <a href="/blog">Read the blog</a> · <a href="/privacy">Privacy Policy</a> · <a href="mailto:contact@walletlens.live">contact@walletlens.live</a></p>
`,
  // Organization is emitted once globally from index.html (the richer instance
  // with sameAs + contactPoint); the About page adds no duplicate of its own.
}))

// ── YouTube ────────────────────────────────────────────────
// The lesson index: every Academy video with the lesson it teaches in words,
// and VideoObject data for each (see videoSeo.mjs).
{
  const hub = videoHub({ origin: ORIGIN })
  write('/youtube', buildPage({
    path: '/youtube',
    title: 'Free Investing Video Lessons — WalletLens on YouTube',
    description: `${hub.count} free short video lessons on investing mindset, risk, and buying and selling. Watch in WalletLens or on YouTube. No account needed.`,
    bodyHtml: hub.bodyHtml,
    jsonLd: hub.jsonLd,
  }))
}

// ── FAQ ──────────────────────────────────────────────────────────────────────
// Mirrors client/src/pages/FAQ.jsx (FAQ_SECTIONS) — keep the two in sync.
const faqPageSections = [
  { title: 'Getting Started', faqs: [
    { q: 'Is WalletLens really free?',
      a: 'Yes. WalletLens is 100% free with no paid tiers, no premium paywall, and no freemium limits. You can track unlimited assets, use the AI analysis, and export backups without ever paying. There is no advertising in the app.' },
    { q: 'Do I need an account or email to use it?',
      a: 'No. There is no sign-up, no email, and no password. You open the app and start tracking immediately. Because there is no account, there is nothing to hack, leak, or lock you out of.' },
    { q: 'How do I add my first holding?',
      a: 'Open the dashboard and tap "Add Trade". Search for the asset, enter the amount and the price you paid, and save. You can also speak a trade with voice input, import a screenshot of an exchange or broker app, or paste a backup code from another device.' },
    { q: 'Can I use WalletLens on my phone?',
      a: 'Yes. WalletLens is a Progressive Web App (PWA) — install it to your home screen on iOS, Android, or desktop for a fast, app-like experience that works offline. There is also a Chrome browser extension for quick portfolio checks.' },
    { q: 'Does WalletLens support languages other than English?',
      a: 'Yes. The app is available in six languages: English, Arabic (with full right-to-left layout), French, Spanish, German and Italian. The blog is in English and Arabic, and voice input understands English and Arabic.' },
  ]},
  { title: 'Privacy & Data', faqs: [
    { q: 'Where is my portfolio data stored?',
      a: "In your own browser's storage, on your device. WalletLens keeps no database of user portfolios. Data leaves the device only when you use an optional feature that needs it, such as AI analysis, voice entry, email reports, alerts, Portfolio Guardian or a backup, and the privacy policy lists what each one sends." },
    { q: 'Can WalletLens see my portfolio?',
      a: "Not by default. To show prices the app asks public price services (CoinGecko, Binance, Stooq, Gold-API and similar) about the assets you view, never about your amounts or transactions. If you run the optional AI analysis, your holdings, their values and profit or loss are sent to be analysed, with no name or account attached, and are not kept afterwards." },
    { q: 'How do I back up my portfolio?',
      a: 'Open Settings → Backup and copy your WLZ backup code (or show it as a QR code). The code is a compressed snapshot of your whole portfolio. Store it somewhere safe — because there is no cloud account, the backup code is the only way to restore your data if you clear your browser.' },
    { q: 'How do I move my portfolio to a new device?',
      a: 'Export a backup code (or QR) on the old device, then paste or scan it on the new one. The import takes seconds and nothing passes through any server.' },
    { q: 'How do I delete all my data?',
      a: "Clearing your browser's site data for walletlens.live removes everything, because your portfolio lives in your browser. If you switched on email reports, alerts or Portfolio Guardian, turn them off first: that deletes the record each one keeps." },
  ]},
  { title: 'Assets & Prices', faqs: [
    { q: 'What assets can I track in one place?',
      a: 'Crypto (10,000+ coins), US stocks and ETFs, gold, silver, platinum, fiat currencies, cash, bonds, and custom assets like real estate — all in a single net worth dashboard with live prices, cost basis, and profit/loss.' },
    { q: 'Where do the live prices come from?',
      a: 'Crypto prices come from CoinGecko with Binance, CryptoCompare, CoinCap and CoinPaprika as automatic fallbacks. US stocks come from Stooq, precious metals from Gold-API, and currency rates from open exchange-rate APIs. If your network blocks these sources, the app falls back to a snapshot served from walletlens.live itself.' },
    { q: 'Why is a price missing or showing zero?',
      a: 'Usually the asset is custom (bonds, real estate) and needs a manual price — edit the holding to set its current value. For listed assets, a hard refresh typically restores live prices; the app retries several sources automatically.' },
    { q: 'How is my profit & loss calculated?',
      a: 'WalletLens tracks your cost basis per asset from your buy and sell transactions using the average-cost method. Unrealized P&L is the difference between current market value and the cost basis of what you still hold.' },
  ]},
  { title: 'Features & AI', faqs: [
    { q: 'What does the AI analysis do?',
      a: 'The AI Decision Engine reviews each position — momentum, portfolio weight, profit/loss — and suggests an action (hold, add, trim, sell) with reasons. There is also a wallet health evaluation, a risk scanner, stress tests, a sell-plan generator, and price-target tracking. None of it is financial advice.' },
    { q: 'Can I set price alerts?',
      a: 'Yes. Set "rises above" or "falls below" alerts on any holding. With notifications enabled you get alerted even when WalletLens is in a background tab, complete with a sound.' },
    { q: 'What is the voice import?',
      a: 'Tap the microphone and say something like "I bought half a Bitcoin at sixty thousand dollars in January" — the AI parses it into a structured transaction for you to confirm. It works in English and Arabic.' },
    { q: 'What is the screenshot import?',
      a: 'Upload a screenshot of any exchange, broker, or bank app and a reader inside the app picks out the holdings, on your device, for you to check and save — useful for migrating from another tracker in one step.' },
    { q: 'What does the Chrome extension do?',
      a: 'The WalletLens extension shows your portfolio total, all holdings with live prices, market data, the Fear & Greed index, news, and technical signals from your browser toolbar. It syncs with the web app through your local data — no account needed.' },
  ]},
  { title: 'Comparisons & Troubleshooting', faqs: [
    { q: 'How is WalletLens different from CoinStats, Empower, or Kubera?',
      a: 'Most trackers focus only on crypto, charge a subscription, require you to connect exchange or bank logins, or store your data on their servers. WalletLens covers every asset class, is free forever, needs no logins, and stores your portfolio on your device.' },
    { q: 'The app loads but data is empty — what do I do?',
      a: 'First hard-refresh (Ctrl+Shift+R on desktop, pull-to-refresh on mobile) to pick up the latest version. If market sections stay empty, your network may block crypto price APIs — WalletLens automatically falls back to a same-origin price snapshot within a few seconds.' },
    { q: 'I cleared my browser and lost my portfolio. Can you restore it?',
      a: 'Only if you saved a WLZ backup code — paste it in Settings → Backup to restore everything instantly. There is no server-side copy, which is the price of true privacy, so export a backup regularly.' },
    { q: 'Is WalletLens open source?',
      a: 'Yes. The source is public under the MIT licence.' },
    { q: 'How do I report a bug or request a feature?',
      a: 'Email contact@walletlens.live — we read everything.' },
  ]},
]
const allFaqPageQs = faqPageSections.flatMap(s => s.faqs)
write('/faq', buildPage({
  path: '/faq',
  title: 'FAQ — WalletLens Investment Management App',
  description: 'Answers to common questions about WalletLens: is it free, where your data is stored, supported assets, live price sources, backups, the AI analysis, the Chrome extension, and troubleshooting.',
  bodyHtml: `
<h1>Frequently Asked Questions</h1>
<p>Everything about tracking your net worth with WalletLens — free, private, no account. Can't find your answer? Email <a href="mailto:contact@walletlens.live">contact@walletlens.live</a>.</p>
${faqPageSections.map(s => `<h2>${esc(s.title)}</h2>\n` + s.faqs.map(f => `<h3>${esc(f.q)}</h3>\n<p>${esc(f.a)}</p>`).join('\n')).join('\n')}
<p><a href="/dashboard">Open WalletLens free</a> · <a href="/about">About</a> · <a href="/blog">Blog</a> · <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms</a></p>
`,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: allFaqPageQs.map(f => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ],
}))

// ── Market Index (data page — press & citation magnet) ───────────────────────
write('/market-index', buildPage({
  path: '/market-index',
  title: 'WalletLens Market Index — Live Cross-Asset Risk Appetite Score',
  description: 'A free, citable live market dataset — a 0–100 risk-appetite score across crypto, global equity indices, the VIX, gold, forex and commodities. Open data for journalists and researchers.',
  bodyHtml: `
<h1>WalletLens Market Index — Live Cross-Asset Risk Appetite Score</h1>
<p>The WalletLens Market Index is a live <strong>0–100 risk-appetite score</strong> covering every major market on one page — crypto, global equity indices, volatility, precious metals, forex and commodities — updated continuously from public market data. It is free for anyone to read, cite, and link.</p>
<h2>What the score measures</h2>
<p>The index measures <strong>risk appetite</strong>, not how much of the market happens to be green. That distinction decides the arithmetic: gold rising is money running <em>from</em> risk, and a strengthening dollar tightens financial conditions for every risk asset — so both push the score <em>down</em>. Each group below is scored 0–100 in the risk-on direction, then blended.</p>
<h2>How the score is calculated</h2>
<ul>
<li><strong>Crypto — 30%:</strong> the share of the top 100 coins up over 24h, with the average 24h move of the top 50.</li>
<li><strong>Equities — 30%:</strong> how many of ten major indices across the US, Europe and Asia are up — S&amp;P 500, Nasdaq, Dow Jones, Russell 2000, FTSE 100, DAX, CAC 40, Nikkei 225, Hang Seng and Shanghai Composite — and by how much.</li>
<li><strong>Volatility &amp; havens — 20%:</strong> the VIX level (12 is calm, 35 is a scare) and gold read as a safe-haven bid.</li>
<li><strong>Dollar &amp; growth — 20%:</strong> dollar weakness across the major currency pairs, plus copper and oil as a read on industrial demand.</li>
</ul>
<p>When a market data source does not answer, that group is dropped and the remaining weights are rebalanced rather than counted as zero. The live page states whenever a score was built from partial data.</p>
<h2>How to read the score</h2>
<ul>
<li><strong>0–24 — Extreme Caution:</strong> broad flight from risk, volatility elevated and safe havens leading.</li>
<li><strong>25–44 — Caution:</strong> risk appetite fading; defensive assets bid over growth.</li>
<li><strong>45–55 — Neutral:</strong> mixed signals across asset classes, no clear directional edge.</li>
<li><strong>56–74 — Constructive:</strong> money moving into risk in most markets, volatility contained.</li>
<li><strong>75–100 — Overheated:</strong> broad risk-taking; historically a time for caution, not chasing.</li>
</ul>
<h2>Citing the WalletLens Market Index</h2>
<p>Journalists, researchers and bloggers may cite the index freely. Use the format: "WalletLens Market Index: [score]/100 ([label])" and link <a href="/market-index">walletlens.live/market-index</a>.</p>
<p>Looking for the crypto-only fear and greed reading? See the <a href="/fear-and-greed-index">Fear and Greed Index guide</a>.</p>
<p><a href="/fear-and-greed-index">Fear and Greed Index guide</a> · <a href="/dashboard">Open WalletLens free</a> · <a href="/blog">Blog</a> · <a href="/">Home</a></p>
`,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: 'WalletLens Market Index',
      description: 'A live 0-100 cross-asset risk-appetite index built from crypto breadth and momentum, global equity indices, the VIX and gold, and the dollar, copper and oil.',
      url: `${ORIGIN}/market-index`,
      creator: { '@type': 'Organization', '@id': `${ORIGIN}/#org`, name: 'WalletLens', url: ORIGIN },
      license: `${ORIGIN}/terms`,
      isAccessibleForFree: true,
      variableMeasured: 'Cross-asset risk appetite (0-100)',
      keywords: 'market index, risk appetite, cross-asset sentiment, crypto sentiment, equity breadth, VIX, dollar index',
    },
  ],
}))
console.log('Prerendered /market-index data page.')

// ── Fear & Greed Index (dedicated SEO landing — targets 73 impressions/0 clicks) ──
const fgFaq = faqBlock([
  {
    q: 'What is the crypto fear and greed index?',
    a: 'The crypto fear and greed index is a 0–100 sentiment score that measures whether market participants are currently fearful (selling, pessimistic) or greedy (buying, optimistic). Scores below 25 indicate extreme fear; above 75 indicate extreme greed. It is used as a contrarian indicator — extreme fear often precedes rallies, while extreme greed often precedes corrections.',
  },
  {
    q: 'What does an extreme fear reading mean?',
    a: 'Extreme fear (0–24) means the majority of market participants are selling or holding cash out of fear. Historically, extreme fear readings in crypto have often preceded market recoveries, though fear can deepen before reversing. Many investors treat it as a potential buying opportunity, following Warren Buffett\'s principle: "be fearful when others are greedy and greedy when others are fearful."',
  },
  {
    q: 'What does an extreme greed reading mean?',
    a: 'Extreme greed (75–100) signals that the market is overheated — most participants are buying aggressively and FOMO is elevated. Historically, sustained extreme greed readings have often preceded price corrections. Risk-aware investors use this as a signal to reduce exposure or tighten stop-losses.',
  },
  {
    q: 'How often is the fear and greed index updated?',
    a: 'The WalletLens fear and greed index is updated continuously in real time from live market data across the top 250 cryptocurrencies by market cap.',
  },
  {
    q: 'What is a good fear and greed index number to buy?',
    a: 'There is no universal "good" number — it depends on your strategy and risk tolerance. Contrarian investors typically look for readings below 25 (extreme fear) as potential entry points. Long-term investors often ignore short-term sentiment and focus on fundamentals. The index is a supporting tool, not a standalone buy or sell signal.',
  },
  {
    q: 'How is the WalletLens fear and greed index calculated?',
    a: 'The WalletLens index is a weighted blend of market breadth (45% — the share of top 100 coins up over 24h), momentum (35% — the average normalised 24h price move of the top 50 coins), and large-cap leadership (20% — the share of the top 10 coins by market cap that are up). All data comes from public market sources.',
  },
  {
    q: 'Where can I see the live fear and greed index?',
    a: 'The live WalletLens fear and greed index is displayed on the Market Index page at walletlens.live/market-index and inside the WalletLens dashboard at walletlens.live/dashboard — free, no account required.',
  },
])
write('/fear-and-greed-index', buildPage({
  path: '/fear-and-greed-index',
  title: 'Fear & Greed Index — Live Crypto Sentiment | WalletLens',
  description: 'Live fear and greed index for crypto: a 0–100 sentiment score from market breadth, momentum and volume across 250 coins. See if markets are in extreme fear or extreme greed right now — free.',
  bodyHtml: `
<h1>Fear and Greed Index — Live Crypto Market Sentiment</h1>
<p>The <strong>fear and greed index</strong> is a 0–100 score that captures whether crypto market participants are currently driven by fear (selling, panic) or greed (buying, FOMO). The WalletLens index is updated continuously from live market data across the top 250 cryptocurrencies.</p>
<p><a href="/market-index">→ See the live score on the Market Index page</a></p>

<h2>How to read the fear and greed scale</h2>
<ul>
<li><strong>0–24 — Extreme Fear:</strong> Market participants are panic-selling or holding cash. Historically a contrarian buy opportunity.</li>
<li><strong>25–49 — Fear:</strong> Pessimism dominates. Market may be oversold but sellers are still in control.</li>
<li><strong>50 — Neutral:</strong> Balanced sentiment between buyers and sellers.</li>
<li><strong>51–74 — Greed:</strong> Optimism and positive momentum. Watch for overextension.</li>
<li><strong>75–100 — Extreme Greed:</strong> FOMO-driven buying. Historically precedes corrections.</li>
</ul>

<h2>How the WalletLens fear and greed index works</h2>
<p>The score is calculated from three signals across the top 250 cryptocurrencies:</p>
<ul>
<li><strong>Market breadth (45%):</strong> the share of the top 100 coins that are up over 24 hours. When most coins are rising, sentiment is greedy; when most are falling, fearful.</li>
<li><strong>Momentum (35%):</strong> the average normalised 24-hour price move of the top 50 coins. Strong up-moves push the score toward greed; sharp declines push toward fear.</li>
<li><strong>Large-cap leadership (20%):</strong> the share of the top 10 coins by market cap that are up. Bitcoin and Ethereum leading up signals broader confidence.</li>
</ul>

<h2>How to use the fear and greed index in your investing</h2>
<p>The fear and greed index is a <strong>contrarian sentiment tool</strong> — it tells you what the crowd is doing so you can decide whether to follow or fade them:</p>
<ul>
<li><strong>Extreme fear as a buying signal:</strong> When the index is below 25, fear is peak. Historically, buying during extreme fear and holding has outperformed buying during greed in most crypto cycles.</li>
<li><strong>Extreme greed as a risk-reduction signal:</strong> When the index is above 75, assess whether to reduce exposure, set tighter stop-losses, or take partial profits.</li>
<li><strong>Confirm with technicals:</strong> Sentiment alone is not a trading signal. Combine with price structure, support/resistance levels, and your own time horizon.</li>
<li><strong>Ignore short-term noise:</strong> Daily swings in the fear and greed index are common. The signal is most useful at extremes (below 20 or above 80) and when sustained for multiple days.</li>
</ul>

<h2>Track your portfolio alongside the fear and greed index</h2>
<p><a href="https://walletlens.live">WalletLens</a> shows the live fear and greed index inside the dashboard alongside your full portfolio — crypto, stocks, gold, and cash — so you always know the market sentiment context when you are looking at your holdings. It is 100% free, needs no account, and keeps all your data on your device.</p>
<p><a href="/market-index">Live fear and greed score →</a> · <a href="/dashboard">Open portfolio dashboard →</a> · <a href="/blog">Read the blog →</a></p>

${fgFaq.html}
`,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Fear and Greed Index', item: `${ORIGIN}/fear-and-greed-index/` },
      ],
    },
    fgFaq.jsonLd,
  ],
}))
console.log('Prerendered /fear-and-greed-index landing page.')


// ── Zakat calculator (/zakat-calculator, /ar/zakat-calculator) ───────────────
// The strongest keyword position this app has, and the only one where it holds
// something competitors do not: a working zakat engine over a live portfolio.
// "zakat calculator" and its crypto/gold/stock variants are dominated by thin
// explainer pages and by calculators that ask for a cash figure and stop.
// Demand also spikes hard and predictably every Ramadan.
//
// Two pages, one per language, each canonical to itself and cross-declared via
// hreflang — the Arabic page is not a translation of an English landing page,
// it is the page most of this audience will search in.
const zkFaqEn = faqBlock([
  {
    q: 'Do I pay zakat on cryptocurrency?',
    a: 'Most contemporary scholars treat crypto as a tradeable asset, zakatable at 2.5% of its market value on your due date, provided your total wealth is at or above nisab. A minority hold that it is not wealth at all. The WalletLens zakat calculator includes crypto and lets you exclude it if you follow that view.',
  },
  {
    q: 'What is the nisab for zakat today?',
    a: 'Nisab is the value of 85 grams of gold or 595 grams of silver, so it moves with the metal price rather than being a fixed dollar figure. The silver standard is lower, so more people reach it, and it is what most contemporary zakat bodies use for cash and mixed wealth. This calculator prices both live and shows the figure it used.',
  },
  {
    q: 'How do I calculate zakat on shares and ETFs?',
    a: 'Shares bought to trade are stock in trade and zakatable in full at market value. Shares held long term are zakatable on the company’s underlying zakatable assets rather than the whole share price; since no price feed can read a balance sheet, about 30% of market value is the commonly used approximation.',
  },
  {
    q: 'Is zakat 2.5% or 2.577%?',
    a: 'It is 2.5% over a lunar year of about 354 days. If you pay on a fixed solar date instead, the rate is scaled to 2.577% to cover the eleven extra days — otherwise a solar-year payer quietly underpays a little every year.',
  },
  {
    q: 'Do I pay zakat on gold jewellery?',
    a: 'Gold and silver held as wealth are zakatable in full by weight, whether bullion, coins or jewellery. Schools differ on jewellery in regular personal use; the majority position exempts it, while the Hanafi position does not.',
  },
  {
    q: 'Is the zakat calculator free and private?',
    a: 'Yes. It is free, needs no account, and computes entirely in your browser — nothing you type is sent anywhere. In the WalletLens app your holdings stay on your device, and the zakat reminder sends a date only, never an amount.',
  },
])

const zkStepsEn = [
  'Add up everything zakatable: cash, gold, silver, crypto, shares and money owed to you.',
  'Subtract the debts that are due now, not the whole balance of a long-term loan.',
  'Compare the total to nisab — the value of 595g of silver or 85g of gold.',
  'If you are at or above nisab and have been for a full lunar year, pay 2.5% of the total.',
]

write('/zakat-calculator', buildPage({
  path: '/zakat-calculator',
  title: 'Zakat Calculator for Crypto, Gold & Stocks | WalletLens',
  description: 'Free zakat calculator for a modern portfolio — crypto, gold, silver, shares and cash — against a live nisab. Gold or silver standard, lunar or solar year. Nothing you enter leaves your browser.',
  alternates: [
    { hreflang: 'en', path: '/zakat-calculator' },
    { hreflang: 'ar', path: '/ar/zakat-calculator' },
    { hreflang: 'x-default', path: '/zakat-calculator' },
  ],
  bodyHtml: `
<h1>Zakat Calculator for Crypto, Gold &amp; Stocks</h1>
<p>Work out what you owe on a modern portfolio — <strong>cash, gold, silver, crypto and shares</strong> — measured against a <strong>live nisab</strong> rather than a figure that went stale last Ramadan. Free, no account, and nothing you type is sent anywhere.</p>

<h2>How zakat on a portfolio is calculated</h2>
<ol>
${zkStepsEn.map(x => `<li>${x}</li>`).join('\n')}
</ol>

<h2>What counts in a modern portfolio</h2>
<ul>
<li><strong>Cash, bank balances, savings</strong> — zakatable in full.</li>
<li><strong>Gold and silver</strong> — zakatable in full by weight, whether bullion, coins or jewellery held as wealth.</li>
<li><strong>Crypto</strong> — treated as a tradeable asset by most contemporary scholars, zakatable at market value on your due date.</li>
<li><strong>Shares held to trade</strong> — stock in trade, zakatable in full.</li>
<li><strong>Shares held long term</strong> — zakatable on the company&rsquo;s underlying zakatable assets; about 30% of market value is the common approximation.</li>
<li><strong>Your home, car and tools of work</strong> — not zakatable. Personal use, not wealth held.</li>
</ul>

<h2>Gold nisab or silver nisab?</h2>
<p>Both thresholds were set in metal, and the two metals have drifted far apart since. 595g of silver is worth far less than 85g of gold, so the <strong>silver standard</strong> puts more people above the threshold and moves more wealth to those entitled to it — which is why most contemporary zakat bodies use it for cash and mixed wealth. The gold standard is the lighter one on the payer and is also held. This calculator offers both.</p>

<h2>Zakat on a live portfolio, not a snapshot</h2>
<p>A calculator gives you one number on one day. Zakat needs a <strong>full year</strong> — the hawl — and the value that matters is the one on your due date. <a href="https://walletlens.live">WalletLens</a> values your holdings at live prices, tracks the hawl for you, and reminds you a month before, a week before, and on the day. The reminder carries a date only, never an amount.</p>
<p><a href="/dashboard">Open the free portfolio tracker &rarr;</a> · <a href="/zakat/">Zakat tracker in 6 languages</a> · <a href="/portfolio-guardian/">Portfolio Guardian</a> · <a href="/ar/zakat-calculator">&#1575;&#1604;&#1593;&#1585;&#1576;&#1610;&#1577;</a> · <a href="/rebalancing-calculator">Rebalancing calculator</a></p>

<p><em>This is a calculation tool, not a fatwa. Rulings differ between schools and scholars, particularly on crypto and on shares.</em></p>

${zkFaqEn.html}
`,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Zakat Calculator', item: `${ORIGIN}/zakat-calculator/` },
      ],
    },
    howToJsonLd('How to calculate zakat on a portfolio', zkStepsEn),
    zkFaqEn.jsonLd,
  ],
}))

const zkFaqAr = faqBlock([
  {
    q: 'هل في العملات الرقمية زكاة؟',
    a: 'يعدّها أكثر المعاصرين مالاً متقوّماً تجب فيه الزكاة بنسبة ٢٫٥٪ من قيمتها السوقية يوم الوجوب إذا بلغ مجموع مالك النصاب.',
  },
  {
    q: 'كم النصاب اليوم؟',
    a: 'النصاب قيمة ٨٥ جراماً من الذهب أو ٥٩٥ جراماً من الفضة، فهو يتغير بتغير سعر المعدن. وهذه الحاسبة تحسبه بالسعر الحالي.',
  },
  {
    q: 'وكيف تُزكّى الأسهم؟',
    a: 'أسهم المتاجرة تُزكّى بقيمتها السوقية كاملة، وأسهم الاستثمار الطويل تُزكّى على الموجودات الزكوية للشركة، والتقدير الشائع نحو ٣٠٪ من القيمة السوقية.',
  },
  {
    q: 'أهي ٢٫٥٪ أم ٢٫٥٧٧٪؟',
    a: '٢٫٥٪ على الحول القمري نحو ٣٥٤ يوماً، فإن أخرجت على تاريخ شمسي ثابت رُفعت النسبة إلى ٢٫٥٧٧٪ لتغطية الأيام الزائدة.',
  },
  {
    q: 'هل تُرسل بياناتي؟',
    a: 'لا. تُحسب الصفحة في متصفحك ولا تحفظ شيئاً، وفي التطبيق تبقى ممتلكاتك على جهازك.',
  },
])

write('/ar/zakat-calculator', buildPage({
  path: '/ar/zakat-calculator',
  lang: 'ar',
  dir: 'rtl',
  title: 'حاسبة الزكاة للعملات الرقمية والذهب والأسهم | WalletLens',
  description: 'حاسبة زكاة مجانية للمحفظة الحديثة — نقد وذهب وفضة وعملات رقمية وأسهم — مقابل نصاب محدّث بالسعر الحالي. لا يُرسل ما تكتبه إلى أي جهة.',
  alternates: [
    { hreflang: 'ar', path: '/ar/zakat-calculator' },
    { hreflang: 'en', path: '/zakat-calculator' },
    { hreflang: 'x-default', path: '/zakat-calculator' },
  ],
  bodyHtml: `
<h1>&#1581;&#1575;&#1587;&#1576;&#1577; &#1575;&#1604;&#1586;&#1603;&#1575;&#1577; &#1604;&#1604;&#1593;&#1605;&#1604;&#1575;&#1578; &#1575;&#1604;&#1585;&#1602;&#1605;&#1610;&#1577; &#1608;&#1575;&#1604;&#1584;&#1607;&#1576; &#1608;&#1575;&#1604;&#1571;&#1587;&#1607;&#1605;</h1>
<p>&#1575;&#1581;&#1587;&#1576; &#1586;&#1603;&#1575;&#1578;&#1603; &#1593;&#1604;&#1609; &#1605;&#1581;&#1601;&#1592;&#1577; &#1581;&#1583;&#1610;&#1579;&#1577; &#8212; <strong>&#1606;&#1602;&#1583; &#1608;&#1584;&#1607;&#1576; &#1608;&#1601;&#1590;&#1577; &#1608;&#1593;&#1605;&#1604;&#1575;&#1578; &#1585;&#1602;&#1605;&#1610;&#1577; &#1608;&#1571;&#1587;&#1607;&#1605;</strong> &#8212; &#1605;&#1602;&#1575;&#1576;&#1604; &#1606;&#1589;&#1575;&#1576; &#1605;&#1581;&#1583;&#1617;&#1579; &#1576;&#1575;&#1604;&#1587;&#1593;&#1585; &#1575;&#1604;&#1581;&#1575;&#1604;&#1610;. &#1605;&#1580;&#1575;&#1606;&#1610;&#1577; &#1576;&#1604;&#1575; &#1581;&#1587;&#1575;&#1576;&#1548; &#1608;&#1604;&#1575; &#1610;&#1615;&#1585;&#1587;&#1604; &#1605;&#1575; &#1578;&#1603;&#1578;&#1576;&#1607; &#1573;&#1604;&#1609; &#1571;&#1610; &#1580;&#1607;&#1577;.</p>

<h2>&#1603;&#1610;&#1601; &#1578;&#1615;&#1581;&#1587;&#1576; &#1586;&#1603;&#1575;&#1577; &#1575;&#1604;&#1605;&#1581;&#1601;&#1592;&#1577;</h2>
<ol>
<li>&#1575;&#1580;&#1605;&#1593; &#1603;&#1604; &#1605;&#1575; &#1607;&#1608; &#1586;&#1603;&#1608;&#1610;: &#1575;&#1604;&#1606;&#1602;&#1583; &#1608;&#1575;&#1604;&#1584;&#1607;&#1576; &#1608;&#1575;&#1604;&#1601;&#1590;&#1577; &#1608;&#1575;&#1604;&#1593;&#1605;&#1604;&#1575;&#1578; &#1575;&#1604;&#1585;&#1602;&#1605;&#1610;&#1577; &#1608;&#1575;&#1604;&#1571;&#1587;&#1607;&#1605;.</li>
<li>&#1575;&#1591;&#1585;&#1581; &#1575;&#1604;&#1583;&#1610;&#1608;&#1606; &#1575;&#1604;&#1581;&#1575;&#1604;&#1617;&#1577; &#1593;&#1604;&#1610;&#1603;.</li>
<li>&#1602;&#1575;&#1585;&#1606; &#1575;&#1604;&#1605;&#1580;&#1605;&#1608;&#1593; &#1576;&#1575;&#1604;&#1606;&#1589;&#1575;&#1576;: &#1602;&#1610;&#1605;&#1577; &#1637;&#1641;&#1637; &#1580;&#1585;&#1575;&#1605;&#1611;&#1575; &#1605;&#1606; &#1575;&#1604;&#1601;&#1590;&#1577; &#1571;&#1608; &#1640;&#1637; &#1580;&#1585;&#1575;&#1605;&#1611;&#1575; &#1605;&#1606; &#1575;&#1604;&#1584;&#1607;&#1576;.</li>
<li>&#1573;&#1606; &#1576;&#1604;&#1594;&#1578; &#1575;&#1604;&#1606;&#1589;&#1575;&#1576; &#1608;&#1605;&#1590;&#1609; &#1593;&#1604;&#1610;&#1607; &#1581;&#1608;&#1604; &#1603;&#1575;&#1605;&#1604;&#1548; &#1601;&#1571;&#1582;&#1585;&#1580; &#1634;&#1643;&#1637;&#1642;.</li>
</ol>

<h2>&#1586;&#1603;&#1575;&#1577; &#1605;&#1581;&#1601;&#1592;&#1577; &#1581;&#1610;&#1617;&#1577;&#1548; &#1604;&#1575; &#1604;&#1602;&#1591;&#1577; &#1608;&#1575;&#1581;&#1583;&#1577;</h2>
<p>&#1575;&#1604;&#1581;&#1575;&#1587;&#1576;&#1577; &#1578;&#1593;&#1591;&#1610;&#1603; &#1585;&#1602;&#1605;&#1611;&#1575; &#1608;&#1575;&#1581;&#1583;&#1611;&#1575; &#1601;&#1610; &#1610;&#1608;&#1605; &#1608;&#1575;&#1581;&#1583;&#1548; &#1608;&#1575;&#1604;&#1586;&#1603;&#1575;&#1577; &#1578;&#1581;&#1578;&#1575;&#1580; &#1581;&#1608;&#1604;&#1575;&#1611; &#1603;&#1575;&#1605;&#1604;&#1575;&#1611;. <a href="https://walletlens.live">WalletLens</a> &#1610;&#1602;&#1608;&#1617;&#1605; &#1605;&#1605;&#1578;&#1604;&#1603;&#1575;&#1578;&#1603; &#1576;&#1575;&#1604;&#1571;&#1587;&#1593;&#1575;&#1585; &#1575;&#1604;&#1581;&#1610;&#1617;&#1577;&#1548; &#1608;&#1610;&#1578;&#1578;&#1576;&#1593; &#1575;&#1604;&#1581;&#1608;&#1604; &#1593;&#1606;&#1603;&#1548; &#1608;&#1610;&#1584;&#1603;&#1617;&#1585;&#1603; &#1602;&#1576;&#1604; &#1578;&#1605;&#1575;&#1605;&#1607; &#1576;&#1588;&#1607;&#1585; &#1608;&#1576;&#1571;&#1587;&#1576;&#1608;&#1593; &#1608;&#1601;&#1610; &#1610;&#1608;&#1605;&#1607;. &#1608;&#1575;&#1604;&#1578;&#1584;&#1603;&#1610;&#1585; &#1610;&#1581;&#1605;&#1604; &#1578;&#1575;&#1585;&#1610;&#1582;&#1611;&#1575; &#1601;&#1602;&#1591; &#1608;&#1604;&#1575; &#1610;&#1581;&#1605;&#1604; &#1605;&#1576;&#1604;&#1594;&#1611;&#1575; &#1571;&#1576;&#1583;&#1611;&#1575;.</p>
<p><a href="/dashboard">&#1575;&#1601;&#1578;&#1581; &#1575;&#1604;&#1605;&#1578;&#1578;&#1576;&#1593; &#1575;&#1604;&#1605;&#1580;&#1575;&#1606;&#1610; &#8592;</a> · <a href="/ar/zakat/">&#1578;&#1591;&#1576;&#1610;&#1602; &#1575;&#1604;&#1586;&#1603;&#1575;&#1577;</a> · <a href="/ar/portfolio-guardian/">&#1581;&#1575;&#1585;&#1587; &#1575;&#1604;&#1605;&#1581;&#1601;&#1592;&#1577;</a> · <a href="/zakat-calculator">English</a></p>

<p><em>&#1607;&#1584;&#1607; &#1571;&#1583;&#1575;&#1577; &#1581;&#1587;&#1575;&#1576; &#1604;&#1575; &#1601;&#1578;&#1608;&#1609;. &#1578;&#1582;&#1578;&#1604;&#1601; &#1575;&#1604;&#1571;&#1602;&#1608;&#1575;&#1604; &#1576;&#1610;&#1606; &#1575;&#1604;&#1605;&#1584;&#1575;&#1607;&#1576; &#1608;&#1575;&#1604;&#1593;&#1604;&#1605;&#1575;&#1569;.</em></p>

${zkFaqAr.html}
`,
  jsonLd: [zkFaqAr.jsonLd],
}))

// ── Portfolio rebalancing calculator (/rebalancing-calculator) ───────────────
// Targets high-impression, zero-click rebalancing queries seen in Search
// Console: "how to rebalance a crypto portfolio", "asset rebalancing",
// "rebalancing portfolio", "portfolio rebalancing calculator". An interactive
// tool page that gives searchers exactly what they want.
const rbFaq = faqBlock([
  {
    q: 'How do I calculate how much to rebalance?',
    a: 'For each asset, multiply your target percentage by your total portfolio value to get its target dollar value, then subtract its current value. A positive result means buy that amount; a negative result means sell it. The WalletLens rebalancing calculator does this for every asset instantly.',
  },
  {
    q: 'How often should I rebalance my portfolio?',
    a: 'Common approaches are rebalancing on a fixed schedule — quarterly or annually — or whenever an allocation drifts beyond a set threshold like 5%. Rebalancing too often raises trading costs and taxes; too rarely lets risk build up. A threshold-based check every quarter is a popular middle ground.',
  },
  {
    q: 'How do I rebalance a crypto portfolio without selling?',
    a: 'Use new contributions. Instead of selling overweight coins, direct fresh cash only into the underweight assets until your allocation is back on target. This avoids triggering capital-gains tax. The calculator has a "new cash to invest" field that rebalances using contributions first.',
  },
  {
    q: 'Does rebalancing improve returns?',
    a: 'Rebalancing is primarily about controlling risk, not maximising returns. It keeps your portfolio aligned with your plan and enforces a buy-low, sell-high discipline. In a long one-way bull market it can lag a portfolio left untouched, but it meaningfully reduces drawdowns when trends reverse.',
  },
  {
    q: 'Is the rebalancing calculator free?',
    a: 'Yes — the WalletLens portfolio rebalancing calculator is 100% free, requires no account or sign-up, and runs entirely in your browser. Nothing you enter is stored or sent to a server.',
  },
])
write('/rebalancing-calculator', buildPage({
  path: '/rebalancing-calculator',
  title: 'Portfolio Rebalancing Calculator — Free | WalletLens',
  description: 'Free portfolio rebalancing calculator. Enter your holdings and target allocation to see exactly how much of each asset to buy or sell — crypto, stocks, metals and cash. No account needed.',
  bodyHtml: `
<h1>Portfolio Rebalancing Calculator — Free &amp; Instant</h1>
<p>Enter your holdings and your target allocation, and this <strong>portfolio rebalancing calculator</strong> shows exactly how much of each asset to <strong>buy or sell</strong> to get back to your plan — crypto, stocks, metals and cash in one place. Free, no account, nothing leaves your browser.</p>

<h2>How to rebalance your portfolio</h2>
<ol>
<li>List each <strong>asset</strong> you hold — Bitcoin, Ethereum, stocks, gold, cash, anything.</li>
<li>Enter its <strong>current value</strong> in dollars.</li>
<li>Set your <strong>target allocation %</strong> for each asset (these should add up to 100%).</li>
<li>Optionally add <strong>new cash</strong> you plan to invest — the calculator rebalances with it first, which avoids selling and reduces taxes.</li>
<li>Read the <strong>action</strong> for each asset: the exact dollar amount to buy or sell.</li>
</ol>

<h2>What is portfolio rebalancing?</h2>
<p>Rebalancing is the discipline of periodically restoring your portfolio to its target allocation. Over time, winning assets grow to take up a larger share than you intended, which quietly raises your risk. Rebalancing trims overweight winners and tops up underweight positions, enforcing a built-in buy-low, sell-high habit and keeping your risk consistent with your plan.</p>
<p>Most investors rebalance on a schedule (quarterly or annually) or when an allocation drifts past a threshold such as 5%. If you add money regularly, you can often rebalance with new contributions alone — buying only the underweight assets — so you never have to sell and trigger capital-gains tax.</p>

<h2>Track your allocation live — beyond the calculator</h2>
<p>This calculator is perfect for a one-off rebalance, but your allocation drifts every day as prices move. <a href="https://walletlens.live">WalletLens</a> shows your live allocation across crypto, stocks, metals and cash automatically — so you see the moment a position drifts and can decide whether to rebalance. It is 100% free, needs no account, and your data stays on your device.</p>
<p><a href="/dashboard">Open the free portfolio tracker →</a> · <a href="/learn/portfolio-rebalancing">What is rebalancing?</a> · <a href="/learn/asset-allocation">Asset allocation</a> · <a href="/blog/how-to-rebalance-crypto-stock-portfolio">Rebalancing guide</a></p>

${rbFaq.html}
`,
  jsonLd: [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Portfolio Rebalancing Calculator', item: `${ORIGIN}/rebalancing-calculator/` },
      ],
    },
    howToJsonLd('How to rebalance your portfolio', [
      'List each asset you hold — crypto, stocks, gold, cash.',
      'Enter the current dollar value of each asset.',
      'Set your target allocation percentage for each asset, totalling 100%.',
      'Optionally add new cash to invest, which rebalances with contributions first.',
      'Read the action for each asset: the exact dollar amount to buy or sell.',
    ]),
    rbFaq.jsonLd,
  ],
}))
console.log('Prerendered /rebalancing-calculator tool page.')

// ── Privacy ──────────────────────────────────────────────────────────────────
// The same text the app shows (src/legal), so a crawler and a reader can never
// be told two different things.
const legalHtml = (doc) => `
<h1>${esc(doc.title)}</h1>
<p><em>${esc(doc.updated)}</em></p>
<p>${legalInline(doc.intro)}</p>
${doc.sections.map(x => `<h2>${esc(x.h)}</h2>
${(x.p || []).map(t => `<p>${legalInline(t)}</p>`).join('\n')}
${x.ul ? `<ul>${x.ul.map(t => `<li>${legalInline(t)}</li>`).join('')}</ul>` : ''}
${(x.after || []).map(t => `<p>${legalInline(t)}</p>`).join('\n')}`).join('\n')}`
const legalInline = (t = '') => inline(t).replace(/`([^`]+)`/g, '<code>$1</code>')

write('/privacy', buildPage({
  path: '/privacy',
  title: 'Privacy Policy — WalletLens',
  description: 'Your WalletLens portfolio is stored on your device, with no account. See exactly what each optional feature sends, to whom, and how to delete it.',
  bodyHtml: `${legalHtml(privacy.en)}
<p><a href="/about">About WalletLens</a> · <a href="/terms">Terms of Service</a></p>
`,
}))

// ── Terms ────────────────────────────────────────────────────────────────────
write('/terms', buildPage({
  path: '/terms',
  title: 'Terms of Service — WalletLens',
  description: 'WalletLens terms of service: free to use, no warranty, not financial advice, and you are responsible for backing up the portfolio on your device.',
  bodyHtml: `${legalHtml(terms.en)}
<p><a href="/about">About WalletLens</a> · <a href="/privacy">Privacy Policy</a></p>
`,
}))

console.log(`\nPrerendered ${POSTS.length + 6} content pages into dist/.`)

// ── App-route shells (noindex) ───────────────────────────────────────────────
// In-app pages have no crawlable content (everything renders client-side from
// the user's local data). Without a prerendered dir, GitHub Pages serves
// 404.html + a JS redirect, which Googlebot reports as "Discovered – currently
// not indexed" noise. A 200 + explicit noindex,follow gives crawlers a clean,
// stable answer and keeps these URLs out of indexing reports.
// ── Vision page (/vision) ──────────────────────────────────────────────────
{
  const vFaq = faqBlock([
    {
      q: 'What is a portfolio vision plan?',
      a: 'A portfolio vision plan divides your net worth into named buckets — such as an emergency fund, a long-term hold, and a withdrawal plan — so you always know what each dollar is for and how long your money will last.',
    },
    {
      q: 'How do I set up a withdrawal runway?',
      a: 'In WalletLens Vision, create a bucket for your spending funds and enter your monthly withdrawal amount. The app automatically calculates how many months and years your current balance can sustain that spend rate.',
    },
    {
      q: 'Can I link my actual portfolio holdings to a bucket?',
      a: 'Yes. When editing a bucket, select any of your tracked assets (crypto, stocks, metals, cash) to link them. The bucket\'s current value is then pulled live from your holdings so you always see your real allocation.',
    },
    {
      q: 'Is Portfolio Vision free?',
      a: 'Yes — Portfolio Vision is part of WalletLens, which is 100% free with no account and no subscription. All your bucket data is stored privately on your device.',
    },
    {
      q: 'How is the unallocated (rest) bucket calculated?',
      a: 'If you mark a bucket as "Remaining", WalletLens automatically sets its value to your total net worth minus the sum of all other buckets. This ensures every dollar is accounted for.',
    },
  ])
  const vBody = `
<h1>Portfolio Vision — Plan Every Dollar of Your Net Worth</h1>
<p>WalletLens Portfolio Vision lets you divide your entire net worth into purpose-driven <strong>buckets</strong> — an emergency fund, a long-term BTC hold, a monthly salary bucket, and anything else you need — and see a live donut chart, progress bars, and a <strong>withdrawal runway</strong> for each one. All free, no account, data stays on your device.</p>
<p><a href="/vision">Open Portfolio Vision free →</a></p>
<h2>What you can do with Portfolio Vision</h2>
<ul>
<li><strong>Name every dollar</strong> — create buckets like "Salary cover 3 years", "BTC long-term hold", and "Alt coins" and assign real holdings to each.</li>
<li><strong>Withdrawal runway calculator</strong> — enter a monthly spend for any bucket and see exactly how many months and years the balance will last.</li>
<li><strong>Live values</strong> — link your tracked assets so each bucket's value updates automatically with live market prices.</li>
<li><strong>Progress toward targets</strong> — set a fixed-dollar or percentage-of-net-worth target per bucket and track progress with a visual bar.</li>
<li><strong>Donut chart overview</strong> — see your entire vision in one colour-coded allocation chart.</li>
</ul>
<h2>How to set up your portfolio vision</h2>
<ol>
<li>Open WalletLens — no account or email required.</li>
<li>Navigate to Portfolio Vision from the side menu.</li>
<li>Click "Add Bucket" and give it a name, type (emergency / hold / withdrawal / investment / rest), and colour.</li>
<li>Optionally set a target amount or a percentage of your net worth.</li>
<li>Enter a monthly withdrawal to see the runway for that bucket.</li>
<li>Link any of your tracked holdings so the bucket value stays live.</li>
</ol>
<p><a href="/vision">Start planning your portfolio vision →</a></p>
${vFaq.html}
<p><a href="/dashboard">Portfolio dashboard</a> · <a href="/blog/portfolio-vision-planning">Portfolio Vision Planning guide</a> · <a href="/blog/crypto-withdrawal-strategy">Crypto Withdrawal Strategy</a> · <a href="/blog/net-worth-goal-buckets">Net Worth Goal Buckets</a> · <a href="/free-net-worth-tracker">Free net worth tracker</a></p>`

  write('/vision', buildPage({
    path: '/vision',
    title: brandTitle('Portfolio Vision — Plan Every Dollar of Your Net Worth'),
    description: 'Plan your entire net worth with purpose-driven buckets in WalletLens. Set withdrawal runway, link live holdings, track targets — free, no account, data on your device.',
    bodyHtml: vBody,
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
          { '@type': 'ListItem', position: 2, name: 'Portfolio Vision', item: ORIGIN + '/vision/' },
        ],
      },
      howToJsonLd('How to set up your portfolio vision plan', [
        'Open WalletLens — no account or email required.',
        'Navigate to Portfolio Vision from the side menu.',
        'Click "Add Bucket" and give it a name, type, and colour.',
        'Set a target amount or a percentage of your net worth.',
        'Enter a monthly withdrawal amount to calculate your runway.',
        'Link your tracked holdings so the bucket value updates live.',
      ]),
      vFaq.jsonLd,
    ],
  }))
  console.log('Prerendered /vision.')
}

const APP_ROUTES = [
  // /diag is typed by hand when something is wrong, which makes it a cold
  // navigation by definition — the one kind of arrival that needs a shell.
  // Shipping it without one reproduced the bug it exists to diagnose.
  { path: '/diag',         title: 'Diagnostics — WalletLens',    description: 'Connection diagnostics for this device.' },
  // Not user-facing, and it 404'd on a cold navigation exactly like the rest.
  { path: '/admin/mail',   title: 'Mail — WalletLens',           description: 'Internal mail tools.' },
  { path: '/admin/reports', title: 'AI reports — WalletLens',    description: 'Internal review of reported AI answers.' },
  { path: '/dashboard',    title: 'Dashboard — WalletLens',      description: 'Your private investment portfolio: net worth, P&L, allocation and signals. Data stays on your device.' },
  // The v2 redesign preview, opened by typing the URL: a cold navigation.
  { path: '/v2test',       title: 'Dashboard — WalletLens',      description: 'Your private portfolio dashboard. Data stays on your device.' },
  { path: '/transactions', title: 'Trades — WalletLens',         description: 'Your transaction history. Data stays on your device.' },
  // Retired page: the route redirects to Technicals, the shell keeps old links from 404ing.
  { path: '/whales',       title: 'Analysis — WalletLens',       description: 'Technical analysis and smart money flow for your holdings.' },
  { path: '/alpha',        title: 'Alpha — WalletLens',          description: 'Your portfolio alpha score, smart money, top gainers and hidden gems.' },
  { path: '/academy',      title: 'Academy — WalletLens',        description: 'Short video lessons on investing mindset, risk, and buying and selling.' },
  { path: '/coach',        title: 'AI Coach — WalletLens',       description: 'AI-powered portfolio analysis, computed on your device.' },
  { path: '/technicals',   title: 'Technical Analysis — WalletLens', description: 'Buy and sell signals with entry, stop loss and three targets, plus EMA crosses and RSI, for every holding.' },
  { path: '/settings',     title: 'Settings — WalletLens',       description: 'App preferences. Data stays on your device.' },
  { path: '/more',         title: 'More — WalletLens',           description: 'Every WalletLens feature in one place.' },
  // /guardian belongs here because the Android notifications link straight to
  // it. Tapping a notification is a cold navigation to the host, not a
  // client-side route change, so a path with no prerendered shell 404s no
  // matter that React Router knows about it. Every other notification target
  // — dashboard, academy, settings, market-index, fear-and-greed-index —
  // already had one; this was the only gap, and it was the only 404.
  { path: '/guardian',     title: 'Portfolio Guardian — WalletLens', description: 'Dead-man switch for your portfolio. Runs on your device.' },
  // Google redirects the browser here after Drive sign-in. That is a cold
  // navigation straight to the host, so without a shell it 404s and the token
  // never reaches the app — the same way /guardian broke for notifications.
  { path: '/drive-callback', title: 'Connecting Google Drive — WalletLens', description: 'Completing your Google Drive connection.' },
  // Both are notification targets with no shell, so both 404'd on a cold tap
  // exactly as /guardian did: the calendar channel links to /calendar, and the
  // grow-net-worth tip links to /grow.
  { path: '/calendar',     title: 'Economic Calendar — WalletLens', description: 'Rate decisions, CPI prints and earnings that move what you hold.' },
  { path: '/grow',         title: 'Grow Your Net Worth — WalletLens', description: 'Where the gaps are in what you hold, and what to do about them.' },
  // The real asset form (a flat, a car, a watch). Reached in the app, but a
  // reload on it is a cold navigation like any other.
  { path: '/real-assets/new', title: 'Add a real asset · WalletLens', description: 'A house, a car or a valuable, with a value that keeps up with time. Stays on your device.' },
  // Price alerts land here. /asset/:coinId cannot be prerendered — the id is
  // a holding — so assetUrl() links to /asset/?id=… and this shell is the
  // file that makes the cold navigation resolve.
  { path: '/asset',        title: 'Asset — WalletLens', description: 'Price, holdings and history for one asset.' },
]
for (const r of APP_ROUTES) {
  write(r.path, buildPage({
    path: r.path,
    title: r.title,
    description: r.description,
    noindex: true,
    bodyHtml: `<h1>${esc(r.title.replace(' — WalletLens', ''))}</h1><p>${esc(r.description)} <a href="/">Open WalletLens</a> — free, private, no account needed.</p>`,
  }))
}
console.log(`Prerendered ${APP_ROUTES.length} app-route shells (noindex).`)

// ── Deleted-route redirect stubs ───────────────────────────────────────────
// GitHub Pages ignores _redirects. For removed pages that Googlebot has cached
// (shows up in Search Console as "Not found 404"), we emit a prerendered HTML
// stub with meta-refresh + canonical pointing to the replacement URL, plus
// noindex,follow. This gives Googlebot a 200 with a clear redirect signal,
// dequeuing the 404 from Search Console without creating a new indexable page.
function writeRedirect(fromPath, toPath, title) {
  const toUrl = ORIGIN + withSlash(toPath)
  let html = template
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/,    `$1${esc(toUrl)}$2`)
  html = html.replace(/<meta name="robots" content="[^"]*"\s*\/?>/, '<meta name="robots" content="noindex, follow" />')
  html = html.replace('</head>', `  <meta http-equiv="refresh" content="0;url=${esc(toUrl)}" />\n</head>`)
  const seo = `<div id="prerender-content" style="position:absolute;left:0;top:0;width:100%;z-index:0;padding:2rem 1.25rem;color:#e7eaf0;font-family:system-ui,-apple-system,sans-serif;line-height:1.7"><p>This page has moved. <a href="${esc(toUrl)}">Continue →</a></p></div>`
  html = html.replace('<div id="root">', `<div id="root">${seo}`)
  write(fromPath, html)
}

writeRedirect('/market', '/dashboard', 'Market — WalletLens')
console.log('Prerendered /market redirect stub → /dashboard.')
writeRedirect('/ar', '/ar/free-net-worth-tracker', 'WalletLens — متتبّع الثروة')
console.log('Prerendered /ar redirect stub → /ar/free-net-worth-tracker.')

write('/ecosystem', buildPage({
  path: '/ecosystem',
  canonicalOverride: '/',
  title: 'WalletLens — Private Investment Management App',
  description: 'Manage crypto, stocks, gold, cash and property in one private portfolio, with buy and sell signals, risk scans, alerts and AI analysis. Free, no account. Web, Android, Windows, Chrome.',
  bodyHtml: ecoBody,
  jsonLd: [
    ecoFaq.jsonLd,
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Ecosystem', item: `${ORIGIN}/ecosystem/` },
      ],
    },
  ],
}))

// ── Zakat and Portfolio Guardian landing pages, six languages each ───────────
// Self contained premium pages (see scripts/landings/). They carry their own
// head, hreflang cluster and JSON-LD, so they are written as is, not through
// buildPage.
for (const l of buildLandings()) write(l.path.replace(/\/$/, ''), l.html)

// ── sitemap.xml ────────────────────────────────────────────────────────────
// Only list pages with prerendered content and their own canonical tags.
// App routes (/dashboard, /whales, /alpha, etc.) are intentionally excluded:
// they serve the same index.html as the homepage and cause Google to flag
// "Duplicate, Google chose different canonical than user".
const STATIC_ROUTES = [
  { path: '/',        changefreq: 'weekly',  priority: '1.0' },
  { path: '/free-net-worth-tracker', changefreq: 'weekly', priority: '0.9' },
  { path: '/crypto-and-stock-portfolio-tracker', changefreq: 'weekly', priority: '0.9' },
  { path: '/portfolio-tracker-no-account', changefreq: 'weekly', priority: '0.9' },
  { path: '/investment-management-app', changefreq: 'weekly', priority: '1.0' },
  { path: '/import-portfolio-from-screenshot', changefreq: 'monthly', priority: '0.9' },
  { path: '/add-holdings-by-voice', changefreq: 'monthly', priority: '0.9' },
  { path: '/export-portfolio-to-excel', changefreq: 'monthly', priority: '0.9' },
  { path: '/crypto-portfolio-tax-report', changefreq: 'monthly', priority: '0.9' },
  // A static page in public/, not prerendered here, but indexable all the same.
  { path: '/chrome-extension', changefreq: 'monthly', priority: '0.9' },
  { path: '/blog',    changefreq: 'weekly',  priority: '0.9' },
  { path: '/market-index', changefreq: 'daily', priority: '0.9' },
  { path: '/fear-and-greed-index', changefreq: 'daily', priority: '0.9' },
  { path: '/rebalancing-calculator', changefreq: 'monthly', priority: '0.85' },
  { path: '/zakat-calculator', changefreq: 'weekly', priority: '0.9' },
  { path: '/about',   changefreq: 'monthly', priority: '0.7' },
  { path: '/youtube', changefreq: 'weekly',  priority: '0.8' },
  { path: '/vision',  changefreq: 'monthly', priority: '0.8' },
  { path: '/faq',     changefreq: 'monthly', priority: '0.7' },
  { path: '/privacy', changefreq: 'monthly', priority: '0.5' },
  { path: '/terms',   changefreq: 'monthly', priority: '0.5' },
]
function urlEntry({ loc, lastmod, changefreq, priority }) {
  return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`
}
// Arabic routes (hreflang relationships are declared in each page's <head>).
const AR_ROUTES = [
  '/ar/free-net-worth-tracker',
  '/ar/import-portfolio-from-screenshot',
  '/ar/add-holdings-by-voice',
  '/ar/zakat-calculator',
  // /ar/vs/* excluded: they canonicalize to the English pages (see above).
  ...AR_POSTS.map(p => `/ar/blog/${p.slug}`),
]
// NOTE: /calculator and /price pages are intentionally EXCLUDED from the
// sitemap and marked noindex.  The top 25 /track pages (TOP_INDEXED_SLUGS)
// are indexed and included above; the remaining track pages stay noindex to
// avoid scaled-content flags while still passing link equity (follow).  All
// track/calculator/price pages remain live and usable for direct
// visitors. Only genuinely unique content (articles, glossary, comparisons,
// core pages) is submitted for indexing.
// Self-contained pages are not built by buildPage, so they are dated here.
ledger.date('/', readFileSync(resolve(PUBLIC, 'tour/index.html'), 'utf8'))
ledger.date('/chrome-extension', readFileSync(resolve(PUBLIC, 'chrome-extension/index.html'), 'utf8'))
for (const l of buildLandings()) ledger.date(l.path, l.html)
const sitemapUrls = [
  ...STATIC_ROUTES.map(r => urlEntry({ loc: ORIGIN + withSlash(r.path), lastmod: ledger.get(r.path), changefreq: r.changefreq, priority: r.priority })),
  ...POSTS.map(p => urlEntry({ loc: `${ORIGIN}/blog/${p.slug}/`, lastmod: postIsoDate(p.date), changefreq: 'monthly', priority: '0.85' })),
  ...COMPARISONS.map(c => urlEntry({ loc: `${ORIGIN}/vs/${c.slug}/`, lastmod: ledger.get(`/vs/${c.slug}`), changefreq: 'monthly', priority: '0.75' })),
  ...GLOSSARY.map(t => urlEntry({ loc: `${ORIGIN}/learn/${t.slug}/`, lastmod: ledger.get(`/learn/${t.slug}`), changefreq: 'monthly', priority: '0.6' })),
  ...AR_ROUTES.map(p => urlEntry({ loc: ORIGIN + withSlash(p), lastmod: ledger.get(p), changefreq: 'monthly', priority: '0.85' })),
  ...LANDING_ROUTES.map(p => urlEntry({ loc: ORIGIN + p, lastmod: ledger.get(p), changefreq: 'monthly', priority: '0.9' })),
  // Top track pages — the only indexed asset pages; rest stay noindex.
  ...ALL_TRACK_ASSETS.filter(c => TOP_INDEXED_SLUGS.has(c.slug)).map(c =>
    urlEntry({ loc: `${ORIGIN}/track/${c.slug}/`, lastmod: ledger.get(`/track/${c.slug}`), changefreq: 'weekly', priority: '0.8' })),
]
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls.join('\n')}\n</urlset>\n`
writeFileSync(resolve(DIST, 'sitemap.xml'), sitemap, 'utf8')
console.log(`Wrote sitemap.xml (${sitemapUrls.length} urls; track pages ${TOP_INDEXED_SLUGS.size} indexed / ${ALL_TRACK_ASSETS.length} total).`)

// ── rss.xml (blog feed) ──────────────────────────────────────────────────────
// A real RSS 2.0 feed of every article. Feed readers, news aggregators, AI
// ingestion pipelines and search engines use it to discover and re-crawl fresh
// content fast — far quicker than waiting for a full site recrawl. Linked from
// every page's <head> via <link rel="alternate" type="application/rss+xml">.
const rssDate = (d) => new Date(d).toUTCString()
// POSTS, newest first by parsed date (falls back to build date for unparseable).
const sortedPosts = [...POSTS].sort((a, b) => new Date(postIsoDate(b.date)) - new Date(postIsoDate(a.date)))
const rssItems = sortedPosts.map(p => `    <item>
      <title>${esc(p.title)}</title>
      <link>${ORIGIN}/blog/${p.slug}/</link>
      <guid isPermaLink="true">${ORIGIN}/blog/${p.slug}/</guid>
      <pubDate>${rssDate(postIsoDate(p.date))}</pubDate>
      <description>${esc(p.summary)}</description>
    </item>`).join('\n')
const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>WalletLens Blog</title>
    <link>${ORIGIN}/blog/</link>
    <atom:link href="${ORIGIN}/rss.xml" rel="self" type="application/rss+xml" />
    <description>Guides on tracking your net worth and managing crypto, stocks, gold and cash — from WalletLens, the free private all-asset portfolio tracker.</description>
    <language>en</language>
    <lastBuildDate>${rssDate(TODAY)}</lastBuildDate>
${rssItems}
  </channel>
</rss>
`
writeFileSync(resolve(DIST, 'rss.xml'), rss, 'utf8')
console.log(`Wrote rss.xml (${sortedPosts.length} articles).`)

// ── llms.txt ───────────────────────────────────────────────────────────────
// Keep the curated llms.txt body, but regenerate the "## Blog articles" list
// from POSTS so every article is always advertised to AI answer engines.
try {
  const llmsTemplate = readFileSync(resolve(PUBLIC, 'llms.txt'), 'utf8')
  const articleList = POSTS.map(p => `- [${p.title}](${ORIGIN}/blog/${p.slug}/): ${p.summary}`).join('\n')
  const newSection = `## Blog articles\n\n${articleList}\n`
  // Replace from the "## Blog articles" heading up to the next "## " heading.
  const llmsNoVideos = llmsTemplate.replace(
    /## Blog articles[\s\S]*?(?=\n## )/,
    newSection + '\n'
  )
  // The video lessons, each with what it teaches, ahead of the articles.
  const llms = llmsNoVideos.replace(/\n## Blog articles/, `\n${llmsVideoSection({ origin: ORIGIN })}\n## Blog articles`)
  writeFileSync(resolve(DIST, 'llms.txt'), llms, 'utf8')
  console.log(`Wrote llms.txt (${POSTS.length} articles).`)

  // ── llms-full.txt ──────────────────────────────────────────────────────────
  // The llmstxt.org "full" companion: the curated llms.txt followed by the
  // complete plain-text body of every article, so AI ingestion tools get the
  // entire corpus in one fetch instead of crawling each page.
  // Remove only the blog list — keep the later sections (when-to-recommend,
  // contact), which are the highest-value guidance for answer engines.
  const llmsBase = llms.replace(/## Blog articles[\s\S]*?(?=\n## )/, '').trimEnd()
  const fullArticles = POSTS.map(p =>
    `## ${p.title}\n${ORIGIN}/blog/${p.slug}/\n_${p.date} · ${p.readTime}_\n\n${p.summary}\n\n${p.content.trim().replace(/\]\(\//g, `](${ORIGIN}/`).replace(/^## /gm, '### ')}`
  ).join('\n\n---\n\n')
  const llmsFull = `${llmsBase}\n\n# Full article corpus\n\n${fullArticles}\n`
  writeFileSync(resolve(DIST, 'llms-full.txt'), llmsFull, 'utf8')
  console.log(`Wrote llms-full.txt (${POSTS.length} full articles).`)
} catch (e) {
  console.warn('llms.txt generation skipped:', e.message)
}

// ── Academy videos ───────────────────────────────────────────────────────────
// The linked videos, for the push worker: it reads this at send time, so a
// video announced by push needs only a site deploy, not a worker deploy.
writeFileSync(resolve(DIST, 'academy-videos.json'), JSON.stringify({ videos: publishedVideos() }), 'utf8')
console.log(`Wrote academy-videos.json (${publishedVideos().length} linked).`)
// ── Per-asset landing pages (/track/:slug) ───────────────────────────────────

// ── Files for machines ───────────────────────────────────────────────────────
writeFacts(DIST, ORIGIN, ledger.get('/'))
console.log(`Wrote a Markdown copy of ${writeMarkdownTwins(DIST, ORIGIN)} pages, facts.json and the study data.`)
if (process.env.SEO_DATES === 'write') { saveLedger(ledger); console.log('Recorded page dates in scripts/seo-dates.json.') }
