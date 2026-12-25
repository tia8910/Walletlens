import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo, lazy, Suspense } from 'react'
import Icon from './Icon'
import CoinLogo, { logoSources } from './CoinLogo'
import { AssetSheet, DriveMark, seedBalances, setupAsset, rowValue } from './WelcomeStart'
import './NativeOnboarding.css'
import { api } from '../api'
import { track, trackProfileCreated } from '../analytics'
import { POPULAR_FIAT } from '../data/assets'
import { INTERESTS_EVENT } from '../data/interestsEvent'
import { useLanguage, LANGUAGES } from '../LanguageContext'
import { useBiometricLock } from './BiometricLock'
import { isDriveConfigured } from '../googleDrive'
import { loadProAlerts, saveProAlerts, makeRule } from '../alertRules'
import { hasNativeGoals } from '../goalNative'
import { requestNotifyPermission } from '../localNotify'
import { noteAskShown } from '../push'
import { canPinWidget, pinWidget } from '../nativeWidgets'
import useKeyboardDock from '../hooks/useKeyboardDock'
import sfx from '../sfx'
import { primeEffectAudio } from '../screenEffectsRuntime'
import {
  STEPS, starterAssets, assetKey, lookOf, piecesOf, sharesOf, insightOf, sliderMax, amountAt, positionOf,
  layersFor, alertLevel, interestsOf, readDraft, writeDraft,
} from '../onboardModel'

const SmartImport = lazy(() => import('./SmartImport'))

// First-run onboarding in the Android app: you build your portfolio as one
// solid object. Each asset is a piece in its own material with its logo in
// relief; it drops in when picked, grows as you pull it up, settles to its
// true share, gets an alert line drawn through it, goes under glass behind a
// fingerprint, and lands in a home screen widget. By the end the balances are
// saved for real, so Home does not open empty.
//
// The object itself is onboardScene.js (3D, loaded on demand); what it is made
// of is onboardModel.js. This file is the words, the controls and the saving.

const ONBOARD_KEY = 'wl_welcomed_v2'

// How far through the flow the user got, and what they typed (DRAFT_KEY in
// onboardModel.js). Completion is only recorded on the last step, so anything
// that reloads the page mid-flow (an OS memory kill, a crash, a system dialog
// on a small phone) would otherwise drop them back at the start with every
// answer gone.
const ONBOARD_STEP_KEY = 'wl_welcome_step_v2'

// The object as it stands on the first screen, and the coins around it.
const HERO = [setupAsset('other', 'real-estate'), setupAsset('metal', 'gold-g'), setupAsset('stock', 'AAPL'), setupAsset('crypto', 'ethereum'), setupAsset('crypto', 'bitcoin')]
const COINS = [...HERO, setupAsset('crypto', 'solana'), setupAsset('stock', 'TSLA'), setupAsset('stock', 'NVDA'), setupAsset('cash', 'USD')].map(lookOf)
const YAW = { welcome: -38, own: 38, weight: -30, reveal: 140, line: 222, glass: 322, ready: 412 }

const usd0 = (v) => '$' + Math.round(v || 0).toLocaleString('en-US')
const calm = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

function readCurrency() {
  try {
    const c = (JSON.parse(localStorage.getItem('wl_settings') || '{}').currency || 'USD').toUpperCase()
    return POPULAR_FIAT.some(f => f.code === c) ? c : 'USD'
  } catch { return 'USD' }
}

/** The figure that counts up to `value` whenever it lands on a new one. */
function CountUp({ value, run }) {
  const [v, setV] = useState(run && !calm() ? 0 : value)
  useEffect(() => {
    if (!run || calm()) { setV(value); return undefined }
    let raf = 0
    const t0 = performance.now() + 300
    const tick = (now) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 1300))
      setV(value * (1 - (1 - k) ** 4))
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, run])
  return <span aria-label={usd0(value)}>{usd0(v)}</span>
}

/** "Gold · gram" is a choice in the picker; anywhere else it is just gold. */
const nameOf = (a) => String(a?.label || a?.sym || '').split(' · ')[0]

function Badge({ asset, size }) {
  if (asset.id === 'other:real-estate') return <span className="onb-home" style={{ width: size, height: size }} aria-hidden="true"><Icon name="home" size={size * 0.56} /></span>
  return <span className="onb-logo" style={{ width: size, height: size }} aria-hidden="true"><CoinLogo coinId={asset.id} symbol={asset.sym} image={asset.image || ''} size={size} /></span>
}

