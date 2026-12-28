// The onboarding object, drawn: real 3D pieces with each asset's logo in
// relief, on a lacquered base, under studio light. Everything it needs to know
// comes in through set(); it never reads app state.
//
// Loaded on demand (three.js is large) and only while onboarding is open.

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import MARKS from './onboardLogos'

const W = 128, H0 = 40
const rad = THREE.MathUtils.degToRad

/** A rounded slab whose height changes without stretching its corners. */
function growable(w, r) {
  const g = new RoundedBoxGeometry(w, H0, w, 4, r), p = g.attributes.position, d = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) d[i * 3 + 1] = Math.sign(p.getY(i))
  g.morphAttributes.position = [new THREE.BufferAttribute(d, 3)]
  g.morphTargetsRelative = true
  return g
}
const setHeight = (mesh, h) => { mesh.morphTargetInfluences[0] = (h - H0) / 2; mesh.position.y = h / 2 }

const markGeo = {}
/** A mark as solid relief: one unit wide, one unit deep, facing +z. */
function reliefOf(name) {
  if (markGeo[name]) return markGeo[name]
  const data = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${MARKS[name]}"/></svg>`)
  const g = new THREE.ExtrudeGeometry(data.paths.flatMap(p => SVGLoader.createShapes(p)), { depth: 1, bevelEnabled: true, bevelThickness: .22, bevelSize: .12, bevelSegments: 2, curveSegments: 14 })
  g.computeBoundingBox()
  const b = g.boundingBox, s = 1 / Math.max(b.max.x - b.min.x, b.max.y - b.min.y)
  g.translate(-(b.min.x + b.max.x) / 2, -(b.min.y + b.max.y) / 2, 0)
  g.scale(s, s, s)
  g.rotateX(Math.PI) // svg y runs down; a half turn keeps the winding right
  g.computeBoundingBox()
  g.translate(0, 0, -g.boundingBox.min.z)
  g.scale(1, 1, 1 / (g.boundingBox.max.z - g.boundingBox.min.z))
  return (markGeo[name] = g)
}

function canvas2d(w, h = w) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return [c, c.getContext('2d')]
}

/** White marble with grey and gold veins, the same every time. */
function marble() {
  const [c, x] = canvas2d(512)
  x.fillStyle = '#f3efe8'; x.fillRect(0, 0, 512, 512)
  let s = 7
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 26; i++) {
    let px = rnd() * 512, py = rnd() * 512, a = .5 + rnd() * .5
    x.strokeStyle = i % 5 ? `rgba(110,112,112,${.1 + rnd() * .25})` : 'rgba(176,134,58,.45)'
    x.lineWidth = .6 + rnd() * 2.4; x.beginPath(); x.moveTo(px, py)
    for (let k = 0; k < 24; k++) { a += (rnd() - .5) * .9; px += Math.cos(a) * 22; py += Math.sin(a) * 22; x.lineTo(px, py) }
    x.stroke()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function drawTicker(x, text, body) {
  x.clearRect(0, 0, 256, 256)
  x.fillStyle = '#f6f8f7'; x.beginPath(); x.arc(128, 128, 128, 0, 7); x.fill()
  x.fillStyle = `#${new THREE.Color(body).multiplyScalar(.45).getHexString()}`
  let size = 120
  do { size -= 6; x.font = `800 ${size}px 'Plus Jakarta Sans', system-ui, sans-serif` } while (x.measureText(text).width > 196 && size > 30)
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 128, 134)
}

function loadImage(url) {
  return new Promise((ok, no) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const timer = setTimeout(() => no(new Error('slow')), 6000)
    img.onload = () => { clearTimeout(timer); ok(img) }
    img.onerror = () => { clearTimeout(timer); no(new Error('failed')) }
    img.src = url
  })
}

