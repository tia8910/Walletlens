import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { useLanguage } from '../LanguageContext'
import { moodReading } from '../sentiment'
import { dataUrl } from '../apiHosts.js'
import { loadMarketSnapshot } from '../marketSnapshot.js'

// Scoring and the market read live in ../sentiment, pure and tested. This file
// only fetches and renders — the rule that decides what to call the market is
// the part that was wrong, and it belongs somewhere it can be checked.
async function fetchMood() {
  const bust = Math.floor(Date.now() / 3600000)
  const [articles, coins] = await Promise.all([
    fetch(`${dataUrl('news.json')}?t=${bust}`).then(r => r.ok ? r.json() : null).then(j => j?.articles || []).catch(() => []),
    // Prices decide the label, so this is the one that matters. Failing to
    // load it falls back to headlines rather than showing nothing.
    loadMarketSnapshot().then(j => j?.coins || []),
  ])
  return moodReading({ articles, coins })
}

// ── Portfolio tips ────────────────────────────────────────────────────────
// Keys, not sentences: buildTips runs outside any component, so the translator
// is passed in rather than pulled from a hook.
const WISDOM_KEYS = ['stW1','stW2','stW3','stW4','stW5','stW6','stW7','stW8','stW9','stW10']


// Isolated left to right, so "+0.2%" keeps its sign in front inside Arabic.
const pct = (v) => `\u2066${v >= 0 ? '+' : ''}${v.toFixed(1)}%\u2069`

function buildTips(holdings, totalValue, totalPnLPct, mood, t, stats) {
  const tips = []
  // The numbers behind the badge come first, so anyone can check it.
  if (stats?.day != null) {
    tips.push(t('stMarketFact')(pct(stats.day), stats.week != null ? pct(stats.week) : null, stats.up, stats.n))
  }
  const isBullish = mood === 'bullish'
  const isBearish = mood === 'bearish'

  // Market sentiment
  if (isBullish) tips.push(t('stBullish'))
  if (isBearish) {
    tips.push(t('stBearish'))
    tips.push(t('stBearish2'))
    tips.push(t('stBearish3'))
  }
  if (!isBullish && !isBearish) tips.push(t('stNeutral'))

  if (!holdings.length) {
    tips.push(t('stFirstHolding'))
    tips.push(...WISDOM_KEYS.slice(0, 4).map(t))
    return tips
  }

  // Concentration risk
  const sorted = [...holdings].sort((a, b) => b.value - a.value)
  const topHolding = sorted[0]
  const topPct = totalValue > 0 ? (topHolding.value / totalValue) * 100 : 0
  if (topPct > 60) tips.push(t('stConcHeavy')(topHolding.coin_symbol?.toUpperCase(), topPct.toFixed(0)))
  else if (topPct > 40) tips.push(t('stConcLargest')(topHolding.coin_symbol?.toUpperCase(), topPct.toFixed(0)))

  // Gainers
  const gainers = [...holdings].filter(h => h.pnlPct > 10).sort((a, b) => b.pnlPct - a.pnlPct)
  if (gainers.length) {
    const g = gainers[0]
    tips.push(t('stGainer')(g.coin_symbol?.toUpperCase(), g.pnlPct.toFixed(1)))
  }

  // Losers — extra support when things are rough
  const losers = [...holdings].filter(h => h.pnlPct < -10).sort((a, b) => a.pnlPct - b.pnlPct)
  if (losers.length) {
    const l = losers[0]
    tips.push(t('stLoser')(l.coin_symbol?.toUpperCase(), Math.abs(l.pnlPct).toFixed(1)))
    tips.push(t('stLoserSupport')(l.coin_symbol?.toUpperCase()))
  }

  // 24 h movers (lowered to 3 %)
  const movers24 = [...holdings].filter(h => h.pct24h != null).sort((a, b) => Math.abs(b.pct24h) - Math.abs(a.pct24h))
  const topMover = movers24[0]
  if (topMover && Math.abs(topMover.pct24h) > 3) {
    const dir = topMover.pct24h > 0 ? `+${topMover.pct24h.toFixed(1)}%` : `${topMover.pct24h.toFixed(1)}%`
    tips.push(t('stMover24')(topMover.coin_symbol?.toUpperCase(), dir))
  }

  // Overall P&L — supportive tiers
  if (totalPnLPct != null) {
    if (totalPnLPct > 50) tips.push(t('stPnlGreat')(totalPnLPct.toFixed(1)))
    else if (totalPnLPct > 20) tips.push(t('stPnlSolid')(totalPnLPct.toFixed(1)))
    else if (totalPnLPct > 5) tips.push(t('stPnlGreen')(totalPnLPct.toFixed(1)))
    else if (totalPnLPct < -30) {
      tips.push(t('stPnlDeep')(Math.abs(totalPnLPct).toFixed(1)))
      tips.push(t('stPnlDeep2')(Math.abs(totalPnLPct).toFixed(1)))
    } else if (totalPnLPct < -15) {
      tips.push(t('stPnlMid')(Math.abs(totalPnLPct).toFixed(1)))
      tips.push(t('stPnlMid2')())
    } else if (totalPnLPct < -5) {
      tips.push(t('stPnlSmall')(Math.abs(totalPnLPct).toFixed(1)))
    }
  }

  // Single asset
  if (holdings.length === 1) tips.push(t('stOneAsset'))
  else if (holdings.length < 4) tips.push(t('stFewAssets'))

  // Always pad with wisdom so the ticker is never sparse
  tips.push(...WISDOM_KEYS.map(t))

  return tips
}

