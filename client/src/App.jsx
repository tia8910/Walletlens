import { lazy, Suspense, memo, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react'
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import useScrollTop from './useScrollTop'
const Landing       = lazy(() => import('./pages/Landing'))
const FeedbackSheet = lazy(() => import('./components/FeedbackSheet'))
const TrackCoin     = lazy(() => import('./pages/TrackCoin'))
const Calculator    = lazy(() => import('./pages/Calculator'))
const Learn         = lazy(() => import('./pages/Learn'))
const Compare       = lazy(() => import('./pages/Compare'))
const PricePage     = lazy(() => import('./pages/PricePage'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
// Lazy: PriceTicker statically imports api.js (which pulls in technicals.js and
// data/assets.js), and it's only ever rendered on non-landing routes. A static
// import here would force those chunks into the shared App.jsx graph, making
// the landing page and every SEO content page (blog, about, FAQ, ...) load
// price/technicals code they never use.
const PriceTicker = lazy(() => import('./components/PriceTicker'))
const SmartMoneyTicker = lazy(() => import('./components/SmartMoneyTicker'))
import ErrorBoundary from './components/ErrorBoundary'
import Logo from './components/Logo'
import Icon from './components/Icon'
import BottomNav from './components/BottomNav'
import { V2_PATH, isV2Active, isV2Path, homePath, useV2Class } from './v2Preview'
import PullToRefresh from './components/PullToRefresh'
// Non-critical shell components — lazy-loaded after the app shell renders
const QuickStatsPopup = lazy(() => import('./components/QuickStatsPopup'))
const AssistantChat = lazy(() => import('./components/AssistantChat'))
const AlertEngine = lazy(() => import('./components/AlertEngine'))
const AlarmOverlay = lazy(() => import('./components/AlarmOverlay'))
const NotificationPrimer = lazy(() => import('./components/NotificationPrimer'))
const WelcomeModal = lazy(() => import('./components/WelcomeModal'))
const NativeOnboarding = lazy(() => import('./components/NativeOnboarding'))
const HelpGuide = lazy(() => import('./components/HelpGuide'))
const AddAssetTour = lazy(() => import('./components/AddAssetTour'))
import { useLanguage } from './LanguageContext'
import CoffeeButton, { SUPPORT_URL } from './components/CoffeeButton'
import { useTheme, THEMES } from './ThemeContext'
import { track } from './analytics'
import { useBiometricLock, BiometricLockScreen } from './components/BiometricLock'
import { setAppInteractive, startReviewScheduler, featureVisitEnded, noteMoment } from './reviewPrompt'
import { isInstalledApp, isAndroidApp } from './nativeBridge'
import { useCanInstall, promptInstall } from './pwaInstall'
import { applySettings } from './settingsUtils'
import { initMood } from './moodEngine'
import { pendingVaultPayload, consumeVaultPayload } from './nativeVault'
import { inAppShell, seedFromVault } from './nativeShell'
import { useZakatOn } from './zakatSwitch'
import { useNewLook, useNewLookClass, applyLookParam } from './newLook'
import { isMsStore, msStoreSkips } from './msStore'
import ExtensionToolbar from './components/ExtensionToolbar'
import OfflineNotice from './components/OfflineNotice'
import NotificationBell from './components/NotificationBell'
import './v3.css'

const CURRENT_YEAR = new Date().getFullYear()

// Module-level Set for O(1) path lookup (vs O(n) array .includes() per render).
const LANDING_PATH_SET = new Set([
  '/', '/tour', '/free-net-worth-tracker', '/crypto-and-stock-portfolio-tracker',
  '/portfolio-tracker-no-account', '/investment-management-app', '/import-portfolio-from-screenshot',
  '/add-holdings-by-voice', '/blog', '/about', '/market-index',
  '/fear-and-greed-index', '/rebalancing-calculator', '/faq', '/privacy',
  '/zakat-calculator', '/ecosystem', '/youtube',
])
const LANDING_PREFIXES = [
  '/blog/', '/track/', '/calculator/', '/learn/', '/vs/', '/price/', '/ar/', '/admin/',
]

// Module-level cycling state shared between App topbar and Drawer.
// A single setInterval drives both so we avoid two redundant timers.
let _cycleListeners = []
let _cycleIdx = 0
let _cycleTimer = null
function _startCycle() {
  if (_cycleTimer !== null) return
  _cycleTimer = setInterval(() => {
    _cycleIdx = (_cycleIdx + 1) % 3
    _cycleListeners.forEach(fn => fn(_cycleIdx))
  }, 1800)
}
function _stopCycle() {
  clearInterval(_cycleTimer)
  _cycleTimer = null
}
function useCycleIdx() {
  const [idx, setIdx] = useState(_cycleIdx)
  useEffect(() => {
    _cycleListeners.push(setIdx)
    _startCycle()
    return () => {
      _cycleListeners = _cycleListeners.filter(fn => fn !== setIdx)
      if (_cycleListeners.length === 0) _stopCycle()
    }
  }, [])
  return idx
}

const Transactions = lazy(() => import('./pages/Transactions'))
const Alpha        = lazy(() => import('./pages/Alpha'))
const EconomicCalendar = lazy(() => import('./pages/EconomicCalendar'))
const Academy      = lazy(() => import('./pages/Academy'))
const Coach        = lazy(() => import('./pages/Coach'))
const Technicals   = lazy(() => import('./pages/Technicals'))
const AssetDetail  = lazy(() => import('./pages/AssetDetail'))
const RealAssetAdd = lazy(() => import('./pages/RealAssetAdd'))
const Blog             = lazy(() => import('./pages/Blog'))
const About            = lazy(() => import('./pages/About'))
const YouTube          = lazy(() => import('./pages/YouTube'))
const MarketIndex      = lazy(() => import('./pages/MarketIndex'))
const FearAndGreedIndex = lazy(() => import('./pages/FearAndGreedIndex'))
const Rebalancing      = lazy(() => import('./pages/Rebalancing'))
const ZakatLanding     = lazy(() => import('./pages/ZakatCalculatorPage'))
const EcosystemLanding = lazy(() => import('./pages/EcosystemPage'))

// "/" is the animated tour, a static page the Pages worker serves (see
// scripts/pages-worker-entry.js). A link inside the app to "/" would render
// the React landing instead, so load the real page once. The flag, cleared by
// the tour itself, stops a loop when "/" comes back as the app shell: the dev
// server, or a service-worker cache from before the switch.
const HOME_HOP = 'wl_home_hop'
function StaticHome() {
  const [fallback] = useState(() => {
    if (import.meta.env.DEV) return true
    try {
      if (sessionStorage.getItem(HOME_HOP)) { sessionStorage.removeItem(HOME_HOP); return true }
      sessionStorage.setItem(HOME_HOP, '1')
    } catch { return true }
    return false
  })
  useEffect(() => { if (!fallback) window.location.replace('/') }, [fallback])
  return fallback ? <EcosystemLanding /> : null
}
const FAQ              = lazy(() => import('./pages/FAQ'))
const Privacy      = lazy(() => import('./pages/Privacy'))
const Terms        = lazy(() => import('./pages/Terms'))
const Settings     = lazy(() => import('./pages/Settings'))
const Guardian     = lazy(() => import('./pages/Guardian'))
// OAuth return leg for Google Drive backup. Must exist as a route because
// Google navigates here from outside the app.
const DriveCallback = lazy(() => import('./pages/DriveCallback'))
const AdminMail    = lazy(() => import('./pages/AdminMail'))
const AdminReports = lazy(() => import('./pages/AdminReports'))
const More         = lazy(() => import('./pages/More'))
const Vision       = lazy(() => import('./pages/Vision'))
const Diagnostics  = lazy(() => import('./pages/Diagnostics'))
const GrowNetWorth = lazy(() => import('./pages/GrowNetWorth'))

function PageFallback() {
  const { t } = useLanguage()
  return (
    <div className="wl-page-fallback" role="status" aria-label={t('atLoading')}>
      <div className="wl-page-fallback-spinner" aria-hidden="true" />
    </div>
  )
}

function IconHome()   { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5l9-7 9 7V20a2 2 0 0 1-2 2h-4v-7h-6v7H5a2 2 0 0 1-2-2z"/></svg> }
function IconTrades() { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17L17 7"/><path d="M9 7h8v8"/><circle cx="7" cy="17" r="1.2" fill="currentColor" stroke="none"/></svg> }
function IconAlpha()   { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 20L12 4l6 16"/><path d="M8.5 14h7"/><circle cx="12" cy="4" r="1" fill="currentColor" stroke="none"/></svg> }
function IconAcademy() { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg> }
function IconCoach()   { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a7 7 0 0 1 7 7c0 2.38-1.19 4.47-3 5.74V17a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-2.26C6.19 13.47 5 11.38 5 9a7 7 0 0 1 7-7z"/><line x1="9" y1="21" x2="15" y2="21"/><line x1="10" y1="17" x2="10" y2="21"/><line x1="14" y1="17" x2="14" y2="21"/></svg> }
function IconTechnicals() { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg> }
function IconBuy()    { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg> }
function IconSell()   { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg> }
function IconWallet() { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 3H8L2 7h20z"/><circle cx="17" cy="14" r="1.5" fill="currentColor" stroke="none"/></svg> }
function IconData()   { return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v6c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 11v6c0 1.66 4.03 3 9 3s9-1.34 9-3v-6"/></svg> }
function IconMenu()   { return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg> }
function IconClose()  { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg> }

// ── PWA install button in topbar ─────────────────────────────────────
// Only shown on Chrome/Edge where beforeinstallprompt fires — no-op on Firefox/iOS
function PWATopbarButton() {
  const { t } = useLanguage()
  const available = useCanInstall()
  if (!available) return null

  function handleClick() {
    track('pwa_topbar_install_click')
    promptInstall('topbar')
  }

  return (
    <button
      className="wl-topbar-install"
      onClick={handleClick}
      title={t('installApp')}
      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'var(--accent)', display: 'flex', alignItems: 'center' }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="17" height="17">
        <rect x="5" y="2" width="14" height="20" rx="2"/>
        <line x1="12" y1="6" x2="12" y2="12"/>
        <line x1="9" y1="9" x2="12" y2="6"/>
        <line x1="15" y1="9" x2="12" y2="6"/>
        <line x1="9" y1="16" x2="15" y2="16"/>
      </svg>
    </button>
  )
}

// ── Cycling brand action labels ───────────────────────────────────────
// Isolated into memo components so only these tiny nodes re-render on each
// 1.8 s cycle tick — not the full App shell or Drawer tree.
const TopbarCyclingActions = memo(function TopbarCyclingActions() {
  const { lang } = useLanguage()
  const idx = useCycleIdx()
  return (
    <div className="wl-topbar-brand-actions">
      <span className={`wl-topbar-brand-action${idx === 0 ? ' active' : ''}`}>
        {lang === 'ar' ? 'تتبع' : 'TRACK'}
      </span>
      <span className="wl-topbar-brand-sep">|</span>
      <span className={`wl-topbar-brand-action${idx === 1 ? ' active' : ''}`}>
        {lang === 'ar' ? 'تحليل' : 'ANALYZE'}
      </span>
      <span className="wl-topbar-brand-sep">|</span>
      <span className={`wl-topbar-brand-action${idx === 2 ? ' active' : ''}`}>
        {lang === 'ar' ? 'نمو' : 'GROW'}
      </span>
    </div>
  )
})

const DrawerCyclingActions = memo(function DrawerCyclingActions() {
  const { lang } = useLanguage()
  const idx = useCycleIdx()
  return (
    <div className="wl-drawer-brand-actions">
      <span className={`wl-drawer-brand-action${idx === 0 ? ' active' : ''}`}>
        <svg width="11" height="11" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.5"/></svg>
        {lang === 'ar' ? 'تتبع' : 'TRACK'}
      </span>
      <span className="wl-drawer-brand-sep">|</span>
      <span className={`wl-drawer-brand-action${idx === 1 ? ' active' : ''}`}>
        <svg width="11" height="11" viewBox="0 0 14 14" fill="none"><path d="M7 7V2a5 5 0 0 1 5 5H7z" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.25"/><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.4"/></svg>
        {lang === 'ar' ? 'تحليل' : 'ANALYZE'}
      </span>
      <span className="wl-drawer-brand-sep">|</span>
      <span className={`wl-drawer-brand-action${idx === 2 ? ' active' : ''}`}>
        <svg width="11" height="11" viewBox="0 0 14 14" fill="none"><path d="M2 10l3.5-4 2.5 2.5L11 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 4h2v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        {lang === 'ar' ? 'نمو' : 'GROW'}
      </span>
    </div>
  )
})

// ── Slide-out drawer ──────────────────────────────────────────────────
// Wrapped in memo so the drawer subtree doesn't re-render when unrelated App
// state changes (e.g., quickStatsOpen, themeMenuOpen, shellReady).
const Drawer = memo(function Drawer({ open, onClose, onHelp }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useLanguage()
  const zakatOn = useZakatOn()
  const { theme, mode, setTheme, setMode } = useTheme()
  const go = (path, state) => { track('drawer_nav', { to: path, tab: state?.tab }); navigate(path, state ? { state } : undefined); onClose() }
  const active = (p) => location.pathname === p ? 'wl-drawer-item wl-drawer-active' : 'wl-drawer-item'

  return (
    <>
      <div className={`wl-overlay ${open ? 'wl-overlay-open' : ''}`} onClick={onClose} />
      <aside className={`wl-drawer ${open ? 'wl-drawer-open' : ''}`}>
        <div className="wl-drawer-head">
          <div className="wl-drawer-brand">
            <Logo size={44} animated />
            <div className="wl-drawer-brand-text">
              <div className="wl-drawer-name">WalletLens</div>
              <div className="wl-drawer-tag">{t('brandTag')}</div>
              <DrawerCyclingActions />
            </div>
          </div>
        </div>

        <div className="wl-drawer-section">
          <div className="wl-drawer-label">{t('pages')}</div>
          <button className={active('/dashboard')} onClick={() => go('/dashboard', { tab: 'overview' })}><IconHome /><span>{t('dashboard')}</span></button>
          <button className={active('/coach')} onClick={() => go('/coach')}>
            <IconCoach /><span>{t('coach')}</span>
          </button>
          <button className={active('/academy')} onClick={() => go('/academy')}>
            <IconAcademy /><span>{t('academy')}</span>
          </button>
          <button className={active('/alpha')} onClick={() => go('/alpha')}>
            <IconAlpha /><span>{t('alpha')}</span>
          </button>
          <button className={active('/calendar')} onClick={() => go('/calendar')}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
            <span>{t('calendar')}</span>
          </button>
          <button className={active('/technicals')} onClick={() => go('/technicals')}>
            <IconTechnicals /><span>{t('analysis')}</span>
          </button>
          <button className={active('/vision')} onClick={() => { localStorage.setItem('wl_vision_visited', '1'); go('/vision') }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
            <span>{t('navGoals')}<span style={{ fontSize: '.7em', opacity: .55, fontWeight: 400, marginInlineStart: '.35em' }}>— {t('visionPlanner')}</span></span>
          </button>
          <button className={active('/transactions')} onClick={() => go('/transactions')}><IconTrades /><span>{t('trades')}</span></button>
        </div>

        <div className="wl-drawer-section">
          <div className="wl-drawer-label">{t('tools')}</div>
          <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'ai' })}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a4 4 0 0 1 4 4 4 4 0 0 1-4 4 4 4 0 0 1-4-4 4 4 0 0 1 4-4"/><path d="M12 10v4"/><path d="M8 18a4 4 0 0 1 8 0"/><path d="M3 7h2M19 7h2"/></svg>
            <span>{t('portfolioAnalysisNav')}</span>
          </button>
          <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'targets' })}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
            <span>{t('priceTargets')}</span>
          </button>
          <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'alerts' })}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            <span>{t('priceAlerts')}</span>
          </button>
          <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'risk' })}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <span>{t('riskScanner')}</span>
          </button>
          {zakatOn && (
            <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'zakat' })}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/><path d="M17 5l1 3M15.5 4.5v3M18.5 4.5v3"/></svg>
              <span>{t('zkTitle')}</span>
            </button>
          )}
        </div>

        <div className="wl-drawer-section">
          <div className="wl-drawer-label">{t('quickActions')}</div>
          <button className="wl-drawer-item wl-drawer-buy" onClick={() => go('/transactions', { openAdd: true, type: 'buy' })}><IconBuy /><span>{t('buy')}</span></button>
          <button className="wl-drawer-item wl-drawer-sell" onClick={() => go('/transactions', { openAdd: true, type: 'sell' })}><IconSell /><span>{t('sell')}</span></button>
          <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'wallets' })}><IconWallet /><span>{t('wallets')}</span></button>
          <button className="wl-drawer-item" onClick={() => go('/dashboard', { tab: 'data' })}><IconData /><span>{t('importExport')}</span></button>
        </div>

        <div className="wl-drawer-section">
          <div className="wl-drawer-label">{t('preferences')}</div>
          <div className="wl-drawer-theme-grid">
            {THEMES.map(th => (
              <button
                key={th.id}
                className={`wl-drawer-swatch-btn${theme === th.id ? ' wl-drawer-swatch-active' : ''}`}
                onClick={() => { setTheme(th.id); track('theme_changed', { theme: th.id }) }}
                title={th.name}
              >
                <span className="wl-drawer-swatch" style={{
                  background: `radial-gradient(circle at 35% 35%, ${th.light}, ${th.swatch})`,
                  boxShadow: theme === th.id ? `0 0 10px ${th.swatch}88` : 'none',
                }}>
                  {th.logo ? <img src={th.logo} alt={th.name} loading="lazy" decoding="async" style={{ width:'100%',height:'100%',objectFit:'cover',borderRadius:'50%' }} /> : <Icon name={th.icon} size={14} />}
                </span>
                <span className="wl-drawer-swatch-label">{th.name}</span>
              </button>
            ))}
          </div>
          <button
            className="wl-drawer-mode-toggle"
            onClick={() => { const next = mode === 'dark' ? 'light' : 'dark'; setMode(next); track('mode_changed', { mode: next }) }}
          >
            <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={16} />
            <span>{mode === 'dark' ? t('lightMode') : t('darkMode')}</span>
          </button>
        </div>

        <div className="wl-drawer-section">
          <div className="wl-drawer-label">{t('account')}</div>
          <button className={active('/settings')} onClick={() => go('/settings')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            <span>{t('settingsNav')}</span>
          </button>
          <button className="wl-drawer-item" onClick={() => { onHelp(); onClose() }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.1 9.2a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4"/><circle cx="12" cy="17.4" r="0.7" fill="currentColor" stroke="none"/></svg>
            <span>{t('howItWorks')}</span>
          </button>
          <button className="wl-drawer-item" onClick={() => go('/guardian')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            <span>{t('portfolioGuardian')}</span>
          </button>
        </div>

        <div className="wl-drawer-footer">
          <span className="wl-live-dot" /> {t('live')} · walletlens.live
        </div>
      </aside>
    </>
  )
})