/** The logo on a white disc, and its main colour if it has one. Null when the pixels are not ours to read (a texture from them would throw). */
function drawLogo(x, img) {
  const [, p] = canvas2d(16)
  p.drawImage(img, 0, 0, 16, 16)
  let px
  try { px = p.getImageData(0, 0, 16, 16).data } catch { return null }
  // The brand's own colour, for the piece: the average, led by the vivid pixels.
  let R = 0, G = 0, B = 0, n = 0
  for (let i = 0; i < px.length; i += 4) {
    const hi = Math.max(px[i], px[i + 1], px[i + 2]), k = px[i + 3] > 200 ? (hi - Math.min(px[i], px[i + 1], px[i + 2])) / 255 : 0
    if (k < .2) continue
    R += px[i] * k; G += px[i + 1] * k; B += px[i + 2] * k; n += k
  }
  x.clearRect(0, 0, 256, 256)
  x.save()
  x.beginPath(); x.arc(128, 128, 128, 0, 7); x.clip()
  x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 256)
  const w = img.naturalWidth || 256, h = img.naturalHeight || 256, s = 256 / Math.max(w, h)
  x.drawImage(img, 128 - w * s / 2, 128 - h * s / 2, w * s, h * s)
  x.restore()
  return { color: n > 6 ? `rgb(${Math.round(R / n)}, ${Math.round(G / n)}, ${Math.round(B / n)})` : null }
}

const discRim = new THREE.CylinderGeometry(.5, .5, 1, 56, 1, true)
discRim.rotateX(Math.PI / 2); discRim.translate(0, 0, .5)
const discFace = new THREE.CircleGeometry(.5, 56)
discFace.translate(0, 0, 1)

/** A mark's material and a way to stamp copies of it. */
function makeMark(look, logoUrls, onColor) {
  if (look.mark) {
    const strength = look.mark === 'gold' || look.mark === 'cash' || look.mark === 'home' ? .05 : .32
    const ink = new THREE.MeshStandardMaterial({ color: look.l, metalness: .55, roughness: .25, envMapIntensity: 1.5, emissive: look.l, emissiveIntensity: strength })
    return { stamp: () => { const m = new THREE.Mesh(reliefOf(look.mark), ink); m.castShadow = true; return m }, light: (d) => { ink.emissiveIntensity = strength * d }, dispose: () => ink.dispose() }
  }
  const [c, x] = canvas2d(256)
  drawTicker(x, look.text || '?', look.c)
  const map = new THREE.CanvasTexture(c)
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8
  const face = new THREE.MeshStandardMaterial({ map, metalness: .1, roughness: .4, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: .28 })
  const rim = new THREE.MeshStandardMaterial({ color: '#e9eeec', metalness: .5, roughness: .3 })
  if (look.logo && logoUrls) {
    (async () => {
      for (const url of await logoUrls(look.logo)) {
        try { const got = drawLogo(x, await loadImage(url)); if (got) { map.needsUpdate = true; if (got.color) onColor?.(got.color); return } } catch { /* next source */ }
      }
    })().catch(() => { /* the ticker stays */ })
  }
  return {
    stamp: () => { const g = new THREE.Group(), r = new THREE.Mesh(discRim, rim); r.castShadow = true; g.add(r, new THREE.Mesh(discFace, face)); return g },
    light: (d) => { face.emissiveIntensity = .28 * d; face.color.setScalar(d); rim.color.setScalar(d) },
    dispose: () => { map.dispose(); face.dispose(); rim.dispose() },
  }
}

/** Softboxes around the object: what the metal reflects. */
function studio(renderer) {
  const s = new THREE.Scene()
  s.background = new THREE.Color('#33403b')
  const box = (color, k, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }))
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m)
  }
  box('#fff6e6', 9, 7, 5, 0, 9, 2); box('#ffffff', 7, 2, 9, -9, 2, 4); box('#ffe2b8', 6, 1.4, 9, 9, 1, 3)
  box('#d8fff0', 1.6, 12, 3, 0, -4, 10); box('#ffffff', 3.4, 9, 4, -5, 2, 9); box('#fff0d8', 2.2, 6, 5, 7, 0, 8); box('#bfe9ff', 4, 8, 2, 0, 3, -10)
  const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, .03).texture
  p.dispose()
  s.traverse(o => { o.geometry?.dispose(); o.material?.dispose() })
  return t
}