// ── Component ─────────────────────────────────────────────────────────────
export default function SentimentTicker({ holdings = [], totalValue = 0, totalPnLPct = null }) {
  const { t, isRtl } = useLanguage()
  const [mood, setMood] = useState(null)   // 'bullish' | 'bearish' | 'neutral'
  const [reading, setReading] = useState(null)
  const [tips, setTips] = useState([])
  const trackRef = useRef(null)
  const animRef  = useRef(null)
  const posRef   = useRef(0)
  const pauseRef = useRef(false)

  // Fetch sentiment once on mount
  useEffect(() => {
    fetchMood().then(r => { setReading(r); setMood(r?.mood || 'neutral') }).catch(() => setMood('neutral'))
  }, [])

  // Rebuild tips whenever holdings or sentiment changes
  useEffect(() => {
    if (mood === null) return
    setTips(buildTips(holdings, totalValue, totalPnLPct, mood, t, reading?.stats))
    // `t` is a dependency: the ticker rebuilds when the language changes.
  }, [holdings, totalValue, totalPnLPct, mood, reading, t])

  // Scroll animation
  useEffect(() => {
    const el = trackRef.current
    if (!el || tips.length === 0) return
    posRef.current = 0
    el.style.transform = 'translateX(0px)'
    // Right to left, the row starts at the right edge and runs off to the
    // left, so it has to travel rightwards. Moving it left, as in English,
    // carried every tip out of view and left Arabic readers an empty bar.
    const dir = isRtl ? 1 : -1

    function step() {
      if (!pauseRef.current) {
        posRef.current += 0.6 * dir
        const half = el.scrollWidth / 2
        if (Math.abs(posRef.current) >= half) posRef.current = 0
        el.style.transform = `translateX(${posRef.current}px)`
      }
      animRef.current = requestAnimationFrame(step)
    }
    animRef.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(animRef.current)
  }, [tips, isRtl])

  // Hold the strip's place while the reading is fetched. It always arrives
  // (a failed fetch reads as neutral), and it used to push Home down.
  if (mood === null || tips.length === 0) {
    return <div className="wl-sentiment" aria-hidden="true" style={{ height: '38px', margin: '0 0 0.75rem' }} />
  }

  const isBullish = mood === 'bullish'
  const isBearish = mood === 'bearish'
  const strength  = reading?.strength
  const label     = isBullish
    ? t(strength === 'slight' ? 'stLblBullSlight' : strength === 'strong' ? 'stLblBullStrong' : 'stLblBull')
    : isBearish
      ? t(strength === 'slight' ? 'stLblBearSlight' : strength === 'strong' ? 'stLblBearStrong' : 'stLblBear')
      : t('stLblNeutral')
  const accent    = isBullish ? '#10b981' : isBearish ? '#ef4444' : '#64748b'
  // The badge carries white text, so it takes deeper shades that pass 4.5:1.
  const badgeBg   = isBullish ? '#047857' : isBearish ? '#c9353a' : '#64748b'
  const bgColor   = isBullish ? 'rgba(16,185,129,0.08)' : isBearish ? 'rgba(239,68,68,0.08)' : 'rgba(148,163,184,0.06)'
  const borderColor = isBullish ? 'rgba(16,185,129,0.25)' : isBearish ? 'rgba(239,68,68,0.25)' : 'rgba(148,163,184,0.18)'

  const doubled = [...tips, ...tips]

  return (
    <div className="wl-sentiment" style={{
      display: 'flex', alignItems: 'center', gap: 0,
      background: bgColor, border: `1px solid ${borderColor}`,
      borderRadius: '10px', overflow: 'hidden',
      margin: '0 0 0.75rem', minHeight: '36px',
      transition: 'background 0.4s, border-color 0.4s',
    }}>
      {/* Sentiment badge — fixed left */}
      <div className="wl-sentiment-badge" style={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: '0.35rem',
        padding: '0 0.75rem', height: '36px', background: badgeBg,
        color: '#fff', fontWeight: 800, fontSize: '0.7rem', letterSpacing: '0.06em',
        whiteSpace: 'nowrap',
      }}>
        <Icon name={isBullish ? 'trend-up' : isBearish ? 'trend-down' : 'meh'} size={14} style={{ verticalAlign:'-2px', marginInlineEnd:'0.35em' }} />{label}
      </div>

      {/* Scrolling tips track */}
      <div style={{ flex: 1, overflow: 'hidden', position: 'relative', height: '36px',
        maskImage: 'linear-gradient(to right, transparent 0, black 3%, black 97%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(to right, transparent 0, black 3%, black 97%, transparent 100%)',
      }}
        onMouseEnter={() => { pauseRef.current = true }}
        onMouseLeave={() => { pauseRef.current = false }}
        onTouchStart={() => { pauseRef.current = true }}
        onTouchEnd={() => { pauseRef.current = false }}
      >
        <div ref={trackRef} style={{ display: 'flex', alignItems: 'center', height: '100%', willChange: 'transform' }}>
          {doubled.map((tip, i) => (
            <span key={i} className="wl-sentiment-tip" style={{
              whiteSpace: 'nowrap', padding: '0 1.5rem',
              fontSize: '0.75rem', fontWeight: 600, lineHeight: 1,
            }}>
              {tip}
              <span style={{ marginInlineStart: '1.5rem', color: accent, opacity: 0.6 }}>●</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
