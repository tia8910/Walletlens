// One 3D object, wherever it is shown. The lock screen and Home both ask for
// it, and it is the same canvas moving between them, so unlocking carries the
// object from one to the other instead of building it twice.
//
// three.js is large, so nothing here loads until a screen first claims it.

import { logoSources } from './components/CoinLogo'

let canvas = null, scene = null, loading = null, failed = false, owner = null, closing = 0, want = null

function ensure() {
  if (failed) return Promise.reject(new Error('no 3D here'))
  if (scene) return Promise.resolve(scene)
  return (loading ||= import('./onboardScene').then(({ createOnboardScene }) => {
    scene = createOnboardScene(canvas, { logoUrls: logoSources })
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
