import { useEffect, useRef, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import Logo from '../components/Logo'
import LandingBackground from '../components/LandingBackground'
import InstallExtension, { EXTENSION_URL, ChromeIcon } from '../components/InstallExtension'
import StoreBadges, { playLink, PlayMark } from '../components/StoreBadges'
import { isAndroidTWA, isInstalledApp } from '../nativeBridge'
import EmailOptIn from '../components/EmailOptIn'
import { MetalBar } from '../data/assetIcons'
import { useLanguage } from '../LanguageContext'
import { useTopicPage } from '../topicPage'
import { track } from '../analytics'

// Prefetch the Dashboard chunk so navigation feels instant.
// Called on hover of any CTA and automatically 3 s after mount (most Landing
// visitors end up on Dashboard). The one-shot guard prevents duplicate fetches.
let _dashPrefetched = false
function prefetchDashboard() {
  if (_dashPrefetched) return
  _dashPrefetched = true
  import('./Dashboard').catch(() => {})
}

// ── Animated counter ──────────────────────────────────────────────────────
function Counter({ to, prefix = '', suffix = '', duration = 1800 }) {
  const [val, setVal] = useState(0)
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const obs = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      obs.disconnect()
      let start = null
      const step = ts => {
        if (!start) start = ts
        const p = Math.min((ts - start) / duration, 1)
        setVal(Math.round(p * p * to))
        if (p < 1) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }, { threshold: 0.3 })
    obs.observe(el)
    return () => obs.disconnect()
  }, [to, duration])
  return <span ref={ref}>{prefix}{val.toLocaleString()}{suffix}</span>
}

// ── Feature card ──────────────────────────────────────────────────────────
function FeatureCard({ icon, title, desc, delay = 0, accent }) {
  const ref = useRef(null)
  const [vis, setVis] = useState(false)
  useEffect(() => {
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVis(true); obs.disconnect() } }, { threshold: 0.15 })
    obs.observe(ref.current)
    return () => obs.disconnect()
  }, [])
  return (
    <div ref={ref} className={`lp-feat-card ${vis ? 'lp-feat-vis' : ''}`} style={{ transitionDelay: `${delay}ms` }}>
      <div className="lp-feat-icon" style={accent ? { background: `rgba(${accent},0.12)`, color: `rgb(${accent})` } : {}}>{icon}</div>
      <h3 className="lp-feat-title">{title}</h3>
      <p className="lp-feat-desc">{desc}</p>
    </div>
  )
}

