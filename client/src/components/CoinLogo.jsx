import { useState, useEffect, useRef, useMemo, memo } from 'react'
import { getCachedCoinImage, stockLogoFor, loadStockLogos } from '../api'
// Shared with the landing page's asset-class cards so both render the same
// metal badges. See client/src/data/assetIcons.js.
import { ASSET_ICONS, AssetIconBadge } from '../data/assetIcons'
import BondBadge from './BondBadge'
import { voiceProxy, siteApi } from '../apiHosts.js'
/**
 * Whether the page's load event has fired.
 *
 * An <img> in the markup is part of the set of resources that delay that
 * event, and this component walks a SEVEN STAGE fallback ladder per coin, so a
 * ticker of twenty coins can put over a hundred image requests into it on a
 * cold start. On a network that drops rather than refuses — what a filtered or
 * corporate one does to a CDN it does not know — every one of those hangs and
 * `load` never fires. The Windows Store package dismisses its splash screen
 * when the content signals ready, so it sat on the splash for ever; Microsoft
 * certification reported it as "the product freezes at launch" with "Error
 * Message: N/A", because nothing had errored.
 *
 * `loading="lazy"` is the obvious fix and is the wrong one. It was tried, and
 * below the fold it starts no fetch until the row is scrolled to while the
 * ladder's advance timer starts at mount: the timer wins, every stage is
 * skipped in turn, and the row settles on the letter badge. logoStability
 * asserts against it for that reason.
 *
 * So the images wait for load instead. Inserted afterwards they cannot delay
 * an event that has already fired, the ladder clock starts with them rather
 * than before them, and the placeholder in the meantime is the same letter
 * badge the ladder ends on, so nothing moves.
 */
function usePageLoaded() {
  const [loaded, setLoaded] = useState(
    () => typeof document === 'undefined' || document.readyState === 'complete',
  )
  useEffect(() => {
    if (loaded) return
    const done = () => setLoaded(true)
    addEventListener('load', done, { once: true })
    return () => removeEventListener('load', done)
  }, [loaded])
  return loaded
}

function isNonCrypto(coinId) {
  if (!coinId) return false
  return coinId.startsWith('stock:') || coinId.startsWith('fiat:') ||
         coinId.startsWith('bond:') || coinId.startsWith('other:') ||
         coinId.startsWith('metal:')
}
function nonCryptoLabel(coinId, symbol) {
  if (coinId?.startsWith('fiat:'))  return coinId.slice(5).toUpperCase().substring(0, 3)
  if (coinId?.startsWith('stock:')) return coinId.slice(6).toUpperCase().substring(0, 4)
  if (coinId?.startsWith('bond:'))  return (symbol || 'BND').substring(0, 3).toUpperCase()
  if (coinId?.startsWith('other:')) return (symbol || 'OTH').substring(0, 3).toUpperCase()
  return (symbol || '?').substring(0, 3).toUpperCase()
}
function nonCryptoColor(coinId) {
  if (coinId?.startsWith('stock:')) return ['var(--gd)', '#047857']
  if (coinId?.startsWith('fiat:'))  return ['#0ea5e9', '#0369a1']
  if (coinId?.startsWith('bond:'))  return ['#0284c7', '#075985']
  return ['#a78bfa', '#6d28d9']
}

// Deterministic gradient from symbol — avoids every CDN/network round-trip
// for the final fallback (letter badge).
function symbolToGradient(sym) {
  let h = 0
  for (let i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) >>> 0
  const hue1 = h % 360
  const hue2 = (hue1 + 40) % 360
  return [`hsl(${hue1},70%,50%)`, `hsl(${hue2},80%,35%)`]
}

/**
 * The letter badge as a data URI, painted behind a logo that is still loading,
 * so a slow logo shows initials until it arrives instead of an empty disc.
 */
// Every logo URL that has painted this session. A row that remounts or
// re-renders (the watchlist and holdings do, on every price tick) must not put
// the badge back behind a logo the browser already has: on a logo with
// transparent parts the initials flashed through for a frame each time.
const PAINTED = new Set()

