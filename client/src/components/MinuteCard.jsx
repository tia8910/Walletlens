import { useEffect, useMemo, useState } from 'react'
import { useLanguage } from '../LanguageContext'
import { track } from '../analytics'
import { worthAMinute, readSnoozed, snooze } from '../worthAMinute'
import { loadPriceAlerts, setFloorAlarm } from '../targetAlarms'
import sfx from '../sfx'

const backedUp = () => { try { return ['wl_drive_backup_at', 'wl_drive_remote_at'].some(k => Number(localStorage.getItem(k)) > 0) } catch { return true } }

/** At most three things that matter today, one at a time, each with one action. */
export default function MinuteCard({ enriched, money, price, onCrash, crash, onBackup }) {
  const { t } = useLanguage()
  const [stamp, bump] = useState(0)
  const [open, setOpen] = useState('')
  const [said, setSaid] = useState('')
  useEffect(() => {
    const on = () => bump(n => n + 1)
    window.addEventListener('wl-alerts-changed', on)
    return () => window.removeEventListener('wl-alerts-changed', on)
  }, [])
  useEffect(() => { if (!said) return undefined; const x = setTimeout(() => setSaid(''), 4000); return () => clearTimeout(x) }, [said])
  const list = useMemo(() => worthAMinute({ enriched, alerts: loadPriceAlerts(), backedUp: backedUp(), snoozed: readSnoozed() }), [enriched, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const m = list.find(x => x.id === open) || list[0]
  if (!m && !said) return null

  const sym = m?.coin ? String(m.coin.coin_name || m.coin.coin_symbol) : ''
  const group = m?.group ? t(m.group === 'stock' ? 'catStocks' : 'catCrypto') : ''
  const words = m && {
    crash: { big: money(m.cost), title: t('mnCrash')(group, m.fall), body: t('mnCrashBody')(group, m.share), cta: t(crash ? 'mnBackToday' : 'mnCrashCta') },
    under: { big: money(m.cost), title: t('mnUnder')(sym), body: t('mnUnderBody')(m.pct), cta: t('mnUnderCta')(price(m.at)) },
    backup: { big: t('mnBackupBig'), title: t('mnBackup'), body: t('mnBackupBody')(m.count), cta: t('mnBackupCta') },
  }[m.kind]

  function act() {
    try { track('home_minute_act', { kind: m.kind }); sfx.haptic(10) } catch {}
    if (m.kind === 'crash') onCrash?.(crash ? null : { [m.group]: m.fall })
    else if (m.kind === 'backup') onBackup?.()
    else if (setFloorAlarm({ coinId: m.coin.coin_id, symbol: m.coin.coin_symbol, price: m.at })) setSaid(t('mnAlertSet')(sym, price(m.at)))
  }
  function later() {
    try { track('home_minute_later', { kind: m.kind }) } catch {}
    if (m.kind === 'crash') onCrash?.(null)
    snooze(m.id); setOpen(''); bump(n => n + 1)
  }

  return (
    <section className="mn-card" aria-label={t('mnTitle')(list.length)}>
      {said && <p className="mn-said" role="status">{said}</p>}
      {m && (
        <>
          <h2>{t('mnTitle')(list.length)}</h2>
          <b className={`mn-big${m.cost ? ' is-loss' : ''}`}>{words.big}</b>
          <h3>{words.title}</h3>
          <p>{words.body}</p>
          <div className="mn-acts">
            <button type="button" className="mn-go" onClick={act}>{words.cta}</button>
            <button type="button" className="mn-later" onClick={later}>{t('mnLater')}</button>
          </div>
          {list.length > 1 && (
            <div className="mn-dots">
              {list.map((x, i) => <button type="button" key={x.id} className={x === m ? 'on' : ''} aria-pressed={x === m} aria-label={`${i + 1} / ${list.length}`} onClick={() => setOpen(x.id)}><i /></button>)}
            </div>
          )}
        </>
      )}
    </section>
  )
}
