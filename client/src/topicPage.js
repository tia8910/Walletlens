// The search landing pages (/add-holdings-by-voice, /ar/free-net-worth-tracker…)
// each ship their own article in the HTML, and all of them mount Landing.jsx.
// React used to wipe that article and show every one of them the same generic
// headline, so to a search engine that runs scripts they were nine copies of a
// single page. This keeps each page's own words on it.
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

const norm = (p) => p.replace(/\/+$/, '') || '/'
let shipped = null

/** Splits a page's <main> into its headline, its first paragraph and the rest. */
export function readTopic(doc, path) {
  const main = doc?.querySelector?.('#prerender-content main')
  const h1 = main?.querySelector('h1')
  if (!h1) return null
  const copy = main.cloneNode(true)
  copy.querySelector('h1').remove()
  const lead = copy.querySelector('p')
  // A lead that carries links stays in the article, where they can be followed.
  const plain = lead && !lead.querySelector('a')
  if (plain) lead.remove()
  return { path: norm(path), title: h1.textContent.trim(), lead: plain ? lead.textContent.trim() : '', html: copy.innerHTML, rtl: norm(path).startsWith('/ar/') }
}

/** Call before React mounts: rendering clears the shipped article. */
export function captureTopic() {
  try { shipped = readTopic(document, window.location.pathname) } catch { shipped = null }
}

/** This page's own article, or null on the home page and until it is loaded. */
export function useTopicPage() {
  const path = norm(useLocation().pathname)
  const [topic, setTopic] = useState(() => (shipped?.path === path && path !== '/' ? shipped : null))
  useEffect(() => {
    if (path === '/' || topic?.path === path) return undefined
    if (shipped?.path === path) { setTopic(shipped); return undefined }
    // Reached by an in-app link: the article is in that page's own HTML.
    let live = true
    fetch(`${path}/`).then(r => (r.ok ? r.text() : '')).then(html => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      // The offline shell answers any address with the home page.
      const canon = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || ''
      if (live && canon.replace(/\/+$/, '').endsWith(path)) { setTopic(readTopic(doc, path)); document.title = doc.title }
    }).catch(() => {})
    return () => { live = false }
  }, [path, topic])
  return topic?.path === path ? topic : null
}
