// The sound of the onboarding object. Everything is synthesised: no files, no
// network, works offline.
//
// Two ideas. Pieces sound like what they are made of: coins ring, shares chime
// like glass, gold is low and warm, property lands like stone. And the music
// follows the story: one slow chord under it all that moves with each step,
// waits on an open chord while the alert line and the glass are decided, and
// comes home on the last screen.
//
// Works on any BaseAudioContext, so a test can render it without a speaker.

// D major pentatonic: whatever is tapped, in any order, stays in tune.
const SCALE = [146.83, 185, 220, 246.94, 293.66, 369.99, 440, 493.88, 587.33, 739.99, 880, 987.77]
const note = (n) => SCALE[Math.max(0, Math.min(SCALE.length - 1, n))]

// The chord under each step, low to high, and how open its tone is (Hz).
export const CHORDS = {
  welcome: [[73.42, 110, 146.83, 220, 329.63], 620],      // D, open
  own:     [[73.42, 110, 146.83, 185, 293.66], 800],      // D major
  weight:  [[61.74, 92.5, 146.83, 220, 293.66], 900],     // B minor 7
  reveal:  [[49, 98, 146.83, 246.94, 369.99], 1700],      // G major 7, wide
  line:    [[55, 82.41, 146.83, 220, 329.63], 760],       // A sus 4: held breath
  glass:   [[55, 110, 138.59, 220, 329.63], 1000],        // A major: about to resolve
  ready:   [[73.42, 110, 185, 293.66, 440], 1900],        // D major, bright
}
// A slow line over the chord, in steps of the scale; null is a rest.
const MELODY = [6, null, 8, 7, null, 5, null, 4, 6, null, 9, 8, null, 7, null, null]
const BEAT = 1.1

// How each kind of piece rings: [ratio, level, seconds] partials, plus the thud under it.
const MATERIALS = {
  metal: { partials: [[1, .16, 1.5], [2.01, .07, 1], [2.98, .045, .7], [4.17, .02, .45], [5.43, .012, .3]], thud: .2, tap: 2600 },
  glass: { partials: [[2, .11, 1.3], [4.02, .05, .8], [6.8, .022, .5], [9.1, .01, .3]], thud: .13, tap: 4800 },
  gold:  { partials: [[.5, .16, 2], [1, .12, 1.6], [1.5, .05, 1.1], [2.76, .03, .7]], thud: .28, tap: 1700 },
  stone: { partials: [[.5, .1, .35], [1, .05, .22]], thud: .42, tap: 900 },
  paper: { partials: [[1, .07, .6], [2, .025, .35]], thud: .1, tap: 3400, brush: true },
}
export const materialOf = (cat) => ({ crypto: 'metal', stable: 'metal', stock: 'glass', local: 'glass', metal: 'gold', cash: 'paper', other: 'stone' })[cat] || 'metal'

