import PriceLadder from './PriceLadder'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { track } from '../analytics'
import { useLanguage } from '../LanguageContext'
import SignalChart, { chartBoxHeight } from './SignalChart'
import {
  computeChartSignals, loadChartParams, saveChartParams, normalizeParams,
  DEFAULT_CHART_PARAMS, CHART_TIMEFRAMES, DEFAULT_TIMEFRAME,
} from '../chartSignals'
import { detectPatterns } from '../chartPatterns'
import { closedCandles, sigmaSeries, touchOdds, barsIn, ODDS_DAYS, SIGNAL_RECORD } from '../smartRead'

// The indicator chart: timeframes, the candlestick chart with the on-device
// Buy/Sell signals and golden cross, the latest signal's levels, the
// indicator settings sheet and a full-screen view. The asset page and
// Technicals (Coach → Analysis) both show this same chart.

export function fmtPrice(n) {
  const v = Number(n)
  if (!isFinite(v) || v === 0) return '0.00'
  if (Math.abs(v) >= 1) return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return v.toLocaleString(undefined, { maximumSignificantDigits: 6 })
}

const INTRADAY = ['15m', '1h', '4h']

export default function IndicatorChart({ coinId, symbol, name, price, source = 'asset', onLastClose, signalFirst = false }) {
  const { t, lang } = useLanguage()
  // Every visit opens on daily candles.
  const [tf, setTf] = useState(DEFAULT_TIMEFRAME)
  // The chart saved last time draws at once; fresh candles replace it.
  const saved = (frame) => api.peekCandles(coinId, symbol, frame, 200, CHART_TIMEFRAMES)
  const [candleData, setCandleData] = useState(() => ({ candles: [], visible: 0, closeOnly: false, ...saved(DEFAULT_TIMEFRAME), loading: true }))
  const [chartParams, setChartParams] = useState(loadChartParams)
  const [paramsDraft, setParamsDraft] = useState(null)
  const [full, setFull] = useState(false)
  const [viewH, setViewH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 800))

  // Intraday candles exist for exchange-traded crypto (Binance) and for
  // stocks and metals (/api/candles); the rest chart from daily closes.
  const live = api.hasLiveCandles(coinId, symbol) || !!api.candleTicker(coinId)
  const alwaysOpen = !api.candleTicker(coinId)
  const frames = Object.keys(CHART_TIMEFRAMES).filter(k => live || !INTRADAY.includes(k))
  useEffect(() => { if (!frames.includes(tf)) setTf(DEFAULT_TIMEFRAME) }, [live]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!coinId) return
    let alive = true
    const now = saved(tf)
    setCandleData(d => now ? { ...now, loading: true } : { ...d, loading: true })
    // The live price lets getCandles reject a same-ticker coin on Binance;
    // it can arrive after the first load, so its arrival loads once more.
    api.getCandles(coinId, symbol, tf, 200, price || 0)
      .then(r => { if (alive) { setCandleData({ ...r, loading: false }); onLastClose?.(r.candles.at(-1)?.c || 0) } })
      .catch(() => { if (alive) setCandleData({ candles: [], visible: 0, closeOnly: false, loading: false }) })
    return () => { alive = false }
  }, [coinId, symbol, tf, price > 0]) // eslint-disable-line react-hooks/exhaustive-deps

  const calc = useMemo(
    () => (candleData.candles.length ? computeChartSignals(candleData.candles, chartParams) : null),
    [candleData.candles, chartParams])
  // Candlestick and chart patterns, on the same candles.
  const patterns = useMemo(
    () => (candleData.candles.length && chartParams.patterns?.on ? detectPatterns(candleData.candles, { closeOnly: candleData.closeOnly }) : null),
    [candleData.candles, candleData.closeOnly, chartParams.patterns?.on])
  const chartCalc = useMemo(() => (calc ? { ...calc, patterns } : null), [calc, patterns])

  // Full screen: the page behind stops scrolling, Escape and Back close it.
  useEffect(() => {
    if (!full) return
    const onKey = (e) => { if (e.key === 'Escape') setFull(false) }
    const onResize = () => setViewH(window.innerHeight)
    onResize()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [full])

  const rel = (then) => {
    const ms = Date.now() - (typeof then === 'number' ? then : Date.parse(then))
    if (!isFinite(ms) || ms < 0) return ''
    const rtf = new Intl.RelativeTimeFormat(lang || undefined, { numeric: 'auto' })
    const mins = ms / 60000, hrs = mins / 60, dys = hrs / 24
    return dys >= 1 ? rtf.format(-Math.round(dys), 'day') : hrs >= 1 ? rtf.format(-Math.round(hrs), 'hour') : rtf.format(-Math.max(1, Math.round(mins)), 'minute')
  }

  const cs = candleData.candles
  const last = calc?.last
  const bigCross = calc?.crosses.filter(k => k.kind === 'golden' || k.kind === 'death').at(-1)
  const slowNow = calc?.ema.slow.at(-1)
  // The live quote can arrive after the candles; until then the last close stands in.
  const pNow = price || cs.at(-1)?.c || 0
  const P = calc?.params || chartParams
  // The chance of each level being touched, from how far this chart really moves.
  const sigma = useMemo(() => (cs.length >= 60 ? sigmaSeries(closedCandles(cs, tf)).at(-1) : 0), [cs, tf])
  const oddsDays = ODDS_DAYS[tf]
  const levelOdds = sigma > 0 && pNow > 0 ? (v) => touchOdds(sigma, pNow, v, tf, barsIn(oddsDays, tf, alwaysOpen)) : null
  // The tested record belongs to the default settings only.
  const record = last && ['fast', 'slow', 'rsi', 'atrMult', 'atrPeriod', 'swing'].every(k => P.signals[k] === DEFAULT_CHART_PARAMS.signals[k]) ? SIGNAL_RECORD[tf]?.[last.side] : null
  const draft = paramsDraft
  const setD = (grp, key, val) => setParamsDraft(d => ({ ...d, [grp]: { ...d[grp], [key]: val } }))
  const toggle = (grp) => {
    const n = normalizeParams({ ...chartParams, [grp]: { ...chartParams[grp], on: !chartParams[grp].on } })
    setChartParams(n); saveChartParams(n)
  }
  const num = (grp, key, label, step = 1) => (
    <label className="ac-pm">
      <small>{label}</small>
      <input type="number" inputMode="decimal" step={step} value={draft[grp][key]}
        onChange={e => setD(grp, key, e.target.value)} aria-label={label} />
    </label>
  )

  const timeframes = (
    <div className="ac-tf" role="group" aria-label={t('acTimeframe')}>
      {frames.map(k => (
        <button key={k} className={tf === k ? 'on' : ''} aria-pressed={tf === k}
          onClick={() => { setTf(k); track('asset_chart_timeframe', { coin_id: coinId, timeframe: k, source }) }}>
          {CHART_TIMEFRAMES[k].label}
        </button>
      ))}
      <button className="ac-tf-full" onClick={() => { setFull(f => !f); if (!full) track('chart_fullscreen', { coin_id: coinId, source }) }}
        aria-label={full ? t('acExitFullScreen') : t('acFullScreen')} title={full ? t('acExitFullScreen') : t('acFullScreen')}>
        {full
          ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>
          : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>}
      </button>
    </div>
  )

  // Until the candles arrive, hold the space they will take. The box stays when
  // a load comes back empty, because the live price triggers a second load.
  // Fiat, bonds and real assets have no market chart to wait for.
  const reserve = !/^(fiat|bond|other):/.test(coinId || '')
  const emptyBox = (height) => (reserve ? { minHeight: chartBoxHeight(height) } : undefined)
  const waiting = reserve && candleData.loading && !cs.length

  const chart = (height) => (
    candleData.loading && !cs.length
      ? <div className="sc-empty" style={emptyBox(height)}>{t('tkFetching')}</div>
      : cs.length
        ? <SignalChart candles={cs} visible={candleData.visible} calc={chartCalc} closeOnly={candleData.closeOnly} height={height}
            ariaLabel={`${name || symbol || ''} price chart with indicators`} />
        : <div className="sc-empty" style={emptyBox(height)}>{t('adNoChartData')}</div>
  )

  const chips = (
    <div className="ac-chips">
      <button className={`ac-chip${P.signals.on ? ' on' : ''}`} aria-pressed={P.signals.on} onClick={() => toggle('signals')}>
        <i className="ac-dot is-sig" />{t('acSignals')} {P.signals.fast}·{P.signals.slow}·{P.signals.rsi}
      </button>
      <button className={`ac-chip${P.cross.on ? ' on' : ''}`} aria-pressed={P.cross.on} onClick={() => toggle('cross')}>
        <i className="ac-dot is-gc" />{t('acGoldenCross')} {P.cross.fast}·{P.cross.mid}·{P.cross.slow}
      </button>
      <button className={`ac-chip${P.patterns?.on ? ' on' : ''}`} aria-pressed={!!P.patterns?.on} onClick={() => toggle('patterns')}>
        <i className="ac-dot is-pat" />{t('acPatterns')}{P.patterns?.on && patterns ? ` · ${patterns.recent.length}` : ''}
      </button>
      <button className="ac-chip" onClick={() => setParamsDraft(JSON.parse(JSON.stringify(chartParams)))}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>
        {t('acEdit')}
      </button>
    </div>
  )

  const signal = calc && (P.signals.on || P.cross.on) && (
      <div className="ac-sig">
        {P.signals.on && (last ? (
          <>
            <div className="ac-sig-top">
              <span className={`ac-pill ${last.side === 'buy' ? 'is-buy' : 'is-sell'}`}>{last.side === 'buy' ? 'BUY' : 'SELL'}</span>
              <b className={last.side === 'buy' ? 'is-buy' : 'is-sell'}>{last.side === 'buy' ? t('acBuySignal') : t('acSellSignal')}</b>
              <small>{rel(cs[last.i].t)} · ${fmtPrice(last.entry)}</small>
            </div>
            <p className={`ac-status is-${last.forming ? 'forming' : last.outcome?.status || 'open'}`}>
              {last.forming ? t('acSigForming')
                : last.outcome?.status === 'stopped' ? t('acSigStopped')
                : last.outcome?.status === 'tp' ? (last.outcome.hit === last.targets.length ? t('acSigAllTp') : t('acSigTp')(last.outcome.hit))
                : t('acSigOpen')}
            </p>
            <PriceLadder sig={last} now={pNow} fmt={fmtPrice} odds={levelOdds} />
            {levelOdds && <p className="ac-note">{t('srLadderNote')(oddsDays)}</p>}
            {record && <p className="ac-note">{t(last.side === 'buy' ? 'srRecordBuy' : 'srRecordSell')(record[0], record[1].toLocaleString())} {record[0] >= 55 ? '' : record[0] >= 48 ? t('srCoinFlip') : t('srWeak')}</p>}
            {calc.stats?.n >= 3 && (
              <p className="ac-note ac-record">{t('acTrackRecord')(calc.stats.n, Math.round(calc.stats.rate * 100), calc.stats.stopped)}</p>
            )}
          </>
        ) : <p className="ac-note">{t('acNoSignal')}</p>)}
        {calc.trend && (
          <div className="ac-trend">
            <span className={`ac-tag is-${calc.trend.dir}`}>{t('acTrend')}</span>
            <span>{(calc.trend.dir === 'up' ? t('acTrendUp') : calc.trend.dir === 'down' ? t('acTrendDown') : t('acTrendMixed')).replace('{slow}', P.cross.slow)}</span>
            {calc.trend.rsi != null && (
              <span className={`ac-rsi is-${calc.trend.rsiZone}`}>RSI {Math.round(calc.trend.rsi)} · {t(calc.trend.rsiZone === 'overbought' ? 'acRsiOverbought' : calc.trend.rsiZone === 'oversold' ? 'acRsiOversold' : calc.trend.rsiZone === 'firm' ? 'acRsiFirm' : 'acRsiSoft')}</span>
            )}
          </div>
        )}
        {P.cross.on && (
          <div className="ac-gc">
            <span className={`ac-tag${bigCross?.kind === 'death' ? ' is-bad' : ''}`}>{bigCross ? (bigCross.kind === 'golden' ? t('acGoldenCross') : t('acDeathCross')) : `EMA ${P.cross.mid}/${P.cross.slow}`}</span>
            <span>
              {bigCross ? `${rel(cs[bigCross.i].t)} · ` : ''}
              {slowNow != null && pNow > 0 ? `${pNow >= slowNow ? t('acPriceAbove') : t('acPriceBelow')} EMA ${P.cross.slow}` : ''}
            </span>
          </div>
        )}
      </div>
    )

  // Holds the panel's place, above or below the chart, until there are candles.
  const signalBox = waiting && (P.signals.on || P.cross.on) ? <div className="ac-sig is-wait" aria-hidden="true" /> : signal

  return (
    <div className="ic-root">
      {signalFirst && signalBox}
      <div className="ac-chart">
        {timeframes}
        {chart(300)}
        {chips}
        {candleData.closeOnly && cs.length > 0 && <p className="ac-note">{t('acCloseOnly')}</p>}
      </div>

      {!signalFirst && signalBox}

      {P.patterns?.on && patterns && (
        <div className="ac-pat" aria-label={t('acPatterns')}>
          <div className="ac-pat-h"><b>{t('acPatterns')}</b><small>{t('acPatternsDesc')}</small></div>
          {patterns.recent.length ? (
            <ul className="ac-pat-list">
              {patterns.recent.slice(0, 5).map(p => (
                <li key={`${p.kind}-${p.i}`} className={`ac-pat-row is-${p.side}`}>
                  <span className={`ac-pill ${p.side === 'bull' ? 'is-buy' : 'is-sell'}`}>{p.side === 'bull' ? t('acPatBull') : t('acPatBear')}</span>
                  <span className="ac-pat-n">
                    <b>{t(`pt_${p.kind}`)}</b>
                    <small>
                      {cs[p.i] ? rel(cs[p.i].t) : ''}
                      {p.family === 'chart' && <> · {p.confirmed ? t('acPatConfirmed') : t('acPatForming')} · {t('acPatNeck')} ${fmtPrice(p.neckline)}</>}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="ac-note">{t('acNoPatterns')}</p>}
          <p className="ac-note">{t('acPatNote')}</p>
        </div>
      )}

      {full && (
        <div className="ic-full" role="dialog" aria-modal="true" aria-label={`${name || symbol || ''} ${t('acFullScreen')}`}>
          <div className="ic-full-h">
            <div className="ic-full-name"><b>{symbol}</b><span>${fmtPrice(pNow)}</span></div>
            <button className="ac-ib" onClick={() => setFull(false)} aria-label={t('acExitFullScreen')}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </div>
          {timeframes}
          {chart(Math.max(260, viewH - 300))}
          {chips}
        </div>
      )}

      {draft && (
        <div className="ac-sheet-wrap" onClick={() => setParamsDraft(null)}>
          <div className="ac-sheet" role="dialog" aria-label={t('acIndicators')} onClick={e => e.stopPropagation()}>
            <div className="ac-sheet-h"><b>{t('acIndicators')}</b>
              <button className="ac-ib" onClick={() => setParamsDraft(null)} aria-label={t('close')}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
              </button>
            </div>
            <div className="ac-ind">
              <label className="ac-ind-top"><span><b>{t('acSignals')}</b><small>{t('acSignalsDesc')}</small></span>
                <input type="checkbox" className="ac-tog" checked={!!draft.signals.on} onChange={e => setD('signals', 'on', e.target.checked)} /></label>
              <div className="ac-params">
                {num('signals', 'fast', t('acFast'))}{num('signals', 'slow', t('acSlow'))}{num('signals', 'rsi', 'RSI')}
                {num('signals', 'atrMult', 'ATR ×', 0.1)}{num('signals', 'targets', t('acTargets'))}
              </div>
            </div>
            <div className="ac-ind">
              <label className="ac-ind-top"><span><b>{t('acGoldenCross')}</b><small>{t('acCrossDesc')}</small></span>
                <input type="checkbox" className="ac-tog" checked={!!draft.cross.on} onChange={e => setD('cross', 'on', e.target.checked)} /></label>
              <div className="ac-params ac-p3">
                {num('cross', 'fast', 'EMA')}{num('cross', 'mid', 'EMA')}{num('cross', 'slow', 'EMA')}
              </div>
            </div>
            <div className="ac-ind">
              <label className="ac-ind-top"><span><b>{t('acPatterns')}</b><small>{t('acPatternsDesc')}</small></span>
                <input type="checkbox" className="ac-tog" checked={!!draft.patterns?.on} onChange={e => setD('patterns', 'on', e.target.checked)} /></label>
            </div>
            <div className="ac-sheet-btns">
              <button className="ac-btn" onClick={() => setParamsDraft(JSON.parse(JSON.stringify(DEFAULT_CHART_PARAMS)))}>{t('acReset')}</button>
              <button className="ac-btn is-main" onClick={() => {
                const n = normalizeParams(draft); setChartParams(n); saveChartParams(n); setParamsDraft(null)
                track('chart_indicators_saved', { signals: n.signals.on, cross: n.cross.on, patterns: n.patterns.on, source })
              }}>{t('acSave')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
