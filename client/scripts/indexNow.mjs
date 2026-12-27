// Tells IndexNow (Bing, Yandex, Seznam, Naver and others) which pages changed.
// Run by deploy-site.yml after a publish. It sends page addresses, nothing else.
//   node scripts/indexNow.mjs [days]     pages whose content changed in the last `days` (2)
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const KEY = 'e48330edc48078753d4071454ab38167' // public by design: the key file is served at /<key>.txt
export function changedSince(sitemap, since) {
  return [...sitemap.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)/g)].filter(m => m[2] >= since).map(m => m[1])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const days = Number(process.argv[2]) || 2
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)
  const urlList = changedSince(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../dist/sitemap.xml'), 'utf8'), since)
  if (!urlList.length) { console.log('No pages changed since', since); process.exit(0) }
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: 'walletlens.live', key: KEY, keyLocation: `https://walletlens.live/${KEY}.txt`, urlList }),
  })
  console.log(`IndexNow: ${urlList.length} pages, HTTP ${res.status}`)
  if (!res.ok) process.exit(1)
}
