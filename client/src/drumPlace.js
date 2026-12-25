import { useCallback, useEffect, useRef, useState } from 'react'

// Where the holdings drum sits on Home. It starts in its own spot beside the
// object; carried somewhere else, it stays there on this device. A phone and
// an open foldable each remember their own place.

const KEY = 'wl_drum_place'
const PAD = 6
const EDGE = 110 // carried this close to the top or bottom of the screen, the page scrolls along
const slot = () => (window.innerWidth < 620 ? 'phone' : 'wide')
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} } }
const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* private mode: it just will not be remembered */ } }

const between = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b))

/** Keeps a w × h box inside an area W × H; `air` is the empty band above and below what shows. Pure, for the test. */
export const fitInside = (x, y, { w, h, W, H, air = 0 }) => ({ x: between(x, PAD, W - w - PAD), y: between(y, PAD - air, H - h - PAD + air) })
/** Stored across as a share of the free width, so it survives a wider or narrower screen; down in px. */
export const toSaved = (p, { w, W }) => ({ x: +between((p.x - PAD) / Math.max(1, W - w - 2 * PAD), 0, 1).toFixed(4), y: Math.round(p.y) })
export const fromSaved = (s, d) => fitInside(PAD + s.x * (d.W - d.w - 2 * PAD), s.y, d)

/** `ref` goes on the element to carry; `lift`, `carry` and `drop` follow a finger. `half` is half the height that shows. */
export function useDrumPlace(half = 0) {
  const shows = useRef(half)
  shows.current = half
  const ref = useRef(null)
  const at = useRef(null)     // where it is now, within the area; null = its own spot
  const held = useRef(null)   // { dx, dy, cx, cy, raf }
  const [moved, setMoved] = useState(false)
  const [lifted, setLifted] = useState(false)

  // Its own spot, its size, and the area it may go: the full width of Home's top, the full height of the page.
  const measure = () => {
    const el = ref.current, top = el?.offsetParent
    if (!top) return null
    const page = (el.closest('.dvx') || el.closest('.nl-home') || top).getBoundingClientRect(), t = top.getBoundingClientRect()
    return { homeX: el.offsetLeft + top.clientLeft, homeY: t.top - page.top + el.offsetTop, left: t.left, top: page.top, w: el.offsetWidth, h: el.offsetHeight, W: t.width, H: page.height, air: shows.current ? Math.max(0, el.offsetHeight / 2 - shows.current) : 0 }
  }
  const put = (d) => {
    const el = ref.current
    if (el) el.style.translate = at.current && d ? `${Math.round(at.current.x - d.homeX)}px ${Math.round(at.current.y - d.homeY)}px` : ''
  }
  const settle = useCallback(() => {
    if (held.current) return
    const d = measure(), s = read()[slot()]
    at.current = d && Number.isFinite(s?.x) && Number.isFinite(s?.y) ? fromSaved(s, d) : null
    setMoved(!!at.current)
    put(d)
  }, [])

  useEffect(() => {
    settle()
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    // Home fills in as prices and news arrive, and folds open and shut.
    const ro = new ResizeObserver(settle)
    for (const x of [el, el.offsetParent, el.closest('.dvx')]) if (x) ro.observe(x)
    return () => { ro.disconnect(); cancelAnimationFrame(held.current?.raf); held.current = null }
  }, [settle])

  const save = () => { const d = measure(); if (d && at.current) write({ ...read(), [slot()]: toSaved(at.current, d) }) }
  const follow = () => {
    const h = held.current, d = measure()
    if (!h || !d) return
    at.current = fitInside(h.cx - d.left - h.dx, h.cy - d.top - h.dy, d)
    put(d)
  }
  const lift = (cx, cy) => {
    const d = measure()
    if (!d) return
    const now = at.current || { x: d.homeX, y: d.homeY }
    held.current = { dx: cx - d.left - now.x, dy: cy - d.top - now.y, cx, cy, raf: 0 }
    setMoved(true); setLifted(true)
    try { navigator.vibrate?.(12) } catch { /* no haptics */ }
    const roll = () => {
      const h = held.current
      if (!h) return
      const over = h.cy < EDGE ? h.cy - EDGE : h.cy > window.innerHeight - EDGE ? h.cy - window.innerHeight + EDGE : 0
      if (over && h.gone) { window.scrollBy(0, over / 9); follow() }
      h.raf = requestAnimationFrame(roll)
    }
    held.current.raf = requestAnimationFrame(roll)
  }
  const carry = (cx, cy) => { if (held.current) { Object.assign(held.current, { cx, cy, gone: true }); follow() } }
  const drop = () => {
    const h = held.current
    if (!h) return false
    cancelAnimationFrame(h.raf)
    held.current = null
    setLifted(false)
    if (h.gone) save(); else settle()
    return !!h.gone
  }
  const nudge = (dx, dy) => {
    const d = measure()
    if (!d) return
    const now = at.current || { x: d.homeX, y: d.homeY }
    at.current = fitInside(now.x + dx, now.y + dy, d)
    setMoved(true); put(d); save()
    ref.current?.scrollIntoView?.({ block: 'nearest' })
  }
  const reset = () => { const s = read(); delete s[slot()]; write(s); settle() }

  return { ref, moved, lifted, lift, carry, drop, nudge, reset }
}