/**
 * Start drawing into `canvas`. Throws where there is no WebGL; the caller
 * shows the flat object instead.
 *
 * set({ x, y, scale, yaw, drag, layers, coins, plane:{on,y}, glass:{on,h}, sweep })
 * takes positions in CSS pixels from the canvas's top left corner. Optional:
 * hoops (two gold rings around the object), bare (no base), rest (ms without a
 * change or a touch after which it stops drawing, to spare the battery), medal
 * ({ key, look }: one great coin standing in the hoops, for a single asset),
 * floor (height of a red line under the object), hoopY (where the hoops hang).
 */
// Less than this since the last frame drawn: skip one. See frame().
const MIN_FRAME_MS = 9.5
// The longest the first picture waits for the shaders.
const PRIME_MAX_MS = 4000
// How long its preparation works before letting the page go first.
const PRIME_SLICE_MS = 40

export function createOnboardScene(canvas, { coinLooks = [], logoUrls = null } = {}) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  // Reading a shader's log makes the page wait for the graphics driver.
  renderer.debug.checkShaderErrors = import.meta.env.DEV
  // Remembered by three after the first ask. Asked later, it waits for all the
  // drawing queued before it.
  renderer.capabilities.getMaxAnisotropy()
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.25
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const scene = new THREE.Scene()
  scene.environment = studio(renderer)
  const camera = new THREE.PerspectiveCamera(20, 1, 200, 6000)

  const key = new THREE.DirectionalLight('#fff2dc', 2.6)
  key.castShadow = true
  key.shadow.mapSize.set(1536, 1536); key.shadow.radius = 5; key.shadow.bias = -.0006; key.shadow.normalBias = .6
  Object.assign(key.shadow.camera, { left: -260, right: 260, top: 330, bottom: -200, near: 50, far: 1100 })
  const glint = new THREE.PointLight('#ffffff', 0, 0, 0)
  scene.add(key, key.target, glint)

  const mover = new THREE.Group(), tilt = new THREE.Group(), turn = new THREE.Group()
  tilt.rotation.x = rad(22)
  scene.add(mover); mover.add(tilt); tilt.add(turn)

  // The base: dark lacquer, a gold plate, a soft pool of shadow.
  const [shade, sx] = canvas2d(128)
  const sg = sx.createRadialGradient(64, 64, 10, 64, 64, 64)
  sg.addColorStop(0, 'rgba(0,0,0,.85)'); sg.addColorStop(1, 'rgba(0,0,0,0)')
  sx.fillStyle = sg; sx.fillRect(0, 0, 128, 128)
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shade), transparent: true, depthWrite: false }))
  pool.rotation.x = -Math.PI / 2; pool.position.y = -25
  const plinth = new THREE.Mesh(new RoundedBoxGeometry(W + 46, 20, W + 46, 4, 5), new THREE.MeshPhysicalMaterial({ color: '#0d1d18', metalness: .3, roughness: .3, clearcoat: 1, clearcoatRoughness: .06 }))
  plinth.position.y = -13.2; plinth.receiveShadow = true
  const plate = new THREE.Mesh(new RoundedBoxGeometry(W + 14, 3.4, W + 14, 3, 1.6), new THREE.MeshStandardMaterial({ color: '#ffd06a', metalness: .85, roughness: .24, emissive: '#7a4c00', emissiveIntensity: .45 }))
  plate.position.y = -1.8; plate.receiveShadow = true
  turn.add(pool, plinth, plate)

  const slabGeo = growable(W, 5), stone = marble(), black = new THREE.Color('#0a0f0d')
  const bodyOf = (look) => new THREE.MeshPhysicalMaterial({
    color: look.c, metalness: look.m, roughness: look.r, clearcoat: .9, clearcoatRoughness: .08, envMapIntensity: 1.15,
    map: look.stone ? stone : null, emissive: look.glow || '#000000', emissiveIntensity: look.glow ? .55 : 0,
  })

  const slabs = new Map()
  function slabFor(layer) {
    const had = slabs.get(layer.key)
    if (had && had.text === (layer.look.text || '')) return had
    if (had) drop(layer.key, had)
    const { look } = layer, g = new THREE.Group(), body = bodyOf(look), base = new THREE.Color(look.c), mark = makeMark(look, logoUrls, c => base.set(c))
    const mesh = new THREE.Mesh(slabGeo, body)
    mesh.updateMorphTargets(); mesh.castShadow = mesh.receiveShadow = true
    g.add(mesh)
    const sides = [0, 1, 2, 3].map(i => {
      const p = new THREE.Group(), m = mark.stamp()
      p.rotation.y = i * Math.PI / 2; m.position.z = W / 2 - .4
      p.add(m); g.add(p)
      return m
    })
    const top = mark.stamp()
    top.rotation.x = -Math.PI / 2; g.add(top)
    turn.add(g)
    // New pieces fall from above and unwind as they land.
    const s = { g, mesh, sides, top, body, mark, base, glow: !!look.glow, text: look.text || '', v: { h: layer.h, y: layer.y + 260, t: layer.twist + 60, o: 0, s: had ? 1 : 0, d: 1 } }
    slabs.set(layer.key, s)
    lighten(body)
    return s
  }
  function drop(k, s) {
    turn.remove(s.g); s.body.dispose(); s.mark.dispose(); slabs.delete(k)
  }

  // Coins that circle the object on the first screen.
  const rim = [[0, -2.4], [15.6, -2.4], [16.4, -3.4], [19, -3.4], [20, -2.4], [20, 2.4], [19, 3.4], [16.4, 3.4], [15.6, 2.4], [0, 2.4]].map(p => new THREE.Vector2(p[0], p[1]))
  const coinGeo = new THREE.LatheGeometry(rim, 72)
  coinGeo.rotateX(Math.PI / 2)
  const coins = coinLooks.map((look, i) => {
    const g = new THREE.Group(), mark = makeMark(look, logoUrls), disc = new THREE.Mesh(coinGeo, bodyOf({ ...look, stone: false }))
    disc.castShadow = true; g.add(disc)
    for (const back of [0, 1]) { const m = mark.stamp(); m.scale.set(23, 23, 1.6); m.position.z = back ? -2 : 2; m.rotation.y = back ? Math.PI : 0; g.add(m) }
    tilt.add(g)
    return { g, i, disc }
  })

  // One great coin, for an asset's own page. Built when first asked for.
  const medal = new THREE.Group()
  medal.visible = false; tilt.add(medal)
  let medalKey = '', medalMark = null
  function strike({ key: k, look }) {
    if (medalKey === k) return
    medalKey = k
    medalMark?.dispose()
    for (const m of [...medal.children]) { medal.remove(m); m.material?.dispose?.() }
    const base = bodyOf({ ...look, stone: false }), body = new THREE.Mesh(coinGeo, base)
    body.scale.set(5, 5, 4.4); body.castShadow = true; lighten(base)
    medalMark = makeMark(look, logoUrls, c => base.color.set(c))
    medal.add(body)
    for (const back of [0, 1]) { const m = medalMark.stamp(); m.scale.set(128, 128, 9); m.position.z = back ? -10 : 10; m.rotation.y = back ? Math.PI : 0; medal.add(m) }
  }

  // Two fine gold hoops around the object.
  const hoopM = new THREE.MeshStandardMaterial({ color: '#ffd06a', metalness: .9, roughness: .18, emissive: '#8a5600', emissiveIntensity: .6 })
  const hoops = [156, 172].map((R, i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(R, .75 - i * .2, 8, 160), hoopM), g = new THREE.Group()
    m.rotation.x = Math.PI / 2 + (i ? -.2 : .12); g.add(m); g.visible = false; tilt.add(g)
    return g
  })

  // The alert line, the glass case, drifting gold dust.
  const plane = new THREE.Group()
  const sheet = new THREE.Mesh(new THREE.BoxGeometry(208, 1, 208), new THREE.MeshBasicMaterial({ color: '#4dffb8', transparent: true, opacity: .22, depthWrite: false }))
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(208, 1, 208)), new THREE.LineBasicMaterial({ color: '#a6ffdc', transparent: true }))
  const laser = new THREE.PointLight('#4dffb8', 0, 0, 0)
  laser.position.set(120, 0, 120)
  plane.add(sheet, outline, laser)
  const floor = new THREE.Group()
  floor.add(new THREE.Mesh(new THREE.BoxGeometry(208, 1, 208), new THREE.MeshBasicMaterial({ color: '#ff5a4d', transparent: true, opacity: .2, depthWrite: false })),
    new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(208, 1, 208)), new THREE.LineBasicMaterial({ color: '#ffb0a8', transparent: true })))
  floor.visible = false
  turn.add(floor)
  const glass = new THREE.Group()
  const caseM = new THREE.MeshPhysicalMaterial({ color: '#d8fff0', metalness: 0, roughness: .02, transparent: true, opacity: .13, envMapIntensity: 2.6, side: THREE.DoubleSide, depthWrite: false })
  const caseMesh = new THREE.Mesh(growable(W + 20, 4), caseM)
  caseMesh.updateMorphTargets(); caseMesh.renderOrder = 5
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(W + 20, 1, W + 20)), new THREE.LineBasicMaterial({ color: '#e6fff6', transparent: true }))
  glass.add(caseMesh, edges)
  turn.add(plane, glass)
  const N = 70, dust = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) { dust[i * 3] = (Math.random() - .5) * 460; dust[i * 3 + 1] = Math.random() * 900 - 450; dust[i * 3 + 2] = (Math.random() - .5) * 300 }
  const dg = new THREE.BufferGeometry()
  dg.setAttribute('position', new THREE.BufferAttribute(dust, 3))
  scene.add(new THREE.Points(dg, new THREE.PointsMaterial({ color: '#ffd98a', size: 2, transparent: true, opacity: .5, depthWrite: false })))

  // ── Size and quality ────────────────────────────────────────────────────
  // Full quality first; a phone that cannot keep up steps down by itself.
  // Shadows and the second coat of lacquer go first: they cost the most and
  // are missed the least. Pixels go last and never far, because a blocky
  // object looks broken while a slightly slower one does not.
  let w = 0, h = 0, level = 0
  const pixels = () => Math.min(window.devicePixelRatio || 1, [2, 2, 1.6, 1.4][level])
  function resize() {
    const nw = canvas.clientWidth || 390, nh = canvas.clientHeight || 844
    if (nw === w && nh === h) return
    w = nw; h = nh
    renderer.setPixelRatio(pixels())
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.position.z = h / 2 / Math.tan(rad(10))
    camera.updateProjectionMatrix()
  }
  let slow = 0, seen = 0
  function lighten(body) { if (level > 0 && body.clearcoat) { body.clearcoat = 0; body.needsUpdate = true } }
  function judge(ms) {
    if (level > 2 || ms > 1000) return
    seen++
    if (seen < 25) return              // shaders compile in the first frames
    slow = slow * .9 + ms * .1
    if (seen > 60 && slow > 40) {
      level++; seen = 0; slow = 0
      key.castShadow = false
      for (const S of slabs.values()) lighten(S.body)
      for (const { disc } of coins) lighten(disc.material)
      lighten(plinth.material)
      renderer.setPixelRatio(pixels()); renderer.setSize(w, h, false)
    }
  }

  const v = { md: 0, fo: 0, fp: 0, hy: 70, hp: 0, x: null, y: 0, s: 1, yaw: 0, p: 200, po: 0, g: 330, go: 0, gh: 100, c: 0 }
  let T = null, last = 0, clock = 0, raf = 0, sweep = 9, awake = 0, paused = false, stopped = false
  // Building every piece and its shaders inside the first frame froze the page
  // for as long as that took. Instead each piece is built in a task of its own,
  // the shaders are left with the driver, and drawing starts when it is done.
  let primed = false, priming = false
  async function prime() {
    priming = true
    let since = performance.now()
    const beat = async (ms = 0) => { await new Promise(ok => { setTimeout(ok, ms) }); since = performance.now() }
    // Hand the page back once this task has run long enough to be felt.
    const breathe = () => (performance.now() - since > PRIME_SLICE_MS ? beat() : null)
    try {
      for (const L of T.layers) {
        await breathe()
        if (stopped) return
        slabFor(L)
      }
      await breathe()
      if (stopped) return
      resize()
      step(16)                           // so what is on show, lights included, is as the first frame has it
      // Only what is on show: the glass case and the rest wait until a page asks.
      const shown = new Map()
      scene.traverseVisible(o => { if (o.material && !shown.has(o.material)) shown.set(o.material, o) })
      for (const o of shown.values()) {
        await breathe()
        if (stopped) return
        renderer.compile(o, camera, scene)
      }
      const giveUp = performance.now() + PRIME_MAX_MS
      // One at a time: where the driver cannot say whether a shader is ready,
      // asking for its uniforms is what waits for it, so each wait stands alone.
      for (const p of [...renderer.info.programs]) {
        await breathe()
        while (!stopped && performance.now() < giveUp && !p.isReady()) await beat(4)
        if (stopped) return
        p.getUniforms()
      }
    } catch { /* the first frame does the work itself, as it used to */ }
    primed = true; priming = false
    awake = performance.now()
    run()
  }
  // Asks for the next frame. With nothing to draw no frame is asked for at
  // all: an empty loop still wakes the page 60 to 120 times a second.
  function run() {
    if (raf || priming || !T || paused || stopped) return
    if (primed) raf = requestAnimationFrame(frame)
    else prime()
  }
  function frame(now) {
    raf = 0
    if (!T || paused) { last = 0; return }
    // At rest the last picture stays up; a touch or a change starts it again.
    if (T.rest && now - awake > T.rest && !T.drag) { last = 0; return }
    run()
    if (document.hidden) { last = 0; return }
    // A 120 Hz screen gets every other frame: slow turns look the same and
    // cost half. 60 and 90 Hz screens get all of theirs.
    if (last && now - last < MIN_FRAME_MS) return
    resize()
    const ms = last ? now - last : 16
    last = now
    judge(ms)
    step(ms)
    renderer.render(scene, camera)
  }
  /** Move everything on by `ms`. Draws nothing. */
  function step(ms) {
    const dt = Math.min(.05, ms / 1000), calm = still.matches
    if (!calm) clock += dt
    const e = (a, b, r) => (calm ? b : a + (b - a) * (1 - Math.exp(-r * dt)))
    if (v.x == null) { v.x = T.x; v.y = T.y; v.s = T.scale; v.yaw = T.yaw - 50 }
    v.x = e(v.x, T.x, 4.5); v.y = e(v.y, T.y, 4.5); v.s = e(v.s, T.scale, 4.5); v.yaw = e(v.yaw, T.yaw, T.drag ? 30 : 3.2)
    mover.position.set(v.x - w / 2, h / 2 - v.y, 0)
    mover.scale.setScalar(v.s)
    pool.visible = plinth.visible = plate.visible = !T.bare
    v.hp = e(v.hp, T.hoops ? 1 : 0, 3)
    v.hy = e(v.hy, T.hoopY || 70, 4)
    if (T.medal) strike(T.medal)
    v.md = e(v.md, T.medal ? 1 : 0, 5); medal.visible = v.md > .02
    medal.scale.setScalar(Math.max(.02, v.md)); medal.position.y = 118 + (calm ? 0 : Math.sin(clock * 1.2) * 4)
    medal.rotation.set(-.2, rad(v.yaw) + (calm ? 0 : Math.sin(clock * .5) * .55), 0)
    v.fo = e(v.fo, T.floor ? 1 : 0, 5); v.fp = e(v.fp, T.floor || 0, 5)
    floor.visible = v.fo > .02; floor.position.y = v.fp; floor.children[0].material.opacity = .22 * v.fo; floor.children[1].material.opacity = v.fo
    hoops.forEach((g, i) => {
      g.visible = v.hp > .02; g.position.y = v.hy; g.scale.setScalar(Math.max(.02, v.hp))
      g.rotation.set(Math.sin(clock * .3 + i) * .08, clock * (i ? -.2 : .15), Math.cos(clock * .27 + i * 2) * .1)
    })
    turn.rotation.y = rad(v.yaw + Math.sin(clock * .55) * 8)
    // The light keeps its place over the object, so shadows fall the same anywhere on screen.
    key.target.position.copy(mover.position)
    key.position.set(mover.position.x - 190, mover.position.y + 420, 330)

    const wanted = new Set()
    for (const L of T.layers) {
      wanted.add(L.key)
      const S = slabFor(L), q = S.v
      q.h = e(q.h, L.h, T.drag ? 18 : 5); q.y = e(q.y, L.y, T.drag ? 18 : 6); q.t = e(q.t, L.twist, 3.6)
      q.o = e(q.o, L.out || 0, 6); q.s = e(q.s, 1, 9); q.d = e(q.d, L.dim ? .3 : 1, 6)
    }
    for (const [k, S] of slabs) {
      const q = S.v
      if (!wanted.has(k)) {              // taken away: it lifts off and shrinks
        q.y = e(q.y, q.y + 90, 4); q.s = e(q.s, 0, 7)
        if (q.s < .03) { drop(k, S); continue }
      }
      const bob = T.coins && !calm ? Math.sin(clock * 1.1 + q.h + S.base.r * 9) * 2.5 : 0
      S.g.position.set(q.o, q.y + bob, q.o); S.g.rotation.y = rad(q.t); S.g.scale.setScalar(Math.max(.02, q.s))
      setHeight(S.mesh, Math.max(6, q.h))
      const z = Math.min(q.h - 8, 58)
      for (const m of S.sides) { m.visible = z > 4; m.position.y = q.h / 2; m.scale.set(z, z, 3) }
      S.top.position.y = q.h - .4; S.top.scale.set(84, 84, 1.3)
      S.body.color.copy(black).lerp(S.base, q.d); S.body.envMapIntensity = 1.15 * q.d
      if (S.glow) S.body.emissiveIntensity = .55 * q.d
      S.mark.light(q.d)
    }

    v.c = e(v.c, T.coins ? 1 : 0, T.coins ? 3 : 6)
    for (const { g, i } of coins) {
      g.visible = v.c > .02
      if (!g.visible) continue
      const a = clock * .32 + i / coins.length * Math.PI * 2, R = 158 * (.55 + .45 * v.c)
      g.position.set(Math.cos(a) * R, 135 + Math.sin(a * 2 + i) * 62, Math.sin(a) * R)
      g.rotation.set(0, Math.sin(clock * .7 + i * 1.7) * .75, Math.sin(clock + i) * .12); g.scale.setScalar(v.c)
    }
    v.p = e(v.p, T.plane.y, T.plane.on ? 9 : 4); v.po = e(v.po, T.plane.on ? 1 : 0, 5)
    plane.visible = v.po > .02; plane.position.y = v.p; sheet.material.opacity = .24 * v.po; outline.material.opacity = v.po; laser.intensity = 1.6 * v.po
    v.g = e(v.g, T.glass.on ? 0 : 330, 4); v.go = e(v.go, T.glass.on ? 1 : 0, 5); v.gh = e(v.gh, T.glass.h, 6)
    glass.visible = v.go > .02; glass.position.y = v.g; setHeight(caseMesh, v.gh); caseM.opacity = .13 * v.go
    edges.material.opacity = .55 * v.go; edges.scale.y = v.gh; edges.position.y = v.gh / 2
    if (sweep < 1.6) { sweep += dt; glint.intensity = Math.sin(Math.min(1, sweep / 1.6) * Math.PI) * 5; glint.position.set(mover.position.x - 400 + sweep * 520, mover.position.y + 220, 330) } else glint.intensity = 0
    if (!calm) {
      const p = dg.attributes.position
      for (let i = 0; i < N; i++) { const y = p.getY(i) + dt * (4 + i % 7); p.setY(i, y > 450 ? -450 : y) }
      p.needsUpdate = true
    }
  }
  return {
    /** Draw again from now: something was touched. */
    wake() { awake = performance.now(); run() },
    pause(on) { paused = on; if (!on) { awake = performance.now(); run() } },
    set(t) { awake = performance.now(); if (T && t.sweep !== T.sweep && !still.matches) sweep = 0; T = t; run() },
    stop() {
      stopped = true
      cancelAnimationFrame(raf)
      for (const [k, S] of [...slabs]) drop(k, S)
      scene.traverse(o => { o.geometry?.dispose?.(); for (const m of [o.material].flat()) m?.dispose?.() })
      for (const k of Object.keys(markGeo)) delete markGeo[k]
      stone.dispose(); scene.environment?.dispose()
      renderer.dispose()
    },
  }
}