function badgeUri(symbol) {
  const sym = (symbol || '?').toString()
  const [c1, c2] = symbolToGradient(sym.toLowerCase())
  const label = sym.substring(0, 2).toUpperCase().replace(/[^A-Z0-9]/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><radialGradient id="g" cx="35%" cy="35%" r="65%"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></radialGradient></defs><circle cx="16" cy="16" r="16" fill="url(#g)"/><text x="16" y="16" text-anchor="middle" dominant-baseline="central" font-size="${label.length > 1 ? 12 : 14}" font-weight="800" font-family="Inter,system-ui,sans-serif" fill="rgba(255,255,255,0.92)">${label}</text></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

function GeneratedIcon({ symbol, size, className, badgeStyle, fallbackChar }) {
  const sym = (symbol || '?').toString()
  const [c1, c2] = symbolToGradient(sym.toLowerCase())
  const label = fallbackChar || sym.substring(0, 2).toUpperCase()
  const id = `gi-${sym.toLowerCase()}`
  return (
    <svg
      width={size} height={size}
      viewBox="0 0 32 32"
      className={className}
      style={{ borderRadius: '50%', flexShrink: 0, ...badgeStyle }}
    >
      <defs>
        <radialGradient id={id} cx="35%" cy="35%" r="65%">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="16" fill={`url(#${id})`} />
      <text
        x="16" y="16"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={label.length > 1 ? '12' : '14'}
        fontWeight="800"
        fontFamily="Inter,system-ui,sans-serif"
        fill="rgba(255,255,255,0.92)"
      >
        {label}
      </text>
    </svg>
  )
}

// Robust coin-logo fallback chain. Each <img> uses onError to bump to
// the next stage; onLoad clears the timeout so we never advance past a
// successfully loaded image. A timer forces an advance only when the
// browser silently stalls (blocked extension, slow CDN) — the first
// (user-supplied/cached) stage gets the most patience since it's most
// likely to be correct; later last-resort CDN fallbacks fail fast so a
// blocked/slow CDN can't stall the whole chain for many seconds per icon.
//
// Order: provided URL → jsDelivr SVG → CoinGecko assets → CoinCap → cryptoicons → generated gradient
// The URL that actually rendered, per asset, kept across sessions.
//
// A logo that has been on screen must never turn back into initials. Two
// things were making it do exactly that:
//
//   • The Dashboard replaced its whole coinImages map with each refresh's
//     result, so a partial response left `image` undefined for the assets it
//     did not carry.
//   • The effect below restarted the fallback ladder whenever `image`
//     changed — including from a URL to undefined. The ladder then re-ran
//     without its best stage, walked a set of CDNs this device may not be
//     able to reach, and settled on the generated letter badge. Once there it
//     stayed for the session, which is why a logo appeared at startup and
//     then went.
//
// Recording the winner and putting it first means the ladder starts from
// something already proven to load, on this device, on this network — and it
// survives a restart, so logos are there in the first frame.
const RESOLVED_KEY = 'wl_logo_resolved'
let RESOLVED = {}
try { RESOLVED = JSON.parse(localStorage.getItem(RESOLVED_KEY) || '{}') || {} } catch { RESOLVED = {} }

let saveTimer = null
function rememberResolved(key, src) {
  if (!key || !src || RESOLVED[key] === src) return
  RESOLVED[key] = src
  // Debounced: a dashboard paints a dozen of these at once.
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(RESOLVED_KEY, JSON.stringify(RESOLVED)) } catch { /* full or private */ }
  }, 500)
}

// Whether an icon's ink is dark, so it can be given something to sit on.
//
// Several official marks are near-black on a transparent ground — Arweave is
// the one that prompted this — and on a dark theme they render as a faint
// smudge or nothing at all. A white disc behind them is what every exchange
// does, and it costs nothing for the rest: an icon that already fills its own
// circle covers the disc completely, so this is a no-op for them.
//
// Measured from the pixels rather than kept as a list of coin ids, because a
// list is wrong the moment a project restyles its logo. Sixteen by sixteen is
// plenty to average an ink colour, and the verdict is cached per URL so it is
// paid once per icon, ever.
const DARK_KEY = 'wl_logo_dark'
let DARKNESS = {}
try { DARKNESS = JSON.parse(localStorage.getItem(DARK_KEY) || '{}') || {} } catch { DARKNESS = {} }

