// Speculative page-chunk prefetching, done safely.
//
// App.jsx warms the next likely pages while the browser is idle. Two things
// went wrong with how it did that:
//
// 1. It read `requestIdleCallback` as a bare global. Where the browser does
//    not define it (Safari), that is a ReferenceError thrown from an effect in
//    the root component, and the whole app rendered "Something went wrong" on
//    every route. Feature-detect with `typeof`, never a bare read.
//
// 2. It prefetched unconditionally. From the landing page that is Dashboard,
//    the charts, Transactions, Coach, Blog and Academy: well over a megabyte of
//    JavaScript fetched for pages the visitor may never open. On a phone with
//    Data Saver on, or on a 2G/3G link, that spends the user's data and
//    competes with the page they are actually looking at. Prefetching is an
//    optimisation; skip it whenever the connection says it is not wanted.

const SLOW = /(^|-)2g$|^3g$/

/** Whether speculative downloads are welcome on this connection. */
export function canPrefetch(nav = typeof navigator !== 'undefined' ? navigator : undefined) {
  const c = nav && nav.connection
  if (!c) return true
  if (c.saveData) return false
  return !SLOW.test(String(c.effectiveType || ''))
}

/**
 * Run `fn` when the browser is idle (or after `timeout` ms where idle
 * callbacks are not supported). Returns a function that cancels it.
 */
export function onIdle(fn, timeout = 2000) {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout })
    return () => { if (typeof cancelIdleCallback === 'function') cancelIdleCallback(id) }
  }
  const id = setTimeout(fn, timeout)
  return () => clearTimeout(id)
}

/**
 * Schedule each loader on idle, in order, if the connection allows it.
 * Loader failures are swallowed: a prefetch that fails costs nothing, the real
 * navigation will retry. Returns a function that cancels whatever has not run.
 */
export function prefetchOnIdle(loaders, nav) {
  if (!loaders.length || !canPrefetch(nav)) return () => {}
  const cancels = loaders.map(([load, timeout]) =>
    onIdle(() => { try { Promise.resolve(load()).catch(() => {}) } catch { /* ignore */ } }, timeout))
  return () => cancels.forEach(c => c())
}
