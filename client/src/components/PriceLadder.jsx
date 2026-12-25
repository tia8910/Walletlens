import { useLanguage } from '../LanguageContext'
import { pctOf } from '../smartRead'

/** Where `now` stands along the rungs (0 at the stop, 1 at the last target). Rungs run stop, entry, targets: up for a buy, down for a sell. */
export function rungAt(rungs, now) {
  const last = rungs[rungs.length - 1], n = rungs.length - 1
  if (!(now > 0) || n < 1) return null
  const dir = last >= rungs[0] ? 1 : -1
  if ((now - rungs[0]) * dir <= 0) return 0
  for (let i = 1; i <= n; i++) {
    if ((now - rungs[i]) * dir <= 0) return (i - 1 + (now - rungs[i - 1]) / ((rungs[i] - rungs[i - 1]) || 1)) / n
  }
  return 1
}

const pc = (x) => (x * 100).toFixed(1) + '%'
const at = (x) => ({ insetInlineStart: pc(x) })

/** A signal as a ladder: the stop, where it fired, its targets, and today's price on the way between them.
    `odds(price)` adds the chance of each level still ahead being touched. */
export default function PriceLadder({ sig, now, fmt, odds = null }) {
  const { t } = useLanguage()
  const rungs = [sig.stop, sig.entry, ...sig.targets], n = rungs.length - 1
  const stopped = sig.outcome?.status === 'stopped', hit = sig.outcome?.hit || 0
  const here = rungAt(rungs, now), entry = 1 / n
  // Coloured up to the best rung reached, or to today's price if that is further.
  const best = stopped ? entry : Math.max(hit ? (hit + 1) / n : 0, here ?? 0)
  const side = here == null ? '' : here < 0.2 ? ' is-lo' : here > 0.8 ? ' is-hi' : ''
  const rung = (v, i) => {
    const reached = i > 1 && hit >= i - 1
    const kind = i === 0 ? 'is-sl' : i === 1 ? 'is-in' : 'is-tp'
    const name = i === 0 ? (stopped ? 'SL ✕' : 'SL') : i === 1 ? t('acEntry') : reached ? `TP${i - 1} ✓` : `TP${i - 1}`
    const p = odds && !reached && !stopped && i !== 1 ? odds(v) : null
    return (
      <div key={i} className={`ac-lv ${kind}${reached || (i === 0 && stopped) ? ' is-hit' : ''}`} style={at(i / n)}>
        <small>{name}</small><b>{fmt(v)}</b>{p != null && <em>{pctOf(p)}</em>}
      </div>
    )
  }
  return (
    <div className={`ac-ladder${n > 5 ? ' is-many' : ''}`}>
      {here != null && <div className={`ac-now${side}`} style={at(here)}>{t('acNow')('$' + fmt(now))}</div>}
      <div className="ac-rail" aria-hidden="true">
        <i className="is-risk" style={{ width: pc(entry) }} />
        {best > entry && <i className="is-done" style={{ ...at(entry), width: pc(best - entry) }} />}
        {here != null && <b style={at(here)} />}
      </div>
      <div className="ac-rungs">{rungs.map(rung)}</div>
    </div>
  )
}
