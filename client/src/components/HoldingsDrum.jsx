import { useEffect, useRef, useState } from 'react'
import { AssetLogo } from './HomeTop'
import { useLanguage } from '../LanguageContext'
import { useDrumPlace } from '../drumPlace'

// The balance card's right side: a drum that rolls through every holding,
// each with its logo, ticker and today's move. Every face is a button that
// opens its asset. Drag the drum up or down to spin it by hand; it snaps to a
// holding and rolls on by itself a few seconds later. A mouse over it holds
// it still, and Tab turns each holding to the front in turn.
//
// It can sit anywhere on Home: carry it by the grip under it, or press and
// hold the drum itself (drumPlace.js). Double tap the grip and it goes home.
//
// Driven by requestAnimationFrame. It does nothing while off screen or in a
// background tab, and with reduced motion it only moves when moved.

const FACE_H = 34
// On a wide screen the drum is larger: taller faces, bigger type and logos.
const WIDE = '(min-width: 700px)'
const FACE_H_WIDE = 46
export const WIDE_SCALE = 1.35

function useWide() {
  const mq = typeof window !== 'undefined' ? window.matchMedia?.(WIDE) : null
  const [wide, setWide] = useState(() => !!mq?.matches)
  useEffect(() => {
    if (!mq) return undefined
    const on = () => setWide(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return wide
}
const SECONDS_PER_FACE = 1.9
const RESUME_MS = 3000
const DRAG_PX = 6
const HOLD_MS = 380

/** Every holding the drum shows, in the order given. Pure, for the test. */
export function drumFaces(holdings) {
  return (holdings || []).filter(h => h && h.coin_id)
}

/** The face nearest the front at a given angle (degrees). Pure, for the test. */
export function frontFace(angle, n) {
  if (!(n > 0)) return 0
  const step = 360 / n
  return ((Math.round(angle / step) % n) + n) % n
}

/** The ticker on a face, whole: never cut or shortened. */
export function drumTicker(h) {
  return String(h?.coin_symbol || h?.coin_name || '').toUpperCase()
}

/**
 * The drum's width in px: wide enough for the longest ticker (top line) and
 * the longest price with its move (second line, set smaller). Pure, for the test.
 */
export function drumWidth(faces, priceOf) {
  const need = Math.max(0, ...(faces || []).map(f => Math.max(
    drumTicker(f).length * 6.8,
    (String(priceOf?.(f) || '').length + 6) * 5.2,
  )))
  return Math.round(Math.max(112, Math.min(148, 42 + need)))
}

const pctTxt = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return ''
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`
}

export default function HoldingsDrum({ holdings = [], label = 'Holdings', onAsset, priceOf }) {
  const faces = drumFaces(holdings)
  const n = faces.length
  const { t } = useLanguage()
  const press = useRef(0)           // the press-and-hold timer
  const gripAt = useRef(null)       // where the grip was pressed; true once it is carried
  const tapped = useRef(0)          // when the grip was last tapped
  const box = useRef(null)
  const cyl = useRef(null)
  const angle = useRef(0)
  const hold = useRef(false)        // pointer over it, or keyboard inside it
  const resumeAt = useRef(0)        // after a drag or a tap, roll on from here
  const drag = useRef(null)         // { y, a, moved }
  const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const step = n ? 360 / n : 0
  const wide = useWide()
  const faceH = wide ? FACE_H_WIDE : FACE_H
  const R = n > 2 ? faceH / (2 * Math.tan(Math.PI / n)) + 3 : 0
  const half = R && Math.max(faceH / 2, R) + 4   // half the height that shows
  const place = useDrumPlace(half)

  const paint = (a, ease) => {
    const c = cyl.current
    if (!c) return
    c.style.transition = ease ? 'transform .4s cubic-bezier(.3,1.4,.5,1)' : ''
    c.style.transform = `translateZ(${-R}px) rotateX(${-a}deg)`
  }
  const snap = () => { angle.current = frontFace(angle.current, n) * step; paint(angle.current, true) }

  useEffect(() => {
    if (n < 3) return undefined
    paint(angle.current)
    if (reduced) return undefined
    let raf = 0, timer = 0, last = 0, visible = true
    // About 30 steps a second. The drum turns 18px a second, so a step is half
    // a pixel, and the frames between cost the page as much as the ones that count.
    const next = () => { timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(tick) }, 24) }
    const io = 'IntersectionObserver' in window ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf && !timer) { last = 0; next() } }) : null
    const tick = (t) => {
      // Off screen the loop ends; coming back into view starts it again.
      raf = 0
      if (!visible) return
      const dt = last ? Math.min(0.4, (t - last) / 1000) : 0
      last = t
      const idle = !hold.current && !drag.current && Date.now() >= resumeAt.current
      if (visible && !document.hidden && idle) {
        angle.current = (angle.current + dt * (step / SECONDS_PER_FACE)) % 360
        paint(angle.current)
      }
      next()
    }
    next()
    if (box.current && io) io.observe(box.current)
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); io?.disconnect() }
  }, [n, reduced, faceH]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => clearTimeout(press.current), [])

  if (!n) return null

  // Drag to spin: one face per face height, snapping on release.
  const onPointerDown = (e) => {
    if (n < 3) return
    if (e.button > 0) return
    drag.current = { y: e.clientY, x: e.clientX, a: angle.current, moved: false, id: e.pointerId }
    clearTimeout(press.current)
    press.current = setTimeout(() => {
      const d = drag.current
      if (!d || d.moved) return
      d.moved = d.carry = true
      try { box.current?.setPointerCapture(d.id) } catch { /* not capturable */ }
      place.lift(d.x, d.y)
    }, HOLD_MS)
  }
  const onPointerMove = (e) => {
    const d = drag.current
    if (!d) return
    if (d.carry) { place.carry(e.clientX, e.clientY); return }
    const dy = e.clientY - d.y
    if (!d.moved && Math.abs(e.clientX - d.x) >= DRAG_PX) clearTimeout(press.current)
    if (!d.moved && Math.abs(dy) < DRAG_PX) return
    clearTimeout(press.current)
    if (!d.moved) { d.moved = true; try { box.current?.setPointerCapture(d.id) } catch { /* not capturable */ } }
    angle.current = d.a - (dy / faceH) * step
    paint(angle.current)
  }
  const endDrag = () => {
    const d = drag.current
    drag.current = null
    clearTimeout(press.current)
    if (d?.carry) place.drop()
    if (d?.moved) {
      snap(); resumeAt.current = Date.now() + RESUME_MS; box.current.dataset.dragged = '1'
      // Only the click that ends this drag is ignored, never the next tap.
      setTimeout(() => { if (box.current) delete box.current.dataset.dragged }, 60)
    }
  }
  const open = (f) => (e) => {
    // A drag ends with a click on whatever face is under the finger: not a tap.
    if (box.current?.dataset.dragged) { delete box.current.dataset.dragged; e.preventDefault(); return }
    onAsset?.(f)
  }
  const bringFront = (i) => () => { angle.current = i * step; paint(angle.current, true); resumeAt.current = Date.now() + RESUME_MS }

  // The grip: carries it straight away, and works from the keyboard.
  const STEP = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }
  // On the click, not the release: moved away any sooner, the click would land on whatever is underneath.
  const gripTap = (e) => {
    if (!e.detail || tapped.current < 0) { tapped.current = 0; return }
    const now = Date.now()
    if (now - tapped.current < 350) { place.reset(); tapped.current = 0 } else tapped.current = now
  }
  const grip = (
    <button type="button" className="nl-drum-grip" aria-label={t('nlDrumMove')} title={t('nlDrumMove')}
      onPointerDown={(e) => { if (e.button > 0) return; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* works without */ } place.lift(e.clientX, e.clientY); gripAt.current = [e.clientX, e.clientY] }}
      onPointerMove={(e) => { const g = gripAt.current; if (!g) return; if (g !== true && Math.hypot(e.clientX - g[0], e.clientY - g[1]) < DRAG_PX) return; gripAt.current = true; place.carry(e.clientX, e.clientY) }}
      onClick={gripTap}
      onPointerUp={() => { if (!gripAt.current) return; gripAt.current = null; if (place.drop()) { tapped.current = -1; setTimeout(() => { if (tapped.current < 0) tapped.current = 0 }, 60) } }} onPointerCancel={() => { gripAt.current = null; place.drop() }}
      onKeyDown={(e) => { if (STEP[e.key]) { e.preventDefault(); place.nudge(...STEP[e.key]) } else if (e.key === 'Home' || e.key === 'Escape') { e.preventDefault(); place.reset() } }}>
      <i aria-hidden="true" />
    </button>
  )
  const spot = (drum) => (
    <div ref={place.ref} className={`nl-drum-at${place.moved ? ' is-moved' : ''}${place.lifted ? ' is-lifted' : ''}`} style={half ? { '--drum-half': `${Math.round(half)}px` } : undefined} onContextMenu={(e) => e.preventDefault()}>{drum}{grip}</div>
  )

  const face = (f, i, style) => {
    const pct = Number(f.pct24h)
    const sym = drumTicker(f)
    // Today's price under the ticker, in the card's currency.
    const px = priceOf?.(f) || ''
    return (
      <button key={f.coin_id} type="button" className={`nl-drum-face${sym.length > 12 ? ' long' : ''}`} style={style}
        onClick={open(f)} onFocus={n > 2 ? bringFront(i) : undefined}
        aria-label={`${f.coin_name || sym} ${px} ${pctTxt(f.pct24h)}`.replace(/\s+/g, ' ').trim()}>
        <AssetLogo h={f} size={wide ? 24 : 18} />
        <span className="nl-drum-t">
          <b>{sym}</b>
          <span className="nl-drum-l2">
            {px && <small>{px}</small>}
            <em className={pct > 0 ? 'up' : pct < 0 ? 'down' : ''}>{pctTxt(f.pct24h)}</em>
          </span>
        </span>
      </button>
    )
  }

  // One or two holdings: no drum to turn, just the faces.
  if (n < 3) {
    return spot(<div className={`nl-drum flat${wide ? ' wide' : ''}`} style={{ '--drum-w': `${Math.round(drumWidth(faces, priceOf) * (wide ? WIDE_SCALE : 1))}px` }} role="group" aria-label={label}>{faces.map((f, i) => face(f, i))}</div>)
  }

  return spot(
    <div ref={box} className={`nl-drum${wide ? ' wide' : ''}`} style={{ '--drum-w': `${Math.round(drumWidth(faces, priceOf) * (wide ? WIDE_SCALE : 1))}px` }} role="group" aria-label={label}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') hold.current = true }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') { hold.current = false; if (!drag.current) snap() } }}
      onFocus={() => { hold.current = true }} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) hold.current = false }}>
      <span className="nl-drum-cyl" ref={cyl}>
        {faces.map((f, i) => face(f, i, { transform: `rotateX(${i * step}deg) translateZ(${R}px)` }))}
      </span>
    </div>
  )
}