// ── v2 menu (/v2test preview) ─────────────────────────────────────────
// Every destination the classic drawer has, plus Watchlist and Backup, which
// left the bottom bar in v2. Grouped by what the user is trying to do rather
// than by page-or-tab, with the four quick actions as tiles on top. The theme
// swatches are the classic ones, unchanged.
const V2_ICONS = {
  watch: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>,
  goals: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>,
  calendar: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>,
  brain: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a4 4 0 0 1 4 4 4 4 0 0 1-4 4 4 4 0 0 1-4-4 4 4 0 0 1 4-4"/><path d="M12 10v4"/><path d="M8 18a4 4 0 0 1 8 0"/><path d="M3 7h2M19 7h2"/></svg>,
  bell: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>,
  target: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>,
  risk: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>,
  shield: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>,
  zakat: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/><path d="M17 5l1 3M15.5 4.5v3M18.5 4.5v3"/></svg>,
  backup: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 16.6A5 5 0 0 0 18 7h-1.3A8 8 0 1 0 4 15.3"/><path d="M12 12v9M8.5 15.5L12 12l3.5 3.5"/></svg>,
  gear: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>,
  help: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.1 9.2a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4"/><circle cx="12" cy="17.4" r="0.7" fill="currentColor" stroke="none"/></svg>,
  install: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 6v6M9 9l3-3 3 3M9 16h6"/></svg>,
  coffee: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-5Z"/><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M7.5 3.5c-.7.9-.7 1.8 0 2.7.7.9.7 1.8 0 2.7"/><path d="M12.5 3.5c-.7.9-.7 1.8 0 2.7.7.9.7 1.8 0 2.7"/></svg>,
}

