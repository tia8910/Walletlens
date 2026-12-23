// Core backup logic for the Backup panel. Pure functions, no React.
//
// 'qrcode' is dynamically imported (not a top-level import) below: this file
// is reachable from code that runs on every app open, so a static import here would pull the QR encoder into the
// main bundle for everyone — defeating the `qr-libs` manualChunks split and
// Dashboard's own _loadQrBackup() lazy-load, which exist specifically to keep
// it out of the common path.

import { txKey } from './data/storage'

// Everything that makes up someone's profile, as a single alias -> key table.
//
// This is the ONE list. It used to be three: BACKUP_KEYS (used only by the
// legacy restore path) plus an `OPT` map written out by hand in both
// generateBackupCode and applyBackupCode. Three lists that had to agree, so of
// course they drifted, and Goals, the watchlist, risk budgets and the P&L
// baseline were being dropped on every restore with no error and no warning.
// Both paths now iterate this table, so a field added here is automatically
// written and read.
//
// The short aliases keep the QR payload small. EXISTING ALIASES MUST NEVER
// CHANGE MEANING: codes already in the wild are decoded with this table.
export const BACKUP_FIELDS = {
  // ── Portfolio ────────────────────────────────────────────────────────────
  // Note: one transactions store holds every asset class, not just coins.
  // Stocks, metals, cash and real estate are all rows in it. The key is legacy.
  ct: 'crypto_tracker_coin_targets',
  cn: 'crypto_tracker_coin_notes',
  mp: 'crypto_tracker_manual_prices',
  ex: 'crypto_tracker_exchanges',
  // Migrations key off this. Restoring data without it can leave a newer
  // snapshot being re-migrated by an older device.
  sv: 'crypto_tracker_schema_version',
  // Transactions deleted on any device, so a sync merge does not bring them back.
  td: 'crypto_tracker_tx_deleted',
  // ── Zakat ────────────────────────────────────────────────────────────────
  // The hawl start date is the one piece of state in the whole feature that
  // cannot be recomputed: it records the day this person's wealth first
  // reached nisab. Losing it on a device migration silently restarts their
  // zakat year, which moves the date they owe on. The madhhab choices and the
  // per-holding intents are equally theirs — a restored device that reverts
  // to the defaults is quietly answering a religious question for them.
  zh: 'wl_zakat_hawl',
  zs: 'wl_zakat_settings',
  zi: 'wl_zakat_intents',
  // Whether zakat is shown at all. A restored device should not resurface a
  // feature this person turned off, nor hide one they turned on.
  zo: 'wl_zakat_on',

  // ── Goals and planning ───────────────────────────────────────────────────
  gl: 'wl_goals',
  vb: 'vision_buckets',
  vi: 'crypto_tracker_next_vision_id',
  rb: 'wl_risk_budgets',
  // Baseline the daily P&L is measured against. Lose it and the new device
  // reports a fictional gain on first open.
  pb: 'wl_portfolio_baseline',

  // ── Watchlist and alerts ─────────────────────────────────────────────────
  wt: 'wl_watchlist',
  wa: 'wl_watchlist_alerts',
  // Id counters travel with the records they number, or restored alerts
  // collide with ones created later on the new device.
  ai: 'wl_alert_id',
  aq: 'wl_wl_alert_seq',

  // ── Preferences ──────────────────────────────────────────────────────────
  st: 'wl_settings',
  cv: 'wl_card_vis',
  th: 'wl_theme',
  md: 'wl_mode',
  lg: 'wl_lang',
  hv: 'crypto_tracker_hide_values',
  it: 'wl_interests',
  iu: 'wl_interests_done',
  na: 'wl_native_assets',
  // Which push channels the user wants and how big a move is worth a buzz.
  // A considered choice, not device state: someone who turned the daily brief
  // on and the come-back nudges off should not have to say so again on a new
  // phone. The push subscription itself is device-bound and stays behind — the
  // new device registers its own and sends these prefs up with it.
  np: 'wl_push_prefs',

  // "I turned notifications off." Backed up for the same reason as the channel
  // prefs, and load-bearing: without it, restoring on a new phone hands the
  // auto-enable path a clean slate and switches push back on for someone who
  // deliberately switched it off.
  no: 'wl_push_optout',

  // ── Subscriptions the user opted into ────────────────────────────────────
  we: 'wl_weekly_email',
  bs: 'wl_backup_sub',

  // ── Portfolio Guardian ───────────────────────────────────────────────────
  // Including these means restoring a backup on a new device recovers the SAME
  // Guardian registration, so a lost phone doesn't leave the dead-man's switch
  // stranded (it can be reset/cancelled again).
  gd: 'wl_guardian',
  gi: 'wl_guardian_device_id',
}

