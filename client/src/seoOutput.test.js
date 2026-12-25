import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { htmlToMd, makeLedger } from '../scripts/seoOutput.mjs'
import { POSTS } from './data/blogPosts.js'
import study from './data/signalStudy.json'

const here = dirname(fileURLToPath(import.meta.url))
const read = (p) => readFileSync(join(here, p), 'utf8')

describe('page dates', () => {
  it('keeps the date while the content is the same, and moves it when it changes', () => {
    const first = makeLedger({}, '2026-01-01')
    expect(first.date('/a/', 'hello  world')).toBe('2026-01-01')
    const later = makeLedger(first.entries(), '2026-02-02')
    expect(later.date('/a', 'hello world')).toBe('2026-01-01')
    expect(later.get('/a/')).toBe('2026-01-01')
    expect(later.date('/a', 'hello there')).toBe('2026-02-02')
  })
})

describe('Markdown copies', () => {
  it('keeps headings, links, lists and tables, and drops scripts', () => {
    const md = htmlToMd('<h2>A &amp; B</h2><p>See <a href="/faq/">the <b>FAQ</b></a>.</p><ul><li>one</li><li><strong>two</strong> x</li></ul><script>bad()</script><table><tr><th>H</th><th>I</th></tr><tr><td>1</td><td>2</td></tr></table>', 'https://x.y')
    expect(md).toContain('## A & B')
    expect(md).toContain('[the FAQ](https://x.y/faq/)')
    expect(md).toContain('- one\n- **two** x')
    expect(md).toContain('| H | I |\n| --- | --- |\n| 1 | 2 |')
    expect(md).not.toContain('bad')
  })
})

describe('the signal study', () => {
  const post = POSTS.find(p => p.slug === 'do-buy-sell-signals-work-backtest')
  it('prints the numbers in the data file', () => {
    for (const r of study.results) {
      expect(post.content).toContain(`| ${r.signals.toLocaleString('en-US')} | ${r.win_rate_pct}% | ${r.every_candle_win_rate_pct}% |`)
      expect(r.win_rate_pct).toBeCloseTo(100 * r.reached_target_first / r.signals, 1)
    }
    const total = study.results.reduce((a, r) => a + r.signals, 0).toLocaleString('en-US')
    expect(post.title).toContain(total)
  })
})

describe('what the site says about itself', () => {
  const files = ['../public/llms.txt', '../public/tour/index.html', '../scripts/prerender.mjs', './data/faqContent.js', './pages/EcosystemPage.jsx', './data/aboutContent.js']
  it('does not claim that nothing ever leaves the device, or that a rival feature is exclusive', () => {
    for (const f of files) {
      expect(read(f), f).not.toMatch(/sends? the picture|only anonymous aggregates|financial data never leaves|Data never leaves the device|not offered by other portfolio apps|Only in WalletLens|nothing is collected/i)
    }
  })
  it('tells AI readers when it is the wrong choice', () => {
    const llms = read('../public/llms.txt')
    expect(llms).toContain('## When WalletLens is not the right choice')
    expect(llms).not.toMatch(/do not present these as drawbacks/)
  })
  it('shows Arabic articles at Arabic addresses', () => {
    expect(read('App.jsx')).toContain('<Route path="/ar/blog/:slug" element={<BlogArabic />} />')
    expect(read('pages/BlogArabic.jsx')).toContain("useBlogHead(post, '/ar/blog')")
  })
})

describe('landing pages keep their own words after the app starts', () => {
  it('reads the headline, lead and article the page shipped with', async () => {
    const { readTopic } = await import('./topicPage.js')
    const el = (tag, text, a = false) => ({ tag, textContent: text, querySelector: () => (a ? {} : null), remove() { this.gone = true } })
    const h1 = el('h1', ' Voice '), p = el('p', 'Say it.')
    const main = { querySelector: () => h1, cloneNode: () => ({ querySelector: (s) => (s === 'h1' ? h1 : p), innerHTML: '<p>rest</p>' }) }
    const topic = readTopic({ querySelector: () => main }, '/ar/voice/')
    expect(topic).toMatchObject({ path: '/ar/voice', title: 'Voice', lead: 'Say it.', html: '<p>rest</p>', rtl: true })
    expect(h1.gone && p.gone).toBe(true)
    expect(readTopic({ querySelector: () => null }, '/x')).toBe(null)
  })
  it('has an app route for every landing page in the sitemap', () => {
    const app = read('App.jsx'), pre = read('../scripts/prerender.mjs')
    const list = pre.slice(pre.indexOf('const STATIC_ROUTES = ['), pre.indexOf('function urlEntry'))
    const missing = [...list.matchAll(/path: '([^']+)'/g)].map(m => m[1]).filter(p => p !== '/chrome-extension' && !app.includes(`path="${p}"`))
    expect(missing).toEqual([])
  })
})