const DrawerV2 = memo(function DrawerV2({ open, onClose, onHelp }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useLanguage()
  const zakatOn = useZakatOn()
  const { theme, mode, setTheme, setMode } = useTheme()
  const home = homePath(true)
  const canInstallApp = useCanInstall()
  const go = (path, state) => { track('drawer_nav', { to: path, tab: state?.tab, v2: true }); navigate(path, state ? { state } : undefined); onClose() }
  const onPage = (p) => location.pathname === p
  // A menu row. `hue` tints its icon tile; a row for the page you are on is lit.
  const Row = ({ icon, hue, label, sub, onClick, current }) => (
    <button className={`wl-v2-row${current ? ' wl-v2-row-on' : ''}`} onClick={onClick}>
      <span className="wl-v2-row-ico" style={{ '--hue': hue }}>{icon}</span>
      <span className="wl-v2-row-text">{label}{sub && <small>{sub}</small>}</span>
      <span className="wl-v2-row-chev" aria-hidden="true">›</span>
    </button>
  )

  return (
    <>
      <div className={`wl-overlay ${open ? 'wl-overlay-open' : ''}`} onClick={onClose} />
      <aside className={`wl-drawer wl-drawer-v2 ${open ? 'wl-drawer-open' : ''}`}>
        <div className="wl-v2-head">
          <Logo size={42} animated />
          <div className="wl-v2-head-text">
            <div className="wl-drawer-name">WalletLens</div>
            <div className="wl-drawer-tag">{t('brandTag')}</div>
          </div>
          <button className="wl-v2-close" onClick={onClose} aria-label={t('close')}><IconClose /></button>
        </div>

        <div className="wl-v2-quick">
          <button className="wl-v2-tile wl-v2-tile-buy" onClick={() => go('/transactions', { openAdd: true, type: 'buy' })}><span><IconBuy /></span>{t('buy')}</button>
          <button className="wl-v2-tile wl-v2-tile-sell" onClick={() => go('/transactions', { openAdd: true, type: 'sell' })}><span><IconSell /></span>{t('sell')}</button>
          <button className="wl-v2-tile" style={{ '--hue': '#4f8cff' }} onClick={() => go(home, { tab: 'wallets' })}><span><IconWallet /></span>{t('wallets')}</button>
          <button className="wl-v2-tile" style={{ '--hue': '#9b7bff' }} onClick={() => go(home, { tab: 'data' })}><span><IconData /></span>{t('importExport')}</button>
        </div>

        <div className="wl-v2-label">{t('v2GroupPortfolio')}</div>
        <div className="wl-v2-group">
          <Row icon={<IconHome />} hue="var(--g)" label={t('dashboard')} current={onPage(home)} onClick={() => go(home, { tab: 'overview' })} />
          <Row icon={V2_ICONS.watch} hue="#4f8cff" label={t('watchlist')} onClick={() => go(home, { tab: 'watchlist' })} />
          <Row icon={<IconTrades />} hue="#22c7c7" label={t('trades')} current={onPage('/transactions')} onClick={() => go('/transactions')} />
          <Row icon={V2_ICONS.goals} hue="#9b7bff" label={t('navGoals')} sub={t('visionPlanner')} current={onPage('/vision')} onClick={() => { localStorage.setItem('wl_vision_visited', '1'); go('/vision') }} />
        </div>

        <div className="wl-v2-label">{t('v2GroupMarkets')}</div>
        <div className="wl-v2-group">
          <Row icon={<IconTechnicals />} hue="#4f8cff" label={t('analysis')} current={onPage('/technicals')} onClick={() => go('/technicals')} />
          <Row icon={<IconAlpha />} hue="#f5c542" label={t('alpha')} current={onPage('/alpha')} onClick={() => go('/alpha')} />
          <Row icon={V2_ICONS.calendar} hue="#ff9f43" label={t('calendar')} current={onPage('/calendar')} onClick={() => go('/calendar')} />
        </div>

        <div className="wl-v2-label">{t('v2GroupAi')}</div>
        <div className="wl-v2-group">
          <Row icon={<IconCoach />} hue="var(--g)" label={t('coach')} current={onPage('/coach')} onClick={() => go('/coach')} />
          <Row icon={V2_ICONS.brain} hue="#9b7bff" label={t('portfolioAnalysisNav')} onClick={() => go('/coach', { section: 'analysis', tool: 'ai' })} />
          <Row icon={<IconAcademy />} hue="#f5c542" label={t('academy')} current={onPage('/academy')} onClick={() => go('/academy')} />
        </div>

        <div className="wl-v2-label">{t('v2GroupProtection')}</div>
        <div className="wl-v2-group">
          <Row icon={V2_ICONS.bell} hue="#ff9f43" label={t('priceAlerts')} onClick={() => go(home, { tab: 'alerts' })} />
          <Row icon={V2_ICONS.target} hue="var(--g)" label={t('priceTargets')} onClick={() => go(home, { tab: 'targets' })} />
          <Row icon={V2_ICONS.risk} hue="#ff5c7a" label={t('riskScanner')} onClick={() => go('/coach', { section: 'analysis', tool: 'risk' })} />
          <Row icon={V2_ICONS.shield} hue="#4f8cff" label={t('portfolioGuardian')} current={onPage('/guardian')} onClick={() => go('/guardian')} />
          {zakatOn && <Row icon={V2_ICONS.zakat} hue="#22c7c7" label={t('zkTitle')} onClick={() => go(home, { tab: 'zakat' })} />}
        </div>

        <div className="wl-v2-label">{t('v2GroupData')}</div>
        <div className="wl-v2-group">
          <Row icon={V2_ICONS.backup} hue="var(--g)" label={t('backupRestore')} onClick={() => go(home, { tab: 'manage' })} />
        </div>

        <div className="wl-v2-label">{t('preferences')}</div>
        <div className="wl-v2-group wl-v2-prefs">
          <div className="wl-drawer-theme-grid">
            {THEMES.map(th => (
              <button
                key={th.id}
                className={`wl-drawer-swatch-btn${theme === th.id ? ' wl-drawer-swatch-active' : ''}`}
                onClick={() => { setTheme(th.id); track('theme_changed', { theme: th.id }) }}
                title={th.name}
              >
                <span className="wl-drawer-swatch" style={{
                  background: `radial-gradient(circle at 35% 35%, ${th.light}, ${th.swatch})`,
                  boxShadow: theme === th.id ? `0 0 10px ${th.swatch}88` : 'none',
                }}>
                  {th.logo ? <img src={th.logo} alt={th.name} loading="lazy" decoding="async" style={{ width:'100%',height:'100%',objectFit:'cover',borderRadius:'50%' }} /> : <Icon name={th.icon} size={14} />}
                </span>
                <span className="wl-drawer-swatch-label">{th.name}</span>
              </button>
            ))}
          </div>
          <div className="wl-v2-mode" role="group" aria-label={t('preferences')}>
            <button className={mode === 'dark' ? 'on' : ''} aria-pressed={mode === 'dark'} onClick={() => { setMode('dark'); track('mode_changed', { mode: 'dark' }) }}>
              <Icon name="moon" size={15} /><span>{t('darkMode')}</span>
            </button>
            <button className={mode === 'light' ? 'on' : ''} aria-pressed={mode === 'light'} onClick={() => { setMode('light'); track('mode_changed', { mode: 'light' }) }}>
              <Icon name="sun" size={15} /><span>{t('lightMode')}</span>
            </button>
          </div>
        </div>

        <div className="wl-v2-label">{t('account')}</div>
        <div className="wl-v2-group">
          <Row icon={V2_ICONS.gear} hue="#94a3b8" label={t('settingsNav')} current={onPage('/settings')} onClick={() => go('/settings')} />
          <Row icon={V2_ICONS.help} hue="#4f8cff" label={t('howItWorks')} onClick={() => { onHelp(); onClose() }} />
          {/* Install lives here on phones, where the top bar has no room for it. */}
          {canInstallApp && <Row icon={V2_ICONS.install} hue="#10b981" label={t('installApp')} onClick={() => { track('pwa_menu_install_click'); onClose(); promptInstall('menu') }} />}
          {/* The coffee link left the v2 top bar for the bell; it lives here. */}
          <a className="wl-v2-row" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer"
            onClick={() => { track('coffee_support_click', { source: 'menu' }); onClose() }}>
            <span className="wl-v2-row-ico" style={{ '--hue': '#f5c400' }}>{V2_ICONS.coffee}</span>
            <span className="wl-v2-row-text">{t('coffeeSupport')}</span>
            <span className="wl-v2-row-chev" aria-hidden="true">›</span>
          </a>
        </div>

        <div className="wl-drawer-footer">
          <span className="wl-live-dot" /> {t('live')} · walletlens.live
        </div>
      </aside>
    </>
  )
})

