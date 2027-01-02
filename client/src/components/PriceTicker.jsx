import { useEffect, useState, useMemo, useRef, memo, lazy, Suspense } from 'react'
import { api } from '../api'
import { useLanguage } from '../LanguageContext'
import {
  tickerIdsFor, tickerLabel, tickerPlaceholders, MAX_TICKER_IDS, MAX_LIVE_CRYPTO,
} from '../data/tickerPicks'
import { INTERESTS_EVENT } from '../data/interestsEvent'
import { isScreenCovered, onScreenCover } from '../screenCover'

const loadPricesSheet = () => import('./PricesSheet')
const PricesSheet = lazy(loadPricesSheet)

const TICKER_REFRESH_MS = 60_000
// The drift's speed, px per ms: 27px a second, whatever the screen's refresh rate.
const DRIFT_PX_MS = 0.027
const CAL_REFRESH_MS = 30 * 60_000

const IMPACT_COLOR = { high: '#ef4444', medium: '#f59e0b', low: '#eab308', holiday: '#64748b' }

function fmtPrice(n) {
  if (n == null) return '–'
  if (n >= 1000) return n.toLocaleString('en', { maximumFractionDigits: 0 })
  if (n >= 1) return n.toLocaleString('en', { maximumFractionDigits: 2 })
  return n.toLocaleString('en', { maximumFractionDigits: 4 })
}

// Short relative day label for an upcoming event ("Today", "Tue", "Mon 28").
function eventDayLabel(dateStr) {
  const d = new Date(dateStr + 'T00:00:00')
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const diff = Math.round((d - today) / 86400000)
  if (diff <= 0) return 'Today'
  if (diff === 1) return 'Tmrw'
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'short' })
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })
}

// What was chosen at onboarding. Read on every load rather than once: the
// picker can be reopened from Settings, and a strip that keeps showing the old
// classes until a reload reads as broken.
function chosenInterests() {
  try {
    const v = JSON.parse(localStorage.getItem('wl_interests') || 'null')
    return Array.isArray(v) ? v : []
  } catch { return [] }
}

