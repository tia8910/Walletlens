import { memo, useId } from 'react'
import './LogoOrb.css'

// The header's mark: the WalletLens lens as a glass ball, its bars alight
// inside and a gold spark going round it. A tap (the button's own
// .wl-logo-scanning class) sends out a gold ring and a burst of sparks.
const SPARKS = [0, 45, 90, 135, 180, 225, 270, 315]

function LogoOrb({ size = 46 }) {
  const id = useId().replace(/:/g, '')
  const gold = `url(#oa${id})`
  return (
    <span className="lo" style={{ '--n': `${size}px` }}>
      <i className="lo-halo" aria-hidden="true" />
      <svg width={size} height={size} viewBox="-1 -1 60 62" fill="none" role="img" aria-label="WalletLens">
        <defs>
          <linearGradient id={`oa${id}`} x1="6" y1="6" x2="46" y2="48" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff3cf" /><stop offset=".32" stopColor="#e2b45a" /><stop offset=".55" stopColor="#9a6a1c" /><stop offset=".78" stopColor="#f1cf85" /><stop offset="1" stopColor="#a87524" />
          </linearGradient>
          <radialGradient id={`og${id}`} cx="38%" cy="28%" r="75%">
            <stop offset="0" stopColor="#c4f8e2" /><stop offset=".3" stopColor="#3cae82" /><stop offset=".75" stopColor="#0c5a40" /><stop offset="1" stopColor="#042318" />
          </radialGradient>
        </defs>
        <line x1="13.5" y1="39" x2="4" y2="55" stroke={gold} strokeWidth="5" strokeLinecap="round" />
        <circle cx="27" cy="25" r="21" fill={`url(#og${id})`} />
        <g fill="#eafff5">
          <rect className="lo-bar" x="14.5" y="26" width="5.5" height="8.5" rx="1.6" />
          <rect className="lo-bar" x="22" y="20" width="5.5" height="14.5" rx="1.6" />
          <rect className="lo-bar" x="29.5" y="14" width="5.5" height="20.5" rx="1.6" />
        </g>
        <circle cx="27" cy="25" r="21" stroke={gold} strokeWidth="1.8" />
        <ellipse className="lo-shine" cx="20" cy="13.5" rx="9" ry="4.2" fill="#fff" fillOpacity=".55" transform="rotate(-28 20 13.5)" />
        <g className="lo-orbit"><circle cx="42" cy="10" r="2.8" fill="#ffe3a3" /></g>
      </svg>
      <i className="lo-wave" aria-hidden="true" />
      <span className="lo-burst" aria-hidden="true">{SPARKS.map(a => <i key={a} style={{ '--a': `${a}deg` }} />)}</span>
    </span>
  )
}

export default memo(LogoOrb)
