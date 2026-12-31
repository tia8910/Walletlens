import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useLanguage } from '../LanguageContext'
import { homeObject, objectKey, catOfHolding, lookOf } from '../onboardModel'
import HomeStage from './HomeStage'
import { stageOff } from '../stageHost'

// The top of a page: a dark set in the theme's own colour with the title, the
// page's main control, and the portfolio as a live 3D object standing in the
// pose that page needs. The rest of the page is the sheet that rises over it.
//
// Pages that do not price holdings themselves (More, Transactions, Settings)
// get the object from the prices already on this device. Without WebGL, on
// Data Saver or with nothing held, the set closes around its words.

const POSE = {
  signals: { yaw: 24, size: .86 }, analyze: { yaw: 132, size: 1 }, grow: { yaw: 58, size: .84 }, asset: { yaw: 0, size: 1 },
  more: { yaw: 38, size: .95 }, trades: { yaw: 200, size: .95 }, settings: { yaw: 218, size: .95 },
}

/** What is held, valued from prices the device already has. Asks nobody. */
// Read during render, not after it: a frame without the object is a closed
// set, and opening it a moment later pushed the whole page down.
function useKnownHoldings(skip) {
  return useMemo(() => {
    if (skip) return []
    try {
      const p = api.peekPortfolio()
      const px = api.getCachedPrices(p.map(h => h.coin_id).join(','))
      return p.map(h => ({ ...h, value: h.amount * (px[h.coin_id]?.usd || 0) || h.total_invested || 0 }))
    } catch { return [] }
  }, [skip])
}

/** One asset as the scene's look. */
export const lookOfAsset = (h) => lookOf({ id: h.coin_id, cat: catOfHolding(h), sym: String(h.coin_symbol || '').toUpperCase(), label: h.coin_name, image: h.coin_image || h.image })

export default function PageSet({ page, title, sub, onBack, backLabel, enriched, asset = null, tall = 200, className = '', children }) {
  const { t } = useLanguage()
  const [flat, setFlat] = useState(stageOff)
  const known = useKnownHoldings(!!(enriched || asset))
  const rows = enriched || known
  const shape = objectKey(rows)
  const step = Math.round(tall / 10) * 10
  const one = asset && `${asset.coin_id}|${asset.coin_symbol || ''}`
  const obj = useMemo(() => {
    if (page === 'asset') return { layers: [], height: 200 }
    if (asset) return homeObject([{ ...asset, value: 1 }], { tall: 148 })
    return homeObject(rows, { tall: step })
  }, [page, shape, one, step]) // eslint-disable-line react-hooks/exhaustive-deps
  const extra = useMemo(() => ({
    signals: { hoops: false, floor: 8, plane: { on: true, y: 186 } },
    analyze: { hoops: false }, grow: { hoops: true, hoopY: 80 },
    asset: { hoops: true, hoopY: 112, medal: asset && { key: one, look: lookOfAsset(asset) } },
    more: { hoops: false }, trades: { hoops: false },
    settings: { hoops: false, glass: { on: true, h: obj.height + 16 } },
  }[page]), [page, one, obj]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = !flat && (page === 'asset' ? !!asset : obj.layers.length > 0)

  return (
    <header className={`ps ps-${page}${shown ? '' : ' is-flat'} ${className}`}>
      <div className="ps-over">
        {onBack && (
          <button type="button" className="ps-back" onClick={onBack} aria-label={t('back')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            {backLabel || t('back')}
          </button>
        )}
        {title && <h1>{title}</h1>}
        {sub && <p className="ps-sub">{sub}</p>}
        {children}
      </div>
      {shown && <HomeStage key={page} obj={obj} pose={POSE[page]} extra={extra} label={t('mnObject')} onFail={() => setFlat(true)} />}
    </header>
  )
}
