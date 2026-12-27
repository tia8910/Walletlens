import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { aiEngine } from './aiReferral'
import { COMPARISONS, comparisonFaqs } from './data/comparisons'
import { ARAB_PAGE, ARAB_MARKETS } from './data/arabMarkets'
import { changedSince, KEY } from '../scripts/indexNow.mjs'
import { redirectRules, homePage } from '../scripts/retireOldSite.mjs'

describe('AI referrals', () => {
  it('names the assistant and nothing else', () => {
    expect(aiEngine('https://chatgpt.com/')).toBe('chatgpt')
    expect(aiEngine('', '?utm_source=chatgpt.com')).toBe('chatgpt')
    expect(aiEngine('https://www.perplexity.ai/search/my-private-question')).toBe('perplexity')
    expect(aiEngine('https://copilot.microsoft.com/')).toBe('copilot')
    expect(aiEngine('https://gemini.google.com/app')).toBe('gemini')
  })
  it('ignores ordinary sites and lookalikes', () => {
    for (const r of ['', 'https://www.google.com/', 'https://notchatgpt.com/', 'https://chatgpt.com.evil.io/']) expect(aiEngine(r)).toBeNull()
  })
})

describe('comparisons', () => {
  it('says when a price was checked and where', () => {
    for (const c of COMPARISONS.filter(c => /\$|€/.test(c.rows.find(r => r.feature === 'Price').them))) {
      expect(c.checked, c.slug).toBeTruthy()
      expect(c.source.url, c.slug).toMatch(/^https:\/\//)
    }
  })
  it('says when to pick the other one, on the page and in its FAQ', () => {
    for (const c of COMPARISONS.filter(c => c.source)) {
      expect(c.pickThem.length, c.slug).toBeGreaterThan(1)
      expect(comparisonFaqs(c).some(f => f.q.includes('instead')), c.slug).toBe(true)
    }
  })
})

describe('Arab markets page', () => {
  it('names only markets the app prices, in both languages', () => {
    expect(ARAB_MARKETS.every(m => m?.stocks.length)).toBe(true)
    for (const l of ['en', 'ar']) for (const m of ARAB_MARKETS) expect(ARAB_PAGE[l].body).toContain(m.stocks[0].name)
  })
})

describe('IndexNow', () => {
  it('serves its key file and sends only pages that changed', () => {
    expect(existsSync(`public/${KEY}.txt`) && readFileSync(`public/${KEY}.txt`, 'utf8')).toBe(KEY)
    const xml = '<url><loc>https://walletlens.live/a/</loc><lastmod>2026-12-27</lastmod></url><url><loc>https://walletlens.live/b/</loc><lastmod>2026-01-01</lastmod></url>'
    expect(changedSince(xml, '2026-12-25')).toEqual(['https://walletlens.live/a/'])
  })
})

describe('the old address', () => {
  const xml = ['/', '/about/', '/vision/', '/blog/x/', '/ar/zakat/'].map(p => `<loc>https://walletlens.live${p}</loc>`).join('')
  const rules = redirectRules(xml)
  it('sends articles to walletlens.live', () => {
    expect(rules).toContain('/blog/* https://walletlens.live/blog/:splat 301')
    expect(rules).toContain('/about/ https://walletlens.live/about/ 301')
  })
  it('never redirects the app, where a portfolio may be saved', () => {
    const from = rules.map(r => r.split(' ')[0])
    for (const p of ['/', '/*', '/dashboard', '/settings', '/backup', '/transactions', '/vision']) expect(from).not.toContain(p)
  })
  it('only moves a visitor on when nothing is saved', () => {
    const script = homePage().match(/<script>([\s\S]*?)<\/script>/)[1]
    const run = (saved) => {
      let to = null
      new Function('localStorage', 'location', script)({ getItem: () => saved }, { replace: u => { to = u }, search: '', hash: '' })
      return to
    }
    expect(run(null)).toBe('https://walletlens.live/')
    expect(run('[]')).toBe('https://walletlens.live/')
    expect(run('[{"id":1}]')).toBeNull()
    expect(run('broken')).toBeNull()
  })
})