// The transactions, wallets and their id counters travel in dedicated payload
// slots rather than the alias table, because the v3 format compacts them.
const CORE_KEYS = [
  'crypto_tracker_transactions',
  'crypto_tracker_wallets',
  'crypto_tracker_next_tx_id',
  'crypto_tracker_next_wallet_id',
  'crypto_tracker_next_ex_id',
]

/** Every key a restore may write. Also the allowlist for legacy WL1/WL2 codes. */
export const BACKUP_KEYS = [...CORE_KEYS, ...Object.values(BACKUP_FIELDS)]

// Deliberately excluded, with the reason. Kept as a list rather than a comment
// so it can be asserted against in tests: a new key must be classified one way
// or the other, not forgotten.
export const DEVICE_ONLY_KEYS = [
  'wl_academy_watched',  // lessons watched on this device; small, and rebuilt by watching
  'wl_academy_pos',      // where each long film was left, to resume it
  'wl_academy_rate',     // the lesson player's playback speed
  // The bell's inbox and what it has imported: a history of what this device
  // was told, and the smart alerts it fired, which it reads from.
  'wl_notif_inbox',
  'wl_notif_imported',
  'wl_smart_alerts',
  // Bybit offer: the site's on/off switch as last read, and when the strip
  // under the holdings was dismissed on this device.
  'wl_offers_remote',
  'wl_bybit_strip_hidden_until',
  'wl_bybit_bonus',
  'wl_bybit_ends',
  'wl_bybit_popup',
  // The currency last chosen on the trade ticket: a typing preference.
  'wl_trade_cur',
  // When the Rate WalletLens card was dismissed or used, on this device.
  'wl_rate_card',
  // A WebAuthn credential is bound to the device that created it. Restoring it
  // elsewhere gives a credential that cannot authenticate, and restoring the
  // "enabled" flag without a usable credential can lock someone out of their
  // own portfolio. Both stay put; the new device enrolls its own.
  'wl_biometric_cred',
  'wl_biometric_enabled',
  'wl_biometric_unlocked',
  // Operator secret, never user data.
  'wl_admin_mail_token',
  // Rollback buffer for the last import. Restoring it would offer to undo an
  // import that happened on a different device.
  'crypto_tracker_pre_import_snapshot',
  // How far through the first-run welcome flow this device got. A position in
  // a flow, not a fact about the portfolio — restoring it would drop a new
  // device back onto slide 3 of an introduction it never started.
  'wl_welcome_step_v2', 'wl_welcome_draft',
  // Whether this device has had its one welcome notification. A property of
  // the install, not of the portfolio: a new device has not been welcomed and
  // should be.
  'wl_push_welcomed',
  // UI, session and scheduling state. Harmless to lose, noise to carry.
  'wl_active_tab', 'wl_assistant_fab_pos', 'wl_assistant_history',
  'wl_tour_done_v2', 'wl_vision_explained', 'wl_vision_visited',
  'wl_last_visit', 'wl_streak', 'wl_engagement_ts', 'wl_daily_notif_date',
  'wl_guessr_hs', 'wl_sfx_enabled', 'wl_chunk_retry',
  'wl_target_reached_fired', 'wl_portfolio_notify_ts', 'wl_guardian_remind_ts',
  // Screen effects. Whether they are on, and whether they make a sound, are
  // properties of the phone rather than of the portfolio — a tablet left on
  // silent should not inherit a handset's choice.
  //
  // wl_fx_state is deliberately not carried either. It holds the day already
  // celebrated and the running all-time high, and both re-seed from the
  // current value on the new device's first refresh. Restoring an old
  // high-water mark would announce a stale record; restoring an old day
  // marker would swallow the new device's first-open burst.
  'wl_fx_settings', 'wl_fx_state',
  // Derived from wl_zakat_hawl and the current prices on every render, and
  // read by the push registration. The restored hawl regenerates it on the
  // new device's first visit to the calculator.
  'wl_zakat_due',
  // Which currency the calculator displays in. A screen preference, like the
  // rest of the display settings that stay with the device.
  'wl_zakat_currency',
  // Marks THIS install as running inside the Android app. Carrying it to a
  // browser would make the site think it was the app.
  'wl_native',
  // Push bookkeeping tied to this device's own subscription: the cached ticker
  // list last sent to the push server, and when it was last told the app was
  // opened. Both are re-derived on the new device's first dashboard load, and
  // carrying the heartbeat across would tell the server a device it has never
  // heard from was recently active.
  'wl_push_watch', 'wl_push_seen_ts',
  // Google Drive state, all of it device-scoped.
  //
  // wl_drive_data_key is the one that matters: it decrypts the Drive backup.
  // A backup code carries the whole portfolio, so putting the key inside one
  // would ship the lock next to the door — and the QR/text code is not always
  // encrypted. A new device re-derives it from the passphrase on restore,
  // which is the intended and only path.
  //
  // The rest is bookkeeping about this device's own uploads: the wrapped key
  // block already lives inside the Drive file, the file id is re-found by
  // findBackup(), and the hash and timestamps describe uploads this device
  // made. Restoring them elsewhere would have a fresh device claiming it had
  // already backed up.
  'wl_drive_data_key', 'wl_drive_wrap', 'wl_drive_file_id',
  'wl_drive_last_hash', 'wl_drive_backup_at', 'wl_drive_remote_at',
  // A live OAuth bearer token. It belongs to this device and this hour, and
  // putting it in a backup would hand Drive access to anyone who ever sees
  // the code.
  'wl_drive_token',
  // A refresh token, so the same reasoning as the bearer token above applies
  // and applies for longer: it does not expire in an hour.
  'wl_drive_refresh',
  // Whether this device had to relay Drive calls through the site because it
  // could not reach googleapis.com itself. A fact about one network, and
  // restoring it onto a phone with a working connection would route that
  // phone's Drive traffic through a hop it does not need.
  'wl_drive_relay_until',
]