let darkSaveTimer = null
function rememberDarkness(src, isDark) {
  if (!src || DARKNESS[src] === isDark) return
  DARKNESS[src] = isDark
  clearTimeout(darkSaveTimer)
  darkSaveTimer = setTimeout(() => {
    try { localStorage.setItem(DARK_KEY, JSON.stringify(DARKNESS)) } catch { /* full or private */ }
  }, 500)
}

// Below this, on a 0-1 scale, the mark needs a plate. Arweave's black sits
// near 0.05; Tether's green near 0.55; Aptos is dark but opaque, so it gets a
// disc it then completely hides.
const DARK_INK = 0.42

/**
 * Average the luminance of everything that is actually drawn.
 *
 * Returns null when it cannot tell — a tainted canvas, a browser without one,
 * an image with no pixels yet — and the caller then leaves the icon alone.
 * Guessing "dark" on no evidence would put a white disc behind every logo.
 */
function measureInk(img) {
  try {
    if (!img?.naturalWidth) return null
    const c = document.createElement('canvas')
    c.width = 16; c.height = 16
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, 16, 16)
    const { data } = ctx.getImageData(0, 0, 16, 16)

    let sum = 0
    let seen = 0
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]
      if (a < 32) continue      // transparent ground is not ink
      // Rec. 709 luma, which tracks perceived brightness rather than raw mean.
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
      seen++
    }
    if (!seen) return null
    return sum / seen
  } catch {
    // Cross-origin pixels the canvas will not hand back. Every icon now comes
    // through /api/icon, which is same-origin, so this is the rare path.
    return null
  }
}

const STAGE_TIMEOUT_MS = 3000
const FALLBACK_TIMEOUT_MS = 1200
// How many times a row may rebuild an exhausted ladder on returning to the
// foreground. Bounded, so an asset with genuinely no logo anywhere does not
// re-walk six CDNs every time the app is opened.
const MAX_RETRIES = 2

/**
 * Non-crypto assets — stocks, metals, fiat. Their icons come from a local
 * table because no CDN carries them, so the fallback ladder in CryptoLogo
 * would only burn requests on a stock ticker before giving up.
 */
// A currency's flag. ISO 4217 codes start with the country's ISO 3166 code
// (USD → us, AED → ae, EGP → eg), so two letters are enough except for the
// currencies a whole union or region shares, and the X codes that are not
// money of any one country (XAU is gold, not a flag).
const FLAG_OVERRIDES = { EUR: 'eu', XAF: 'cm', XOF: 'sn', XCD: 'ag', XPF: 'pf', ANG: 'cw' }
export function flagCodeFor(currency) {
  const c = String(currency || '').toUpperCase()
  if (!/^[A-Z]{3}$/.test(c)) return null
  if (FLAG_OVERRIDES[c]) return FLAG_OVERRIDES[c]
  if (c.startsWith('X')) return null
  return c.slice(0, 2).toLowerCase()
}
// Served from the app first (public/flags, flag-icons 7.2.3, MIT), so a flag
// shows even where the CDN is slow or blocked; the CDN and the proxy after it.
const flagLocal = cc => `/flags/${cc}.svg`
// Company logos shipped with the app, tried before any network source so the
// same mark shows everywhere (the Stocks list, holdings, the onboarding lens)
// even on a first launch with no logo table yet.
export const BUNDLED_STOCK_LOGOS = new Set(['AAPL'])
const flagUrl = cc => `https://cdn.jsdelivr.net/npm/flag-icons@7.2.3/flags/1x1/${cc}.svg`

/** A country's flag in a circle (cc is ISO 3166, e.g. 'sa'); the code as text if it fails. */
export function FlagImg({ cc, size = 18, className = '' }) {
  const [step, setStep] = useState(0)
  const urls = [flagLocal(cc), flagUrl(cc), voiceProxy(flagUrl(cc))]
  if (!cc || step >= urls.length) {
    return <span className={className} style={{ width: size, height: size, borderRadius: '50%', display: 'inline-grid', placeItems: 'center', fontSize: size * 0.42, fontWeight: 800, background: 'rgba(127,127,127,0.18)', flexShrink: 0 }}>{String(cc || '').toUpperCase()}</span>
  }
  return <img src={urls[step]} alt="" width={size} height={size} loading="lazy" decoding="async" className={className} onError={() => setStep(n => n + 1)}
    style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
}

