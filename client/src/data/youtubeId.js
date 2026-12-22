// The 11 character id from a YouTube link of any shape, or from a bare id.
//
// Its own module, not part of academyVideos.js, because VideoThumb needs it
// and VideoThumb is on Home (LatestLesson). A static import of the catalog
// from there pulled the whole Academy catalog — every lesson's text in every
// language — into the Dashboard's critical path, defeating LatestLesson's
// deliberate dynamic import of it. academyVideos.js re-exports this.
export function youtubeId(link) {
  const s = String(link || '').trim()
  if (/^[\w-]{11}$/.test(s)) return s
  const m = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(s)
  return m ? m[1] : ''
}