// ── Compression helpers (WL3/WL2 format) ──────────────────────────────────
async function gzipB64(str) {
  if (!window.CompressionStream) return null
  const bytes = new TextEncoder().encode(str)
  const cs = new CompressionStream('gzip')
  const w = cs.writable.getWriter(); w.write(bytes); w.close()
  const chunks = []; const r = cs.readable.getReader()
  while (true) { const { done, value } = await r.read(); if (done) break; chunks.push(value) }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let off = 0; for (const c of chunks) { out.set(c, off); off += c.length }
  let s = ''; out.forEach(b => s += String.fromCharCode(b))
  return btoa(s)
}

async function gunzipB64(b64) {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const ds = new DecompressionStream('gzip')
  const w = ds.writable.getWriter(); w.write(bytes); w.close()
  const chunks = []; const r = ds.readable.getReader()
  while (true) { const { done, value } = await r.read(); if (done) break; chunks.push(value) }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let off = 0; for (const c of chunks) { out.set(c, off); off += c.length }
  return new TextDecoder().decode(out)
}

// ── utf8-safe base64 fallback (WL1 format) ────────────────────────────────
function b64encode(str) { return btoa(unescape(encodeURIComponent(str))) }
function b64decode(str) { return decodeURIComponent(escape(atob(str))) }

