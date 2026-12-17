import { useEffect, useState } from 'react'

// Recharts, loaded after the dashboard's first frame instead of before it.
//
// Dashboard.jsx used to import recharts statically. A lazy route's static
// imports are part of the route: the browser had to download the charts chunk
// (~440 KB minified, ~117 KB gzip — the largest file the app ships) and
// evaluate it before a single line of the dashboard could run, so the
// greeting, the totals and the holdings list all waited on a library that
// only draws three cards further down the page.
//
// Now the dashboard renders at once and the charts fill in a moment later,
// each behind a placeholder of its exact height so nothing shifts.
//
// The module object is handed back whole and its components are used as they
// are. Wrapping each one in React.lazy would not work: a recharts chart finds
// its <XAxis>, <Area>, <Tooltip>… by checking its children's element types,
// and a lazy wrapper is a different type.

let loaded = null
let pending = null

/** Start (or join) the download; resolves to the recharts module. */
export function loadRecharts() {
  if (!pending) {
    pending = import('../dashboardCharts').then((m) => (loaded = m))
    // A failed fetch (offline, a deploy swapped the chunk) must not stick:
    // the next mount tries again.
    pending.catch(() => { pending = null })
  }
  return pending
}

/**
 * The recharts module, or null until it has loaded. Nothing is fetched while
 * `wanted` is false, so a page with no chart to draw never pays for it.
 */
export function useRecharts(wanted = true) {
  const [mod, setMod] = useState(loaded)
  useEffect(() => {
    if (mod || !wanted) return undefined
    let live = true
    loadRecharts().then((m) => { if (live) setMod(m) }, () => {})
    return () => { live = false }
  }, [mod, wanted])
  return mod
}
