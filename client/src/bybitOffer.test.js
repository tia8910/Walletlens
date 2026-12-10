import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  bybitAllowed, restrictedZone, stripHidden, hideStrip, STRIP_SNOOZE_MS, BYBIT_URL, BYBIT_STOCKS_URL, bybitUrl, pickedCrypto,
  validBonus, currentBonus, applyRemote, BYBIT_BONUS, pickedOffer,
} from './bybitOffer'
import { DEVICE_ONLY_KEYS } from './backupCore'

const here = dirname(fileURLToPath(import.meta.url))
const read = (p) => readFileSync(join(here, p), 'utf8')

describe('where the Bybit offer may appear', () => {
  it('uses the WalletLens partner link', () => {
    expect(BYBIT_URL).toBe('https://partner.bybit.com/b/WALLETLENS')
  })

  it('stays hidden where Bybit does not serve or may not be promoted', () => {
    for (const z of ['Europe/London', 'America/New_York', 'US/Pacific', 'America/Indiana/Indianapolis',
      'America/Toronto', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tehran']) {
      expect(restrictedZone(z), z).toBe(true)
      expect(bybitAllowed({ zone: z, remote: true }), z).toBe(false)
    }
  })

  it('shows elsewhere once the site switch is on', () => {
    for (const z of ['Africa/Cairo', 'Europe/Berlin', 'Asia/Dubai', 'Asia/Kolkata']) {
      expect(bybitAllowed({ zone: z, remote: true }), z).toBe(true)
    }
  })

  it('fails closed until the site switch says on', () => {
    expect(bybitAllowed({ zone: 'Africa/Cairo', remote: false })).toBe(false)
  })

  it('ships with the switch on, and never serves it stale', () => {
    expect(JSON.parse(read('../public/offers.json')).enabled).toBe(true)
    expect(read('../public/_headers')).toMatch(/\/offers\.json\n\s+Content-Type: application\/json\n(\s+! Cache-Control\n)?\s+Cache-Control: no-cache/)
  })
})

describe('the holdings strip', () => {
  beforeEach(() => localStorage.clear())

  it('hides for 30 days once dismissed, then returns', () => {
    const now = 1_700_000_000_000
    expect(stripHidden(now)).toBe(false)
    hideStrip(now)
    expect(stripHidden(now + STRIP_SNOOZE_MS - 1)).toBe(true)
    expect(stripHidden(now + STRIP_SNOOZE_MS + 1)).toBe(false)
  })

  it('keeps its state on this device, out of the backup', () => {
    expect(DEVICE_ONLY_KEYS).toContain('wl_bybit_strip_hidden_until')
    expect(DEVICE_ONLY_KEYS).toContain('wl_offers_remote')
  })
})

describe('the bonus amount', () => {
  beforeEach(() => localStorage.clear())

  it('comes from the switch file, so a new prize needs no release', () => {
    expect(currentBonus()).toBe(BYBIT_BONUS)
    applyRemote({ enabled: true, bybit: { bonus: '$30' } })
    expect(currentBonus()).toBe('$30')
    applyRemote({ enabled: true, bybit: { bonus: '50 USDT' } })
    expect(currentBonus()).toBe('50 USDT')
  })

  it('goes back to the default when the file drops it', () => {
    applyRemote({ enabled: true, bybit: { bonus: '$30' } })
    applyRemote({ enabled: true })
    expect(currentBonus()).toBe(BYBIT_BONUS)
  })

  it('accepts only a plain amount, and keeps the last good one otherwise', () => {
    for (const ok of ['$20', '€25', '£10', '$12.50', '100 USDT', '30USDC']) expect(validBonus(ok), ok).toBe(ok)
    for (const bad of ['free money', '$20 guaranteed', '<b>$20</b>', '', 20, null, '$1234567'])
      expect(validBonus(bad), String(bad)).toBeNull()
    applyRemote({ enabled: true, bybit: { bonus: '$30' } })
    applyRemote({ enabled: true, bybit: { bonus: 'free money!!' } })
    expect(currentBonus()).toBe('$30')
  })

  it('is read by every placement rather than written into it', () => {
    const c = read('components/BybitOffer.jsx')
    expect(c).not.toMatch(/\$20/)
    // The crypto card, the stocks card, the strip and the Home popup all
    // word the reward as Welcome Gifts rather than an amount.
    expect(c.match(/const bonus = t\('byGift'\)/g)).toHaveLength(4)
    expect(JSON.parse(read('../public/offers.json')).bybit.bonus).toBe('$20')
    expect(DEVICE_ONLY_KEYS).toContain('wl_bybit_bonus')
  })
})

describe('the interest picker', () => {
  beforeEach(() => localStorage.clear())

  it('counts only an explicit crypto choice', () => {
    expect(pickedCrypto()).toBe(false)
    localStorage.setItem('wl_interests', JSON.stringify([]))
    expect(pickedCrypto()).toBe(false)
    localStorage.setItem('wl_interests', JSON.stringify(['stocks', 'metals']))
    expect(pickedCrypto()).toBe(false)
    localStorage.setItem('wl_interests', JSON.stringify(['stocks', 'crypto']))
    expect(pickedCrypto()).toBe(true)
  })

  it('puts the strip on the dashboard for them, once, even with no crypto held', () => {
    const d = read('pages/Dashboard.jsx')
    expect(d).toMatch(/<BybitInterestStrip holdsCrypto=\{enriched\.some\(h => categorizeAsset\(h\) === 'crypto'\)\} holdsStocks=\{enriched\.some\(h => categorizeAsset\(h\) === 'stocks'\)\} holdsMetals=\{enriched\.some\(h => categorizeAsset\(h\) === 'metals'\)\} \/>/)
    // Holding crypto or stocks moves it under that list rather than showing it twice.
    expect(read('components/BybitOffer.jsx')).toMatch(/if \(holdsCrypto \|\| holdsStocks \|\| holdsMetals \|\| !picked\) return null/)
  })
})

describe('tokenized stocks', () => {
  beforeEach(() => localStorage.clear())

  it('are offered to people who picked stocks or ETFs, crypto first when both', () => {
    expect(pickedOffer()).toBeNull()
    localStorage.setItem('wl_interests', JSON.stringify(['cash']))
    expect(pickedOffer()).toBeNull()
    localStorage.setItem('wl_interests', JSON.stringify(['gold']))
    expect(pickedOffer()).toBe('metals')
    localStorage.setItem('wl_interests', JSON.stringify(['gold', 'stocks']))
    expect(pickedOffer()).toBe('stocks')
    localStorage.setItem('wl_interests', JSON.stringify(['etfs']))
    expect(pickedOffer()).toBe('stocks')
    localStorage.setItem('wl_interests', JSON.stringify(['stocks', 'crypto']))
    expect(pickedOffer()).toBe('crypto')
  })

  it('sit on stock pages and in Technical Analysis for a stock', () => {
    const a = read('pages/AssetDetail.jsx')
    expect(a).toMatch(/assetClass\(coinId\) === 'stock' \? 'stocks'/)
    expect(a).toMatch(/\['gold', 'silver', 'copper', 'platinum'\]\.includes\(assetClass\(coinId\)\) \? 'metals'/)
    expect(a.match(/\{(?:!v2 && )?showStockOffer && <BybitStockCard symbol=\{coin\.symbol\} kind=\{tradFiKind\}/g)).toHaveLength(2)
    expect(read('components/TechChartPanel.jsx')).toMatch(/kind="metals" placement="technicals_metal"/)
    expect(read('components/TechChartPanel.jsx')).toMatch(/assetClass\(cur\.coin_id\) === 'stock' && <BybitStockCard/)
  })

  it('get one strip on the dashboard, and never beside the crypto one', () => {
    const d = read('pages/Dashboard.jsx')
    expect(d).toMatch(/cat === 'stocks' && !isDemo && !grouped\.crypto\?\.length && <BybitStrip variant="stocks"/)
    expect(d).toMatch(/cat === 'metals' && !isDemo && !grouped\.crypto\?\.length && !grouped\.stocks\?\.length && <BybitStrip variant="metals"/)
  })

  it('put the sign-up prize up front, not just in step 3', () => {
    const c = read('components/BybitOffer.jsx')
    expect(c).toMatch(/<span>\{t\('byPrizeLabel'\)\}<\/span><b>\{bonus\}<\/b>/)
    const en = read('i18n/en.js')
    expect(en).toMatch(/byStocksStripHead: "[^"]*\{amt\}/)
    expect(en).toMatch(/byMetalsStripHead: "[^"]*\{amt\}/)
  })

  it('say plainly that a token is not the share', () => {
    const en = read('i18n/en.js')
    expect(en).toMatch(/byStocksFine: "[^"]*you don't own the share[^"]*high risk[^"]*availability varies by region/)
  })
})