// WL3 format — compact parsed objects, coin_image stripped (re-fetched on load),
// empty optional fields omitted. Avoids the double-encoding of WL2.
/**
 * Everything worth backing up, WITHOUT the wall-clock stamp.
 *
 * Split out because two callers need the same bytes for opposite reasons: the
 * backup itself wants a timestamp in it, and change detection cannot have one.
 * generateBackupCode() used to be the only entry point, and it put
 * `ts: Date.now()` in the payload, so it returned a different string on every
 * call. Everything downstream that hashed that string to ask "has anything
 * changed?" got yes, forever:
 *
 *   • autoBackup()'s "unchanged, skip" branch never once matched, so every
 *     connected device re-uploaded the whole encrypted backup on every sweep.
 *   • autoRestore() read the device as having unsaved edits every time, so it
 *     decided 'conflict' and never pulled another device's trade down.
 *
 * The stamp is still in the file, because applyBackupCode() reads it back to
 * tell people when the backup was made.
 */
async function buildSnapshot() {
  const txsRaw = localStorage.getItem('crypto_tracker_transactions')
  const wsRaw  = localStorage.getItem('crypto_tracker_wallets')
  const txs = txsRaw ? JSON.parse(txsRaw) : []
  const ws  = wsRaw  ? JSON.parse(wsRaw)  : []

  const compactTxs = txs.map(tx => {
    // eslint-disable-next-line no-unused-vars
    const { coin_image, ...rest } = tx
    const out = { ...rest }
    if (!out.exchange)                     delete out.exchange
    if (!out.notes)                        delete out.notes
    if (!out.fee && out.fee !== 0)         delete out.fee
    if (out.fee === 0)                     delete out.fee
    if (!out.category || out.category === 'crypto') delete out.category
    return out
  })

  const payload = { v: 3, txs: compactTxs, ws }

  const wId = localStorage.getItem('crypto_tracker_next_wallet_id')
  const tId = localStorage.getItem('crypto_tracker_next_tx_id')
  const eId = localStorage.getItem('crypto_tracker_next_ex_id')
  if (wId || tId || eId) payload.ids = { w: wId || '1', t: tId || '1', e: eId || '1' }

  for (const [alias, key] of Object.entries(BACKUP_FIELDS)) {
    const raw = localStorage.getItem(key)
    // Most blobs are JSON; wl_guardian_device_id is a plain string — keep it raw.
    if (raw != null) { try { payload[alias] = JSON.parse(raw) } catch { payload[alias] = raw } }
  }

  return { payload, txCount: txs.length, walletCount: ws.length }
}

export async function generateBackupCode() {
  const { payload, txCount, walletCount } = await buildSnapshot()
  const json = JSON.stringify({ ...payload, ts: Date.now() })
  const compressed = await gzipB64(json)
  const code = compressed ? `WL3-${compressed}` : `WL1-${b64encode(json)}`
  return { code, txCount, walletCount }
}

/**
 * A stable string for "what this device is holding right now".
 *
 * Identical inputs give identical output, which is the entire point: it is
 * what change detection hashes. Cheaper than generateBackupCode() too, since
 * nothing is gzipped or base64'd on a path that only ever compares.
 */
export async function snapshotSignature() {
  const { payload } = await buildSnapshot()
  return JSON.stringify(payload)
}

/** Decode a v3 backup code to its payload, or null for any other format. */
async function decodeV3(raw) {
  const code = (raw || '').trim().replace(/\s+/g, '')
  if (!code.startsWith('WL3-') && !code.startsWith('WL2-')) return null
  let parsed
  try { parsed = JSON.parse(await gunzipB64(code.slice(4))) } catch { return null }
  return parsed?.v === 3 && Array.isArray(parsed.txs) ? parsed : null
}