// Re-render the stock logos on screen once the logo table arrives.
const stockLogoWaiters = new Set()
function useStockLogo(ticker) {
  const [, bump] = useState(0)
  const url = ticker ? stockLogoFor(ticker) : ''
  useEffect(() => {
    if (!ticker || url) return
    const wake = () => bump(n => n + 1)
    stockLogoWaiters.add(wake)
    loadStockLogos().then(() => stockLogoWaiters.forEach(w => w()))
    return () => { stockLogoWaiters.delete(wake) }
  }, [ticker, url])
  return url
}

/** Picture logos for non-crypto ids: company logos for stocks, flags for cash. */
function nonCryptoPictures(coinId, stockUrl) {
  if (coinId?.startsWith('fiat:')) {
    const cc = flagCodeFor(coinId.slice(5))
    return cc ? [flagLocal(cc), flagUrl(cc), voiceProxy(flagUrl(cc))] : []
  }
  if (coinId?.startsWith('stock:')) {
    // The tokenized-stock list only covers a few US names; everything else
    // (ETFs, Cairo, Riyadh, Dubai listings) asks our origin, which looks the
    // ticker up at the edge and caches the answer, logo or not.
    const tk = coinId.slice(6).toUpperCase()
    const own = siteApi(`/api/icon?stock=${encodeURIComponent(tk)}`)
    const net = stockUrl ? [stockUrl, voiceProxy(stockUrl), own] : [own]
    return BUNDLED_STOCK_LOGOS.has(tk) ? [`/logos/stocks/${tk}.svg`, ...net] : net
  }
  return []
}

/**
 * Where one asset's logo can be had, best first, as plain URLs. For drawing it
 * outside React (the onboarding's 3D pieces), so only sources whose pixels a
 * canvas may read: our own files and our own origin's icon endpoint.
 */
export async function logoSources({ id, sym, image }) {
  if (id?.startsWith('stock:')) {
    const tk = id.slice(6).toUpperCase()
    return [BUNDLED_STOCK_LOGOS.has(tk) ? `/logos/stocks/${tk}.svg` : null, siteApi(`/api/icon?stock=${encodeURIComponent(tk)}`)].filter(Boolean)
  }
  if (!id || id.includes(':')) return []
  return [
    LOGO_OVERRIDES[id],
    BUNDLED_LOGOS[id] ? `/logos/coins/${BUNDLED_LOGOS[id]}.svg` : null,
    image ? siteApi(`/api/icon?url=${encodeURIComponent(image)}`) : null,
    sym ? siteApi(`/api/icon?sym=${encodeURIComponent(sym)}`) : null,
  ].filter(Boolean)
}

