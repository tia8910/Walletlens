// Turns a finished build into the farewell build for walletlenslive.pages.dev,
// the first address the site had. Search engines still hold that copy instead
// of walletlens.live. Run by .github/workflows/retire-old-site.yml.
//
// A portfolio is stored per web address, so somebody who used the old one has
// their holdings THERE. Redirecting everything would lock them out. So:
//   articles and landing pages   301 to the same page on walletlens.live
//   the app (/dashboard, …)      untouched, and still opens their portfolio
//   the home page                sends new visitors on, and shows anyone with
//                                a saved portfolio how to move it
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIVE = 'https://walletlens.live'
const FAMILIES = ['blog', 'learn', 'vs', 'track', 'calculator', 'price', 'ar', 'fr', 'es', 'de', 'it']
// Pages in the sitemap that are also app screens holding the visitor's data.
const APP = new Set(['/', '/vision', '/zakat-calculator'])

export function redirectRules(sitemap) {
  const paths = [...sitemap.matchAll(/<loc>https:\/\/walletlens\.live([^<]*)<\/loc>/g)].map(m => m[1].replace(/\/$/, '') || '/')
  const single = paths.filter(p => !APP.has(p) && !FAMILIES.some(f => p.startsWith(`/${f}/`)))
  return [
    ...single.flatMap(p => [`${p} ${LIVE}${p}/ 301`, `${p}/ ${LIVE}${p}/ 301`]),
    ...FAMILIES.map(f => `/${f}/* ${LIVE}/${f}/:splat 301`),
    ...['/sitemap.xml', '/rss.xml', '/llms.txt', '/llms-full.txt'].map(p => `${p} ${LIVE}${p} 301`),
  ]
}

export const homePage = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WalletLens has moved to walletlens.live</title>
<meta name="description" content="WalletLens now lives at walletlens.live.">
<link rel="canonical" href="${LIVE}/">
<script>
// Only an address with nothing saved is sent on.
try {
  var rows = JSON.parse(localStorage.getItem('crypto_tracker_transactions') || '[]')
  if (!(rows && rows.length)) location.replace('${LIVE}/' + location.search + location.hash)
} catch (e) { /* unreadable: show the page and let the visitor choose */ }
</script>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0b0d;color:#f5f6f7;font:17px/1.6 system-ui,sans-serif}main{max-width:34rem;padding:2rem}a.b{display:block;text-align:center;padding:.9rem 1.2rem;margin:.7rem 0;border-radius:14px;background:#10b981;color:#04140d;font-weight:700;text-decoration:none}a.g{background:#1b1e24;color:#f5f6f7}li{margin:.4rem 0}</style>
</head><body><main>
<h1>WalletLens has moved</h1>
<p>The new address is <a href="${LIVE}/" style="color:#34d399">walletlens.live</a>. You have a portfolio saved at this old address. It is safe, and it stays on this device until you move it.</p>
<ol><li>Open your portfolio here and go to Settings, then Backup.</li><li>Copy the backup code.</li><li>Open walletlens.live, go to Settings, then Backup, and paste it.</li></ol>
<a class="b" href="/dashboard">Open my portfolio here</a>
<a class="b g" href="${LIVE}/dashboard">Go to walletlens.live</a>
</main></body></html>
`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
  if (!existsSync(resolve(dist, 'tour/index.html'))) throw new Error('Build first')
  const rules = redirectRules(readFileSync(resolve(dist, 'sitemap.xml'), 'utf8'))
  writeFileSync(resolve(dist, '_redirects'), rules.join('\n') + '\n' + readFileSync(resolve(dist, '_redirects'), 'utf8'))
  writeFileSync(resolve(dist, 'tour/index.html'), homePage())
  console.log(`${rules.length} redirects to ${LIVE}`)
}