// ── Memoized app footer — re-renders only when language changes, not on every App state update ──
const AppFooter = memo(function AppFooter() {
  const navigate = useNavigate()
  const { t } = useLanguage()
  return (
    <footer className="wl-app-footer">
      <div className="wl-app-footer-brand">
        <Logo size={22} />
        <span>WalletLens © {CURRENT_YEAR}</span>
      </div>
      <nav className="wl-app-footer-links">
        <button onClick={() => navigate('/about')}>{t('about')}</button>
        <button onClick={() => navigate('/youtube')}>YouTube</button>
        <button onClick={() => navigate('/faq')}>{t('faq')}</button>
        <button onClick={() => navigate('/blog')}>{t('blog')}</button>
        <button onClick={() => navigate('/privacy')}>{t('privacy')}</button>
        <button onClick={() => navigate('/terms')}>{t('terms') || 'Terms'}</button>
      </nav>
    </footer>
  )
})

// ── App shell ─────────────────────────────────────────────────────────

// One line of bold text that shrinks to fit its box, down to 11px, instead
// of running under the buttons beside it. The header tagline needs it: the
// same three words are half again as long in French, German or Italian.
function FitLine({ className, children, min = 11 }) {
  // The words are separate spans, which the RTL safety net isolates, so the
  // line takes the page's direction explicitly or Arabic reads backwards.
  const { isRtl } = useLanguage()
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.fontSize = ''
    let size = parseFloat(getComputedStyle(el).fontSize) || 16
    for (let n = 0; n < 24 && el.scrollWidth > el.clientWidth && size > min; n++) {
      size -= 0.5
      el.style.fontSize = `${size}px`
    }
  })
  return <b ref={ref} className={className} dir={isRtl ? 'rtl' : 'ltr'} style={{ unicodeBidi: 'isolate' }}>{children}</b>
}

