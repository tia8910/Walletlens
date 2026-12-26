import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { track } from '../analytics'
import { useLanguage } from '../LanguageContext'
import { smartRead, pctOf } from '../smartRead'
import { CHART_TIMEFRAMES } from '../chartSignals'
import { fmtPrice } from './IndicatorChart'
import './SmartRead.css'

// The smart read (smartRead.js): the trend in one line, a fan of where price
// could go, and the chance of any price being touched. On the Signals page
// and every asset page.

const PAST = 45, AHEAD = 30
const STATE = { strongUp: 'srStrongUp', up: 'srUp', down: 'srDown', strongDown: 'srStrongDown' }
const usd = (n) => '$' + (n >= 1000 ? Math.round(n).toLocaleString() : fmtPrice(n))

/** Past closes, then the 50% and 80% fan. Time runs left to right in every language, like the chart. */
function Fan({ r, target }) {
  const { t } = useLanguage()
  const past = r.candles.slice(-PAST).map(c => c.c)
  const W = 640, H = 250, top = 14, bottom = 28
  const steps = Array.from({ length: 11 }, (_, i) => i * AHEAD / 10)
  const band = (f) => steps.map(d => (d ? f(d) : { lo: r.price, hi: r.price }))
  const wide = band(r.range), mid = band(r.likely)
  const end = wide.at(-1), shown = target > end.lo * 0.8 && target < end.hi * 1.25 ? target : null
  const all = [...past, end.lo, end.hi, ...(shown ? [shown] : [])]
  const lo = Math.log(Math.min(...all)), hi = Math.log(Math.max(...all)), nowX = W * 0.5
  const y = (p) => top + (H - top - bottom) * (1 - (Math.log(p) - lo) / ((hi - lo) || 1))
  const xf = (d) => nowX + (W - nowX) * d / AHEAD
  const line = past.map((p, i) => `${(nowX * i / past.length).toFixed(1)},${y(p).toFixed(1)}`).concat(`${nowX},${y(r.price).toFixed(1)}`).join(' ')
  const area = (b) => b.map((v, i) => `${xf(steps[i]).toFixed(1)},${y(v.hi).toFixed(1)}`).concat(b.map((v, i) => `${xf(steps[i]).toFixed(1)},${y(v.lo).toFixed(1)}`).reverse()).join(' ')
  const pos = (p) => ({ top: `${(100 * y(p) / H).toFixed(1)}%` })
  return (
    <div className="sr-fan" dir="ltr" role="img" aria-label={t('srRangeLine')(AHEAD, usd(end.lo), usd(end.hi))}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <polygon className="sr-wide" points={area(wide)} />
        <polygon className="sr-mid" points={area(mid)} />
        <line className="sr-now" x1={nowX} x2={nowX} y1={0} y2={H - bottom} vectorEffect="non-scaling-stroke" />
        {shown && <line className="sr-target" x1={0} x2={W} y1={y(shown)} y2={y(shown)} vectorEffect="non-scaling-stroke" />}
        <polyline points={line} vectorEffect="non-scaling-stroke" />
      </svg>
      <i style={{ left: '50%', ...pos(r.price) }} />
      <span className="sr-hi" style={pos(end.hi)}>{usd(end.hi)}</span>
      <span className="sr-lo" style={pos(end.lo)}>{usd(end.lo)}</span>
      <small style={{ left: '50%' }}>{t('srToday')}</small><small className="is-end">{t('srDays')(AHEAD)}</small>
    </div>
  )
}

