// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The Signals page opened on whichever holding came first, then swapped to
// the largest once prices arrived, downloading the candles of both.
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('./LanguageContext', () => ({ useLanguage: () => ({ t: (k) => k }) }))
vi.mock('./analytics', () => ({ track: () => {} }))
vi.mock('./components/SmartRead', () => ({ default: ({ coinId }) => <i data-shown={coinId} /> }))
vi.mock('./components/IndicatorChart', () => ({ default: () => null }))
vi.mock('./components/MoneyFlow', () => ({ MoneyFlowCard: () => null }))
vi.mock('./components/PageSet', () => ({ default: ({ children }) => children }))
vi.mock('./components/CoinLogo', () => ({ default: () => null }))

import TechChartPanel from './components/TechChartPanel'

const row = (coin_id, total_invested, value = 0) => ({ coin_id, coin_symbol: coin_id.slice(0, 3), total_invested, value })
let host, root
const show = (props) => act(() => root.render(<TechChartPanel {...props} />))
const shown = () => host.querySelector('[data-shown]').dataset.shown

describe('the chart the Signals page opens on', () => {
  beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); root = createRoot(host) })
  afterEach(() => act(() => root.unmount()))

  it('is the largest holding, by what was paid while no price is known', () => {
    show({ enriched: [row('solana', 100), row('ethereum', 900)] })
    expect(shown()).toBe('ethereum')
  })

  it('stays when prices change the order', () => {
    show({ enriched: [row('solana', 100, 100), row('ethereum', 900, 900)] })
    show({ enriched: [row('solana', 100, 5000), row('ethereum', 900, 900)] })
    expect(shown()).toBe('ethereum')
  })

  it('is the asset asked for, and a major when nothing is held', () => {
    show({ enriched: [row('solana', 100), row('ethereum', 900)], initialPick: 'solana' })
    expect(shown()).toBe('solana')
    act(() => root.unmount()); root = createRoot(host)
    show({ enriched: [] })
    expect(shown()).toBe('bitcoin')
    show({ enriched: [row('solana', 100, 100)] })
    expect(shown()).toBe('solana')
  })
})