function NonCryptoLogo({ coinId, symbol, size = 32, className = 'coin-logo', badgeStyle, fallbackChar }) {
  // Hooks first: every render of this component runs the same ones.
  const stockUrl = useStockLogo(coinId?.startsWith('stock:') ? coinId.slice(6) : '')
  const pics = nonCryptoPictures(coinId, stockUrl)
  const [step, setStep] = useState(0)
  useEffect(() => { setStep(0) }, [coinId, stockUrl])

  // The shared badge, not a second copy of it.
  //
  // This drew its own gradient disc with the metal's ISO code, while
  // assetIcons.jsx exported a badge for exactly these ids and the trade sheet
  // drew an ingot — three marks for one asset, and the dashboard got the least
  // recognisable. AssetIconBadge is now the only one, and it carries the same
  // ingot Buy and Sell show.
  if (ASSET_ICONS[coinId]) {
    return <AssetIconBadge coinId={coinId} size={size} className={className} style={badgeStyle} />
  }

  // Bonds have no logo to fetch: their own mark, a certificate with a seal.
  if (coinId?.startsWith('bond:')) {
    return <BondBadge size={size} className={className} style={badgeStyle} />
  }

  // A company logo or a flag, trying the direct link and then the site proxy,
  // and the lettered badge below only when neither loads.
  if (step < pics.length) {
    return (
      <img src={pics[step]} alt="" width={size} height={size} loading="lazy" decoding="async"
        className={className} onError={() => setStep(n => n + 1)}
        style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, background: '#fff', ...badgeStyle }} />
    )
  }

  const label = fallbackChar || nonCryptoLabel(coinId, symbol)
  const [c1, c2] = nonCryptoColor(coinId)
  const id = `gi-nc-${coinId}`
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} style={{ borderRadius:'50%', flexShrink:0, ...badgeStyle }}>
      <defs>
        <radialGradient id={id} cx="35%" cy="35%" r="65%">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="16" fill={`url(#${id})`} />
      <text x="16" y="16" textAnchor="middle" dominantBaseline="central"
        fontSize={label.length > 3 ? '8' : label.length > 2 ? '10' : '12'} fontWeight="800"
        fontFamily="Inter,system-ui,sans-serif" fill="rgba(255,255,255,0.95)">
        {label}
      </text>
    </svg>
  )
}

// Brands that changed their mark after the icon packs below were frozen. Served
// from our own origin and tried before anything cached, so an old logo that
// loaded once and was remembered cannot win.
export const LOGO_OVERRIDES = { solana: '/logos/solana.svg' }

// The most held coins, bundled with the app (public/logos/coins, from
// cryptocurrency-icons 0.18.1, CC0). Every other source is a request to
// somewhere else that starts only after the page has loaded and can take
// seconds per stage, which is why onboarding showed blank discs and initials
// for USDT and BTC. These come from our own origin, are cached by the service
// worker and draw in the first frame.
//
// Keyed by CoinGecko id, not symbol: a ticker can belong to several coins, and
// the id is what says this is the coin the file was drawn for.
export const BUNDLED_LOGOS = {
  'bitcoin': 'btc',
  'ethereum': 'eth',
  'tether': 'usdt',
  'binancecoin': 'bnb',
  'ripple': 'xrp',
  'usd-coin': 'usdc',
  'tron': 'trx',
  'zcash': 'zec',
  'dogecoin': 'doge',
  'monero': 'xmr',
  'chainlink': 'link',
  'leo-token': 'leo',
  'cardano': 'ada',
  'stellar': 'xlm',
  'bitcoin-cash': 'bch',
  'dai': 'dai',
  'litecoin': 'ltc',
  'uniswap': 'uni',
  'avalanche-2': 'avax',
  'quant-network': 'qnt',
  'aave': 'aave',
  'pax-gold': 'paxg',
  'polkadot': 'dot',
  'internet-computer': 'icp',
  'ethereum-classic': 'etc',
  'kucoin-shares': 'kcs',
  'algorand': 'algo',
  'cosmos': 'atom',
  'nexo': 'nexo',
  'filecoin': 'fil',
  'dash': 'dash',
  'vechain': 'vet',
}
const bundledFor = (coinId) => BUNDLED_LOGOS[coinId] ? `/logos/coins/${BUNDLED_LOGOS[coinId]}.svg` : null
const overrideFor = (coinId, sym) => LOGO_OVERRIDES[coinId] || bundledFor(coinId) || (!coinId && sym === 'sol' ? LOGO_OVERRIDES.solana : null)