const readJson = (k, fb) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? fb } catch { return fb } }

/**
 * Fold another device's backup into this one, keeping both sides' trades.
 *
 * Used when two devices both changed something since they last synced. The
 * old choices were to skip (the devices stopped syncing for good) or to let
 * the next upload win (the other device's trades were overwritten). Instead:
 *   - transactions are matched by when they were created, not by id, since
 *     ids are each device's own counter; a trade either side deleted stays
 *     deleted (crypto_tracker_tx_deleted); one known to both keeps this
 *     device's version;
 *   - wallets are matched by name, and the other device's wallet ids are
 *     mapped onto this device's;
 *   - settings and other data stay this device's, except anything this
 *     device has never had, which comes across.
 *
 * Returns how many transactions came in, or null when the code is not one it
 * can merge (an older format), so the caller can fall back.
 */
export async function mergeBackupCode(raw) {
  const remote = await decodeV3(raw)
  if (!remote) return null
  const DELETED = BACKUP_FIELDS.td
  const deleted = new Set([...readJson(DELETED, []), ...(Array.isArray(remote.td) ? remote.td : [])])

  const localWs = readJson('crypto_tracker_wallets', [])
  const ws = [...localWs]
  let maxW = ws.reduce((m, w) => Math.max(m, Number(w.id) || 0), 0)
  const walletMap = {}
  for (const rw of remote.ws || []) {
    const same = ws.find(w => String(w.id) === String(rw.id) && w.name === rw.name) || ws.find(w => w.name === rw.name)
    if (same) { walletMap[rw.id] = same.id; continue }
    const id = ws.some(w => String(w.id) === String(rw.id)) ? ++maxW : rw.id
    maxW = Math.max(maxW, Number(id) || 0)
    ws.push({ ...rw, id })
    walletMap[rw.id] = id
  }

  const localTxs = readJson('crypto_tracker_transactions', [])
  const seen = new Set(localTxs.map(txKey))
  const ids = new Set(localTxs.map(t => t.id))
  let maxT = localTxs.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0)
  for (const t of remote.txs) maxT = Math.max(maxT, Number(t.id) || 0)
  const txs = [...localTxs]
  let added = 0
  for (const rt of remote.txs) {
    const tx = { coin_image: '', category: 'crypto', ...rt }
    const k = txKey(tx)
    if (seen.has(k) || deleted.has(k)) continue
    seen.add(k)
    if (walletMap[tx.wallet_id] != null) tx.wallet_id = walletMap[tx.wallet_id]
    if (ids.has(tx.id)) tx.id = ++maxT
    ids.add(tx.id)
    txs.push(tx)
    added++
  }
  const kept = txs.filter(t => !deleted.has(txKey(t)))
  // Newest first, as the app stores them.
  kept.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (Number(b.id) || 0) - (Number(a.id) || 0))

  localStorage.setItem('crypto_tracker_transactions', JSON.stringify(kept))
  localStorage.setItem('crypto_tracker_wallets', JSON.stringify(ws))
  localStorage.setItem(DELETED, JSON.stringify([...deleted].slice(-2000)))
  const bump = (key, min) => {
    const cur = parseInt(localStorage.getItem(key) || '1', 10) || 1
    if (cur < min) localStorage.setItem(key, String(min))
  }
  bump('crypto_tracker_next_tx_id', Math.max(maxT + 1, parseInt(remote.ids?.t, 10) || 1))
  bump('crypto_tracker_next_wallet_id', Math.max(maxW + 1, parseInt(remote.ids?.w, 10) || 1))
  for (const [alias, key] of Object.entries(BACKUP_FIELDS)) {
    if (alias === 'td' || remote[alias] == null || localStorage.getItem(key) != null) continue
    const v = remote[alias]
    localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v))
  }
  return { added, removed: txs.length - kept.length }
}