function PriceTicker({ v3 = false }) {
  const { t } = useLanguage()
  // Seeded, not empty. The names someone picked are known offline and cost
  // nothing to draw, so the strip opens on their own assets in the first frame
  // and the quotes fill in underneath. It used to mount empty and fall back to
  // a hardcoded row of six coins, which is what a stocks user saw first.
  const [items, setItems] = useState(() => tickerPlaceholders(chosenInterests()))
  const [events, setEvents] = useState([])

  useEffect(() => {
    let cancelled = false
    let intervalId = null

    const chosenIds = () => tickerIdsFor(chosenInterests())

    // Crypto follows the market instead of a list. getMarketData is the
    // top-of-market ranking the dashboard already loads, so this costs nothing
    // extra and the strip reorders itself as the ranking does — which a
    // hardcoded five cannot, and goes quietly wrong the week it changes.
    // Stables are dropped: a row of dollars pegged to a dollar is not a price.
    async function liveCrypto() {
      const data = await api.getMarketData()
      if (!Array.isArray(data)) return []
      const skip = new Set(['tether', 'usd-coin', 'dai', 'first-digital-usd',
                            'true-usd', 'binance-usd'])
      return data
        .filter(c => !skip.has(c.id) && c.current_price != null)
        .slice(0, MAX_LIVE_CRYPTO)
        .map(c => ({
          type: 'price',
          id: c.id,
          image: c.image,
          name: (c.symbol || c.id || '').toUpperCase(),
          price: c.current_price,
          change: c.price_change_percentage_24h,
        }))
    }

    // What someone said they track, when they said anything. getPrices batches
    // per asset class and dedupes in-flight identical fan-outs, so the whole
    // strip is a handful of requests however many symbols are on it.
    async function loadChosen(interests, ids) {
      const wantsCrypto = interests.includes('crypto')
      // Everything except crypto, which has its own live source above.
      const fixed = wantsCrypto
        ? ids.filter(id => !tickerIdsFor(['crypto']).includes(id))
        : ids

      // Interleaved head, then whatever is left. Someone who picked crypto and
      // gold sees gold in the first handful rather than after twenty coins,
      // and still gets the twenty coins.
      const compose = (live, others) => {
        const head = []
        for (let i = 0; head.length < others.length * 2 && i < 40; i++) {
          if (live[i]) head.push(live[i])
          if (others[i]) head.push(others[i])
        }
        const seen = new Set(head.map(x => x.name))
        const tail = [...live, ...others].filter(x => !seen.has(x.name))
        return [...head, ...tail].slice(0, MAX_TICKER_IDS)
      }

      // Paint each source as it lands rather than waiting for both.
      //
      // These two have wildly different costs. Crypto is one getMarketData
      // call. Stocks go out as a batch and then one request per ticker the
      // batch missed, against a feed that rate-limits and closes at the
      // weekend — so a Promise.all held the whole strip, crypto included,
      // hostage to the slowest quote, and the header sat empty for seconds.
      let live = []
      let others = []
      const paint = () => {
        const picks = compose(live, others)
        // A feed being down should not blank the strip — keep whatever is
        // already on screen, placeholders included, and try again next tick.
        if (cancelled || !picks.length) return
        setItems(picks)
      }

      const cryptoTask = wantsCrypto
        ? liveCrypto().then(r => { live = r; paint() }).catch(() => {})
        : Promise.resolve()

      const othersTask = fixed.length
        ? api.getPrices(fixed.join(','))
            .then(quotes => {
              others = fixed
                .map(id => [id, quotes?.[id]])
                .filter(([, q]) => q && q.usd != null)
                .map(([id, q]) => ({
                  type: 'price',
                  id,
                  name: tickerLabel(id, q),
                  price: q.usd,
                  change: q.usd_24h_change,
                }))
              paint()
            })
            .catch(() => {})
        : Promise.resolve()

      await Promise.all([cryptoTask, othersTask])
    }

    // Top crypto by market cap. Still the default, because it is what someone
    // who skipped the picker gets, and skipping is allowed.
    async function loadDefault() {
      const data = await api.getMarketData()
      if (cancelled || !Array.isArray(data) || data.length === 0) return
      // Pick top 12 by market cap, skip obvious stables for visual variety
      const skip = new Set(['tether', 'usd-coin', 'dai', 'first-digital-usd', 'true-usd', 'binance-usd'])
      const picks = data
        .filter(c => !skip.has(c.id))
        .slice(0, 12)
        .map(c => ({
          type: 'price',
          id: c.id,
          image: c.image,
          name: (c.symbol || c.id || '').toUpperCase(),
          price: c.current_price,
          change: c.price_change_percentage_24h,
        }))
      setItems(picks)
    }

    async function load() {
      const interests = chosenInterests()
      const ids = chosenIds()
      // Their choices, or nothing. This used to fall through to loadDefault()
      // whenever loadChosen painted nothing — a slow or rate-limited stock
      // feed, a closed market — and loadDefault is the top crypto ranking. So
      // the one case where a stocks user most needed to see stocks was the
      // case that replaced them with coins. A strip of their own names with no
      // prices yet is honest; a strip of somebody else's asset class is not.
      if (ids.length) { await loadChosen(interests, ids); return }
      await loadDefault()
    }

    async function loadEvents() {
      try {
        const res = await api.getEconomicCalendar()
        if (cancelled) return
        const todayStr = new Date().toISOString().slice(0, 10)
        // Next few market-moving (high/medium) macro prints.
        const upcoming = (res?.events || [])
          .filter(e => e.date >= todayStr && (e.impact === 'high' || e.impact === 'medium'))
          .slice(0, 6)
          .map(e => ({
            type: 'event',
            title: e.title,
            impact: e.impact,
            day: eventDayLabel(e.date),
          }))
        setEvents(upcoming)
      } catch { /* ticker still shows prices */ }
    }

    function startPolling() {
      if (intervalId) return
      intervalId = setInterval(load, TICKER_REFRESH_MS)
    }

    function stopPolling() {
      clearInterval(intervalId)
      intervalId = null
    }

    function handleVisibility() {
      if (document.hidden) {
        stopPolling()
      } else {
        load()
        startPolling()
      }
    }

    // Onboarding ends, and the strip is already mounted.
    //
    // This header outlives every page: the picker writes the new classes to
    // localStorage and nothing here is re-rendered by it, so the strip went on
    // showing the old ones until the next 60-second poll. For a new user that
    // poll is the whole first minute of the app, spent looking at the asset
    // class they did not pick, right after being asked which one they track.
    //
    // Placeholders first so their own names are on screen in the same frame
    // the picker closes; the quotes follow a moment later.
    function onInterestsChanged() {
      if (cancelled) return
      setItems(tickerPlaceholders(chosenInterests()))
      load()
    }

    load()
    loadEvents()
    const calId = setInterval(loadEvents, CAL_REFRESH_MS)
    if (!document.hidden) startPolling()
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener(INTERESTS_EVENT, onInterestsChanged)

    return () => {
      cancelled = true
      stopPolling()
      clearInterval(calId)
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener(INTERESTS_EVENT, onInterestsChanged)
    }
  }, [])

  // NOTE: must run before any early return — hooks cannot be called
  // conditionally (React: "Rendered more hooks than during the previous render").
  //
  // No fallback list here any more. `items` is seeded from the chosen classes
  // at mount, so it is never empty and the six hardcoded coins that used to
  // stand in for everyone are gone. Placeholder rows carry change: null, not 0
  // — zero read as "not negative", so every one of them drew a green up-arrow
  // and the strip claimed six coins were up before a single price had loaded.
  //
  // Macro events ride behind the prices. They are the browse half of the strip
  // and the prices are the check half, so the prices come first.
  const displayItems = useMemo(() => [...items, ...events], [items, events])

  // Which chips have just moved, and which way.
  //
  // A ticker's whole job is to say that something is happening. The strip
  // repainted the same numbers every minute with nothing to mark the moment a
  // price actually changed, so a live feed and a frozen one looked identical.
  // The flash is on the CHANGE, not on the direction the day is going: a coin
  // that is down but ticking up flashes green for that tick, which is what a
  // trading screen does and what makes the row feel alive.
  const [flashes, setFlashes] = useState({})
  const lastPrices = useRef({})
  const flashTimer = useRef(null)

  useEffect(() => {
    const next = {}
    for (const it of items) {
      if (it.price == null) continue
      const was = lastPrices.current[it.name]
      if (was != null && was !== it.price) next[it.name] = it.price > was ? 'up' : 'down'
      lastPrices.current[it.name] = it.price
    }
    if (!Object.keys(next).length) return
    setFlashes(next)
    // Long enough to notice, short enough to be gone before the next poll.
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlashes({}), 1100)
  }, [items])

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  // A row, not a marquee.
  //
  // Once the strip shows what someone chose at onboarding, a 26-second scroll
  // cycle is the wrong shape: a person who picked gold wants gold, not gold in
  // fifteen seconds. Everything is present at once and the row scrolls
  // sideways under a finger.
  //
  // It also fixes an accessibility bug the marquee had. Under
  // prefers-reduced-motion the animation was paused, which left those users
  // looking at the first two items frozen, with no way to reach the rest.
  //
  // No longer aria-hidden for the same reason: the content is now static and
  // readable, so hiding it from a screen reader would be hiding real data
  // rather than sparing someone an animation.
  // The new look: the row drifts on its own, stops under a finger and picks
  // up again a moment after, and "All" opens every price in a sheet. The
  // items are drawn twice so the drift loops without a jump.
  const stripRef = useRef(null)
  const [sheet, setSheet] = useState(false)
  // Fetch the price list's code once the strip is up and the main thread is
  // idle, so the first tap on All opens it at once instead of waiting on a
  // download with nothing on screen.
  useEffect(() => {
    const go = () => { loadPricesSheet().catch(() => {}) }
    const id = typeof requestIdleCallback === 'function' ? requestIdleCallback(go, { timeout: 4000 }) : setTimeout(go, 2500)
    return () => { typeof cancelIdleCallback === 'function' ? cancelIdleCallback(id) : clearTimeout(id) }
  }, [])
  const runRef = useRef(null)
  const holdRef = useRef(null)
  // ‹ and ›: a page either way, smoothly, with the drift held off meanwhile.
  const nudge = (dir) => {
    const el = stripRef.current
    if (!el) return
    holdRef.current?.(5000)
    el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.7), behavior: 'smooth' })
  }
  // The drift is an animation the browser runs off the main thread, not a
  // frame loop. The strip is on every page for as long as the app is open,
  // and a loop writing scrollLeft every frame made the browser restyle every
  // other running animation (logo, bar icons, halos) every frame too:
  // about a fifth of a 4x throttled CPU, on a page nobody was touching.
  //
  // While drifting, the scroll position is 0 and the row's own transform moves.
  // The moment a hand, wheel or key is on it, the same position is handed to
  // scrollLeft and it is an ordinary scroller; left alone, it is handed back.
  useEffect(() => {
    const el = stripRef.current, run = runRef.current
    if (!v3 || !el || !run) return
    const still = !run.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // half: from an item to its copy. Moving the row by that changes nothing.
    let half = 0, view = 0, total = 0
    const measure = () => {
      const kids = run.children
      half = kids.length ? kids[kids.length / 2].offsetLeft - kids[0].offsetLeft : 0
      view = el.clientWidth
      total = run.offsetWidth
    }
    let anim = null, timer = 0, until = 0
    const at = () => (anim ? ((anim.currentTime || 0) % (half / DRIFT_PX_MS)) * DRIFT_PX_MS : el.scrollLeft)
    const land = () => {               // drift → scroll position
      if (!anim) return
      const x = at() + el.scrollLeft
      anim.cancel(); anim = null
      el.scrollLeft = x < 2 ? x + half : x
    }
    const drift = () => {              // scroll position → drift
      clearTimeout(timer)
      if (anim || still || isScreenCovered()) return
      const wait = until - Date.now()
      if (wait > 0) { timer = setTimeout(drift, wait + 16); return }
      measure()
      if (half <= view) return
      const x = el.scrollLeft % half
      el.scrollLeft = 0
      anim = run.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-half}px)` }], { duration: half / DRIFT_PX_MS, iterations: Infinity })
      anim.currentTime = x / DRIFT_PX_MS
    }
    const hold = (ms = 4000) => { until = Math.max(until, Date.now() + ms); land(); drift() }
    holdRef.current = hold
    // The row is drawn twice, so either edge can wrap to the same place in
    // the other copy: a swipe or ‹ › goes on in both directions forever.
    const onScroll = () => {
      const x = el.scrollLeft
      if (anim) { if (x) hold(); return }   // scrolled by something else
      until = Math.max(until, Date.now() + 800)   // a fling is still going
      // Chips change width as prices load and digits change, so measure
      // again on the way to an edge — rare, and the jump lands exactly.
      if (x < 2 || x >= total - view - 40) measure()
      if (half <= view) return
      if (x < 2) el.scrollLeft = x + half
      else if (x >= total - view - 2) el.scrollLeft = x - half
    }
    // Chips or window resized: carry on from the same place at the new size.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { land(); measure(); drift() }) : null
    ro?.observe(el); ro?.observe(run)
    const opts = { passive: true }, grab = () => hold()
    el.addEventListener('scroll', onScroll, opts)
    const grabs = ['pointerdown', 'touchstart', 'touchmove', 'wheel', 'keydown']
    for (const ev of grabs) el.addEventListener(ev, grab, opts)
    // No drift behind a full-screen layer (the first-run welcome).
    const offCover = onScreenCover(covered => { if (!anim) drift(); else if (covered) anim.pause(); else anim.play() })
    measure()
    if (el.scrollLeft < 2 && half > view) el.scrollLeft = half
    drift()
    return () => {
      clearTimeout(timer)
      land()
      holdRef.current = null
      offCover()
      ro?.disconnect()
      el.removeEventListener('scroll', onScroll)
      for (const ev of grabs) el.removeEventListener(ev, grab)
    }
  }, [v3, displayItems.length])

  const chips = (list, copy) => list.map((t, i) => {
        if (t.type === 'event') {
          return (
            <div key={`ev-${t.title}-${i}-${copy}`} className="tick tick-cal" role="listitem" aria-hidden={copy ? true : undefined}>
              <span className="tick-cal-dot" style={{ background: IMPACT_COLOR[t.impact] || '#eab308' }} />
              <span className="tick-name">{t.title}</span>
              <span className="tick-cal-day">{t.day}</span>
            </div>
          )
        }
        // Three states: up, down, and not knowing yet.
        const pending = t.change == null
        const up = !pending && t.change >= 0
        // Direction colours the chip; magnitude sets how strongly. A 12% move
        // and a 0.1% move were the same shade of nothing before.
        const dir = pending ? 'flat' : up ? 'up' : 'down'
        const mag = pending ? 0 : Math.abs(t.change)
        const tier = mag >= 5 ? 'strong' : mag >= 1 ? 'mid' : 'soft'
        const flash = flashes[t.name]
        return (
          <div
            key={`${t.name}-${i}-${copy}`}
            aria-hidden={copy ? true : undefined}
            className={`tick tick--${dir} tick--${tier}${flash ? ` tick--flash-${flash}` : ''}`}
            role="listitem"
          >
            <span className="tick-name">{t.name}</span>
            <span className="tick-val">{t.price == null ? '–' : `$${fmtPrice(t.price)}`}</span>
            <span className={pending ? 'tick-val' : up ? 'tick-up' : 'tick-dn'}>
              {pending ? '·' : `${up ? '▲' : '▼'} ${Math.abs(t.change).toFixed(2)}%`}
            </span>
          </div>
        )
      })

  if (v3) {
    return (
      <div className="nl-ticker">
        <button type="button" className="nl-ticker-arrow" onClick={() => nudge(-1)} aria-label="‹" tabIndex={-1}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
        </button>
        <div className="ticker-strip nl-ticker-strip" ref={stripRef} tabIndex={0} role="list" aria-label={t('tickerPrices')}>
          <div className="nl-ticker-run" ref={runRef}>
            {chips(displayItems, 0)}
            {chips(displayItems, 1)}
          </div>
        </div>
        <button type="button" className="nl-ticker-arrow" onClick={() => nudge(1)} aria-label="›" tabIndex={-1}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
        </button>
        <button type="button" className="nl-ticker-all" onClick={() => setSheet(true)} onPointerDown={loadPricesSheet}>{t('nlAllPrices')}</button>
        {sheet && <Suspense fallback={null}><PricesSheet items={items} onClose={() => setSheet(false)} /></Suspense>}
      </div>
    )
  }

  return (
    <div className="ticker-strip" tabIndex={0} role="list" aria-label={t('tickerPrices')}>
      {chips(displayItems, 0)}
    </div>
  )
}

export default memo(PriceTicker)
