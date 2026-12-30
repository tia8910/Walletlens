// One 3D object, wherever it is shown. The lock screen and Home both ask for
// it, and it is the same canvas moving between them, so unlocking carries the
// object from one to the other instead of building it twice.
//
// three.js is large, so nothing here loads until a screen first claims it.

import { logoSources } from './components/CoinLogo'

let canvas = null, scene = null, loading = null, failed = false, owner = null, closing = 0, want = null

// Whether this browser failed to start WebGL, kept for the tab's session only:
// a graphics crash can be temporary, so the next visit tries again.
const NO_GL = 'wl_no_webgl'
const noGl = () => { try { return sessionStorage.getItem(NO_GL) === '1' } catch { return false } }

export const savesData = () => { try { return !!navigator.connection?.saveData } catch { return false } }

/**
 * True when it is already known that no object will be shown. Ask during the
 * first render: a page that opens the space and closes it after painting
 * pushes everything under it.
 */
export const stageOff = () => failed || savesData() || noGl()

function ensure() {
  if (failed || noGl()) return Promise.reject(new Error('no 3D here'))
  if (scene) return Promise.resolve(scene)
  return (loading ||= import('./onboardScene').then(({ createOnboardScene }) => {
    try { scene = createOnboardScene(canvas, { logoUrls: logoSources }) } catch (e) {
      try { sessionStorage.setItem(NO_GL, '1') } catch { /* asked again next load */ }
      throw e
    }
    if (want) scene.set(want)
    if (!owner) scene.pause(true)
    return scene
  }).catch(e => { failed = true; throw e }).finally(() => { loading = null }))
}

function close() {
  try { scene?.stop() } catch { /* context already lost */ }
  canvas?.remove()
  scene = null; canvas = null; want = null
}

/**
 * Show the object inside `box`. `onReady` runs once it is drawn, `onFail`
 * where there is no WebGL. Returns { set, wake, release }.
 */
export function claimStage(box, { onReady, onFail } = {}) {
  clearTimeout(closing)
  const me = owner = {}
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.className = 'stage-canvas'
    canvas.setAttribute('aria-hidden', 'true')
  }
  box.appendChild(canvas)
  let live = true
  ensure().then(() => { if (live && owner === me) { scene.pause(false); onReady?.() } }).catch(() => { if (live) onFail?.() })
  // Scrolled out of sight, it stops.
  const eye = typeof IntersectionObserver === 'undefined' ? null
    : new IntersectionObserver(([x]) => { if (owner === me) scene?.pause(!x.isIntersecting) })
  eye?.observe(box)
  return {
    set(t) { if (owner !== me) return; want = t; scene?.set(t) },
    wake() { if (owner === me) scene?.wake() },
    release() {
      live = false
      eye?.disconnect()
      if (owner !== me) return
      owner = null
      scene?.pause(true)
      // Kept a moment for the next screen, then let go with its memory.
      closing = setTimeout(() => { if (!owner) close() }, 8000)
    },
  }
}