/** Portfolio data a restore clears when the backup has none of it. */
export const REPLACE_WHEN_MISSING = ['ct', 'cn', 'mp', 'ex', 'td', 'zh', 'zi', 'gl', 'vb', 'rb', 'pb', 'wt', 'wa']

export async function applyBackupCode(raw) {
  const code = (raw || '').trim().replace(/\s+/g, '')
  if (!code) throw new Error('Paste a backup code first.')

  let json
  if (code.startsWith('WL3-') || code.startsWith('WL2-')) {
    try { json = await gunzipB64(code.slice(4)) }
    catch { throw new Error('Could not decompress backup code — make sure you copied it completely.') }
  } else {
    const b64 = code.startsWith('WL1-') ? code.slice(4) : code
    try { json = b64decode(b64) }
    catch { throw new Error('Could not decode backup code — make sure you copied it completely.') }
  }

  let parsed
  try { parsed = JSON.parse(json) } catch { throw new Error('Backup data is corrupted or incomplete.') }

  if (parsed?.v === 3) {
    if (!Array.isArray(parsed.txs)) throw new Error('Backup data is missing or corrupted.')
    const txs = parsed.txs.map(tx => ({ coin_image: '', category: 'crypto', ...tx }))
    localStorage.setItem('crypto_tracker_transactions', JSON.stringify(txs))
    localStorage.setItem('crypto_tracker_wallets', JSON.stringify(parsed.ws || []))
    if (parsed.ids) {
      if (parsed.ids.w) localStorage.setItem('crypto_tracker_next_wallet_id', String(parsed.ids.w))
      if (parsed.ids.t) localStorage.setItem('crypto_tracker_next_tx_id', String(parsed.ids.t))
      if (parsed.ids.e) localStorage.setItem('crypto_tracker_next_ex_id', String(parsed.ids.e))
    }
    let restored = 2
    for (const [alias, key] of Object.entries(BACKUP_FIELDS)) {
      if (parsed[alias] != null) {
        const v = parsed[alias]
        localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v))
        restored++
      } else if (REPLACE_WHEN_MISSING.includes(alias)) {
        // A restore REPLACES this device's data: portfolio data the backup
        // does not have is cleared, so nothing from before the restore stays
        // mixed in. Preferences (language, theme, settings) are left alone.
        localStorage.removeItem(key)
      }
    }
    return { restored, when: parsed.ts ? new Date(parsed.ts) : null }
  }

  // Legacy WL1/WL2 — data-bag of raw localStorage strings
  if (!parsed?.data || typeof parsed.data !== 'object') throw new Error('Backup data is missing or corrupted.')
  let restored = 0
  for (const [key, val] of Object.entries(parsed.data)) {
    if (BACKUP_KEYS.includes(key) && typeof val === 'string') {
      localStorage.setItem(key, val); restored++
    }
  }
  return { restored, when: parsed.ts ? new Date(parsed.ts) : null }
}

// ── QR helpers ────────────────────────────────────────────────────────────
export const QR_CHUNK = 1200

export async function makeQrDataUrl(data) {
  const { default: QRCode } = await import('qrcode')
  return QRCode.toDataURL(data, {
    errorCorrectionLevel: 'L', margin: 2, scale: 5,
    color: { dark: '#000000', light: '#ffffff' },
  }).catch(() => '')
}

// Returns [{idx, total, url}, ...]. Single-element for small codes.
export async function makeQrParts(code) {
  if (code.length <= QR_CHUNK) {
    const url = await makeQrDataUrl(code)
    return url ? [{ idx: 1, total: 1, url }] : []
  }
  const total = Math.ceil(code.length / QR_CHUNK)
  const parts = []
  for (let i = 0; i < total; i++) {
    const chunk = code.slice(i * QR_CHUNK, (i + 1) * QR_CHUNK)
    const url = await makeQrDataUrl(`WQ${i + 1}/${total}:${chunk}`)
    if (!url) return []
    parts.push({ idx: i + 1, total, url })
  }
  return parts
}