describe('placements', () => {
  it('sits on the crypto asset page and once after the crypto holdings', () => {
    // Once in each look: the new look's hero, and the old look's page (gated
    // on !v2 so the new look never shows it twice).
    const a = read('pages/AssetDetail.jsx')
    expect(a.match(/\{showFlow && <BybitCard /g)).toHaveLength(1)
    expect(a.match(/\{!v2 && showFlow && <BybitCard /g)).toHaveLength(1)
    expect(a.match(/\{!v2 && showFlow && <MoneyFlowCard /g)).toHaveLength(1)
    expect(read('pages/Dashboard.jsx')).toMatch(/\{cat === 'crypto' && !isDemo && <BybitStrip \/>\}/)
    // Technical Analysis: under the smart money card, crypto only (the panel
    // never charts a stablecoin).
    expect(read('components/TechChartPanel.jsx')).toMatch(/<BybitCard symbol=\{cur\.coin_symbol\} placement="technicals" \/>/)
  })

  it('always carries the referral disclosure', () => {
    const c = read('components/BybitOffer.jsx')
    expect(c).toMatch(/t\('byFine'\)/)
    expect(c).toMatch(/t\('byStripFine'\)/)
    expect(c).toMatch(/t\('byPartner'\)/)
  })

  it('is not a popup after adding an asset', () => {
    // The one popup is the time-limited offer on Home, on its own timer.
    expect(read('components/TradeSheet.jsx')).not.toMatch(/BybitOffer|bybitOffer/)
    expect(read('components/BybitOffer.jsx').match(/aria-modal/g)).toHaveLength(2)
  })
})

describe('Google Analytics', () => {
  const calls = []
  beforeEach(() => {
    calls.length = 0
    localStorage.clear()
    window.gtag = (...a) => calls.push(a)
    window.open = () => null
  })

  it('opens the stock event for stocks, the sign-up link for crypto and metals', async () => {
    expect(BYBIT_STOCKS_URL).toBe('https://www.bybit.com/stock_launch_carnival?affiliate_id=WALLETLENS')
    expect(bybitUrl('stocks')).toBe(BYBIT_STOCKS_URL)
    expect(bybitUrl('crypto')).toBe(BYBIT_URL)
    expect(bybitUrl('metals')).toBe(BYBIT_URL)
    const opened = []
    window.open = (url) => { opened.push(url); return null }
    const { openBybit } = await import('./bybitOffer')
    openBybit('stock_page', 'stocks')
    openBybit('dashboard_interest', 'stocks')
    openBybit('asset_page', 'crypto')
    expect(opened).toEqual([BYBIT_STOCKS_URL, BYBIT_STOCKS_URL, BYBIT_URL])
  })

  it('sends one referral_click per tap, with where, what and how much', async () => {
    const { openBybit } = await import('./bybitOffer')
    openBybit('technicals_stock', 'stocks')
    const hits = calls.filter(c => c[0] === 'event')
    expect(hits).toHaveLength(1)
    expect(hits[0][1]).toBe('referral_click')
    expect(hits[0][2]).toMatchObject({ exchange: 'Bybit', placement: 'technicals_stock', offer: 'stocks', bonus: '$20', transport_type: 'beacon' })
  })

  it('reports the dismiss with the same parameters', async () => {
    const { hideStrip } = await import('./bybitOffer')
    hideStrip(Date.now(), 'holdings_metals', 'metals')
    const hit = calls.find(c => c[1] === 'referral_dismiss')
    expect(hit[2]).toMatchObject({ exchange: 'Bybit', placement: 'holdings_metals', offer: 'metals' })
  })

  it('counts a view once per placement, however often the card re-renders', async () => {
    const { viewRef } = await import('./bybitOffer')
    const saved = globalThis.IntersectionObserver
    globalThis.IntersectionObserver = undefined
    const el = document.createElement('div')
    viewRef('asset_page', 'crypto')(el)
    viewRef('asset_page', 'crypto')(el)
    viewRef('asset_page', 'crypto')(document.createElement('div'))
    globalThis.IntersectionObserver = saved
    expect(calls.filter(c => c[1] === 'referral_view')).toHaveLength(1)
  })

  it('carries nothing about the person or their portfolio', () => {
    const src = read('bybitOffer.js')
    const block = src.slice(src.indexOf('function referralParams'), src.indexOf('function referralParams') + 200)
    expect(block).toMatch(/exchange: REFERRAL_EXCHANGE, placement, offer, bonus: currentBonus\(\)/)
    expect(block).not.toMatch(/amount|value|holding|symbol/i)
  })

  it('tags every placement with its offer', () => {
    const c = read('components/BybitOffer.jsx')
    expect(c).not.toMatch(/openBybit\(placement\)/)
    expect(c.match(/ref=\{viewRef\(/g)).toHaveLength(4)
  })

  it('shows the referral in the Microsoft Store edition too, and hides no referral link there', () => {
    expect(bybitAllowed({ zone: 'Africa/Cairo', remote: true })).toBe(true)
    expect(read('bybitOffer.js')).not.toMatch(/isMsStore/)
    const css = read('index.css')
    expect(css).not.toMatch(/wl-msstore a\[href\*="partner\.bybit\.com"\]/)
    expect(css).toMatch(/wl-msstore a\[href\*="play\.google\.com"\]/)
  })
})