const CryptoLogo = memo(function CryptoLogo({
  image,
  symbol,
  coinId,
  size = 32,
  className = 'coin-logo',
  badgeStyle,
  fallbackChar,
}) {
  const sym = (symbol || '').toLowerCase()

  // Prefer the stored image and API cache (exact coinId match = correct icon).
  // Only fall back to symbol-based CDNs as last resort — they can return
  // wrong icons when the same symbol exists for multiple coins (WLD, NS, FET…).
  // Both read once per asset (and per image prop), not on every render.
  //
  // They are module-level stores that onLoad itself writes to: rememberResolved
  // records the URL that just loaded. Read live, every render rebuilt STAGES
  // with that URL moved to the front, so the index the ladder sat on now named
  // the other candidate, which loaded, was remembered, and moved the first one
  // back. Once onLoad also set state (to drop the loading badge) every load
  // re-rendered, and the logo swapped between two images many times a second.
  const sourcesRef = useRef(null)
  const sourcesKey = `${coinId}|${symbol}|${image || ''}`
  if (!sourcesRef.current || sourcesRef.current.key !== sourcesKey) {
    const k = coinId || (symbol ? `sym:${String(symbol).toLowerCase()}` : '')
    sourcesRef.current = {
      key: sourcesKey,
      cached: coinId ? getCachedCoinImage(coinId) : null,
      resolved: k ? RESOLVED[k] : null,
    }
  }
  const cachedImg = sourcesRef.current.cached
  const logoKey = coinId || (sym ? `sym:${sym}` : '')
  const resolved = sourcesRef.current.resolved
  const override = overrideFor(coinId, sym)
  const STAGES = useMemo(() => override ? [`img:${override}`] : [
    // What loaded last time, first. Everything below it is a guess by
    // comparison, and several of the guesses are hosts a given device or
    // network may block outright.
    resolved ? `img:${resolved}` : null,
    image    && image !== resolved ? `img:${image}` : null,
    cachedImg && cachedImg !== image && cachedImg !== resolved ? `img:${cachedImg}` : null,
    // Our own origin, ahead of every third-party host.
    //
    // A screen recording showed every holding rendering as the generated
    // letter badge: the CDNs below, and the proxy at the bottom, are all
    // somewhere this device cannot reach — the same filtering that made every
    // workers.dev request fail. walletlens.live it does reach, so /api/icon
    // does the last hop from the edge. It is also one request instead of a
    // walk through six, and it is edge-cached for everyone.
    sym      ? `origin:${sym}` : null,
    image    ? `originurl:${image}` : null,
    sym      ? `jsdelivr:${sym}` : null,
    sym      ? `coincap:${sym}` : null,
    sym      ? `lcw:${sym}` : null,
    sym      ? `cryptoicons:${sym}` : null,
    // Deno-proxied fallbacks — ad blockers / privacy extensions and some
    // networks block the icon CDNs directly (coincap, jsdelivr are common
    // targets). The proxy allowlists these CDNs and returns the image with
    // permissive CORS, so logos still load when direct requests are blocked.
    sym      ? `dproxy:https://cdn.jsdelivr.net/npm/cryptocurrency-icons@0.18.1/svg/color/${sym}.svg` : null,
    sym      ? `dproxy:https://assets.coincap.io/assets/icons/${sym}@2x.png` : null,
  ].filter(Boolean), [image, cachedImg, sym, resolved, override])

  const [stageIdx, setStageIdx] = useState(0)
  // Above every return in this component: hook order is fixed by
  // hooksOrder.test.js, and a hook below a guard is the React #310 this
  // codebase has already shipped once.
  const canFetch = usePageLoaded()
  const stageIdxRef = useRef(stageIdx)
  const loadedRef   = useRef(false)
  stageIdxRef.current = stageIdx

  // Restart the ladder for a DIFFERENT asset, or for a new image URL. Not
  // because the URL went away: a refresh that returns a partial map does
  // exactly that, and restarting there is what replaced a loaded logo with
  // initials.
  const assetRef = useRef(`${coinId}|${sym}`)
  useEffect(() => {
    const id = `${coinId}|${sym}`
    const changedAsset = assetRef.current !== id
    assetRef.current = id
    // A refresh that hands over another URL for a logo already on screen must
    // not restart the ladder: that swapped one image for another and flashed.
    if (!changedAsset && (!image || loadedRef.current)) return
    loadedRef.current = false
    setStageIdx(0)
  }, [image, sym, coinId])

  // Which stage the clock last armed for. "Loaded" belongs to a stage, so it is
  // cleared when the stage moves, not every time the clock re-arms: a bundled
  // logo drawn before the page's load event would otherwise be marked not
  // loaded when that event arrives and timed out three seconds later.
  const armedStageRef = useRef(-1)
  useEffect(() => {
    if (stageIdx >= STAGES.length) return
    if (armedStageRef.current !== stageIdx) { armedStageRef.current = stageIdx; loadedRef.current = false }
    const timeout = stageIdx <= 1 ? STAGE_TIMEOUT_MS : FALLBACK_TIMEOUT_MS
    let t = null

    // Never run the clock while the tab is hidden.
    //
    // A hidden document has its timers throttled and its image loads deferred
    // or dropped, so the timer would advance past a stage the browser never
    // gave a chance to load — and it advances again, and again, until the
    // ladder is exhausted and the generated letter badge is all that is left.
    // That is the whole bug: a logo that was fine before the app went into the
    // background is initials when it comes back, and only reappears if the row
    // is remounted, which is what opening an asset and returning does.
    const arm = () => {
      clearTimeout(t)
      if (document.hidden) return
      // Nothing has been requested yet, so there is nothing to time out.
      if (!canFetch) return
      t = setTimeout(() => {
        if (stageIdxRef.current === stageIdx && !loadedRef.current) setStageIdx(s => s + 1)
      }, timeout)
    }
    arm()
    const onVisible = () => { if (!document.hidden) arm() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [stageIdx, STAGES.length, canFetch])

  // One more try when the app returns, for a ladder that ran out while it was
  // away. Without this the row keeps its badge until something remounts it.
  const retriesRef = useRef(0)
  useEffect(() => {
    if (stageIdx < STAGES.length) return
    const onVisible = () => {
      if (document.hidden || retriesRef.current >= MAX_RETRIES) return
      retriesRef.current += 1
      loadedRef.current = false
      setStageIdx(0)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [stageIdx, STAGES.length])

  const [needsPlate, setNeedsPlate] = useState(false)

  // A logo must not stay initials because the network was slow.
  //
  // Each stage above has a clock, and on a slow mobile connection the clock
  // can run out on the very URL that would have loaded a second later: the
  // ladder moves on, runs out, and the row sits on the letter badge for the
  // rest of the session ("the logo sometimes does not load"). So when the
  // ladder is exhausted the strongest candidates keep loading in the
  // background with no clock at all, and the first to arrive replaces the
  // badge (and is remembered, so the next start opens on it). It looks again
  // when the device comes back online or the app returns to the foreground.
  const [lateSrc, setLateSrc] = useState(null)
  const exhausted = stageIdx >= STAGES.length
  useEffect(() => { setLateSrc(null) }, [coinId, sym])
  useEffect(() => {
    if (!exhausted || lateSrc || !canFetch || typeof Image === 'undefined') return
    let alive = true
    const imgs = []
    const tryAll = () => {
      const fresh = coinId ? getCachedCoinImage(coinId) : null
      const urls = [...new Set([
        override, resolved, image, fresh,
        image ? siteApi(`/api/icon?url=${encodeURIComponent(image)}`) : null,
        fresh && fresh !== image ? siteApi(`/api/icon?url=${encodeURIComponent(fresh)}`) : null,
        sym ? siteApi(`/api/icon?sym=${encodeURIComponent(sym)}`) : null,
      ].filter(Boolean))]
      for (const url of urls) {
        const im = new Image()
        im.referrerPolicy = 'no-referrer'
        im.onload = () => {
          if (!alive || !im.naturalWidth) return
          alive = false
          rememberResolved(logoKey, url)
          setLateSrc(url)
        }
        im.src = url
        imgs.push(im)
      }
    }
    tryAll()
    const again = () => { if (alive && !document.hidden) tryAll() }
    addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      alive = false
      removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
      for (const im of imgs) { im.onload = null }
    }
  }, [exhausted, lateSrc, canFetch, coinId, sym, image, resolved, logoKey, override])

  // Which URL has actually painted. Until the current one has, the letter
  // badge sits behind it.
  const [painted, setPainted] = useState(null)
  const onLoad = (e) => {
    loadedRef.current = true
    const el = e?.currentTarget
    const src = el?.currentSrc || el?.src || ''
    const shown = el?.getAttribute?.('src') || src
    PAINTED.add(shown)
    setPainted(shown)
    rememberResolved(logoKey, src)

    const known = DARKNESS[src]
    if (typeof known === 'boolean') { setNeedsPlate(known); return }
    const ink = measureInk(el)
    if (ink === null) return          // could not tell; leave the icon alone
    const dark = ink < DARK_INK
    rememberDarkness(src, dark)
    setNeedsPlate(dark)
  }
  const advance  = () => setStageIdx(s => s + 1)
  const loadingBg = { backgroundImage: badgeUri(symbol || sym), backgroundSize: 'cover', borderRadius: '50%' }
  const common   = { alt: symbol ? `${String(symbol).toUpperCase()} logo` : 'asset logo', width: size, height: size, className, referrerPolicy: 'no-referrer', decoding: 'async', onLoad }

  // The plate on the first frame for an icon already judged, so a known-dark
  // mark never flashes unreadable before its own onLoad runs.
  const currentStage = STAGES[stageIdx]
  const stageSrc = currentStage?.startsWith('img:') ? currentStage.slice(4) : null
  const plate = needsPlate || DARKNESS[stageSrc] === true
  const withPlate = plate
    ? { ...common, style: { ...(common.style || {}), background: '#fff' } }
    : common
  // Behind an image that has not painted yet: the initials, not an empty disc.
  const show = (src, onError) => {
    // What loaded last time on this device is in the browser cache: no badge.
    const ready = painted === src || PAINTED.has(src) || src === resolved
    const style = plate ? withPlate.style : ready ? common.style : { ...(common.style || {}), ...loadingBg }
    return <img {...withPlate} style={style} src={src} onError={onError} />
  }
  if (!canFetch && !override) {
    // Deliberately falls through to the letter badge below: the same thing the
    // ladder ends on, so swapping the real icon in when load fires moves
    // nothing on the page.
  } else if (!currentStage) {
    // Exhausted: a logo that arrived late in the background wins over initials.
    if (lateSrc) return <img {...withPlate} src={lateSrc} />
  } else if (currentStage.startsWith('img:')) {
    const src = currentStage.slice(4)
    return show(src, advance)
  } else if (currentStage.startsWith('origin:')) {
    return show(siteApi(`/api/icon?sym=${encodeURIComponent(sym)}`), advance)
  } else if (currentStage.startsWith('originurl:')) {
    // The URL the API gave us, fetched through our origin. On a filtered
    // network coin-images.coingecko.com is no more reachable than the rest.
    return show(siteApi(`/api/icon?url=${encodeURIComponent(currentStage.slice(10))}`), advance)
  } else if (currentStage.startsWith('jsdelivr:')) {
    return show(`https://cdn.jsdelivr.net/npm/cryptocurrency-icons@0.18.1/svg/color/${sym}.svg`, advance)
  } else if (currentStage.startsWith('coincap:')) {
    return show(`https://assets.coincap.io/assets/icons/${sym}@2x.png`, advance)
  } else if (currentStage.startsWith('lcw:')) {
    return show(`https://lcw.nyc3.cdn.digitaloceanspaces.com/production/currencies/64/${sym}.webp`, advance)
  } else if (currentStage.startsWith('cryptoicons:')) {
    return show(`https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/${sym}.png`, advance)
  } else if (currentStage.startsWith('dproxy:')) {
    const target = currentStage.slice(7)
    return show(voiceProxy(target), advance)
  }
  return (
    <GeneratedIcon
      symbol={symbol}
      size={size}
      className={className}
      badgeStyle={badgeStyle}
      fallbackChar={fallbackChar}
    />
  )
})

/**
 * Picks between the two. This wrapper calls no hooks, which is the point.
 *
 * The choice used to be an `if (isNonCrypto(coinId)) return …` sitting above
 * six hooks in a single component, so a logo whose coinId moved between a
 * stock and a coin at the same position rendered a different number of hooks
 * than the render before it — React #310. A hookless component may return
 * early; CryptoLogo always runs the same hooks in the same order.
 */
const CoinLogo = memo(function CoinLogo(props) {
  if (isNonCrypto(props.coinId)) return <NonCryptoLogo {...props} />
  return <CryptoLogo {...props} />
})

export default CoinLogo