export default function SmartRead({ coinId, symbol, price, source }) {
  const { t } = useLanguage()
  const peek = (tf) => api.peekCandles(coinId, symbol, tf, 200, CHART_TIMEFRAMES)?.candles || null
  const [sets, setSets] = useState(() => ({ day: peek('1d'), week: peek('1w'), h4: peek('4h') }))
  // Until the daily candles answer, one way or the other.
  const [waiting, setWaiting] = useState(true)
  const [ask, setAsk] = useState('')
  const [more, setMore] = useState(null) // 'signs' | 'proof'
  const alwaysOpen = !api.candleTicker(coinId)
  const hasH4 = api.hasLiveCandles(coinId, symbol) || !alwaysOpen

  useEffect(() => {
    if (!coinId) return undefined
    let alive = true
    const load = (key, tf) => api.getCandles(coinId, symbol, tf, 200, price || 0)
      .then(r => { if (alive && r?.candles?.length) setSets(s => ({ ...s, [key]: r.candles })) }).catch(() => {})
    // Daily first: it carries the read. The other two only add to it.
    load('day', '1d').then(() => { if (alive) { setWaiting(false); load('week', '1w'); if (hasH4) load('h4', '4h') } })
    return () => { alive = false }
  }, [coinId, symbol, price > 0]) // eslint-disable-line react-hooks/exhaustive-deps

  const now = price || sets.day?.at(-1)?.c || 0
  const r = useMemo(() => (sets.day ? smartRead({ ...sets, price: now, alwaysOpen }) : null), [sets, now, alwaysOpen])
  // Hold the panel's place while it loads: it is taller than a phone screen and
  // sits above the chart, which it used to push out of view when it arrived.
  // Fiat, bonds and real assets have no market candles to wait for.
  if (!r) return waiting && coinId && !/^(fiat|bond|other):/.test(coinId)
    ? <section className="sr is-wait" aria-label={t('srTitle')} aria-busy="true"><small className="sr-k">{t('srTitle')}</small><p className="sr-sub">{t('tkFetching')}</p></section>
    : null

  const day = r.trend['1d'], week = r.trend['1w']
  const ups = day ? day.votes.filter(v => v.v > 0).length : 0
  const target = Number(ask.replace(',', '.')) || 0
  const week7 = r.range(7), month = r.range(AHEAD)
  const level = (l, label) => l && (
    <button type="button" onClick={() => setAsk(String(+l.price.toPrecision(6)))}>
      <small>{label}</small><b>{usd(l.price)}</b><small>{t('srTouches')(l.touches)}</small>
      <span>{pctOf(r.odds(l.price, AHEAD))} <small>{t('srWithin')(AHEAD)}</small></span>
    </button>
  )
  const open = (k) => { setMore(m => (m === k ? null : k)); track('smart_read_open', { part: k, source }) }

  return (
    <section className={`sr is-${day ? (day.score > 0 ? 'up' : 'down') : 'none'}`} aria-label={t('srTitle')}>
      <small className="sr-k">{t('srTitle')}</small>
      <h2>{day ? t(STATE[day.state]) : t('srUnclear')}</h2>
      {day && (
        <>
          <p className="sr-sub">{t('srVotes')(ups)}. {!day.full && <>{t('srSince')(day.since)}. </>}{week && (week.score > 0 === day.score > 0 ? t('srAgree') : t('srDisagree'))}</p>
          <div className="sr-tfs">
            {['4h', '1d', '1w'].map(k => r.trend[k] && (
              <div key={k}>
                <small>{CHART_TIMEFRAMES[k].label}</small>
                <span className="sr-pips" aria-hidden="true">{r.trend[k].votes.slice().sort((a, b) => b.v - a.v).map((v, i) => <i key={i} className={v.v > 0 ? 'up' : 'down'} />)}</span>
                <b>{t(STATE[r.trend[k].state])}</b>
              </div>
            ))}
          </div>
        </>
      )}

      <h3>{t('srRange')}</h3>
      <Fan r={r} target={target} />
      <p className="sr-line">{t('srRangeLine')(7, usd(week7.lo), usd(week7.hi))}.</p>
      <p className="sr-line">{t('srRangeLine')(AHEAD, usd(month.lo), usd(month.hi))}.</p>

      <h3>{t('srChance')}</h3>
      <div className="sr-ask">
        <label><span>$</span><input inputMode="decimal" value={ask} placeholder={String(+(now * 1.1).toPrecision(3))} aria-label={t('srPriceIn')}
          onChange={e => setAsk(e.target.value.replace(/[^\d.,]/g, ''))} onBlur={() => target > 0 && track('smart_read_odds', { source })} /></label>
        {target > 0
          ? [7, AHEAD].map(d => <div key={d} className="sr-odd" aria-live="polite"><b>{pctOf(r.odds(target, d))}</b><small>{t('srWithin')(d)}</small></div>)
          : <p>{t('srChanceSub')}</p>}
      </div>
      {(r.levels.support || r.levels.resistance) && <div className="sr-levels">{level(r.levels.support, t('srFloor'))}{level(r.levels.resistance, t('srCeiling'))}</div>}

      <div className="sr-more">
        {day && <button type="button" aria-expanded={more === 'signs'} onClick={() => open('signs')}>{t('srSigns')}</button>}
        <button type="button" aria-expanded={more === 'proof'} onClick={() => open('proof')}>{t('srProof')}</button>
      </div>
      {more === 'signs' && day && (
        <ul className="sr-list">{day.votes.map(v => <li key={v.k}><span>{t(`srv_${v.k}`)}</span><b className={v.v > 0 ? 'up' : 'down'}>{v.v > 0 ? t('srBullish') : t('srBearish')}</b></li>)}</ul>
      )}
      {more === 'proof' && (
        <div className="sr-proof">
          <p>{t('srProof1')}</p>
          {/* From scripts/ta-lab: daily candles, 7 and 30 days ahead. */}
          <ul className="sr-list">
            <li><span>{t('srProofRange')}</span><b>80%</b></li>
            <li><span>{t('srProofOdds')}</span><b dir="ltr">±3%</b></li>
            <li><span>{t('srProofFall')}</span><b className="down" dir="ltr">-87%</b></li>
            <li><span>{t('srProofFall2')}</span><b dir="ltr">-69%</b></li>
          </ul>
          <p>{t('srProof2')}</p>
        </div>
      )}
    </section>
  )
}