/** Without WebGL the object is drawn flat: the same pieces, the same order. */
function FlatObject({ layers }) {
  return (
    <div className="onb-flat" aria-hidden="true">
      {layers.map(l => <span key={l.key} style={{ height: Math.max(10, l.h), background: l.look.c, opacity: l.dim ? 0.35 : 1 }} />)}
    </div>
  )
}

export default function NativeOnboarding({ onDone }) {
  const { t, lang, setLang } = useLanguage()
  const { enabled: locked, available: canLock, enable: enableLock } = useBiometricLock()
  const [driveOk] = useState(() => { try { return isDriveConfigured() } catch { return false } })
  const [canPin] = useState(canPinWidget)
  const [draft] = useState(readDraft)

  const [step, setStep] = useState(() => {
    try {
      const i = parseInt(localStorage.getItem(ONBOARD_STEP_KEY) || '0', 10)
      return Number.isFinite(i) ? Math.min(Math.max(i, 0), STEPS.length - 1) : 0
    } catch { return 0 }
  })
  const id = STEPS[step]
  const [rows, setRows] = useState(draft.rows || [])          // { asset, amt } as typed here
  const [at, setAt] = useState(0)                             // which row is being weighed
  const [holdings, setHoldings] = useState([])                // already saved: an import or a restore
  const [restored, setRestored] = useState(!!draft.restored)
  const [prices, setPrices] = useState(() => api.getCachedPrices([...starterAssets(), ...(draft.rows || []).map(r => r.asset)].map(a => a.id).join(',')) || {})
  // A source that came back empty must not wipe a price already known.
  const mergePrices = useCallback(p => setPrices(prev => ({ ...prev, ...Object.fromEntries(Object.entries(p || {}).filter(([, v]) => v?.usd > 0)) })), [])
  const [focus, setFocus] = useState('')
  const [fall, setFall] = useState(draft.fall || 15)
  const [alert, setAlert] = useState(draft.alert || null)     // { target, allowed }
  const [drive, setDrive] = useState(!!draft.drive)
  const [sheet, setSheet] = useState('')                      // restore | code | asset | shot
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [heads, setHeads] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [wallets, setWallets] = useState(null)
  const [turn, setTurn] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [flat, setFlat] = useState(false)
  const [sound, setSound] = useState(() => sfx.isEnabled())
  // While a number is typed the screen lays itself out above the keyboard.
  const [typing, setTyping] = useState(false)
  const dock = useKeyboardDock(setTyping)

  const currency = useMemo(readCurrency, [])
  const starters = useMemo(() => starterAssets(t, currency), [t, currency])
  const extras = rows.map(r => r.asset).filter(a => !starters.some(s => assetKey(s) === assetKey(a)))
  const pieces = useMemo(() => piecesOf(rows, holdings, prices), [rows, holdings, prices])
  const total = pieces.reduce((s, p) => s + p.value, 0)
  // A total missing a price is not today's total: no alert is drawn from it.
  const priced = pieces.length > 0 && pieces.every(p => p.value > 0)
  const shares = sharesOf(pieces)
  const row = rows[Math.min(at, rows.length - 1)] || null
  const max = row ? sliderMax(row.asset, prices) : 1

  useEffect(() => { try { localStorage.setItem(ONBOARD_STEP_KEY, String(step)) } catch {} }, [step])
  useEffect(() => { writeDraft({ rows, fall, alert, drive, restored }) }, [rows, fall, alert, drive, restored])
  useEffect(() => { try { track('onboarding_step_view', { step: id }) } catch {} }, [id])
  // The music starts here, or with the first tap where the phone wants one,
  // and holds its breath while the app is out of sight.
  const idRef = useRef(id)
  idRef.current = id
  useEffect(() => {
    try { sfx.onboarding().start(idRef.current) } catch {}
    const onSight = () => sfx.pause(document.hidden)
    document.addEventListener('visibilitychange', onSight)
    return () => { document.removeEventListener('visibilitychange', onSight); try { sfx.onboarding().stop() } catch {} }
  }, [sound])
  function pickLang(code) {
    if (code === lang) return
    try { setLang(code); track('language_changed', { lang: code, source: 'onboarding' }) } catch {}
    try { sfx.onboarding().next(LANGUAGES.findIndex(l => l.code === code)); sfx.haptic(8) } catch {}
  }
  function toggleSound() {
    const on = !sound
    sfx.setEnabled(on); setSound(on)
  }

  const loadHoldings = useCallback(() => api.getPortfolio().then(h => { setHoldings(h || []); return h || [] }).catch(() => []), [])
  useEffect(() => { loadHoldings() }, [loadHoldings])

  // Live prices for the tiles, whatever was picked, and whatever is saved.
  const ids = [...new Set([...starters, ...rows.map(r => r.asset)].filter(a => !a.valued).map(a => a.id).concat(holdings.map(h => h.coin_id).filter(x => !/^(other|bond):/.test(x))))].join(',')
  useEffect(() => {
    let alive = true
    api.getPrices(ids).then(p => { if (alive) mergePrices(p) }).catch(() => {})
    return () => { alive = false }
  }, [ids, mergePrices])

  // ── moving through it ───────────────────────────────────────────────────
  const catsRef = useRef([])
  const go = useCallback((name) => {
    const forward = STEPS.indexOf(name) > STEPS.indexOf(idRef.current)
    setStep(STEPS.indexOf(name)); setTurn(0); setFocus(''); setError(''); setSheet('')
    if (name === 'weight') setAt(0)
    try { name === 'reveal' ? sfx.onboarding().assemble(catsRef.current) : sfx.onboarding().step(name, forward); sfx.haptic(name === 'reveal' ? [12, 30, 18] : 8) } catch {}
  }, [])
  const has = pieces.length > 0
  catsRef.current = pieces.map(p => p.asset.cat).reverse()

  function back() {
    if (sheet) { setSheet(''); return }
    if (id === 'weight' && at > 0) { setAt(at - 1); setTurn(x => x - 24); return }
    const to = { own: 'welcome', weight: 'own', reveal: rows.length ? 'weight' : 'own', line: 'reveal', glass: priced ? 'line' : has ? 'reveal' : 'own', ready: 'glass' }[id]
    if (to) go(to)
  }
  function skip() {
    try { track('onboarding_skip', { from: id }) } catch {}
    go(id === 'glass' ? 'ready' : 'glass')
  }

  // The phone's Back button steps back through the story instead of leaving
  // the app from the middle of it. The Android app's Back follows the page's
  // history, so one entry is added while onboarding is open; Back on a later
  // step goes one step back and puts the entry back. On the first step Back
  // works as usual. The entry is taken away again when onboarding closes, so
  // the first Back on the dashboard is not swallowed.
  const stepRef = useRef(0)
  stepRef.current = sheet ? 1 : step
  const backRef = useRef(back)
  backRef.current = back
  useEffect(() => {
    try { window.history.pushState({ ...(window.history.state || {}), wlOnboard: true }, '') } catch { /* no history */ }
    const onPop = () => {
      if (stepRef.current > 0) {
        backRef.current()
        try { window.history.pushState({ ...(window.history.state || {}), wlOnboard: true }, '') } catch { /* no history */ }
      }
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      try { if (window.history.state?.wlOnboard) window.history.back() } catch { /* no history */ }
    }
  }, [])

  // ── the object ──────────────────────────────────────────────────────────
  const root = useRef(null), panel = useRef(null), card = useRef(null), canvas = useRef(null), scene = useRef(null)
  const [room, setRoom] = useState({ w: 390, bottom: 430, card: null })
  useLayoutEffect(() => {
    const measure = () => {
      if (!root.current || !panel.current) return
      const p = panel.current, c = card.current
      const next = { w: root.current.clientWidth, bottom: p.offsetTop, card: c ? { x: p.offsetLeft + c.offsetLeft, y: p.offsetTop + c.offsetTop - p.scrollTop, w: c.offsetWidth, h: c.offsetHeight } : null }
      setRoom(r => (JSON.stringify(r) === JSON.stringify(next) ? r : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(root.current); ro.observe(panel.current)
    return () => ro.disconnect()
  }, [id, typing])

  const { layers, height } = layersFor(id, { pieces, rows, at: Math.min(at, rows.length - 1), focus, prices, hero: HERO })
  const target = useMemo(() => {
    let place
    if (id === 'ready' && room.card) {
      const rtl = document.documentElement.dir === 'rtl'
      place = { x: rtl ? room.card.x + room.card.w - 86 : room.card.x + 86, y: room.card.y + room.card.h * 0.78, scale: room.card.h / 345 }
    } else {
      const top = 60, need = id === 'welcome' ? 385 : 330
      const scale = Math.max(0.4, Math.min(1.2, (room.bottom - top) / need, room.w / 360))
      const spare = Math.max(0, room.bottom - top - need * scale)
      place = { x: room.w / 2, y: room.bottom - 88 * scale - spare / 2, scale }
    }
    return {
      ...place, yaw: YAW[id] + turn, drag: dragging, layers, coins: id === 'welcome',
      plane: { on: id === 'line', y: height * (1 - fall / 100) },
      glass: { on: locked && (id === 'glass' || id === 'ready'), h: Math.max(height, 40) + 16 },
      sweep: `${id}${locked}${!!alert}`,
    }
  }, [id, room, turn, dragging, layers, height, fall, locked, alert])
  const latest = useRef(target)
  latest.current = target
  useEffect(() => { scene.current?.set(target) }, [target])
  useEffect(() => {
    let gone = false
    import('../onboardScene').then(({ createOnboardScene }) => {
      if (gone || !canvas.current) return
      scene.current = createOnboardScene(canvas.current, { coinLooks: COINS, logoUrls: logoSources })
      scene.current.set(latest.current)
    }).catch(() => { if (!gone) setFlat(true) })
    return () => { gone = true; try { scene.current?.stop() } catch {}; scene.current = null }
  }, [])

  // Turn it with a finger on any step; on the weighing step, pulling up adds.
  const drag = useRef(null)
  function dragStart(e) {
    // Touching the object puts the keyboard away.
    if (typing) document.activeElement?.blur?.()
    drag.current = { x: e.clientX, y: e.clientY, turn, pos: row ? positionOf(row.amt, max) : 0 }
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* works without */ }
    setDragging(true)
  }
  function dragMove(e) {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = d.y - e.clientY
    setTurn(d.turn + dx * 0.6)
    if (id === 'weight' && row && (d.pulling || Math.abs(dy) > 10)) { d.pulling = true; pull(d.pos + dy / 260) }
  }
  function dragEnd() { drag.current = null; setDragging(false) }

  // ── picking and weighing ────────────────────────────────────────────────
  function toggle(asset) {
    const k = assetKey(asset), on = rows.some(r => assetKey(r.asset) === k)
    setRows(on ? rows.filter(r => assetKey(r.asset) !== k) : [...rows, { asset, amt: '' }])
    setTurn(x => x + (on ? -20 : 20))
    try { on ? sfx.onboarding().lift() : sfx.onboarding().land(asset.cat, rows.length); sfx.haptic(on ? 5 : 12) } catch {}
    if (!on) try { track('welcome_start_pick', { cat: asset.cat, asset_category: asset.category }) } catch {}
  }
  function pickFromSheet(asset) {
    setSheet('')
    if (!rows.some(r => assetKey(r.asset) === assetKey(asset))) toggle(asset)
  }
  function setAmount(v) {
    const clean = typeof v === 'number' ? (v > 0 ? String(v) : '') : v.replace(',', '.').replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
    setRows(prev => prev.map(r => (r === prev[Math.min(at, prev.length - 1)] ? { ...r, amt: clean } : r)))
  }

  /** Dragged or slid: the piece grows, and is heard growing. */
  function pull(pos) {
    setAmount(amountAt(pos, max))
    try { sfx.onboarding().grow(pos, row.asset.cat) } catch {}
  }

  async function openShot() {
    try { const w = await api.ensureWallet(); setWallets([w]); setSheet('shot') } catch { setError(t('obBioSetupError')) }
  }
  async function imported() {
    // Saved by the importer itself; what was typed here stays beside it.
    const h = await loadHoldings()
    setSheet('')
    if (h.length) go('reveal')
  }

  // ── the first alert ─────────────────────────────────────────────────────
  // Android asks here, straight after the tap that wants it, and never before.
  // A "no" costs nothing: the line is saved either way and rings in the app.
  async function setLine() {
    if (busy) return
    setBusy(true)
    const level = alertLevel(total, fall)
    try { noteAskShown() } catch {}
    const allowed = await requestNotifyPermission().catch(() => false)
    setAlert({ target: level, allowed })
    setBusy(false)
    try { sfx.onboarding().set(); sfx.haptic([10, 40, 10]) } catch {}
    try { track('onboarding_alert_set', { allowed }) } catch {}
    if (allowed) { setHeads(true); setTimeout(() => setHeads(false), 3200) }
  }

  // ── the glass ───────────────────────────────────────────────────────────
  async function seal() {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (await enableLock()) { try { track('biometric_enabled_onboarding'); sfx.onboarding().seal(); sfx.haptic([20, 40, 60]) } catch {} }
      else setError(t('obBioSetupFailed'))
    } catch { setError(t('obBioSetupError')) }
    finally { setBusy(false) }
  }

  // ── bringing one back ───────────────────────────────────────────────────
  // Google's sign-in leaves the page. Setup is marked done first; on the way
  // back the app itself finds the backup and restores it.
  async function restoreFromDrive() {
    try { track('onboarding_drive_connect', { with_balances: false, restore: true }) } catch {}
    await finish({ drive: true })
  }
  async function restoreFromCode() {
    if (busy || !code.trim()) return
    setBusy(true); setError('')
    try {
      const { applyBackupCode } = await import('../backupCore')
      await applyBackupCode(code)
      setRows([]); setRestored(true); setCode('')
      const h = await loadHoldings()
      try { track('onboarding_restore', { method: 'code' }) } catch {}
      go(h.length ? 'reveal' : 'glass')
    } catch { setError(t('nbBadCode')) }
    finally { setBusy(false) }
  }

  // ── the end: everything is saved for real ───────────────────────────────
  async function finish({ drive: toDrive = drive } = {}) {
    // Unlock the screen-effects AudioContext while we are still inside the tap.
    // sfx has its own; without this the first burst on the dashboard is silent.
    // Synchronous on purpose: it has to happen before the first await.
    try { primeEffectAudio() } catch {}
    if (busy) return
    setBusy(true)
    let backfill = null
    try {
      const seeds = rows.filter(r => parseFloat(r.amt) > 0)
      if (seeds.length) {
        backfill = (await seedBalances(seeds, prices, 'native_onboarding')).ids
        writeDraft(null)     // saved: a reload from here must not save them twice
        trackProfileCreated({ method: 'welcome_balances', source: 'native_onboarding' })
      }
      if (alert && !loadProAlerts().some(r => r.kind === 'value_below' && r.target === alert.target)) {
        saveProAlerts([makeRule({ type: 'goal', kind: 'value_below', target: alert.target }), ...loadProAlerts()])
      }
    } catch { /* what could be saved is saved; Home still opens */ }
    const list = interestsOf(pieces)
    try {
      if (list.length) localStorage.setItem('wl_interests', JSON.stringify(list))
      localStorage.setItem('wl_interests_done', '1')
      localStorage.setItem('wl_started', '1')
      localStorage.setItem(ONBOARD_KEY, '1')
      localStorage.removeItem(ONBOARD_STEP_KEY)
    } catch {}
    writeDraft(null)
    try { track('onboarding_complete', { assets: pieces.length, alert: !!alert, lock: locked, drive: toDrive }) } catch {}
    try { sfx.onboarding().finish(); sfx.haptic([20, 40, 60]) } catch {}
    if (list.length) try { window.dispatchEvent(new CustomEvent(INTERESTS_EVENT, { detail: list })) } catch {}
    try { window.dispatchEvent(new Event('wl-welcome-done')); window.dispatchEvent(new Event('wl:portfolio-updated')) } catch {}
    if (backfill?.length) api.backfillCostBasis(backfill).catch(() => {})
    try { onDone?.() } catch {}
    if (toDrive) { try { (await import('../driveSync')).connect().catch(() => {}) } catch { /* stays on Home */ } }
    // A restored backup carries the language, theme and settings too, which
    // the running app only reads when it starts.
    else if (restored) try { window.location.replace('/dashboard/') } catch {}
  }

  // ── what the main button does ───────────────────────────────────────────
  const last = at >= rows.length - 1
  const main = {
    welcome: { label: t('nbBegin'), on: () => go('own') },
    own: rows.length ? { label: t('nbGive'), on: () => go('weight') } : { label: t('nbChoose'), off: true },
    weight: !last ? { label: t('nbNext')(nameOf(rows[at + 1]?.asset)), on: () => { setAt(at + 1); setTurn(x => x + 24); try { sfx.onboarding().next(at); sfx.haptic(8) } catch {} } }
      : has ? { label: t('nbTogether'), on: () => go('reveal') } : { label: t('nbAmount'), off: true },
    reveal: { label: t(priced ? 'nbProtect' : 'nbContinue'), on: () => go(priced ? 'line' : 'glass') },
    line: alert ? { label: t('nbContinue'), on: () => go('glass') } : { label: t('nbSetLine'), on: setLine },
    glass: canLock && !locked ? { label: t('nbSeal'), on: seal } : { label: t('nbContinue'), on: () => go('ready') },
    ready: { label: busy ? t('obSettingUp') : t('nbEnter'), on: () => finish() },
  }[id]
  const canSkip = id === 'own' || id === 'weight' || (id === 'line' && !alert) || (id === 'glass' && canLock && !locked)
  const insight = priced ? insightOf(pieces) : null
  const level = alert?.target ?? alertLevel(total, fall)
  const [before, after] = t('nbLineText')('\u0000').split('\u0000')
  const a = row?.asset
  const worth = row ? rowValue(row, prices) : 0

  return (
    <div className="onb" ref={el => { root.current = el; dock.ref.current = el }} onFocus={dock.onFocus} onBlur={dock.onBlur} role="dialog" aria-modal="true" aria-label="WalletLens">
      <canvas ref={canvas} className="onb-canvas" aria-hidden="true" style={flat ? { display: 'none' } : undefined}
        onPointerDown={dragStart} onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={dragEnd} />
      {flat && id !== 'ready' && <FlatObject layers={layers} />}

      <div className="onb-top">
        {id === 'welcome' ? (
          <>
            <b className="onb-brand">WalletLens</b>
            <button className="onb-sound" onClick={toggleSound} aria-pressed={sound} aria-label={t('nbSound')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z" /><path d={sound ? 'M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11' : 'M16 9.500l5 5M21 9.500l-5 5'} /></svg></button>
          </>
        ) : (
          <>
            <button className="onb-back" onClick={back} aria-label={t('obBack')}><Icon name="arrow-left" size={22} /></button>
            <button className="onb-sound" onClick={toggleSound} aria-pressed={sound} aria-label={t('nbSound')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z" /><path d={sound ? 'M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11' : 'M16 9.500l5 5M21 9.500l-5 5'} /></svg></button>
            {canSkip && <button className="onb-quiet" onClick={skip}>{t('obSkip')}</button>}
          </>
        )}
      </div>

      <div className={`onb-panel is-${id}`} ref={panel} key={id}>
        {id === 'welcome' && (
          <>
            <h1 className="onb-h1">{t('nbHello')}</h1>
            <p className="onb-p">{t('nbHelloSub')}</p>
            {/* All of them in the open: it starts on the phone's language, but
                nobody should have to find where to change it. */}
            <div className="onb-langs" role="radiogroup" aria-label={t('obSecLanguage')}>
              {LANGUAGES.map(l => (
                <button key={l.code} role="radio" aria-checked={l.code === lang} lang={l.code} className={l.code === lang ? 'on' : ''} onClick={() => pickLang(l.code)}>{l.native}</button>
              ))}
            </div>
          </>
        )}

        {id === 'own' && (
          <>
            <h1 className="onb-h2">{t('nbOwn')}</h1>
            <div className="onb-tiles">
              {[...starters, ...extras].map(x => {
                const on = rows.some(r => assetKey(r.asset) === assetKey(x))
                return (
                  <button key={assetKey(x)} className={`onb-tile${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(x)}>
                    <Badge asset={x} size={34} />
                    <span>{x.cat === 'cash' ? t('catCash') : nameOf(x)}</span>
                  </button>
                )
              })}
              <button className={`onb-tile is-more${(starters.length + extras.length) % 3 ? '' : ' is-row'}`} onClick={() => setSheet('asset')}>
                <Icon name="plus" size={22} /><span>{t('nbMore')}</span>
              </button>
            </div>
          </>
        )}

        {id === 'weight' && a && (
          <>
            <h1 className="onb-ask"><Badge asset={a} size={28} />
              {a.cat === 'cash' ? t('nbHowMuchCash')(a.sym) : a.id === 'other:real-estate' ? t('nbHomeWorth') : a.valued ? t('nbWorthOf')(nameOf(a)) : a.cat === 'stock' || a.cat === 'local' ? t('nbShares')(a.label) : t('nbHowMuch')(nameOf(a))}
            </h1>
            <label className="onb-amount" style={{ '--n': Math.max(1, row.amt.length) }}>
              {a.valued && <i>$</i>}
              <input type="text" inputMode="decimal" value={row.amt} placeholder="0" onChange={e => setAmount(e.target.value)}
                enterKeyHint={last ? 'done' : 'next'}
                onKeyDown={e => { if (e.key === 'Enter') { if (last) e.currentTarget.blur(); else main.on() } }} aria-label={`${a.label} ${a.unit}`} autoComplete="off" />
            </label>
            <p className="onb-worth">{!(parseFloat(row.amt) > 0) ? t('nbPull') : a.valued ? t('nbEstimate') : worth > 0 ? t('nbAtPrice')(usd0(worth)) : t('nbPriceWait')}</p>
            <input type="range" className="onb-range" min="0" max="1000" step="1" value={Math.round(positionOf(row.amt, max) * 1000)}
              onChange={e => pull(Number(e.target.value) / 1000)} aria-label={a.label} aria-valuetext={`${row.amt || 0} ${a.unit}`} />
            <button className="onb-link" onClick={openShot}>{t('nbShot')}</button>
          </>
        )}

        {id === 'reveal' && (
          <>
            <h1 className="onb-total">{total > 0 ? <CountUp value={total} run /> : <small>{t('nbNoTotal')}</small>}</h1>
            <div className="onb-split">
              {pieces.slice(0, 6).map((p, i) => (
                <button key={p.key} aria-pressed={focus === p.asset.id} className={focus === p.asset.id ? 'on' : ''} onClick={() => { setFocus(focus === p.asset.id ? '' : p.asset.id); try { sfx.onboarding().touch(p.asset.cat, i); sfx.haptic(6) } catch {} }}>
                  <Badge asset={p.asset} size={24} /><span>{nameOf(p.asset)}</span>{total > 0 && <b>{shares[i]}%</b>}
                </button>
              ))}
            </div>
            {total > 0 && !priced && <p className="onb-note">{t('nbPriceWait')}</p>}
            {insight && <p className="onb-p">{insight.key === 'single' ? t('nbSingle')(nameOf({ label: insight.name })) : insight.key === 'slow' ? t('nbSlow')(insight.pct) : t('nbTop')(nameOf({ label: insight.name }), insight.pct)}</p>}
          </>
        )}

        {id === 'line' && (
          <>
            <h1 className="onb-h2">{t('nbLine')}</h1>
            <p className="onb-p">{before}<b className="onb-acc" dir="ltr">{usd0(level)}</b>{after} {hasNativeGoals() && t('nbLineClosed')}</p>
            <input type="range" className="onb-range is-line" min="5" max="50" step="1" value={fall} onChange={e => { setFall(Number(e.target.value)); setAlert(null); try { sfx.onboarding().line(Number(e.target.value) / 50) } catch {} }}
              aria-label={t('nbLineSlider')} aria-valuetext={`${fall}%`} />
            <p className="onb-note" role="status">{alert ? t(alert.allowed ? 'nbLineSet' : 'nbLineInApp') : t('nbLineBelow')(fall)}</p>
          </>
        )}

        {id === 'glass' && (
          <>
            <h1 className="onb-h2">{t(locked ? 'nbSealed' : 'nbGlass')}</h1>
            <p className="onb-p">{t(canLock ? 'nbGlassSub' : 'nbGlassSubNoLock')}</p>
            {error && <p className="onb-err" role="alert">{error}</p>}
            {driveOk && (
              <button className="onb-switch" role="switch" aria-checked={drive} onClick={() => { setDrive(!drive); try { sfx.haptic(8) } catch {} }}>
                <DriveMark /><span><b>{t('nbDrive')}</b><small>{t('nbDriveSub')}</small></span><i className={drive ? 'on' : ''} aria-hidden="true" />
              </button>
            )}
          </>
        )}

        {id === 'ready' && (
          <>
            <div className="onb-card" ref={card}>
              <span>{t('nbMine')}</span><b>{usd0(total)}</b><small>{has ? t('nbPieces')(pieces.length) : t('nbRoom')}</small>
              <div className="onb-chips">{pieces.slice(0, 5).map(p => <Badge key={p.key} asset={p.asset} size={26} />)}</div>
            </div>
            {canPin && <button className="onb-link" onClick={() => { if (pinWidget()) setPinned(true); try { track('onboarding_widget_pin') } catch {} }}>{t(pinned ? 'nbWidgetAsked' : 'nbWidget')}</button>}
            <h1 className="onb-h1">{t(has ? 'nbYours' : 'nbReady')}</h1>
            <dl className="onb-sum">
              <div><dt>{t('nbYourLine')}</dt><dd className={alert ? 'on' : ''}>{alert ? usd0(alert.target) : t('nbNotSet')}</dd></div>
              {canLock && <div><dt>{t('nbLock')}</dt><dd className={locked ? 'on' : ''}>{t(locked ? 'nbOn' : 'nbOff')}</dd></div>}
              {driveOk && <div><dt>{t('nbCopy')}</dt><dd className={drive ? 'on' : ''}>{t(drive ? 'nbOn' : 'nbOff')}</dd></div>}
            </dl>
          </>
        )}
      </div>

      <div className="onb-foot">
        {/* Next keeps the keyboard up, so amounts can be typed one after another. */}
        <button className="onb-main" onPointerDown={e => { if (typing && !last) e.preventDefault() }} onMouseDown={e => { if (typing && !last) e.preventDefault() }} onClick={main.on} disabled={main.off || busy}>{main.label}</button>
        {id === 'welcome' && <button className="onb-quiet is-wide" onClick={() => { setError(''); setSheet('restore') }}>{t('nbHaveBackup')}</button>}
      </div>

      {heads && (
        <div className="onb-heads" role="status"><b>{t('nbHeads')(usd0(level))}</b><small>{t('nbHeadsSub')}</small></div>
      )}

      {sheet && sheet !== 'asset' && <div className="onb-scrim" onClick={() => setSheet('')} />}
      {(sheet === 'restore' || sheet === 'code') && (
        <div className="onb-sheet" role="dialog" aria-modal="true" aria-label={t('nbBring')}>
          <h2 className="onb-h2">{t('nbBring')}</h2>
          {sheet === 'restore' ? (
            <>
              {driveOk && <button className="onb-main" onClick={restoreFromDrive} disabled={busy}>{t('nbRestoreDrive')}</button>}
              <button className={driveOk ? 'onb-second' : 'onb-main'} onClick={() => setSheet('code')}>{t('nbUseCode')}</button>
            </>
          ) : (
            <>
              <textarea className="onb-code" value={code} onChange={e => setCode(e.target.value)} placeholder={t('nbPaste')} aria-label={t('nbPaste')} rows={4} spellCheck={false} autoComplete="off" dir="ltr" />
              {error && <p className="onb-err" role="alert">{error}</p>}
              <button className="onb-main" onClick={restoreFromCode} disabled={busy || !code.trim()}>{busy ? t('obSettingUp') : t('nbRestore')}</button>
            </>
          )}
          <button className="onb-quiet is-wide" onClick={() => setSheet('')}>{t('nbCancel')}</button>
        </div>
      )}
      {sheet === 'shot' && wallets && (
        <div className="onb-sheet is-tall" role="dialog" aria-modal="true" aria-label={t('nbShot')}>
          <Suspense fallback={<p className="onb-p">{t('obSettingUp')}</p>}><SmartImport wallets={wallets} defaultMode="screenshot" onImported={imported} /></Suspense>
          <button className="onb-quiet is-wide" onClick={() => setSheet('')}>{t('nbCancel')}</button>
        </div>
      )}
      {sheet === 'asset' && (
        <div className="su-vars onb-assets">
          <AssetSheet cat="crypto" current={null} prices={prices} onPrices={mergePrices} onPick={pickFromSheet} onClose={() => setSheet('')} />
        </div>
      )}
    </div>
  )
}