export function createOnboardSound(c, dest) {
  const out = c.createGain()
  out.gain.value = .85
  // Many small sounds can land together; this keeps the sum gentle.
  const press = c.createDynamicsCompressor()
  press.threshold.value = -16; press.knee.value = 14; press.ratio.value = 5; press.attack.value = .004; press.release.value = .22
  out.connect(press); press.connect(dest)

  const noise = c.createBuffer(1, c.sampleRate, c.sampleRate)
  const nd = noise.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

  // A room: short, soft and dark, so it reads as a place and not an effect.
  const room = c.createConvolver(), len = Math.floor(c.sampleRate * 2.2), ir = c.createBuffer(2, len, c.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch)
    let low = 0
    for (let i = 0; i < len; i++) { low += ((Math.random() * 2 - 1) - low) * .32; d[i] = low * (1 - i / len) ** 3.2 }
  }
  room.buffer = ir
  const wet = c.createGain()
  wet.gain.value = .55
  room.connect(wet); wet.connect(out)

  function env(peak, t, attack, dur) {
    const g = c.createGain()
    g.gain.setValueAtTime(.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(.0002, peak), t + attack)
    g.gain.exponentialRampToValueAtTime(.0001, t + dur)
    return g
  }
  function send(node, wetness = .5, pan = 0) {
    let n = node
    if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; node.connect(p); n = p }
    n.connect(out)
    if (wetness > 0) { const s = c.createGain(); s.gain.value = wetness; n.connect(s); s.connect(room) }
  }
  function tone(freq, t, peak, dur, { type = 'sine', to = 0, attack = .006, wetness = .5, pan = 0 } = {}) {
    const o = c.createOscillator(), g = env(peak, t, attack, dur)
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur * .8)
    o.connect(g); send(g, wetness, pan)
    o.start(t); o.stop(t + dur + .05)
  }
  function air(t, peak, dur, from, to, { q = 1, attack = dur * .35, wetness = .4 } = {}) {
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = env(peak, t, attack, dur)
    s.buffer = noise; s.loop = true
    f.type = 'bandpass'; f.Q.value = q
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur)
    s.connect(f); f.connect(g); send(g, wetness)
    s.start(t, Math.random() * .5); s.stop(t + dur + .05)
  }
  function strike(material, freq, t, level = 1, pan = 0) {
    const m = MATERIALS[material] || MATERIALS.metal
    tone(120, t, m.thud * level, .22, { to: 46, attack: .003, wetness: .15 })
    air(t, .1 * level, m.brush ? .16 : .035, m.tap, m.tap * .7, { q: 1.4, attack: .002, wetness: .3 })
    for (const [r, a, d] of m.partials) tone(freq * r, t + .004, a * level, d, { wetness: .6, pan })
  }

  // ── The bed ─────────────────────────────────────────────────────────────
  let bed = null
  function startBed(step = 'welcome', t = c.currentTime) {
    if (bed) return
    const g = c.createGain(), lp = c.createBiquadFilter()
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.08, t + 3.5)
    lp.type = 'lowpass'; lp.Q.value = .5; lp.frequency.value = CHORDS[step][1]
    lp.connect(g); g.connect(out)
    const s = c.createGain(); s.gain.value = .5; g.connect(s); s.connect(room)
    const voices = CHORDS[step][0].flatMap((f, i) => [-1, 1].map(side => {
      const o = c.createOscillator(), vg = c.createGain(), swell = c.createOscillator(), sg = c.createGain()
      o.type = i === 0 ? 'sine' : 'triangle'
      o.frequency.value = f; o.detune.value = side * (3 + i)
      vg.gain.value = [.3, .15, .1, .075, .05][i]
      swell.frequency.value = .05 + i * .013 + (side > 0 ? .008 : 0); sg.gain.value = vg.gain.value * .45
      swell.connect(sg); sg.connect(vg.gain)
      o.connect(vg); vg.connect(lp); o.start(t); swell.start(t)
      return { o, swell, i }
    }))
    bed = { g, lp, voices, at: 0, next: t + 2.4, timer: null }
  }
  /** The melody up to `until`; called ahead of time so a busy page cannot make it stumble. */
  function playAhead(until) {
    if (!bed) return
    // After a pause (the app was in the background) it carries on, without a burst.
    if (bed.next < c.currentTime) bed.next = c.currentTime + .05
    while (bed.next < until) {
      const n = MELODY[bed.at++ % MELODY.length]
      if (n != null) {
        const pan = Math.sin(bed.at * 1.7) * .45
        tone(note(n), bed.next, .035, 1.9, { attack: .012, wetness: .9, pan })
        tone(note(n) * 2, bed.next, .009, 1.1, { attack: .01, wetness: .9, pan })
      }
      bed.next += BEAT
    }
  }
  function moveTo(step, t = c.currentTime) {
    const [freqs, open] = CHORDS[step] || CHORDS.welcome
    if (!bed) return
    for (const v of bed.voices) v.o.frequency.setTargetAtTime(freqs[v.i], t, .35)
    bed.lp.frequency.setTargetAtTime(open, t, .9)
  }
  function stopBed(t = c.currentTime, fade = 2.2) {
    if (!bed) return
    const b = bed
    bed = null
    clearInterval(b.timer)
    try { b.g.gain.cancelScheduledValues(t); b.g.gain.setTargetAtTime(.0001, t, fade / 4) } catch { /* already gone */ }
    for (const v of b.voices) { v.o.stop(t + fade); v.swell.stop(t + fade) }
  }

  // ── The object ──────────────────────────────────────────────────────────
  let notch = -1, notchAt = 0
  return {
    start(step) { startBed(step); if (bed && !bed.timer) { playAhead(c.currentTime + 2); bed.timer = setInterval(() => playAhead(c.currentTime + 2), 700) } },
    startBed, playAhead, stopBed,
    stop: () => stopBed(),

    /** A new step: a breath of air, and the chord moves under it. */
    step(name, forward = true, t = c.currentTime) {
      moveTo(name, t)
      air(t, .05, .55, forward ? 420 : 1900, forward ? 1900 : 420, { q: .8 })
      tone(forward ? 293.66 : 220, t + .04, .05, .7, { to: forward ? 440 : 146.83, attack: .08, wetness: .7 })
    },
    /** A piece drops onto the stack: heard falling, then landing. */
    land(cat, n = 0, t = c.currentTime) {
      air(t, .03, .2, 2400, 700, { q: .7, attack: .12, wetness: .2 })
      strike(materialOf(cat), note(2 + n % 8), t + .17, 1, ((n * 37) % 100) / 160 - .3)
    },
    /** Taken away again: lifted, no ring. */
    lift(t = c.currentTime) {
      air(t, .045, .26, 600, 2600, { q: .8, attack: .05 })
      tone(220, t, .05, .24, { to: 330, attack: .02, wetness: .4 })
    },
    /** Pulling a piece taller: fine notches that climb with it. */
    grow(pos, cat, t = c.currentTime) {
      const n = Math.round(Math.max(0, Math.min(1, pos)) * 36)
      if (n === notch || t - notchAt < .032) return
      const up = n > notch
      notch = n; notchAt = t
      const m = materialOf(cat), f = 220 * 2 ** (n / 18)
      air(t, .035, .022, 2200 + n * 70, 1800, { q: 3, attack: .002, wetness: .1 })
      tone(f * (m === 'glass' ? 2 : 1), t, up ? .05 : .035, m === 'stone' ? .09 : .16, { attack: .003, wetness: .35 })
    },
    /** A tapped piece answers in its own voice. */
    touch(cat, n = 0, t = c.currentTime) { strike(materialOf(cat), note(3 + n % 8), t, .55) },
    /** On to the next piece. */
    next(n = 0, t = c.currentTime) {
      air(t, .03, .18, 900, 1500, { q: 1 })
      tone(note(4 + n % 6), t + .02, .07, .6, { wetness: .6 })
    },
    /** The twisted stack turns and locks, one piece after another, then opens into the chord as the total counts up. */
    assemble(cats, t = c.currentTime) {
      moveTo('reveal', t)
      air(t, .06, 1.1, 300, 2600, { q: .7, attack: .8 })
      const k = cats.slice(0, 9)
      k.forEach((cat, i) => strike(materialOf(cat), note(i + 1), t + .12 + i * (.75 / Math.max(1, k.length)), .55, (i % 2 ? 1 : -1) * .25))
      const at = t + 1
      tone(98, at, .3, 1.8, { to: 49, attack: .01, wetness: .3 })
      ;[293.66, 369.99, 493.88, 587.33, 880].forEach((f, i) => tone(f, at + i * .055, .085, 2.8 - i * .2, { attack: .02, wetness: .9, pan: (i - 2) * .18 }))
    },
    /** The alert line sliding through the object: a thin hum that follows it. */
    line(pos, t = c.currentTime) {
      if (t - notchAt < .045) return
      notchAt = t
      tone(700 - pos * 380, t, .032, .16, { attack: .015, wetness: .6 })
      tone((700 - pos * 380) * 1.5, t, .012, .14, { attack: .015, wetness: .6 })
    },
    /** The line set: the two notes the first alert is shown with. */
    set(t = c.currentTime) {
      tone(587.33, t, .13, .9, { wetness: .7 }); tone(1174.66, t, .03, .6, { wetness: .7 })
      tone(880, t + .14, .14, 1.4, { wetness: .8 }); tone(1760, t + .14, .03, .9, { wetness: .8 })
    },
    /** The glass coming down: a slide, the seat, then crystal ringing. */
    seal(t = c.currentTime) {
      air(t, .07, .75, 5200, 900, { q: 1.6, attack: .5 })
      tone(1320, t, .025, .72, { to: 520, attack: .3, wetness: .6 })
      const at = t + .74
      tone(95, at, .42, .3, { to: 42, attack: .003, wetness: .25 })
      air(at, .14, .05, 1500, 900, { q: 1, attack: .002, wetness: .4 })
      ;[1174.66, 1760, 2349.32, 3520].forEach((f, i) => tone(f, at + .02 + i * .07, .05 / (1 + i * .5), 2.2 - i * .3, { wetness: 1, pan: (i % 2 ? 1 : -1) * .3 }))
    },
    /** The end: the chord comes home and the bed lets go. */
    finish(t = c.currentTime) {
      moveTo('ready', t)
      tone(73.42, t, .32, 2.4, { attack: .02, wetness: .3 })
      ;[293.66, 369.99, 440, 587.33, 739.99, 1174.66].forEach((f, i) => tone(f, t + i * .085, .1 - i * .008, 2.8, { attack: .012, wetness: .9, pan: (i - 2.5) * .15 }))
      stopBed(t + .9, 2.6)
    },
  }
}
