import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Where no 3D object will be shown, the page must know in its first render.
// Finding out afterwards closed a space that was already painted, and
// everything under it jumped (up to 0.54 layout shift per page).

const create = vi.fn()
vi.mock('./onboardScene', () => ({ createOnboardScene: (...a) => create(...a) }))
vi.mock('./components/CoinLogo', () => ({ logoSources: () => [] }))

const fresh = async () => { vi.resetModules(); return import('./stageHost') }
const saveData = (on) => vi.stubGlobal('navigator', { connection: { saveData: on } })
const el = () => ({ setAttribute() {}, appendChild() {}, remove() {} })
const claim = (host) => new Promise(res => {
  host.claimStage(el(), { onReady: () => res('ready'), onFail: () => res('fail') })
})

describe('stageOff', () => {
  beforeEach(() => {
    const kept = {}
    vi.stubGlobal('sessionStorage', { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v) } })
    vi.stubGlobal('document', { createElement: el })
    create.mockReset()
    saveData(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is false where the object can be shown', async () => {
    create.mockReturnValue({ set() {}, pause() {}, stop() {}, wake() {} })
    const host = await fresh()
    expect(host.stageOff()).toBe(false)
    expect(await claim(host)).toBe('ready')
    expect(host.stageOff()).toBe(false)
  })

  it('is true at once on Data Saver', async () => {
    saveData(true)
    expect((await fresh()).stageOff()).toBe(true)
  })

  it('remembers a WebGL failure across a reload, without trying again', async () => {
    create.mockImplementation(() => { throw new Error('Error creating WebGL context.') })
    const first = await fresh()
    expect(await claim(first)).toBe('fail')
    expect(first.stageOff()).toBe(true)
    const reloaded = await fresh()
    expect(reloaded.stageOff()).toBe(true)
    expect(await claim(reloaded)).toBe('fail')
    expect(create).toHaveBeenCalledTimes(1)
  })
})