// ── Step card ─────────────────────────────────────────────────────────────
function StepCard({ n, title, desc, delay = 0 }) {
  const ref = useRef(null)
  const [vis, setVis] = useState(false)
  useEffect(() => {
    const obs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVis(true); obs.disconnect() } }, { threshold: 0.15 })
    obs.observe(ref.current)
    return () => obs.disconnect()
  }, [])
  return (
    <div ref={ref} className={`lp-step ${vis ? 'lp-step-vis' : ''}`} style={{ transitionDelay: `${delay}ms` }}>
      <div className="lp-step-num">{n}</div>
      <div className="lp-step-body">
        <h4 className="lp-step-title">{title}</h4>
        <p className="lp-step-desc">{desc}</p>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────
const ACCENT_PHRASES = {
  en: [
    'exactly where you stand.',
    'your real P&L in seconds.',
    'what to buy, hold, or sell.',
    'your true net worth.',
    'every risk before it hits.',
  ],
  ar: [
    'أين تقف بالضبط.',
    'أرباحك الحقيقية بثوانٍ.',
    'ماذا تشتري أو تبيع.',
    'ثروتك الحقيقية.',
    'كل خطر قبل أن يضربك.',
  ],
}

export default function Landing() {
  const navigate = useNavigate()
  const heroRef = useRef(null)
  const topic = useTopicPage()
  const { t, lang, setLang, isRtl } = useLanguage()
  const [accentIdx, setAccentIdx] = useState(0)
  const [accentIn, setAccentIn] = useState(true)
  const [actionIdx, setActionIdx] = useState(0)
  // Inside the installed Android app (TWA) a "Get it on Google Play" badge is
  // noise — the user is already there. Same for the PWA on desktop/iOS.
  const [isApp, setIsApp] = useState(false)

  useEffect(() => {
    // isAndroidTWA rather than a second copy of the referrer test. The copy
    // that used to live here checked only the `android-app://` scheme, which
    // Chrome sets for a Custom Tab opened by ANY app — so arriving from a link
    // shared in WhatsApp or Telegram hid the Play badge from an Android user
    // who did not have the app at all.
    // isInstalledApp covers the PWA installs and the app's own WebView, which
    // reports display-mode: browser and would otherwise be shown a Play badge
    // by the app it is already running inside.
    setIsApp(isInstalledApp() || isAndroidTWA())
  }, [])

  useEffect(() => {
    track('landing_view')
    const ref = new URLSearchParams(window.location.search).get('ref')
    if (ref) track('referral_visit', { ref_source: ref })
    const t = setTimeout(prefetchDashboard, 3000)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    const phrases = ACCENT_PHRASES[lang] || ACCENT_PHRASES.en
    let tid = null
    const id = setInterval(() => {
      setAccentIn(false)
      tid = setTimeout(() => {
        setAccentIdx(i => (i + 1) % phrases.length)
        setAccentIn(true)
      }, 350)
    }, 2800)
    return () => { clearInterval(id); if (tid) clearTimeout(tid) }
  }, [lang])

  useEffect(() => {
    const id = setInterval(() => setActionIdx(i => (i + 1) % 3), 1800)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="lp lp-light">
      <LandingBackground light />

      {/* ══ HERO ══════════════════════════════════════════════════════ */}
      <section className="lp-hero" ref={heroRef}>
        <div className="lp-hero-inner">
          {/* ── Brand lockup: logo + name + tagline + TRACK|ANALYZE|GROW ── */}
          <div className="lp-brand-lockup">
            <Logo size={80} animated className="lp-brand-logo" />
            <div className="lp-brand-text">
            <div className="lp-brand-title">WalletLens<span className="wl-live-tld"><span className="wl-live-dot">.</span>live</span></div>
            <div className="lp-brand-subtext">
              <div className="lp-brand-tagline">{t('brandTag')}</div>
              <div className="lp-brand-actions">
                <span className={`lp-brand-action${actionIdx === 0 ? ' lp-brand-action-active' : ''}`}>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.5"/></svg>
                  {lang === 'ar' ? 'تتبع' : 'TRACK'}
                </span>
                <span className="lp-brand-sep">|</span>
                <span className={`lp-brand-action${actionIdx === 1 ? ' lp-brand-action-active' : ''}`}>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 7V2a5 5 0 0 1 5 5H7z" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.25"/><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.4"/></svg>
                  {lang === 'ar' ? 'تحليل' : 'ANALYZE'}
                </span>
                <span className="lp-brand-sep">|</span>
                <span className={`lp-brand-action${actionIdx === 2 ? ' lp-brand-action-active' : ''}`}>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2 10l3.5-4 2.5 2.5L11 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 4h2v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                  {lang === 'ar' ? 'نمو' : 'GROW'}
                </span>
              </div>
            </div>
            </div>
          </div>

          {!isApp && (
            <a
              className="lp-launch-pill"
              href={playLink('landing_pill')}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track('launch_pill_click', { store: 'google_play' })}
            >
              <span className="lp-launch-dot" />
              Now on Google Play
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M9 6l6 6-6 6" /></svg>
            </a>
          )}

          {topic ? (
            <div dir={topic.rtl ? 'rtl' : 'ltr'} lang={topic.rtl ? 'ar' : 'en'}>
              <h1 className="lp-hero-h1 lp-hero-h1-topic">{topic.title}</h1>
              {topic.lead && <p className="lp-hero-sub">{topic.lead}</p>}
            </div>
          ) : (<>
          <h1 className="lp-hero-h1">
            {t('heroH1a')}<br />
            <span className={`lp-h1-accent lp-h1-accent-dynamic${accentIn ? ' lp-h1-accent-in' : ' lp-h1-accent-out'}`}>
              {(ACCENT_PHRASES[lang] || ACCENT_PHRASES.en)[accentIdx]}
            </span>
          </h1>

          <p className="lp-hero-sub">{t('heroSub')}</p>
          </>)}

          <p className="lp-privacy-caption">Say a trade, photograph a balance, paste a wallet address. It lands.</p>

          <div className="lp-cta-row">
            <button className="lp-cta-primary" onMouseEnter={prefetchDashboard} onClick={() => { track('landing_cta_net_worth'); navigate('/dashboard') }}>
              Track your net worth
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
            </button>
            <button className="lp-cta-ghost" onMouseEnter={prefetchDashboard} onClick={() => { track('landing_cta_wallet'); navigate('/dashboard', { state: { openAddWallet: true } }) }}>
              Create wallet
            </button>
            <button className="lp-cta-ghost" onMouseEnter={prefetchDashboard} onClick={() => { track('landing_cta_evaluate'); navigate('/dashboard', { state: { tab: 'ai' } }) }}>
              Evaluate your portfolio
            </button>
          </div>

          <div className="lp-store-block">
            <div className="lp-store-or">or get the app</div>
            <StoreBadges source="landing_hero" hidePlay={isApp} />
            <div className="lp-store-note">Free on every platform · no account, no signup</div>
          </div>

          {/* The three things nothing else in the comparison table can tick.
              AI analysis was here and came out: everyone claims it now, so it
              tells a first-time visitor nothing about us. */}
          <div className="lp-trust-strip">
            <span className="lp-trust-pill">🎙️ Speak your trades</span>
            <span className="lp-trust-pill">📸 Photograph your balances</span>
            <span className="lp-trust-pill">🕊️ Outlives you</span>
          </div>

          <div className="lp-badges">
            <span className="lp-badge">{t('badge1')}</span>
            <span className="lp-badge">{t('badge2')}</span>
            <span className="lp-badge">{t('badge3')}</span>
            <span className="lp-badge">{t('badge4')}</span>
          </div>
        </div>

        <div className="lp-hero-shot">
          <img
            src="/shots/app-phone.webp"
            width="752" height="1400"
            alt="WalletLens on a phone: total portfolio value, currency switcher, timeframe selector and a candlestick chart of net worth"
            loading="eager"
            decoding="async"
            fetchpriority="high"
          />
        </div>
      </section>

      {/* ══ STATS ══════════════════════════════════════════════════════ */}
      <section className="lp-stats">
        <div className="lp-stat-item">
          <div className="lp-stat-val"><Counter to={10000} suffix="+" /></div>
          <div className="lp-stat-lbl">{t('statAssetsLbl')}</div>
        </div>
        <div className="lp-stat-sep" />
        <div className="lp-stat-item">
          <div className="lp-stat-val"><Counter to={0} prefix="" suffix="%" /></div>
          <div className="lp-stat-lbl">{t('statFeesLbl')}</div>
        </div>
        <div className="lp-stat-sep" />
        <div className="lp-stat-item">
          <div className="lp-stat-val"><Counter to={60} suffix="s" /></div>
          <div className="lp-stat-lbl">{t('statRefreshLbl')}</div>
        </div>
        <div className="lp-stat-sep" />
        <div className="lp-stat-item">
          <div className="lp-stat-val"><Counter to={4} /></div>
          <div className="lp-stat-lbl">{t('statClassesLbl')}</div>
        </div>
      </section>

      {/* ══ SCREENS ════════════════════════════════════════════════════ */}
      <section className="lp-section" id="screens">
        <div className="lp-section-label">See it in action</div>
        <h2 className="lp-section-h2">
          The whole picture,<br />
          <span style={{ color: 'var(--g-ink)', fontWeight: 700 }}>on every screen you own</span>
        </h2>

        <figure className="lp-shot lp-shot-wide">
          <img
            src="/shots/app-desktop.webp"
            width="1304" height="888"
            alt="WalletLens dashboard on desktop: total net worth, portfolio score, 24h change, asset allocation donut and a top-assets table"
            loading="lazy"
            decoding="async"
          />
          <figcaption>Net worth, portfolio score, allocation and every holding — one dashboard.</figcaption>
        </figure>

        <figure className="lp-shot">
          <img
            src="/shots/app-phones.webp"
            width="1031" height="877"
            alt="WalletLens on three phones: portfolio analysis with wallet evaluation score, the dashboard with a candlestick chart, and the Goals planner"
            loading="lazy"
            decoding="async"
          />
          <figcaption>Analysis, live candles and goal planning — the same portfolio in your pocket.</figcaption>
        </figure>
      </section>

      {/* The page's own article. Our own build wrote it (scripts/prerender.mjs). */}
      {topic && (
        <section className="lp-section">
          <div className="doc-article lp-topic" dir={topic.rtl ? 'rtl' : 'ltr'} lang={topic.rtl ? 'ar' : 'en'} dangerouslySetInnerHTML={{ __html: topic.html }} />
        </section>
      )}

      {/* ══ FEATURES ═══════════════════════════════════════════════════ */}
      <section className="lp-section">
        <div className="lp-section-label">{t('featLabel')}</div>
        <h2 className="lp-section-h2">{t('featH2')}</h2>
        <div className="lp-feat-grid">
          <FeatureCard delay={0} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>}
            title={t('feat1Title')} desc={t('feat1Desc')}
          />
          <FeatureCard delay={160} accent="251,146,60"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>}
            title={t('feat3Title')} desc={t('feat3Desc')}
          />
          <FeatureCard delay={0} accent="96,165,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 1 0 0 7h5a3.5 3.5 0 1 1 0 7H6"/></svg>}
            title={t('feat4Title')} desc={t('feat4Desc')}
          />
          <FeatureCard delay={80} accent="167,139,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>}
            title={t('feat5Title')} desc={t('feat5Desc')}
          />
          <FeatureCard delay={160} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a4 4 0 0 1 4 4 4 4 0 0 1-4 4 4 4 0 0 1-4-4 4 4 0 0 1 4-4"/><path d="M12 10v4"/><path d="M8 18a4 4 0 0 1 8 0"/><path d="M3 7h2M19 7h2M3 17h2M19 17h2"/></svg>}
            title={t('feat6Title')} desc={t('feat6Desc')}
          />
          <FeatureCard delay={0} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>}
            title={t('feat7Title')} desc={t('feat7Desc')}
          />
          <FeatureCard delay={80} accent="244,114,182"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>}
            title={t('feat8Title')} desc={t('feat8Desc')}
          />
          <FeatureCard delay={160} accent="251,191,36"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 3H8L2 7h20z"/><circle cx="17" cy="14" r="1.5" fill="currentColor" stroke="none"/></svg>}
            title={t('feat9Title')} desc={t('feat9Desc')}
          />
          <FeatureCard delay={0} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>}
            title={t('feat10Title')} desc={t('feat10Desc')}
          />
          <FeatureCard delay={80} accent="96,165,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>}
            title={t('feat11Title')} desc={t('feat11Desc')}
          />
          <FeatureCard delay={160} accent="34,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>}
            title={t('feat12Title')} desc={t('feat12Desc')}
          />
          <FeatureCard delay={80} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>}
            title={t('feat13Title')} desc={t('feat13Desc')}
          />
          <FeatureCard delay={160} accent="251,191,36"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>}
            title={t('feat14Title')} desc={t('feat14Desc')}
          />
          <FeatureCard delay={0} accent="167,139,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>}
            title={t('feat15Title')} desc={t('feat15Desc')}
          />
          <FeatureCard delay={80} accent="96,165,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/><polyline points="15 3 19 3 19 7"/></svg>}
            title={t('feat16Title')} desc={t('feat16Desc')}
          />
          <FeatureCard delay={0} accent="251,146,60"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>}
            title="🌡️ Market Mood Dial"
            desc="Live Fear/Greed gauge scoring dozens of crypto headlines in real-time — no API key, pure sentiment analysis. Know the crowd's emotion before you trade."
          />
          <FeatureCard delay={80} accent="96,165,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>}
            title="📊 Correlation Matrix"
            desc="30-day heatmap showing how your holdings move together. Spot hidden concentration risk — if BTC and ETH are 0.97 correlated, you are not as diversified as you think."
          />
          <FeatureCard delay={160} accent="248,113,113"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>}
            title="🔓 Token Unlock Alarms"
            desc="20 major tokens tracked for upcoming unlock cliffs. See severity, monthly unlock %, and exact date right on your holding card — no surprises on unlock day."
          />
          <FeatureCard delay={0} accent="167,139,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>}
            title="🏷️ Asset Category Badges"
            desc="Every holding tagged at a glance — L1, L2, DeFi, AI, RWA, Meme, GameFi, Oracle, and stock sectors like Tech, Finance, Health. Diversification visible instantly."
          />
          <FeatureCard delay={80} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>}
            title="📤 Portfolio Share Card"
            desc="Generate a beautiful snapshot of your portfolio and share it directly to X with one tap. Hide dollar amounts and show only percentages for privacy."
          />
          <FeatureCard delay={160} accent="251,191,36"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>}
            title="📅 Weekly Report"
            desc="Auto-generated weekly summary of your portfolio performance — top movers, P&L breakdown, and what changed this week. One tap to open, always ready."
          />
          <FeatureCard delay={0} accent="244,114,182"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>}
            title="🏆 Milestone Celebrations"
            desc="Confetti pops when your portfolio hits $1K, $10K, $100K, your first profit, or a big green day. The wins deserve to be celebrated."
          />
          <FeatureCard delay={80} accent="247,147,26"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="13.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="10.5" r="2.5"/><circle cx="8.5" cy="7.5" r="2.5"/><circle cx="6.5" cy="12.5" r="2.5"/><path d="M12 20v-8.5"/><path d="M20 20H4"/></svg>}
            title="🎨 Theme Your App"
            desc="Pick the theme of your favourite asset — Bitcoin Orange, Ethereum Blue, Solana Purple, Gold, Silver, Emerald, and more. The whole interface changes colour to match."
          />
          <FeatureCard delay={90} accent="34,197,94"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>}
            title="⏱️ Buy / Sell Timing Signal"
            desc="Before you trade, WalletLens tells you whether now is a good time. It checks 24h & 7d momentum, price vs 30-day average, distance from all-time high, and how far you are from your own average cost — then gives you a clear verdict: Strong Entry, FOMO Risk, Great Exit, or Wait for Recovery."
          />
          <FeatureCard delay={100} accent="34,197,94"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>}
            title="🎯 Goal-Based Portfolio Tracker"
            desc="Set a target — e.g. '$50K by Dec 2026' — and track your progress with a live SVG ring, monthly DCA calculator, days remaining, and a probability badge (Likely / Possible / Stretch). Multiple goals supported."
          />
          <FeatureCard delay={110} accent="251,146,60"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>}
            title="📊 Sector Rotation Heatmap"
            desc="See which crypto sectors are hot or cold this week. Layer 1, Layer 2, DeFi, AI/Data, Gaming, Meme, and Exchange — each tile colour-coded by 7-day performance so you know where the money is flowing."
          />
          <FeatureCard delay={130} accent="139,92,246"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>}
            title="📡 On-Chain Wallet Import"
            desc="Paste any Ethereum, Bitcoin, or Solana wallet address and WalletLens auto-detects the chain, fetches your live token balances, and imports them as holdings — no exchange API key, no account needed."
          />
          <FeatureCard delay={140} accent="244,114,182"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>}
            title="🎙️ Voice Trade Import"
            desc="Just say it — “I bought 0.5 BTC at 60K” or “I added 20 Apple shares and 10g of gold” — and WalletLens logs the trade. Handles multiple trades in one sentence, gram→oz for gold, and lets you review every field before saving."
          />
          <FeatureCard delay={0} accent="167,139,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>}
            title="🕊️ Portfolio Guardian"
            desc="Crypto's hardest problem isn't volatility. It's that holdings die with the holder, and nobody else knows what existed. Pick an interval and your people. Opening the app resets the clock. Miss it and they receive your message and a scannable snapshot of what you held. Your keys never travel. Only the record that any of it was ever there."
          />
          <FeatureCard delay={80} accent="52,211,153"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>}
            title="⚡ Live, Not Last Refresh"
            desc="Most portfolio apps show you a number from whenever you last opened them. Every holding, every category total and your whole net worth reprice themselves while the tab sits open, with a ticker running across the header so the market reaches you before you go looking for it."
          />
          <FeatureCard delay={160} accent="244,114,182"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>}
            title="📸 No API Key? Take a Photo"
            desc="Exchanges guard their API keys and half of them never give you one. So point your camera at the balances screen instead. Your phone reads the rows out of the image, symbol, amount and cost, without uploading it, and hands them to you to check before anything is saved. Works the same on a broker statement or a wallet app."
          />
          <FeatureCard delay={0} accent="96,165,250"
            icon={<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>}
            title="🐋 Watch Where The Size Goes"
            desc="A live strip of what the largest wallets are actually buying and dumping, in dollars, updated through the day. No newsletter, no call, no opinion. Just the direction real money moved while you were asleep."
          />
        </div>
      </section>

      {/* ══ AI SHOWCASE ═════════════════════════════════════════════════ */}
      <section className="lp-section lp-ai-showcase">
        <div className="lp-section-label">{t('aiLabel')}</div>
        <h2 className="lp-section-h2">{t('aiH2')}</h2>
        <p className="lp-section-sub">{t('aiSub')}</p>
        <div className="lp-ai-grid">
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="1">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat1Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat1Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="2">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4l3 3"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat2Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat2Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="3">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat3Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat3Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="4">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat4Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat4Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="5">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="12" width="4" height="9"/><rect x="10" y="7" width="4" height="14"/><rect x="17" y="3" width="4" height="18"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat5Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat5Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="6">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 1 0 0 7h5a3.5 3.5 0 1 1 0 7H6"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat6Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat6Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="7">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat7Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat7Desc')}</div>
            </div>
          </div>
          <div className="lp-ai-feat">
            <div className="lp-ai-feat-icon" data-i="8">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            </div>
            <div>
              <div className="lp-ai-feat-title">{t('aiFeat8Title')}</div>
              <div className="lp-ai-feat-desc">{t('aiFeat8Desc')}</div>
            </div>
          </div>
        </div>
      </section>

      {/* ══ HOW IT WORKS ════════════════════════════════════════════════ */}
      <section className="lp-section lp-section-alt">
        <div className="lp-section-label">{t('howLabel')}</div>
        <h2 className="lp-section-h2">{t('howH2')}</h2>
        <div className="lp-steps">
          <StepCard n="01" delay={0}   title={t('step1Title')} desc={t('step1Desc')} />
          <StepCard n="02" delay={100} title={t('step2Title')} desc={t('step2Desc')} />
          <StepCard n="03" delay={200} title={t('step3Title')} desc={t('step3Desc')} />
          <StepCard n="04" delay={300} title={t('step4Title')} desc={t('step4Desc')} />
          <StepCard n="05" delay={400} title={t('step5Title')} desc={t('step5Desc')} />
        </div>
      </section>

      {/* ══ IMPORT & EXPORT ═════════════════════════════════════════════ */}
      <section className="lp-section">
        <div className="lp-section-label">Import &amp; Export</div>
        <h2 className="lp-section-h2">Add holdings your way.<br /><span style={{ color: 'var(--g-ink)', fontWeight: 700 }}>Your data, your format.</span></h2>
        <p className="lp-section-sub" style={{ maxWidth: 600, margin: '0 auto 2rem' }}>
          No other free investment app gives you this many ways to get data in — and out. Pick whatever fits your workflow.
        </p>
        <div className="lp-feat-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.2rem' }}>
          <div className="lp-feat-card lp-feat-vis" style={{ border: '1px solid rgba(52,211,153,0.18)' }}>
            <div className="lp-feat-icon" style={{ background: 'rgba(52,211,153,0.12)', color: 'rgb(52,211,153)' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
            </div>
            <h3 className="lp-feat-title">Voice Import</h3>
            <p className="lp-feat-desc">Say "I bought 0.5 BTC at 65K" and the trade is logged. Works in English and Arabic. Free, like everything else here.</p>
            <Link to="/add-holdings-by-voice" style={{ fontSize: '0.82rem', color: 'var(--g-ink)', marginTop: '0.5rem', display: 'inline-block' }}>Learn more →</Link>
          </div>
          <div className="lp-feat-card lp-feat-vis" style={{ border: '1px solid rgba(96,165,250,0.18)' }}>
            <div className="lp-feat-icon" style={{ background: 'rgba(96,165,250,0.12)', color: 'rgb(96,165,250)' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
            </div>
            <h3 className="lp-feat-title">Screenshot Import</h3>
            <p className="lp-feat-desc">Screenshot any exchange, broker, or wallet. Instantly reads the image and extracts every holding. Works with Binance, Coinbase, Robinhood, and more.</p>
            <Link to="/import-portfolio-from-screenshot" style={{ fontSize: '0.82rem', color: 'var(--g-ink)', marginTop: '0.5rem', display: 'inline-block' }}>Learn more →</Link>
          </div>
          <div className="lp-feat-card lp-feat-vis" style={{ border: '1px solid rgba(251,146,60,0.18)' }}>
            <div className="lp-feat-icon" style={{ background: 'rgba(251,146,60,0.12)', color: 'rgb(251,146,60)' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
            </div>
            <h3 className="lp-feat-title">Excel / CSV Import</h3>
            <p className="lp-feat-desc">Already tracking in a spreadsheet? Upload your CSV and WalletLens imports all your holdings and historical cost basis in seconds.</p>
            <Link to="/export-portfolio-to-excel" style={{ fontSize: '0.82rem', color: 'var(--g-ink)', marginTop: '0.5rem', display: 'inline-block' }}>Learn more →</Link>
          </div>
          <div className="lp-feat-card lp-feat-vis" style={{ border: '1px solid rgba(167,139,250,0.18)' }}>
            <div className="lp-feat-icon" style={{ background: 'rgba(167,139,250,0.12)', color: 'rgb(167,139,250)' }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            </div>
            <h3 className="lp-feat-title">Export to Excel / Tax CSV</h3>
            <p className="lp-feat-desc">Download your portfolio or full transaction history as a CSV. Share with your accountant, import into Koinly, or open in Excel. Free, instant, no server.</p>
            <Link to="/crypto-portfolio-tax-report" style={{ fontSize: '0.82rem', color: 'var(--g-ink)', marginTop: '0.5rem', display: 'inline-block' }}>Tax export →</Link>
          </div>
        </div>
      </section>

      {/* ══ ASSET CLASSES ═══════════════════════════════════════════════ */}
      <section className="lp-section">
        <div className="lp-section-label">{t('assetLabel')}</div>
        <h2 className="lp-section-h2">{t('assetTitle')}</h2>
        <div className="lp-asset-grid">
          <div className="lp-asset-card">
            <div className="lp-asset-icon" data-asset="btc">₿</div>
            <div className="lp-asset-name">{t('assetCrypto')}</div>
            <div className="lp-asset-desc">{t('assetCryptoDesc')}</div>
          </div>
          {/* Gold and silver show the same ingot the trade sheet uses for the
              Gold / Silver categories, so the landing matches what you see
              when you actually add them. */}
          <div className="lp-asset-card">
            <div className="lp-asset-icon" data-asset="gold"><MetalBar metal="gold" width={30} /></div>
            <div className="lp-asset-name">{t('assetGold')}</div>
            <div className="lp-asset-desc">{t('assetGoldDesc')}</div>
          </div>
          <div className="lp-asset-card">
            <div className="lp-asset-icon" data-asset="silver"><MetalBar metal="silver" width={30} /></div>
            <div className="lp-asset-name">{t('assetSilver')}</div>
            <div className="lp-asset-desc">{t('assetSilverDesc')}</div>
          </div>
          <div className="lp-asset-card">
            <div className="lp-asset-icon" data-asset="stocks">$</div>
            <div className="lp-asset-name">{t('assetStocks')}</div>
            <div className="lp-asset-desc">{t('assetStocksDesc')}</div>
          </div>
        </div>
      </section>

      {/* ══ PLATFORMS ══════════════════════════════════════════════════ */}
      {/* Keeps the #browser-extension anchor — older links and blog posts
          point at it — while widening the section to all three platforms. */}
      <section className="lp-section lp-section-alt" id="platforms">
        <span id="browser-extension" className="lp-anchor" aria-hidden="true" />
        <div className="lp-section-label">One WalletLens, three ways to use it</div>
        <h2 className="lp-section-h2">
          On your phone, in your browser,<br />
          <span style={{ color: 'var(--g-ink)', fontWeight: 700 }}>or straight from the web</span>
        </h2>
        <p className="lp-section-sub" style={{ maxWidth: 620, margin: '0 auto 2.5rem' }}>
          One portfolio across all three, pick whichever fits the moment. Add a trade by
          voice on your phone, check the total from your toolbar, run the numbers on a
          full screen.
        </p>

        <div className="lp-plat-grid">
          {/* ── Android app ───────────────────────────────────────────── */}
          <div className="lp-plat-card">
            <div className="lp-plat-head">
              <div className="lp-plat-mark"><PlayMark size={26} /></div>
              <div>
                <h3 className="lp-plat-name">Android app</h3>
                <div className="lp-plat-tag">On Google Play</div>
              </div>
            </div>
            <p className="lp-plat-desc">
              The full investment app on your home screen — no browser tab, no address bar.
            </p>
            <ul className="lp-plat-list">
              <li>Opens fullscreen like any native app</li>
              <li>Fingerprint &amp; face unlock with App Lock</li>
              <li>Price alerts as phone notifications</li>
              <li>Works offline — your data is stored locally</li>
            </ul>
            <a
              className="lp-plat-cta"
              href={playLink('landing_platforms')}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track('platform_cta_click', { platform: 'android' })}
            >
              Get it on Google Play
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
            </a>
          </div>

          {/* ── Chrome extension ─────────────────────────────────────── */}
          <div className="lp-plat-card">
            <div className="lp-plat-head">
              <div className="lp-plat-mark"><ChromeIcon size={26} /></div>
              <div>
                <h3 className="lp-plat-name">Browser extension</h3>
                <div className="lp-plat-tag">Chrome · Edge · Brave · Opera</div>
              </div>
            </div>
            <p className="lp-plat-desc">
              Your total value and 24h change one click from the toolbar, without opening the site.
            </p>
            <ul className="lp-plat-list">
              <li>Instant glance — no page load</li>
              <li>Auto-syncs after you open WalletLens once</li>
              <li>Per-coin holdings, movers and buy/sell signals</li>
              <li>No wallet connection, no account</li>
            </ul>
            <a
              className="lp-plat-cta"
              href={EXTENSION_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track('platform_cta_click', { platform: 'extension' })}
            >
              Add to your browser
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
            </a>
          </div>

          {/* ── Web app ──────────────────────────────────────────────── */}
          <div className="lp-plat-card">
            <div className="lp-plat-head">
              <div className="lp-plat-mark lp-plat-mark-web">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9.5" /><path d="M2.5 12h19M12 2.5c2.6 2.6 2.6 16.4 0 19M12 2.5c-2.6 2.6-2.6 16.4 0 19" /></svg>
              </div>
              <div>
                <h3 className="lp-plat-name">Web app</h3>
                <div className="lp-plat-tag">walletlens.live</div>
              </div>
            </div>
            <p className="lp-plat-desc">
              Nothing to install. Open it on any device and start tracking in seconds.
            </p>
            <ul className="lp-plat-list">
              <li>Every feature, no download needed</li>
              <li>Installs to the home screen on iPhone &amp; desktop</li>
              <li>Import by voice, screenshot or CSV</li>
              <li>Works the same on phone, tablet and laptop</li>
            </ul>
            <button
              className="lp-plat-cta"
              onMouseEnter={prefetchDashboard}
              onClick={() => { track('platform_cta_click', { platform: 'web' }); navigate('/dashboard') }}
            >
              Open the web app
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
            </button>
          </div>
        </div>

        <div className="lp-plat-foot">
          Free on all three · Your holdings never leave the device you entered them on
        </div>
      </section>

      {/* ══ COMPARISON ═════════════════════════════════════════════════ */}
      <section className="lp-section" id="free-net-worth-tracker">
        <div className="lp-section-label">Free net worth tracker</div>
        <h2 className="lp-section-h2">WalletLens vs the popular trackers</h2>
        <p className="lp-section-sub" style={{ maxWidth: 600, margin: '0 auto 2rem' }}>
          How a free, local-first net worth tracker compares to the well-known paid and account-based options.
        </p>
        <div className="lp-compare-card">
          <div className="lp-compare-scroll">
            <table className="lp-compare-table">
              <thead>
                <tr>
                  <th></th>
                  <th className="lp-compare-us">WalletLens</th>
                  <th>Empower</th>
                  <th>Kubera</th>
                  <th>CoinStats</th>
                  <th>Spreadsheet</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Price', ['free', 'Free forever'], ['muted', 'Free*'], ['muted', '$199/yr'], ['muted', 'Freemium'], ['free', 'Free']],
                  ['No account required', ['yes'], ['no'], ['no'], ['no'], ['yes']],
                  ['Crypto + stocks + metals + cash', ['yes'], ['yes'], ['yes'], ['part', 'Crypto-led'], ['part', 'Manual']],
                  ['Voice & screenshot import', ['yes'], ['no'], ['no'], ['no'], ['no']],
                  ['No bank / exchange login', ['yes'], ['no'], ['part', 'Optional'], ['no'], ['yes']],
                  ['Built-in AI analysis', ['yes'], ['part', 'Limited'], ['no'], ['part', 'Limited'], ['no']],
                  ['Live prices & auto-update', ['yes'], ['yes'], ['yes'], ['yes'], ['no']],
                  ['Installable app (PWA)', ['yes'], ['yes'], ['part', 'Web'], ['yes'], ['no']],
                ].map((row, i) => (
                  <tr key={i}>
                    <td className="lp-compare-feat">{row[0]}</td>
                    {row.slice(1).map((cell, j) => {
                      const [kind, label] = cell
                      const mark = kind === 'yes' ? '✓' : kind === 'no' ? '✕' : label
                      return (
                        <td key={j} className={`lp-compare-cell${j === 0 ? ' lp-compare-uscell' : ''} lp-c-${kind}`}>
                          {kind === 'free' || kind === 'muted' || kind === 'part' ? label : mark}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="lp-compare-note">
          *Empower (formerly Personal Capital) is free to use but markets paid wealth-management services. Comparison reflects publicly documented features and is for general guidance, not endorsement.
        </p>
        <div className="lp-cta-center" style={{ marginTop: '1.6rem' }}>
          <button className="lp-cta-primary" onMouseEnter={prefetchDashboard} onClick={() => { track('landing_cta_compare'); navigate('/dashboard') }}>
            Track your net worth free
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </button>
        </div>
      </section>

      {/* ══ FINAL CTA ══════════════════════════════════════════════════ */}
      <section className="lp-final">
        <div className="lp-final-glow" />
        <div className="lp-final-brand-lockup">
          <Logo size={64} animated className="lp-brand-logo" />
          <div className="lp-final-brand-text">
            <div className="lp-final-brand-name">WalletLens</div>
            <div className="lp-final-brand-tag">{t('brandTag')}</div>
            <div className="lp-brand-actions" style={{ marginTop:'0.4rem' }}>
              <span className={`lp-brand-action${actionIdx === 0 ? ' lp-brand-action-active' : ''}`}>
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.5"/></svg>
                {lang === 'ar' ? 'تتبع' : 'TRACK'}
              </span>
              <span className="lp-brand-sep">|</span>
              <span className={`lp-brand-action${actionIdx === 1 ? ' lp-brand-action-active' : ''}`}>
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none"><path d="M7 7V2a5 5 0 0 1 5 5H7z" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.25"/><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.4"/></svg>
                {lang === 'ar' ? 'تحليل' : 'ANALYZE'}
              </span>
              <span className="lp-brand-sep">|</span>
              <span className={`lp-brand-action${actionIdx === 2 ? ' lp-brand-action-active' : ''}`}>
                <svg width="12" height="12" viewBox="0 0 14 14" fill="none"><path d="M2 10l3.5-4 2.5 2.5L11 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 4h2v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                {lang === 'ar' ? 'نمو' : 'GROW'}
              </span>
            </div>
          </div>
        </div>
        <h2 className="lp-final-h2">
          {t('finalH2a')}<br />{t('finalH2b')}
        </h2>
        <p className="lp-final-sub">{t('finalSub')}</p>
        <button className="lp-cta-primary lp-final-btn" onMouseEnter={prefetchDashboard} onClick={() => { track('landing_cta_launch'); navigate('/dashboard') }}>
          {t('finalBtn')}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
        </button>
        <div className="lp-final-links">
          <button className="lp-link" onClick={() => navigate('/alpha')}>Alpha</button>
          <span>·</span>
          <button className="lp-link" onClick={() => navigate('/academy')}>Academy</button>
          <span>·</span>
          <button className="lp-link" onClick={() => navigate('/youtube')}>YouTube</button>
          <span>·</span>
          <button className="lp-link" onClick={() => navigate('/dashboard', { state: { tab: 'ai' } })}>Advisor</button>
        </div>
      </section>

      <section className="lp-section" style={{ textAlign:'center', paddingTop:'2.5rem', paddingBottom:'2.5rem' }}>
        <div className="lp-section-label">Newsletter</div>
        <h2 className="lp-section-h2" style={{ marginBottom:'0.75rem' }}>
          Market insights,<br /><span style={{ color: 'var(--g-ink)', fontWeight: 700 }}>straight to your inbox</span>
        </h2>
        <p className="lp-section-sub" style={{ maxWidth:480, margin:'0 auto 1.5rem' }}>
          Market sentiment, portfolio tips and new WalletLens features — free, no spam,
          unsubscribe anytime. You'll get a welcome email the moment you subscribe.
        </p>
        <EmailOptIn source="landing_newsletter" />
      </section>

      <section style={{ display:'flex', justifyContent:'center', padding:'1.5rem 1rem 0' }}>
        <InstallExtension variant="badge" source="landing_footer" />
      </section>

      {/* Directory badge, as TakeAI issues it; their verifier looks for it here. */}
      <section style={{ display:'flex', justifyContent:'center', padding:'1.25rem 1rem 0' }}>
        <a href="https://www.takeai.org" target="_blank" rel="noopener" title="Featured on TakeAI" aria-label="Featured on TakeAI"
          style={{ display:'inline-flex', alignItems:'center', gap:10, padding:'10px 14px', border:'1px solid rgba(17,24,39,.14)', borderRadius:999, color:'#111827', textDecoration:'none', font:"700 14px system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif", background:'linear-gradient(180deg,#ffffff 0%,#f8fafc 100%)', boxShadow:'0 8px 24px rgba(15,23,42,.10)' }}>
          <span style={{ display:'inline-flex', alignItems:'center', justifyContent:'center', width:24, height:24, borderRadius:999, background:'#111827', color:'#fff', fontSize:13, lineHeight:1 }}>T</span>
          <span style={{ display:'inline-flex', flexDirection:'column', gap:1 }}>
            <span style={{ fontSize:12, lineHeight:1, color:'#6b7280', fontWeight:600 }}>Featured on</span>
            <span style={{ fontSize:15, lineHeight:1.15, color:'#111827', fontWeight:800 }}>TakeAI</span>
          </span>
        </a>
      </section>

      <footer className="lp-footer">
        <div className="lp-footer-products">
          <span className="lp-footer-products-label">Get WalletLens</span>
          <a
            href={playLink('landing_footer')}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('landing_footer_nav', { to: 'google_play' })}
          >
            <PlayMark size={14} /> Android app
          </a>
          <a
            href={EXTENSION_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('landing_footer_nav', { to: 'chrome_web_store' })}
          >
            <ChromeIcon size={14} /> Chrome extension
          </a>
          <Link to="/dashboard" onClick={() => track('landing_footer_nav', { to: 'web_app' })}>
            Web app
          </Link>
        </div>
        <div className="lp-footer-brand">
          <Logo size={24} />
          <span>WalletLens © {new Date().getFullYear()}</span>
        </div>
        <nav className="lp-footer-links">
          <Link to="/free-net-worth-tracker/" onClick={() => track('landing_footer_nav', { to: 'free-net-worth-tracker' })}>Free Net Worth Tracker</Link>
          <Link to="/fear-and-greed-index/" onClick={() => track('landing_footer_nav', { to: 'fear-and-greed-index' })}>Fear &amp; Greed Index</Link>
          <Link to="/about/" onClick={() => track('landing_footer_nav', { to: 'about' })}>{t('about')}</Link>
          <Link to="/faq/" onClick={() => track('landing_footer_nav', { to: 'faq' })}>FAQ</Link>
          {/* $LENZ link hidden until Google Play approval. Restore once approved. */}
          <Link to="/blog/" onClick={() => track('landing_footer_nav', { to: 'blog' })}>{t('blog')}</Link>
          <Link to="/privacy/" onClick={() => track('landing_footer_nav', { to: 'privacy' })}>{t('privacy')}</Link>
          <Link to="/terms/" onClick={() => track('landing_footer_nav', { to: 'terms' })}>{t('terms')}</Link>
          <a href="mailto:contact@walletlens.live" onClick={() => track('landing_footer_nav', { to: 'contact' })}>Contact</a>
        </nav>
      </footer>
    </div>
  )
}
