import { memo } from 'react'

// Premium line icons — 24x24 viewBox, 1.75px stroke, currentColor, rounded caps/joins.
// Feather/Lucide style. Use `size` for px dimensions, `className` for color.
const PATHS = {
  // Trend & price movement
  'trend-up':       'M3 17l5-5 4 4 9-9',
  'analyze':        'M4 20V10M9.5 20V4M15 20v-7M21.5 8.5a3 3 0 11-6 0 3 3 0 016 0zM20.7 10.7L22 12',
  'grow':           'M3 17l6-6 4 4 8-8M14 7h7v7',
  'trend-down':     'M3 7l5 5 4-4 9 9',
  'bar-chart':      'M3 18V13M7 18V8M11 18V4M15 18V10M19 18V6',
  'arrow-up':       'M12 19V5M5 12l7-7 7 7',
  'arrow-down':     'M12 5v14M5 12l7 7 7-7',
  'arrow-ne':       'M7 17L17 7M7 7h10v10',
  // Asset classes
  'building':       'M3 21h18M5 21V9l7-6 7 6v12M9 21v-6h6v6',
  'bank':           'M3 21h18M4 10h16M4 21V10M20 21V10M2 10l10-8 10 8M7 21v-5h4v5M13 21v-5h4v5',
  // Finance
  'target':         'M22 12A10 10 0 012 12m20 0A10 10 0 002 12M17 12A5 5 0 017 12m10 0A5 5 0 007 12M12 10v4M10 12h4',
  'lock':           'M7 11V7a5 5 0 0110 0v4M5 11h14a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2v-7a2 2 0 012-2z',
  'unlock':         'M7 11V7a5 5 0 0110 0M5 11h14a2 2 0 012 2v7a2 2 0 01-2 2H5a2 2 0 01-2-2v-7a2 2 0 012-2z',
  'bell':           'M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 003.4 0',
  'lightbulb':      'M9 21h6M12 3a6 6 0 016 6c0 2.8-1.5 5.3-3 6.5H9C7.5 14.3 6 11.8 6 9a6 6 0 016-6z',
  'gauge':          'M5 19.5A9 9 0 0119 19.5M12 12L9 9M12 12m-2 0a2 2 0 104 0 2 2 0 00-4 0',
  'scale':          'M16 20h4M4 20h4M6 20v-4M18 20v-4M12 4v4M3 12c0-2.5 1.8-4.5 4-5l5 5 5-5c2.2.5 4 2.5 4 5',
  // Signals / flows
  'pulse':          'M2 12h4l3-8 4 16 3-8h6',
  'flow':           'M5 7l14 0M5 12l14 0M5 17l14 0M17 4l4 3-4 3M17 9l4 3-4 3M17 14l4 3-4 3',
  'exchange':       'M17 4h4v4M21 4L9 16M7 20H3v-4M3 20l12-12',
  'antenna':        'M4.9 4.9l3.5 3.5M19.1 19.1l-3.5-3.5M4.9 19.1l3.5-3.5M19.1 4.9l-3.5 3.5M12 12m-3 0a3 3 0 106 0 3 3 0 00-6 0M12 6V2M12 22v-4',
  // Sentiment (abstract geometric — no emoji faces)
  'smile':          'M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01M12 2a10 10 0 100 20A10 10 0 0012 2z',
  'meh':            'M8 15h8M9 9h.01M15 9h.01M12 2a10 10 0 100 20A10 10 0 0012 2z',
  'frown':          'M8 17s1.5-2 4-2 4 2 4 2M9 9h.01M15 9h.01M12 2a10 10 0 100 20A10 10 0 0012 2z',
  // UI
  'sun':            'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M12 8a4 4 0 100 8 4 4 0 000-8z',
  'moon':           'M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z',
  'sliders':        'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  'search':         'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35',
  'globe':          'M12 2a10 10 0 100 20A10 10 0 0012 2zM2 12h20M12 2a15.3 15.3 0 010 20M12 2a15.3 15.3 0 000 20',
  'map':            'M1 6v16l7-4 8 4 7-4V2l-7 4-8-4-7 4zM8 2v16M16 6v16',
  'grid':           'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  'thermometer':    'M14 14.76V3.5a2.5 2.5 0 00-5 0v11.26A4.5 4.5 0 1014 14.76z',
  'droplet':        'M12 2c-3.6 5-6 8.3-6 11a6 6 0 0012 0c0-2.7-2.4-6-6-11z',
  'mic':            'M12 1a4 4 0 014 4v6a4 4 0 01-8 0V5a4 4 0 014-4zM8 17a6 6 0 0012 0M12 23v-4',
  'camera':         'M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2zM12 17a4 4 0 100-8 4 4 0 000 8z',
  'folder':         'M3 7a2 2 0 012-2h3.9l2 2H19a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7z',
  'calendar':       'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z',
  'trash':          'M4 6h16M9 6V4h6v2M10 11v6M14 11v6M5 6l1 14a2 2 0 002 2h8a2 2 0 002-2l1-14',
  'share':          'M4 12v8a1 1 0 001 1h14a1 1 0 001-1v-8M16 6l-4-4-4 4M12 2v13',
  'clipboard':      'M9 2H7a2 2 0 00-2 2v16a2 2 0 002 2h10a2 2 0 002-2V4a2 2 0 00-2-2h-2M9 2a1 1 0 001 1h4a1 1 0 001-1M9 2a1 1 0 000-2h6a1 1 0 000 2',
  'graduation':     'M22 10L12 5 2 10l10 5 10-5zM6 12v5c0 2.5 2.7 4 6 4s6-1.5 6-4v-5',
  'award':          'M12 8a5 5 0 100 10 5 5 0 000-10M8 15.7V22l4-2 4 2v-6.3M12 2v2',
  'news':           'M4 22h16a2 2 0 002-2V7l-5-5H4a2 2 0 00-2 2v16a2 2 0 002 2zM14 2v5h5M8 12h8M8 16h5',
  'notes':          'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M8 13h8M8 17h6',
  'diamond':        'M12 2L22 12 12 22 2 12 12 2z',
  'banknote':       'M3 6h18a1 1 0 011 1v10a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5M6 9.5h.01M18 14.5h.01',
  'zap':            'M13 2L3 14h9l-1 8 10-12h-9l1-8z',
  'warning':        'M10.3 4.5L2 19h20L13.7 4.5a2 2 0 00-3.4 0zM12 9v5M12 17v.5',
  'volume-chart':   'M18 3v18M14 8v13M10 13v8M6 16v5M2 19v2',
  'phone':          'M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6 19.8 19.8 0 01-3.1-8.7A2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1.1.4 2.1.7 3.1a2 2 0 01-.4 2.1L8 10.2a16 16 0 006 6l1.3-1.3a2 2 0 012-.4c1 .3 2 .5 3.1.7a2 2 0 011.7 2z',
  // Security & protection
  'shield':         'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  'shield-check':   'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4',
  'key':            'M7.5 15.5m-5.5 0a5.5 5.5 0 1011 0 5.5 5.5 0 10-11 0M21 2l-9.6 9.6M15.5 7.5l3 3L22 7l-3-3',
  // Growth & hype
  'rocket':         'M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2a2.12 2.12 0 00-3-3zM12 15l-3-3a22 22 0 014-6 12.9 12.9 0 016-3 12.9 12.9 0 01-3 6 22 22 0 01-6 4M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5',
  'flame':          'M8.5 14.5A2.5 2.5 0 0011 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 11-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 002.5 2.5z',
  'sprout':         'M7 20h10M12 20V9M12 9C12 5.5 9.5 3 6 3c0 3.5 2.5 6 6 6M12 9c0-2.5 2-4.5 5-4.5 0 2.5-2 4.5-5 4.5',
  'sparkles':       'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 4v3M20.5 5.5h-3M5 18v2M6 19H4',
  // Rank & reward
  'crown':          'M2 18h20M4 18l-1.5-9 5.5 4L12 5l4 8 5.5-4L20 18z',
  'trophy':         'M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM7 4H4v2a3 3 0 003 3M17 4h3v2a3 3 0 01-3 3',
  'star':           'M12 2l3 6.5 7 .9-5.1 4.8 1.3 7L12 18l-6.5 3.2 1.3-7L2 9.4l7-.9z',
  // Asset classes & money
  'home':           'M3 10.5L12 3l9 7.5M5 9.5V21h14V9.5M9 21v-6h6v6',
  'coins':          'M8 8m-6 0a6 6 0 1012 0 6 6 0 10-12 0M18.1 10.4A6 6 0 1110.3 18M6 6h1v4M6 10h2',
  'wallet':         'M20 12V8a2 2 0 00-2-2H5a2 2 0 010-4h13v4M2 6v12a2 2 0 002 2h14a2 2 0 002-2v-4h-6a2 2 0 010-4h6M16 12h.01',
  'gift':           'M20 12v9a1 1 0 01-1 1H5a1 1 0 01-1-1v-9M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 010-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 000-5C13 2 12 7 12 7z',
  // AI & intelligence
  'cpu':            'M6 6h12v12H6zM9 9h6v6H9M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3',
  'brain':          'M9.5 2A2.5 2.5 0 007 4.5 2.5 2.5 0 005.5 9 2.5 2.5 0 004 13.5 2.5 2.5 0 006 18a2.5 2.5 0 004.5 1.5V4.5A2.5 2.5 0 009.5 2zM14.5 2A2.5 2.5 0 0117 4.5 2.5 2.5 0 0118.5 9 2.5 2.5 0 0120 13.5 2.5 2.5 0 0118 18a2.5 2.5 0 01-4.5 1.5',
  // Time
  'clock':          'M12 2a10 10 0 100 20A10 10 0 0012 2zM12 6v6l4 2',
  'hourglass':      'M6 2h12M6 22h12M6 2c0 4 3 6 6 10M18 2c0 4-3 6-6 10M6 22c0-4 3-6 6-10M18 22c0-4-3-6-6-10',
  // Devices & transfer
  'monitor':        'M3 4h18a1 1 0 011 1v11a1 1 0 01-1 1H3a1 1 0 01-1-1V5a1 1 0 011-1zM8 21h8M12 17v4',
  'upload':         'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 9l5-5 5 5M12 4v12',
  'download':       'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3',
  'package':        'M21 8l-9-5-9 5v8l9 5 9-5V8zM3 8l9 5 9-5M12 22V13',
  'link':           'M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.5 1.5M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.5-1.5',
  // Misc
  'refresh':        'M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0114.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0020.5 15',
  'ruler':          'M3 15L15 3l6 6L9 21zM7.5 10.5l2 2M11 7l2 2M14.5 10.5l2 2',
  'waves':          'M2 6c1.5 0 1.5 1.5 3 1.5S6.5 6 8 6s1.5 1.5 3 1.5S12.5 6 14 6s1.5 1.5 3 1.5S18.5 6 20 6M2 12c1.5 0 1.5 1.5 3 1.5S6.5 12 8 12s1.5 1.5 3 1.5S12.5 12 14 12s1.5 1.5 3 1.5S18.5 12 20 12M2 18c1.5 0 1.5 1.5 3 1.5S6.5 18 8 18s1.5 1.5 3 1.5S12.5 18 14 18s1.5 1.5 3 1.5S18.5 18 20 18',
  'whale':          'M2 12c0-3 2.5-5.5 5.5-5.5h2.5A6.5 6.5 0 0116.5 13c0 1.5 1.2 2.7 2.7 2.7.8 0 1.5-.3 2-.9M2 12c0 3 2.5 5 6 5M7.5 10.5h.01M18.5 6.5c.5-1 1.5-1.3 1.5-1.3',
  'compass':        'M12 2a10 10 0 100 20A10 10 0 0012 2zM16 8l-2.5 5.5L8 16l2.5-5.5z',
  'book':           'M4 19.5A2.5 2.5 0 016.5 17H20V2H6.5A2.5 2.5 0 004 4.5zM4 19.5A2.5 2.5 0 006.5 22H20',
  'eye':            'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6z',
  'plus':           'M12 5v14M5 12h14',
  'minus':          'M5 12h14',
  'siren':          'M7 18v-6a5 5 0 0110 0v6M5 21h14M12 3v2M4.2 6.2l1.4 1.4M19.8 6.2l-1.4 1.4',
  'check':          'M20 6L9 17l-5-5',
  'x':              'M18 6L6 18M6 6l12 12',
  'info':           'M12 2a10 10 0 100 20 10 10 0 000-20M12 11v5M12 7h.01',
  'message':        'M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8z',
  'mail':           'M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zM22 6l-10 7L2 6',
  'snowflake':      'M12 2v20M2 12h20M5.5 5.5l13 13M18.5 5.5l-13 13',
  'edit':           'M12 20h9M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4z',
  'arrow-left':     'M19 12H5M11 6l-6 6 6 6',
  'arrow-right':    'M5 12h14M13 6l6 6-6 6',
  // Zakat. The crescent is not decoration here: zakat's whole timing system is
  // lunar — the hawl is one Hijri year — so the moon is the calendar the
  // feature runs on. It is also the only Islamic mark in the set that stays
  // legible at 16px.
  'crescent':       'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  // Zakat: hand giving coins — the core meaning of zakat (obligatory charity).
  'zakat':          'M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79zM17 5l1 3M15.5 4.5v3M18.5 4.5v3',
}

function Icon({ name, size = 16, className = '', style }) {
  const d = PATHS[name]
  if (!d) return null
  return (
    <svg
      width={size} height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

export default memo(Icon)
