import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { claimStage } from '../stageHost'
import { homeObject } from '../onboardModel'

// The portfolio as one 3D object, on Home and at the top of the other pages.
// `pose` says how it stands there and `extra` what stands with it. Turn it with a finger; it rests when
// left alone. Without WebGL, or on Data Saver, `onFail` lets Home close the
// space instead of leaving a hole.

const REST_MS = 20000
const HOME = { yaw: 38, size: 1 }
export const savesData = () => { try { return !!navigator.connection?.saveData } catch { return false } }

export default function HomeStage({ enriched, fall = null, label, onFail, obj: given = null, pose = HOME, extra = null }) {
  const box = useRef(null), stage = useRef(null)
  const [size, setSize] = useState({ w: 390, h: 300 })
  const [turn, setTurn] = useState(0)
  const [drag, setDrag] = useState(false)
  const held = useRef(null)
  const fallKey = JSON.stringify(fall)
  // Rebuilt when what is held changes by enough to see, not on every price tick.
  const shape = (enriched || []).map(h => `${h.coin_id}:${Math.round(h.value / 10)}`).join()
  const own = useMemo(() => (given ? null : homeObject(enriched, { fall })), [shape, fallKey, given]) // eslint-disable-line react-hooks/exhaustive-deps

  const obj = given || own

  useLayoutEffect(() => {
    const el = box.current
    const measure = () => setSize(s => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const target = useMemo(() => {
    const scale = Math.min(size.w / 500, size.h / 330) * pose.size
    return {
      x: size.w / 2, y: size.h - 84 * scale, scale, yaw: pose.yaw + turn, drag, layers: obj.layers, hoops: true, coins: false,
      plane: { on: false, y: 200 }, glass: { on: false, h: obj.height + 16 }, sweep: fallKey, rest: REST_MS, ...extra,
    }
  }, [size, turn, drag, obj, fallKey, pose, extra])
  const latest = useRef(target)
  latest.current = target

  useEffect(() => {
    if (savesData()) { onFail?.(); return undefined }
    const s = stage.current = claimStage(box.current, { onFail })
    s.set(latest.current)
    const wake = () => s.wake()
    window.addEventListener('scroll', wake, { passive: true })
    return () => { window.removeEventListener('scroll', wake); s.release(); stage.current = null }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { stage.current?.set(target) }, [target])

  return (
    <div className="hs-box" ref={box} role="img" aria-label={label}
      onPointerDown={e => { held.current = { x: e.clientX, turn }; setDrag(true); try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* works without */ } }}
      onPointerMove={e => { if (held.current) setTurn(held.current.turn + (e.clientX - held.current.x) * 0.6) }}
      onPointerUp={() => { held.current = null; setDrag(false) }} onPointerCancel={() => { held.current = null; setDrag(false) }} />
  )
}