export default function App() {
  const location = useLocation()
  // Called here rather than mounted as a component, because App returns from
  // two different branches (the landing shell and the app shell) and a hook in
  // the body covers both with one line.
  useScrollTop()
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Only mount the Drawer DOM tree after the user first opens it — saves the
  // initial mount cost on every page load when the drawer is never opened.
  const [drawerMounted, setDrawerMounted] = useState(false)
  const [quickStatsOpen, setQuickStatsOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [addGuideOpen, setAddGuideOpen] = useState(false)
  const [shellReady, setShellReady] = useState(false)
  const [onboardDone, setOnboardDone] = useState(() => {
    try { return localStorage.getItem('wl_welcomed_v2') === '1' } catch { return false }
  })
  const navigate = useNavigate()
  const { t, lang } = useLanguage()
  const isLanding = useMemo(() => {
    const p = location.pathname.replace(/\/+$/, '') || '/'
    return LANDING_PATH_SET.has(p) || LANDING_PREFIXES.some(pfx => p.startsWith(pfx))
  }, [location.pathname])
  // The v2 design, live everywhere in the app. Landing pages keep their own look.
  const v2 = !isLanding && isV2Active(location.pathname)
  useV2Class(v2)
  // The light card redesign, on top of v2, while it is being previewed.
  // Read during render, so the first paint of a ?look= link already has it.
  useMemo(() => applyLookParam(location.search), [location.search])
  const newLook = useNewLook()
  useNewLookClass(v2 && newLook)
  // /v2test was the preview URL; old links land on the dashboard, tab intact.
  useEffect(() => {
    if (isV2Path(location.pathname)) {
      navigate(V2_PATH, { replace: true, state: location.state })
    }
  }, [location.pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  const { locked, unlock } = useBiometricLock()
  const closeDrawer = useCallback(() => setDrawerOpen(false), [])
  const [isStandalone, setIsStandalone] = useState(false)
  const [isAndroid, setIsAndroid] = useState(false)

  const topbarRef = useRef(null)
  const _guardianChecked = useRef(false)
  const _backupChecked = useRef(false)

  // The app handing its copy of the portfolio back.
  //
  // DataVaultActivity answers a restore by RELAUNCHING us with the payload on
  // the URL fragment — the only channel that exists, because a TWA has no
  // JavaScript bridge and native code cannot write into Chrome's storage.
  //
  // Consumed before anything reads localStorage, and it reloads afterwards
  // rather than trying to tell every screen the store changed underneath it.
  // A restore happens once, on a device that has just been emptied; one extra
  // navigation is a fair price for not having to make the whole app
  // re-entrant against its own storage being replaced mid-render.
  // First run inside the app's own WebView: bring the portfolio across.
  //
  // A WebView cannot read what Chrome stored for the same origin, so without
  // this an app updating from the TWA build opens to an empty portfolio. The
  // vault is what survives the switch. Runs before anything renders holdings,
  // and reloads only when it actually restored something.
  useEffect(() => {
    if (!inAppShell()) return
    let cancelled = false
    seedFromVault().then(out => {
      if (!cancelled && out.status === 'restored') window.location.reload()
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!pendingVaultPayload()) return
    let cancelled = false
    consumeVaultPayload().then(out => {
      if (cancelled || out.status !== 'restored') return
      // The fragment is already stripped by now, so this cannot loop.
      window.location.reload()
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    requestAnimationFrame(() => { applySettings(); initMood() })
    const _standalone = isInstalledApp()
    if (_standalone) {
      setIsStandalone(true)
      track('pwa_session', { installed: true })
    }
    // NativeOnboarding is Android-only: the Windows Store build is also
    // "installed" (standalone display-mode) but its users are not Android
    // users, and the phone-first swipe flow stranded them. They get the
    // mouse-friendly browser welcome instead.
    try { if (isAndroidApp()) setIsAndroid(true) } catch {}
  }, [])

  // The rating card must never land on top of the App Lock prompt.
  //
  // reviewPrompt's dwell used to run from module load, which happens behind
  // the lock screen — so by the time the user had passed the fingerprint
  // check the wait was already spent, and the card appeared on the unlock
  // itself. Telling it when the app is actually in front of the user both
  // blocks the ask while locked and restarts the dwell on the way in.
  useEffect(() => { setAppInteractive(!locked) }, [locked])
  // Rating card: count time on screen and look for a good moment from every
  // page, not only the dashboard. No-op outside the installed Android app.
  useEffect(() => startReviewScheduler(), [])

  // The home page's "Connect Google Drive" lands here as ?drive=connect:
  // straight into Google's sign-in. Coming back, the dashboard finishes
  // connecting (DriveCallback → driveConnected), restoring a backup that is
  // already in Drive or making the first one. Someone who chose this has
  // chosen how to start, so the welcome screens are not put in front of it.
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    if (q.get('drive') !== 'connect') return
    try { ['wl_welcomed_v2', 'wl_interests_done', 'wl_started'].forEach(k => { if (!localStorage.getItem(k)) localStorage.setItem(k, '1') }) } catch {}
    q.delete('drive')
    const rest = q.toString()
    try { window.history.replaceState(window.history.state, '', location.pathname + (rest ? `?${rest}` : '')) } catch {}
    track('landing_drive_connect')
    import('./driveSync').then(m => m.connect()).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving a feature after real use is a moment worth asking after.
  const featureVisit = useRef({ path: '', at: 0 })
  useEffect(() => {
    const prev = featureVisit.current
    if (featureVisitEnded(prev.path, prev.at, location.pathname)) noteMoment('feature_used')
    featureVisit.current = { path: location.pathname, at: Date.now() }
  }, [location.pathname])

  // Automatic Portfolio Guardian check-in on sign-in. "Signing in" to WalletLens
  // means opening the app and, if App Lock is on, passing the fingerprint/face
  // unlock — that's the proof-of-life we reset the dead-man's-switch on, so the
  // user never has to press "I'm here". When App Lock is on we wait for unlock
  // (`locked` flips false); when it's off, `locked` is already false on open.
  useEffect(() => {
    if (locked) return
    if (_guardianChecked.current) return
    const local = (() => { try { return JSON.parse(localStorage.getItem('wl_guardian') || 'null') } catch { return null } })()
    if (local?.active) {
      _guardianChecked.current = true
      setTimeout(() => {
        import('./components/PortfolioGuardian').then(m => m.silentCheckin()).catch(() => {})
      }, 3000)
    }
  }, [locked])

  // The weekly backup-code email is discontinued (backups go to Google Drive
  // now). This only ends any old subscription left on the device; it sends
  // nothing.
  useEffect(() => {
    if (locked) return
    if (_backupChecked.current) return
    _backupChecked.current = true
    setTimeout(() => {
      import('./backupSubscription').then(m => m.maybeSendWeeklyBackup()).catch(() => {})
    }, 5000)
  }, [locked])

  useEffect(() => setDrawerOpen(false), [location.pathname])
  useEffect(() => { if (drawerOpen) setDrawerMounted(true) }, [drawerOpen])

  // Keep the Drive backup current on its own. No-op until the user has done
  // one manual backup, which is what gives this device the key to encrypt with.
  //
  // Imported dynamically, and that matters more than it looks. Statically this
  // module reached qrcode and jsqr — driveAutoBackup → driveSync → backupCore →
  // qrcode — which put the 156 KB qr-libs chunk in the ENTRY graph, so every
  // visitor to every one of the ~230 prerendered marketing pages downloaded a QR
  // encoder before first paint to run a background task that is a no-op until
  // they have made a manual backup. manualChunks had split qr-libs out with a
  // comment saying it loads "only when the user opens the backup/scan panel";
  // splitting a chunk does not make a static import lazy, and the built
  // index.html was modulepreloading it on the homepage.
  useEffect(() => {
    let stop = () => {}
    import('./driveAutoBackup').then(m => { stop = m.startAutoBackup?.() || stop }).catch(() => {})
    return () => stop()
  }, [])

  // Tell the push server the app was opened. This is what stops the win-back
  // ladder from nagging people who are already here: without a heartbeat the
  // server cannot tell a daily user from someone who left a month ago. Also
  // fires when the app returns to the foreground, which on Android is the only
  // "open" event a TWA ever produces after the first launch. Throttled to once
  // every six hours inside pingSeen(), and a no-op until push is enabled.
  useEffect(() => {
    const ping = () => import('./push').then(m => m.pingSeen?.()).catch(() => {})
    const onVisible = () => { if (document.visibilityState === 'visible') ping() }
    ping()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // Switch push on for anyone who has already granted notification permission.
  // In the Android app that is everyone: the shell asks for POST_NOTIFICATIONS
  // at launch, so making them then find a toggle in Settings would be asking
  // the same question twice. Never prompts by itself and never overrides an
  // explicit opt-out — see autoEnablePush().
  //
  // The watcher matters as much as the first call: permission granted after
  // startup — in Android's app settings, say — would otherwise not subscribe
  // anything until the next cold start.
  useEffect(() => {
    // Wait for biometric unlock before asking for notification permission
    // or registering with the push server — the native permission dialog
    // must not appear on top of the fingerprint prompt.
    if (locked) return
    let stop = () => {}
    import('./push').then(m => {
      m.autoEnablePush?.()
      // And repair a subscription the server has forgotten. autoEnablePush
      // returns early whenever the browser holds one, so without this a device
      // the server has lost stays silent forever while every switch reads On.
      m.ensureRegistered?.()
      m.bindWatchSync?.()
      stop = m.watchPermission?.(() => {}) || stop
    }).catch(() => {})
    return () => stop()
  }, [locked])

  // Any part of the app can open the Help guide by dispatching `wl:open-help`
  // (e.g. an on-screen tip's "how it works" link).
  useEffect(() => {
    const openHelp = () => setHelpOpen(true)
    const openAdd = () => setAddGuideOpen(true)
    // The new look's More page opens Stats the same way.
    const openStats = () => setQuickStatsOpen(true)
    window.addEventListener('wl:open-help', openHelp)
    window.addEventListener('wl:add-asset-guide', openAdd)
    window.addEventListener('wl:open-stats', openStats)
    return () => {
      window.removeEventListener('wl:open-help', openHelp)
      window.removeEventListener('wl:add-asset-guide', openAdd)
      window.removeEventListener('wl:open-stats', openStats)
    }
  }, [])

  useEffect(() => {
    // Render shell immediately — no idle-callback delay
    setShellReady(true)
  }, [])

  // Prefetch page chunks during idle based on the current route so the next
  // likely navigation is instant. On the landing page we pre-warm all core app
  // pages; from within the app we prefetch the most common next destinations.
  useEffect(() => {
    // Prefetching is a nicety for the next tap; it must never compete with
    // the page being opened. Two rules keep it out of the way:
    //
    //  - Nothing starts before the window `load` event. An import() does not
    //    just download a chunk, it parses and runs it, and a 2 s idle
    //    `timeout` used to force that onto the main thread while Dashboard
    //    was still hydrating, on exactly the slow phones where it hurts.
    //  - No `timeout`: requestIdleCallback without one waits for real idle
    //    time, however long that takes. Safari (no rIC) gets a late setTimeout.
    //
    // On a metered or 2G connection (Save-Data / effectiveType) nothing is
    // prefetched at all: the user pays for the bytes and may never navigate.
    const conn = typeof navigator !== 'undefined' ? navigator.connection : null
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''))) return undefined

    const hasRic = typeof requestIdleCallback === 'function'
    const timers = []
    const idles = []
    let cancelled = false
    // A failed prefetch is harmless (the real navigation retries), so it
    // must not surface as an unhandled rejection.
    const fire = (fn) => { if (!cancelled) Promise.resolve().then(fn).catch(() => {}) }
    const schedule = (fn, delay) => {
      timers.push(setTimeout(() => {
        if (cancelled) return
        if (hasRic) idles.push(requestIdleCallback(() => fire(fn)))
        else timers.push(setTimeout(() => fire(fn), 1500))
      }, delay))
    }
    const tasks = []
    const path = location.pathname

    if (path === '/') {
      // Landing: prime all primary app chunks in priority order.
      tasks.push(
        () => import('./pages/Dashboard'),
        () => import('./pages/Transactions'),
        () => import('./pages/Coach'),
        () => import('./pages/Blog'),
        () => import('./pages/Academy'),
      )
    } else if (path === '/dashboard' || isV2Path(path)) {
      tasks.push(
        () => import('./pages/Transactions'),
        () => import('./pages/Coach'),
        () => import('./pages/Technicals'),
        () => import('./pages/Alpha'),
      )
    } else if (path === '/transactions') {
      tasks.push(
        () => import('./pages/Dashboard'),
        () => import('./pages/Coach'),
      )
    } else if (path === '/coach') {
      tasks.push(
        () => import('./pages/Dashboard'),
        () => import('./pages/Technicals'),
      )
    }

    // Staggered so each chunk is parsed in its own idle slot, not all at once.
    const start = () => tasks.forEach((load, i) => schedule(load, i * 1200))
    let onLoad = null
    if (document.readyState === 'complete') start()
    else { onLoad = start; window.addEventListener('load', onLoad, { once: true }) }

    return () => {
      cancelled = true
      if (onLoad) window.removeEventListener('load', onLoad)
      timers.forEach(clearTimeout)
      idles.forEach(id => cancelIdleCallback(id))
    }
  }, [location.pathname])

  // Fire GA page_view on every SPA route change so every page in the sitemap
  // (/, /track, /calculator, /learn, /vs, /price, /blog …) is measured in GA4.
  // page_location carries the full URL; the rAF defers the read so per-page
  // components have a chance to set document.title first.
  useEffect(() => {
    if (typeof window.gtag !== 'function') return
    requestAnimationFrame(() => {
      window.gtag('event', 'page_view', {
        page_path: location.pathname + location.search,
        page_location: window.location.href,
        page_title: document.title,
      })
    })
  }, [location.pathname, location.search])

  // Publish the fixed header's real height so content can clear it.
  //
  // .wl-topbar is position:fixed, so it contributes no layout height and
  // .wl-content has to reserve the gap itself. A constant would be wrong twice
  // over: the price strip inside the header can be turned off in settings, and
  // it wraps at narrow widths, so the header is between one and two rows tall
  // depending on both. ResizeObserver reports every one of those transitions,
  // including the one on first paint when the lazy ticker chunk arrives.
  useLayoutEffect(() => {
    const el = topbarRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const publish = () => {
      document.documentElement.style.setProperty('--wl-topbar-h', `${Math.round(el.offsetHeight)}px`)
    }
    publish()
    const ro = new ResizeObserver(publish)
    ro.observe(el)
    return () => ro.disconnect()
  })

  // The Microsoft Store edition opens the app in place of a marketing page,
  // including one reached by an in-app link (see msStore.js).
  if (isMsStore() && msStoreSkips(location.pathname)) return <Navigate to="/dashboard" replace />

  if (locked && !isLanding) return <BiometricLockScreen onUnlock={unlock} />

  if (isLanding) {
    return (
      <div className="wl-app wl-app-landing">
        <ErrorBoundary resetKey={location.pathname}><Suspense fallback={<PageFallback />}><Routes>
          <Route path="/" element={<StaticHome />} />
          <Route path="/free-net-worth-tracker" element={<Landing />} />
          <Route path="/crypto-and-stock-portfolio-tracker" element={<Landing />} />
          <Route path="/portfolio-tracker-no-account" element={<Landing />} />
          <Route path="/investment-management-app" element={<Landing />} />
          <Route path="/import-portfolio-from-screenshot" element={<Landing />} />
          <Route path="/add-holdings-by-voice" element={<Landing />} />
          <Route path="/zakat-calculator" element={<ZakatLanding />} />
          <Route path="/ecosystem" element={<EcosystemLanding />} />
          <Route path="/ar/zakat-calculator" element={<ZakatLanding />} />
          <Route path="/ar/free-net-worth-tracker" element={<Landing />} />
          <Route path="/ar/import-portfolio-from-screenshot" element={<Landing />} />
          <Route path="/ar/add-holdings-by-voice" element={<Landing />} />
          <Route path="/ar/vs/:slug" element={<Compare />} />
          <Route path="/ar/blog/:slug" element={<Blog />} />
          <Route path="/track/:slug" element={<TrackCoin />} />
          <Route path="/calculator/:slug" element={<Calculator />} />
          <Route path="/learn/:slug" element={<Learn />} />
          <Route path="/vs/:slug" element={<Compare />} />
          <Route path="/price/:slug" element={<PricePage />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog/:slug" element={<Blog />} />
          <Route path="/about" element={<About />} />
          <Route path="/youtube" element={<YouTube />} />
          <Route path="/market-index" element={<MarketIndex />} />
          <Route path="/fear-and-greed-index" element={<FearAndGreedIndex />} />
          <Route path="/rebalancing-calculator" element={<Rebalancing />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/admin/mail" element={<AdminMail />} />
          <Route path="/admin/reports" element={<AdminReports />} />
        </Routes></Suspense></ErrorBoundary>
        <ExtensionToolbar />
        <OfflineNotice />
      </div>
    )
  }

  return (
    <div className="wl-app">
      {/* No DynamicBackground here any more. Its particle canvas sat at
          z-index -3, under the body's background, which ThemeContext always
          paints opaque, so not one of its pixels ever reached the screen;
          it still redrew ~40-100 particles and their links on every frame of
          every app page, for as long as the app stayed open. */}
      <ExtensionToolbar />
      <OfflineNotice />
      <div className="wl-mood-aura" aria-hidden="true" />

      <header className="wl-topbar" ref={topbarRef}>
        <div className="wl-topbar-inner">
          <button className="wl-hamburger" onClick={() => setDrawerOpen(true)} aria-label={t('menu')}>
            <IconMenu />
          </button>
          <div className="wl-topbar-brand">
            <button
              className="wl-logo-btn"
              onClick={(e) => {
                // "Scan pulse": spring pop + shockwave ring + fast glint + bar
                // bounce, then navigate. Reflow-restart so rapid taps replay it.
                const btn = e.currentTarget
                btn.classList.remove('wl-logo-scanning')
                void btn.offsetWidth
                btn.classList.add('wl-logo-scanning')
                try { navigator.vibrate && navigator.vibrate(8) } catch {}
                window.setTimeout(() => btn.classList.remove('wl-logo-scanning'), 650)
                navigate(homePath(v2))
              }}
              aria-label={t('atHome')}
            >
              <span className="wl-logo-scan-ring" aria-hidden="true" />
              <Logo size={36} animated />
            </button>
            <div className="wl-topbar-brand-text">
              <strong className="wl-topbar-brand-name"><span className="wl-brand-wl">WalletLens</span><span className="wl-live-tld"><span className="wl-live-dot">.</span>live</span></strong>
              <TopbarCyclingActions />
            </div>
            {/* New look: the greeting takes the wordmark's place, as in the mockup. */}
            {v2 && newLook && (
              <div className="nl-topbar-greet">
                <small>{t(new Date().getHours() < 12 ? 'ntMorning' : new Date().getHours() < 18 ? 'ntAfternoon' : 'ntEvening')}</small>
                <FitLine className="nl-tagline">{String(t('nlTagline')).split(' · ').map((w, i) => (
                  <span key={i}>{i > 0 && <i className="nl-tag-dot" aria-hidden="true">·</i>}{w}</span>
                ))}</FitLine>
              </div>
            )}
          </div>
          <div className="wl-topbar-right">
            {/* v2 gives this slot to notifications; the coffee link moves to its menu. */}
            {!v2 && <CoffeeButton />}
            <button
              className="wl-topbar-x wl-topbar-gear"
              onClick={() => { navigate('/settings'); track('settings_open', { source: 'topbar' }) }}
              title={t('atSettings')}
              aria-label={t('settingsNav')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
            {v2 && newLook && (
              <button
                className="wl-topbar-x wl-topbar-statsbtn"
                onClick={() => { setQuickStatsOpen(true); track('quick_stats_open', { source: 'topbar_v3' }) }}
                title={t('stats')}
                aria-label={t('stats')}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
              </button>
            )}
            {/* Feedback and reports, from any screen: the Store asks for it to
                be easy to find, not only under each AI answer. It opens the
                same sheet as Settings and the Home rate card, and the report
                carries the page it was sent from. */}
            {v2 && (
              <button className="wl-topbar-x wl-topbar-report" onClick={() => { setFeedbackOpen(true); track('feedback_open', { source: 'topbar' }) }} title={t('fbTitle')} aria-label={t('fbTitle')}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M5 21V4m0 0h11l-2 4 2 4H5" /></svg>
              </button>
            )}
            {feedbackOpen && <Suspense fallback={null}><FeedbackSheet source="topbar" page={location.pathname} onClose={() => setFeedbackOpen(false)} /></Suspense>}
            {/* The notifications the app has sent; the alerts page is its footer link. */}
            {v2 && <NotificationBell alertsPath={{ path: homePath(true), state: { tab: 'alerts' } }} label={t('alerts')} />}
            <PWATopbarButton />
            <button
              className="wl-topbar-stats"
              onClick={() => { setQuickStatsOpen(true); track('quick_stats_open', { source: 'topbar_button' }) }}
              title={t('stats')}
              aria-label={t('stats')}
            >
              <span className="wl-stats-live" aria-hidden="true" />
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
              {/* Classed, so the narrow-screen rule can drop THIS and not the
                  live dot beside it — both are spans, and the old selector
                  took the dot with it. */}
              <span className="wl-stats-label">{t('stats')}</span>
            </button>
          </div>
        </div>
        {/* Inside the header, not after it.
            As a sibling the strip lost a stacking race it could not win: the
            topbar is sticky with z-index 80 on narrow screens and the strip had
            no z-index at all, so the moment anyone scrolled the header painted
            straight over it and the first price was permanently unreadable.
            One sticky element has no race to lose. */}
        <Suspense fallback={<div className="ticker-strip" style={{ minHeight: '38px' }} aria-hidden="true" />}>
          <PriceTicker v3={v2 && newLook} />
          {/* Renders nothing until the cron has published flows, so a
              missing or reshaped upstream costs a row of screen, not an error.
              The new look keeps one strip; its flows are a tab of the prices
              popup the strip's "All" opens. */}
          {!(v2 && newLook) && <SmartMoneyTicker />}
        </Suspense>
      </header>

      {drawerMounted && (v2
        ? <DrawerV2 open={drawerOpen} onClose={() => setDrawerOpen(false)}
            onHelp={() => { setHelpOpen(true); track('help_guide_open', { source: 'drawer' }) }} />
        : <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)}
            onHelp={() => { setHelpOpen(true); track('help_guide_open', { source: 'drawer' }) }} />)}

      <PullToRefresh>
      <main className={`wl-content${isStandalone ? ' twa-mode' : ''}`}>
        <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/dashboard" element={<Dashboard />} />
              {/* The v2 redesign preview: the same Dashboard in the new shell. */}
              <Route path="/v2test" element={<Dashboard />} />
              <Route path="/transactions" element={<Transactions />} />
              {/* Whale Tracker was retired; smart money flow now sits on each
                  crypto holding. Old links land on Technical Analysis. */}
              <Route path="/whales" element={<Navigate to="/technicals" replace />} />
              <Route path="/alpha" element={<Alpha />} />
              <Route path="/calendar" element={<EconomicCalendar />} />
              <Route path="/academy" element={<Academy />} />
              <Route path="/coach" element={<Coach />} />
              <Route path="/grow" element={<GrowNetWorth />} />
              <Route path="/technicals" element={<Technicals />} />
              <Route path="/asset/:coinId" element={<AssetDetail />} />
              {/* /asset/?id=… is what notifications link to: it resolves to a
                  real prerendered file, which /asset/:coinId never can. */}
              <Route path="/asset" element={<AssetDetail />} />
              <Route path="/real-assets/new" element={<RealAssetAdd />} />
              <Route path="/blog" element={<Blog />} />
              <Route path="/blog/:slug" element={<Blog />} />
              <Route path="/about" element={<About />} />
              <Route path="/youtube" element={<YouTube />} />
              <Route path="/market-index" element={<MarketIndex />} />
              <Route path="/fear-and-greed-index" element={<FearAndGreedIndex />} />
              <Route path="/rebalancing-calculator" element={<Rebalancing />} />
              <Route path="/zakat-calculator" element={<ZakatLanding />} />
              <Route path="/ecosystem" element={<EcosystemLanding />} />
              <Route path="/ar/zakat-calculator" element={<ZakatLanding />} />
              <Route path="/faq" element={<FAQ />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/terms" element={<Terms />} />
          <Route path="/more" element={<More />} />
          <Route path="/settings" element={<Settings />} />
              <Route path="/guardian" element={<Guardian />} />
              <Route path="/drive-callback" element={<DriveCallback />} />
              <Route path="/vision" element={<Vision />} />
              {/* Not linked, not in the sitemap: a URL to type when something
                  is wrong. Every backend hop, answered in one pass. */}
              <Route path="/diag" element={<Diagnostics />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
      </PullToRefresh>

      {/* Public pages only (home page, blog, FAQ, legal…). In the app the
          same links live in More → About WalletLens, so they no longer sit
          between every screen and the bottom bar. */}
      {(isLanding || location.pathname.replace(/\/+$/, '') === '/terms') && <AppFooter />}

      {/* The classic bar is app-only. The v2 preview shows its bar in the
          browser too, since that is where it is being tested. */}
      {!isLanding && shellReady && (isStandalone || v2) && <BottomNav v2={v2} v3={v2 && newLook} />}

      {shellReady && isStandalone && isAndroid && !onboardDone && <Suspense fallback={null}><NativeOnboarding onDone={() => setOnboardDone(true)} /></Suspense>}
      {shellReady && (!isStandalone || !isAndroid) && <Suspense fallback={null}><WelcomeModal /></Suspense>}
      {shellReady && <Suspense fallback={null}><AssistantChat /></Suspense>}
      {/* Every alert is checked here, on any page, and rings full screen. */}
      {shellReady && !isLanding && <Suspense fallback={null}><AlertEngine /><AlarmOverlay /></Suspense>}
      {/* No Bybit popup: the offer lives only in its cards and strips, where
          the screen is about crypto, stocks or metals already. */}

      {/* Asks permission to notify, in the app's own words, before the browser
          dialog is ever raised. Gated on onboarding being finished so it never
          competes with the first-run flow for attention. */}
      {shellReady && onboardDone && (
        <Suspense fallback={null}><NotificationPrimer /></Suspense>
      )}

      {quickStatsOpen && <Suspense fallback={null}><QuickStatsPopup onClose={() => setQuickStatsOpen(false)} /></Suspense>}
      {helpOpen && <Suspense fallback={null}><HelpGuide open={helpOpen} onClose={() => setHelpOpen(false)} onNavigate={navigate} /></Suspense>}
      {addGuideOpen && <Suspense fallback={null}><AddAssetTour open={addGuideOpen} onClose={() => setAddGuideOpen(false)} onNavigate={navigate} /></Suspense>}
    </div>
  )
}
