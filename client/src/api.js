// ── Domain modules ──
// Constants, classifiers, and pure helpers live in src/data/* and are
// re-exported here so existing imports from '../api' keep working
// unchanged. New code should prefer importing directly from data/*.

// Stock price proxy URL — set this after deploying workers/stock-price/index.js
// Leave empty ('') to skip and fall through to other sources.
const STOCK_WORKER_URL = ''  // set to your deployed proxy URL after deploying

// ── Static stock price cache (served from same origin, no CORS) ──────────
// Populated every 30 min by GitHub Actions workflow (update-stock-prices.yml)
let staticStockPrices = null
let staticStockPricesTime = 0
const STATIC_PRICES_TTL = 25 * 60 * 1000 // 25 min

async function fetchStaticStockPrices() {
  const now = Date.now()
  if (staticStockPrices && now - staticStockPricesTime < STATIC_PRICES_TTL) return staticStockPrices
  try {
    const res = await fetchWithTimeout(dataUrl('stock-prices.json'), 5000)
    if (res.ok) {
      const data = await res.json()
      if (data?.prices && typeof data.prices === 'object') {
        staticStockPrices = data.prices
        staticStockPricesTime = now
        return staticStockPrices
      }
    }
  } catch { /* file not deployed yet */ }
  return null
}

// ── Optional external API keys (fallback only) ────────────────────────────
const FINNHUB_KEY = ''       // https://finnhub.io (60 req/min free)
const ALPHA_VANTAGE_KEY = '' // https://alphavantage.co (25 req/day free)

import {
  ASSET_CATEGORIES, NON_CRYPTO_CATEGORIES,
  GOLD_ID, SILVER_ID, COPPER_ID, PLATINUM_ID, STOCK_PREFIX, XSTOCK_PREFIX, FIAT_PREFIX,
  PRESET_ASSETS, POPULAR_FIAT, POPULAR_TICKERS, POPULAR_XSTOCKS, xstockBinanceSymbol,
  assetClass, isCrypto, reclassifyAsset,
} from './data/assets';
import {
  loadData as _loadData, saveData as _saveData, bumpId as _bumpId,
  runSchemaMigrations,
} from './data/storage';
import { foldBalances as _foldBalancesPure, diffHoldings } from './data/portfolio';
import { isIntlTicker, toMajorUnit, countryFromDevice, sessionOpen, usSessionOpen } from './data/markets';
import { dataUrl, voiceProxy, siteApi, PUSH_API } from './apiHosts.js'
import { loadMarketSnapshot } from './marketSnapshot.js'
import { estimatedPrices as realEstimates, RA_STORE } from './realAssets'

export {
  ASSET_CATEGORIES, NON_CRYPTO_CATEGORIES,
  GOLD_ID, SILVER_ID, COPPER_ID, PLATINUM_ID, STOCK_PREFIX, XSTOCK_PREFIX, FIAT_PREFIX,
  PRESET_ASSETS, POPULAR_FIAT, POPULAR_TICKERS, POPULAR_XSTOCKS, xstockBinanceSymbol,
  assetClass, isCrypto,
};
// Re-export the pure helper that was already named-exported here
export const foldBalances = _foldBalancesPure;
export const getCachedCoinImage = (coinId) => coinImageCache[coinId] || null;

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
// Our own server-side proxy on Deno Deploy. Allowlist-only, CORS-enabled, and
// not subject to the browser's CORS limits or per-region IP geo-blocks (e.g.
// Binance). Tried FIRST everywhere because it's the most reliable; the public
// proxies below remain as backups if the Deno service is ever unreachable.
export const DENO_PROXY = (u) => voiceProxy(u);

// Multiple CORS proxies — some networks/IPs get rate-limited or blocked by
// specific proxies, so we try several before giving up.
const CORS_PROXIES = [
  DENO_PROXY,
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
];

// Cap on simultaneous in-flight requests for the per-ticker Yahoo-via-proxy
// fallback (used when fetching a whole watchlist at once). Keeps a ~130-symbol
// pre-warm from bursting hundreds of parallel requests at free proxy hosts
// if the upstream batch sources are down.
const YAHOO_FALLBACK_CONCURRENCY = 6;
//
// `giveUpAfter` is a circuit breaker for fallback fan-outs: once that many
// items have finished and not one produced a result (`ok`), the remaining
// items are skipped (left undefined). When every source is down, item 7 of a
// 130-ticker list fails exactly like items 1–6 did; without the breaker a
// full outage cost ~1,500 doomed requests on a single page load.
async function mapWithConcurrency(items, limit, fn, { giveUpAfter = Infinity, ok = Boolean } = {}) {
  const results = new Array(items.length);
  let next = 0, done = 0, hits = 0;
  async function worker() {
    while (next < items.length) {
      if (done >= giveUpAfter && hits === 0) return;
      const i = next++;
      results[i] = await fn(items[i], i);
      done++;
      if (ok(results[i])) hits++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Per-attempt timeout for any single fetch — without this, a slow proxy
// can stall the whole pipeline for 30s+ before failing over.
// Accepts an optional external AbortSignal so callers (e.g. fetchJSONFast)
// can cancel all in-flight requests once the first one wins.
const FETCH_TIMEOUT_MS = 3000;
async function fetchWithTimeout(url, ms = FETCH_TIMEOUT_MS, externalSignal) {
  const controller = new AbortController();
  // Combine our timeout signal with any caller-supplied cancellation signal.
  // AbortSignal.any is available in Chrome 116+/Firefox 116+/Safari 17.4+ (all
  // within our esnext target). Fallback: use only the timeout controller.
  const signal = externalSignal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([controller.signal, externalSignal])
    : controller.signal;
  const t = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { signal });
  } finally {
    clearTimeout(t);
  }
}

// Fetch JSON from a URL, retrying through multiple CORS proxies if the
// direct request fails (rate-limit, CORS block, network error, or
// timeout). Returns null only if every attempt fails.
async function fetchJSON(url) {
  try {
    const res = await fetchWithTimeout(url);
    if (res.ok) return await res.json();
  } catch {}
  for (const wrap of CORS_PROXIES) {
    try {
      const res = await fetchWithTimeout(wrap(url));
      if (res.ok) return await res.json();
    } catch {}
  }
  return null;
}

// Race all CORS proxies simultaneously — returns the first success.
// Cuts worst-case wait from 15s (sequential) down to ~4s.
// The shared AbortController cancels all losing requests the moment one wins,
// preventing bandwidth waste and avoiding extra hits to rate-limited APIs.
async function fetchJSONFast(url) {
  const controller = new AbortController();
  const sources = [
    fetchWithTimeout(url, 4000, controller.signal).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    ...CORS_PROXIES.map(w => fetchWithTimeout(w(url), 4000, controller.signal).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })),
  ]
  try {
    const result = await Promise.any(sources);
    controller.abort(); // cancel all still-in-flight losers
    return result;
  } catch { return null }
}

// First of several URLs to answer with a 2xx, or null if none does.
//
// For the pairs written as "try A, and if that fails try B": a direct call and
// the same call through our proxy, where B exists because A is geo-blocked in
// some countries rather than because A is usually wrong.
//
// In sequence, everyone A blocks pays A's full timeout before B — the one that
// works for them — is even attempted, and on the crypto path that was 10.5s
// spent before CoinGecko was reached. Raced, the pair costs one timeout, the
// loser is aborted the moment the winner lands, and the region that cannot
// reach A is no longer the region that waits longest for it.
//
// One AbortController per attempt rather than one shared by all of them:
// Promise.any resolves with a Response whose body has not been read yet, so a
// shared signal would abort the winner's own stream along with the losers'.
async function fetchFirstOk(urls, ms) {
  const controllers = urls.map(() => new AbortController());
  const attempts = urls.map((u, i) =>
    fetchWithTimeout(u, ms, controllers[i].signal).then(r => {
      if (!r?.ok) throw new Error(String(r?.status ?? 'failed'));
      return { r, i };
    })
  );
  try {
    const { r, i } = await Promise.any(attempts);
    controllers.forEach((c, j) => { if (j !== i) c.abort(); });
    return r;
  } catch { return null }
}

// ─── Asset Categories ───
// Non-crypto assets track manually-entered prices in localStorage under
// `crypto_tracker_manual_prices` as { [coin_id]: { usd, usd_24h_change, updated_at } }.
// Real-time prices for gold/silver come from a free metals API and for US stocks
// from Stooq's CORS-enabled CSV endpoint. Failures fall back to the manual cache.

// LocalStorage helpers re-aliased to the data/storage module so api.js
// keeps using its old names without a sweep across this file.
const loadData = _loadData;
const saveData = _saveData;
const bumpId = _bumpId;
// Run schema migrations once on module load.
try { runSchemaMigrations(); } catch (err) { console.warn('Schema migration failed:', err); }

// Price & image cache — hydrated from localStorage on boot so the dashboard
// can render instantly on subsequent loads while a fresh fetch runs in
// the background.
const PRICE_CACHE_KEY = 'crypto_tracker_price_cache_v1';
const IMAGE_CACHE_KEY = 'crypto_tracker_image_cache_v2';
// Maps a holding's coin_id to the real CoinGecko id when they differ — voice
// and screenshot import guess ids, and coins get renamed. Persisted so the
// symbol lookup that discovers the mapping only ever runs once per coin.
const ID_ALIAS_CACHE_KEY = 'crypto_tracker_id_alias_v1';
function _loadCache(key) {
  try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; }
}
const _saveCacheTimers = {}
function _saveCache(key, val) {
  // Debounce localStorage writes so multiple fills in one price cycle
  // don't trigger repeated JSON.stringify + setItem calls.
  clearTimeout(_saveCacheTimers[key])
  _saveCacheTimers[key] = setTimeout(() => {
    delete _saveCacheTimers[key]
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }, 200)
}
let priceCache = _loadCache(PRICE_CACHE_KEY);
let lastPriceFetch = 0;
// When each coin was last ASKED for, by id.
//
// lastPriceFetch above is one timestamp for the whole app, and using it to
// decide freshness is a bug with a very specific shape: the dashboard polls
// the coins you hold every minute, so that clock is almost always inside
// CACHE_DURATION, and a coin you did NOT just poll is then judged fresh on the
// strength of somebody else's fetch. priceCache is persisted to localStorage,
// so what came back was a price from whenever you last looked at that coin —
// a day earlier, in the report that found this — presented as current, in the
// trade sheet, as the price you are about to record a buy at.
//
// Per id, so a coin is refetched when IT is stale. Attempts are stamped rather
// than successes, so a coin no source can price is still retried only once a
// minute instead of on every keystroke. In memory only: a reload should go and
// ask again, which is exactly what you want after the app has been shut.
const priceFetchedAt = Object.create(null);

// When an entry was last REPLACED by a source that actually answered, which is
// a different question from when we last asked.
//
// Marking staleness off "did this pass refetch" alone was wrong in the common
// case: a warm cache under CACHE_DURATION skips the fetch entirely, so nothing
// was replaced and a perfectly current quote got flagged stale. On the phone,
// where the dashboard keeps these coins warm, opening the trade sheet almost
// always lands inside that window — the price the browser showed fine came
// back as "couldn't fetch — enter manually".
//
// A cache hit inside CACHE_DURATION is fresh. That is what the duration means.
// In memory only, for the same reason as priceFetchedAt: after a reload we
// have not yet heard from anyone, and should say so until we have.
const priceFreshAt = Object.create(null);
let coinImageCache = _loadCache(IMAGE_CACHE_KEY);
let lastImageFetch = 0;
const _idAliasCache = _loadCache(ID_ALIAS_CACHE_KEY);

// Pre-warm Binance prices for the most-traded coins in the background
// so the trade sheet gets an instant cache hit instead of waiting on fetch.
// Whether a Binance /ticker/24hr row is a market that is trading now.
//
// A pair Binance has halted or delisted stays in that list with its last
// trade frozen: the price it had that day and a 0% change, forever. A device
// that can reach Binance took that as the price (Arweave at $3.10, 0.0%
// today, while the phone, where Binance is blocked, showed CoinGecko's $2.52).
// Now a row counts only with trades in the last 24 hours that ran into the
// last two; anything else falls through to the next source.
export function binanceRowLive(row, now = Date.now()) {
  const close = Number(row?.closeTime);
  return Number(row?.count) > 0 && Number.isFinite(close) && close > now - 2 * 3600e3;
}

const TOP_BINANCE_TICKERS = ['BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT','DOTUSDT','LINKUSDT','LTCUSDT','BCHUSDT','NEARUSDT','ARBUSDT','OPUSDT','SUIUSDT'];
const TOP_BINANCE_ID = {'BTC':'bitcoin','ETH':'ethereum','BNB':'binancecoin','SOL':'solana','XRP':'ripple','ADA':'cardano','DOGE':'dogecoin','AVAX':'avalanche-2','DOT':'polkadot','LINK':'chainlink','LTC':'litecoin','BCH':'bitcoin-cash','NEAR':'near','ARB':'arbitrum','OP':'optimism','SUI':'sui'};

// Maps naive coin_id values (produced by coin.toLowerCase().replace(/ /g,'-')) to the
// canonical CoinGecko ID. Prevents mis-IDed holdings that fetch no price or the wrong price.
const COIN_ID_ALIASES = {
  // Common name-derived wrong IDs → canonical CoinGecko ID
  'avalanche':         'avalanche-2',
  'avalanche-coin':    'avalanche-2',
  'polygon':           'matic-network',
  'matic':             'matic-network',
  'pol':               'matic-network',
  'shib':              'shiba-inu',
  'shiba':             'shiba-inu',
  'bnb':               'binancecoin',
  'xrp':               'ripple',
  'doge':              'dogecoin',
  'xlm':               'stellar',
  'ada':               'cardano',
  'dot':               'polkadot',
  'atom':              'cosmos',
  'uni':               'uniswap',
  'link':              'chainlink',
  'ltc':               'litecoin',
  'trx':               'tron',
  // Stablecoins by ticker: the trade sheet's Pay-with chips use the
  // CoinGecko ids, so an import that wrote "usdt" made a second Tether.
  'usdt':              'tether',
  'usdc':              'usd-coin',
  'fdusd':             'first-digital-usd',
  'busd':              'binance-usd',
  'tusd':              'true-usd',
  'pyusd':             'paypal-usd',
  'eth':               'ethereum',
  'btc':               'bitcoin',
  'sol':               'solana',
  'vet':               'vechain',
  'algo':              'algorand',
  'xtz':               'tezos',
  'fil':               'filecoin',
  'hbar':              'hedera-hashgraph',
  'hedera':            'hedera-hashgraph',
  'icp':               'internet-computer',
  'internet-computer-protocol': 'internet-computer',
  'apt':               'aptos',
  'arb':               'arbitrum',
  'op':                'optimism',
  'inj':               'injective-protocol',
  'injective':         'injective-protocol',
  'sei':               'sei-network',
  'imx':               'immutable-x',
  'immutable':         'immutable-x',
  'zk':                'zksync',
  'zksync-era':        'zksync',
  'stx':               'stacks',
  'kas':               'kaspa',
  'rune':              'thorchain',
  'jup':               'jupiter-exchange-solana',
  'jupiter':           'jupiter-exchange-solana',
  'ldo':               'lido-dao',
  'lido':              'lido-dao',
  'render':            'render-token',
  'rndr':              'render-token',
  'grt':               'the-graph',
  'the-graph':         'the-graph',
  'mana':              'decentraland',
  'sand':              'the-sandbox',
  'mkr':               'maker',
  'aave':              'aave',
  'crv':               'curve-dao-token',
  'curve':             'curve-dao-token',
  'comp':              'compound-governance-token',
  'compound':          'compound-governance-token',
  'near-protocol':     'near',
  'wbtc':              'wrapped-bitcoin',
  'wrapped-btc':       'wrapped-bitcoin',
  'fet':               'fetch-ai',
  'fetch':             'fetch-ai',
  'wld':               'worldcoin-wld',
  'worldcoin':         'worldcoin-wld',
  'ondo':              'ondo-finance',
  'mnt':               'mantle',
  'cro':               'cronos',
  'theta':             'theta-token',
  'pepe-coin':         'pepe',
  'bonk-coin':         'bonk',
  'wif-coin':          'dogwifcoin',
  'dogwif':            'dogwifcoin',
};

// Symbol-level fallback (uppercase symbol → CoinGecko ID) for cases where coin_id
// doesn't match anything in COIN_ID_ALIASES.
const SYMBOL_TO_ID = {
  'BTC':'bitcoin','ETH':'ethereum','SOL':'solana','USDT':'tether','USDC':'usd-coin',
  'TON':'the-open-network','SUI':'sui','NEAR':'near','BCH':'bitcoin-cash','PEPE':'pepe',
  'PAXG':'pax-gold','XAUT':'tether-gold',
  'AVAX':'avalanche-2','MATIC':'matic-network','POL':'matic-network',
  'SHIB':'shiba-inu','BNB':'binancecoin','XRP':'ripple','DOGE':'dogecoin',
  'XLM':'stellar','ADA':'cardano','DOT':'polkadot','ATOM':'cosmos',
  'UNI':'uniswap','LINK':'chainlink','LTC':'litecoin','TRX':'tron',
  'VET':'vechain','ALGO':'algorand','XTZ':'tezos','FIL':'filecoin',
  'HBAR':'hedera-hashgraph','ICP':'internet-computer','APT':'aptos',
  'ARB':'arbitrum','OP':'optimism','INJ':'injective-protocol',
  'SEI':'sei-network','IMX':'immutable-x','ZK':'zksync','STX':'stacks',
  'KAS':'kaspa','RUNE':'thorchain','JUP':'jupiter-exchange-solana',
  'LDO':'lido-dao','RENDER':'render-token','RNDR':'render-token',
  'GRT':'the-graph','MANA':'decentraland','SAND':'the-sandbox',
  'MKR':'maker','CRV':'curve-dao-token','COMP':'compound-governance-token',
  'WBTC':'wrapped-bitcoin','FET':'fetch-ai','WLD':'worldcoin-wld',
  'ONDO':'ondo-finance','MNT':'mantle','CRO':'cronos','THETA':'theta-token',
};

function normalizeCoinId(coinId, symbol) {
  if (!coinId) return coinId;
  const lower = coinId.toLowerCase();
  if (COIN_ID_ALIASES[lower]) return COIN_ID_ALIASES[lower];
  if (symbol) {
    const upper = symbol.toUpperCase();
    if (SYMBOL_TO_ID[upper]) return SYMBOL_TO_ID[upper];
  }
  return coinId;
}
setTimeout(() => {
  if (Object.keys(priceCache).length > 0) return; // already warm
  const now = Date.now();
  // CryptoCompare fallback — used when Binance is blocked (e.g. Egypt, Turkey)
  const _ccPrewarm = () => {
    const syms = Object.keys(TOP_BINANCE_ID); // BTC,ETH,BNB,...
    fetchWithTimeout(`https://min-api.cryptocompare.com/data/pricemultifull?fsyms=${syms.join(',')}&tsyms=USD`, 5000)
      .then(async r => {
        if (!r?.ok) return;
        const d = await r.json();
        if (!d?.RAW) return;
        for (const [sym, currencies] of Object.entries(d.RAW)) {
          const raw = currencies?.USD;
          if (!raw?.PRICE || raw.PRICE <= 0) continue;
          const id = TOP_BINANCE_ID[sym];
          if (!id) continue;
          if (!priceCache[id] || !priceCache[id].usd) {
            priceCache[id] = { ...(priceCache[id] || {}), usd: raw.PRICE, usd_24h_change: raw.CHANGEPCT24HOUR || 0, symbol: sym, source: 'cryptocompare' };
          }
        }
        lastPriceFetch = now;
        _saveCache(PRICE_CACHE_KEY, priceCache);
      }).catch(() => {});
  };
  // Binance blocks direct browser CORS requests, so always route through the
  // Deno proxy. The direct URL is kept as a fallback in case the proxy is down.
  const _binanceUrl = 'https://api.binance.com/api/v3/ticker/price';
  const _binanceAttempts = [DENO_PROXY(_binanceUrl), _binanceUrl];
  const _tryBinance = async () => {
    for (const url of _binanceAttempts) {
      try {
        const r = await fetchWithTimeout(url, 5000);
        if (!r?.ok) continue;
        const list = await r.json();
        if (!Array.isArray(list)) continue;
        const wanted = new Set(TOP_BINANCE_TICKERS);
        for (const row of list) {
          if (!wanted.has(row.symbol)) continue;
          const tkr = row.symbol.replace(/USDT$/, '');
          const id = TOP_BINANCE_ID[tkr];
          if (!id) continue;
          const usd = parseFloat(row.price);
          if (!isFinite(usd) || usd <= 0) continue;
          priceCache[id] = { ...(priceCache[id] || {}), usd, symbol: tkr, source: 'binance' };
        }
        lastPriceFetch = now;
        _saveCache(PRICE_CACHE_KEY, priceCache);
        return;
      } catch { /* try next */ }
    }
    _ccPrewarm();
  };
  _tryBinance();
}, 800);

// Pre-warm popular US-stock prices in the background so the Stocks tab shows
// prices immediately on first open instead of after a live network round-trip.
// Skips the fetch entirely when the persisted cache is already warm.
setTimeout(() => {
  try {
    const tickers = (POPULAR_TICKERS || []).map(t => t.ticker.toUpperCase()).filter(Boolean);
    if (!tickers.length) return;
    const warm = tickers.every(t => batchStockCache[t] || recentlyUnpriceable(t)) && Date.now() - batchStockCacheTime < stockTtl();
    if (!warm) fetchBatchStocks(tickers).catch(() => {});
  } catch {}
  // Warm tokenized-stock (xStock) prices too so the Tokenized tab is instant.
  fetchXstockMarket().catch(() => {});
}, 1200);

// CoinGecko id → Binance ticker mapping for the highest-volume coins
// where the slug doesn't match the exchange ticker. Anything not listed
// falls back to deriving the ticker from the recorded coin_symbol on
// the user's holdings/transactions.
const BINANCE_ID_OVERRIDES = {
  'bitcoin': 'BTC', 'ethereum': 'ETH', 'tether': 'USDT', 'binancecoin': 'BNB',
  'ripple': 'XRP', 'cardano': 'ADA', 'solana': 'SOL', 'dogecoin': 'DOGE',
  'tron': 'TRX', 'avalanche-2': 'AVAX', 'shiba-inu': 'SHIB', 'polkadot': 'DOT',
  'chainlink': 'LINK', 'matic-network': 'MATIC', 'polygon-ecosystem-token': 'POL',
  'litecoin': 'LTC', 'bitcoin-cash': 'BCH', 'wrapped-bitcoin': 'WBTC',
  'usd-coin': 'USDC', 'dai': 'DAI', 'uniswap': 'UNI', 'cosmos': 'ATOM',
  'aptos': 'APT', 'arbitrum': 'ARB', 'near': 'NEAR', 'optimism': 'OP',
  'fetch-ai': 'FET', 'arweave': 'AR', 'render-token': 'RENDER', 'sui': 'SUI',
  'hyperliquid': 'HYPE', 'first-digital-usd': 'FDUSD',
};
// ── Same-origin market snapshot ───────────────────────────────────────────
// /market.json is refreshed every 30 min by a GitHub Actions cron (pushed
// straight to gh-pages, like stock-prices.json). Because it's served from
// walletlens.live itself it works on networks that block crypto APIs and
// CORS proxies outright — if the site loads, this loads.
async function _loadStaticMarket() {
  const data = await loadMarketSnapshot();
  return data ? data.coins : null;
}

// ── Coin catalogue (top 1000, same-origin) ──────────────────────────────────
//
// market.json is the dashboard's load-time fetch and stays at 250 coins with
// sparklines. coins.json is the browsable catalogue: four times the coins in
// less space, because it drops everything a list does not draw.
//
// It is fetched lazily — nothing asks for it until someone opens the coin list
// or types in the picker — and cached for a day, because market-cap ranks do
// not move on the timescale that prices do.
const COIN_CATALOGUE_KEY = 'crypto_tracker_coin_catalogue_v1';
const CATALOGUE_TTL = 24 * 60 * 60 * 1000;
let _cataloguePromise = null;

async function _loadCoinCatalogue() {
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(COIN_CATALOGUE_KEY) || 'null'); } catch {}
  if (cached?.v?.length && Date.now() - cached.t < CATALOGUE_TTL) return cached.v;
  if (_cataloguePromise) return _cataloguePromise;

  _cataloguePromise = (async () => {
    try {
      const res = await fetchWithTimeout(dataUrl('coins.json'), 8000);
      const data = res?.ok ? await res.json() : null;
      const coins = Array.isArray(data?.coins) ? data.coins : null;
      if (coins?.length) {
        _saveCache(COIN_CATALOGUE_KEY, { t: Date.now(), v: coins });
        return coins;
      }
    } catch { /* fall through */ }
    // Stale beats empty: a day-old rank list still finds the coin.
    return cached?.v || [];
  })().finally(() => { _cataloguePromise = null; });
  return _cataloguePromise;
}

/**
 * Search the local catalogue the way a person expects a ticker box to behave:
 * an exact symbol first, then symbols that start with what was typed, then
 * names. Within each tier, higher market cap wins — typing "eth" should offer
 * Ethereum before a rank-800 token whose name happens to contain it.
 */
export function rankCatalogueMatches(coins, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const tier = (c) => {
    const sym = (c.symbol || '').toLowerCase();
    const name = (c.name || '').toLowerCase();
    if (sym === q) return 0;
    if (sym.startsWith(q)) return 1;
    if (name === q) return 2;
    if (name.startsWith(q)) return 3;
    if (name.includes(q) || sym.includes(q)) return 4;
    return 99;
  };
  return coins
    .map((c) => ({ c, t: tier(c) }))
    .filter((x) => x.t < 99)
    .sort((a, b) => a.t - b.t || (a.c.rank ?? 1e9) - (b.c.rank ?? 1e9))
    .slice(0, 20)
    .map(({ c }) => ({ id: c.id, symbol: c.symbol, name: c.name, thumb: c.image, large: c.image }));
}

async function searchCatalogue(query) {
  return rankCatalogueMatches(await _loadCoinCatalogue(), query);
}

// ── Resilient market-snapshot loader (used by getMarketData and Whales) ──
// Returns CoinGecko /coins/markets-shaped rows. Tries localStorage cache
// first (returns instantly), then CoinGecko, then CoinCap as a fallback.
// Persists to localStorage on success so subsequent loads are instant.
const MARKET_CACHE_KEY = 'crypto_tracker_market_cache_v1';
const MARKET_TTL = 60_000;
// Binance's 24 h tickers as { SYMBOL: { usd, change } }, kept 30 s. The
// direct call and the proxy race, as in getPrices (Binance is geo-blocked in
// some countries).
let _bnTickers = null;
let _bnTickersAt = 0;
async function binanceTickers() {
  if (_bnTickers && Date.now() - _bnTickersAt < 30_000) return _bnTickers;
  const url = 'https://api.binance.com/api/v3/ticker/24hr';
  const res = await fetchFirstOk([url, DENO_PROXY(url)], 4000).catch(() => null);
  if (!res || !res.ok) return _bnTickers || {};
  const list = await res.json().catch(() => null);
  if (!Array.isArray(list)) return _bnTickers || {};
  const out = {};
  for (const r of list) {
    const sym = String(r.symbol || '');
    if (!sym.endsWith('USDT') || !binanceRowLive(r)) continue;
    const usd = parseFloat(r.lastPrice);
    if (isFinite(usd) && usd > 0) out[sym.slice(0, -4)] = { usd, change: parseFloat(r.priceChangePercent) };
  }
  _bnTickers = out;
  _bnTickersAt = Date.now();
  return out;
}

/**
 * Market rows with Binance's live price and day change where Binance lists the
 * coin. A ticker more than 25% from the row's price is another token sharing
 * the symbol and is ignored; so is anything that takes longer than 3 s.
 */
export async function withLivePrices(rows, tickers) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const live = tickers || await Promise.race([
    binanceTickers().catch(() => ({})),
    new Promise(r => setTimeout(() => r({}), 3000)),
  ]);
  return rows.map(c => {
    const t = live[String(c.symbol || '').toUpperCase()];
    const old = Number(c.current_price);
    if (!t || !(old > 0) || Math.abs(t.usd / old - 1) > 0.25) return c;
    return {
      ...c,
      current_price: t.usd,
      price_change_percentage_24h: isFinite(t.change) ? t.change : c.price_change_percentage_24h,
      price_change_percentage_24h_in_currency: isFinite(t.change) ? t.change : c.price_change_percentage_24h_in_currency,
    };
  });
}

const _loadMarketSnapshot = (() => {
  // In-flight cache: concurrent callers requesting the same perPage (e.g.
  // Dashboard + PriceTicker + Watchlist all mounting at once on a cold cache)
  // share one fetch instead of each firing an independent CoinGecko request.
  const _inFlight = new Map();
  return async function (perPage = 250) {
    if (_inFlight.has(perPage)) return _inFlight.get(perPage);
    const promise = _loadMarketSnapshotUncached(perPage).finally(() => _inFlight.delete(perPage));
    _inFlight.set(perPage, promise);
    return promise;
  };
})();
async function _loadMarketSnapshotUncached(perPage = 250) {
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(MARKET_CACHE_KEY) || '{}'); } catch {}
  const now = Date.now();
  // Reuse the larger snapshot for both 50 and 250 calls
  const fresh = cache[250] && (now - cache[250].t < MARKET_TTL) ? cache[250]
              : cache[50]  && (now - cache[50].t  < MARKET_TTL) ? cache[50]
              : null;
  if (fresh && Array.isArray(fresh.v) && fresh.v.length > 0) {
    return fresh.v.slice(0, perPage);
  }

  // CoinGecko and our own snapshot, together rather than one after the other.
  //
  // These ran in sequence: fetchJSON tries the direct URL and then each CORS
  // proxy one at a time, so a rate-limited CoinGecko — the ordinary case for
  // the free tier from a browser — burned up to 15s before the snapshot was
  // asked for at all, and another 15s of sequential proxies on CoinCap after
  // that. Half a minute of an empty dashboard, ending in data that the
  // snapshot could have supplied in the first second.
  //
  // fetchJSONFast races the direct request and every proxy at once (4s cap),
  // and the snapshot runs alongside it.
  //
  // Whichever produces rows FIRST is the answer, rather than both being
  // awaited together. Our own origin usually answers market.json in a fraction
  // of the time CoinGecko's free tier takes to decide whether it is rate-
  // limiting us, and waiting for the pair meant paying CoinGecko's latency
  // even when the data was already in hand. That is the "prices take time to
  // load" the dashboard still showed after the cross-origin fix: the data
  // arrived early and sat unused behind a slower request.
  //
  // Nothing is given up by painting from the snapshot: market.json is built
  // from this same CoinGecko endpoint with 1h/24h/7d, so it carries every
  // field, only up to a refresh interval older. If CoinGecko does land later
  // it overwrites the cache, and the next 60s poll reads the fresher rows.
  const cgPromise = fetchJSONFast(
    `${COINGECKO_BASE}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${perPage}&page=1&sparkline=false&price_change_percentage=1h%2C24h%2C7d`
  );
  const snapshotPromise = _loadStaticMarket();
  const rowsOrBust = (label) => (v) => {
    if (Array.isArray(v) && v.length > 0) return { label, rows: v };
    throw new Error(`${label} empty`);
  };
  const store = (rows) => {
    cache[perPage] = { t: Date.now(), v: rows };
    _saveCache(MARKET_CACHE_KEY, cache);
  };

  const first = await Promise.any([
    cgPromise.then(rowsOrBust('coingecko')),
    snapshotPromise.then(rowsOrBust('snapshot')),
  ]).catch(() => null);

  if (first) {
    // The snapshot can be hours old: live Binance prices go over it.
    if (first.label === 'snapshot') first.rows = await withLivePrices(first.rows);
    store(first.rows);
    if (first.label === 'snapshot') {
      // Deliberately not awaited: the snapshot has already been returned, and
      // this only refreshes what the next read will find.
      cgPromise.then((live) => {
        if (Array.isArray(live) && live.length > 0) store(live);
      }).catch(() => {});
    }
    return first.rows.slice(0, perPage);
  }

  // Fallback: CoinCap. Raced across the proxies for the same reason as above —
  // by the time execution reaches here two tiers have already failed, and a
  // sequential walk through four proxies is the difference between a late
  // dashboard and one that never fills before the user gives up.
  try {
    const ccData = await fetchJSONFast(`https://rest.coincap.io/v3/assets?limit=${perPage}`);
    const list = Array.isArray(ccData?.data) ? ccData.data : [];
    if (list.length > 0) {
      const mapped = list.map((a, i) => ({
        id: a.id,
        symbol: (a.symbol || '').toLowerCase(),
        name: a.name,
        image: `https://assets.coincap.io/assets/icons/${(a.symbol || '').toLowerCase()}@2x.png`,
        current_price: parseFloat(a.priceUsd) || 0,
        market_cap: parseFloat(a.marketCapUsd) || 0,
        market_cap_rank: i + 1,
        total_volume: parseFloat(a.volumeUsd24Hr) || 0,
        price_change_percentage_24h: parseFloat(a.changePercent24Hr) || 0,
        price_change_percentage_24h_in_currency: parseFloat(a.changePercent24Hr) || 0,
        price_change_percentage_1h_in_currency: 0,
        price_change_percentage_7d_in_currency: 0,
      }));
      cache[perPage] = { t: now, v: mapped };
      _saveCache(MARKET_CACHE_KEY, cache);
      return mapped;
    }
  } catch {}

  // Last resort: stale cache > nothing
  if (fresh && Array.isArray(fresh.v)) return fresh.v.slice(0, perPage);
  if (cache[250]?.v) return cache[250].v.slice(0, perPage);
  if (cache[50]?.v)  return cache[50].v.slice(0, perPage);
  return [];
}

// Net-balance fold over a transactions array — pure helper now in
// ./data/portfolio. Aliased here so existing callers keep their name.
const _foldBalances = _foldBalancesPure;

// The ticker CoinGecko's search gave each coin it returned, by id. Used only
// by the DexScreener fallback, and there only when the symbol names a single
// token: the exchange stages key by symbol and would price a small coin that
// shares a ticker with a big one at the big one's price.
const _searchSymbols = {};
function _symbolForId(id, holdings) {
  if (BINANCE_ID_OVERRIDES[id]) return BINANCE_ID_OVERRIDES[id];
  if (priceCache[id]?.symbol) return String(priceCache[id].symbol).toUpperCase();
  const h = holdings?.find?.(x => x?.coin_id === id);
  if (h?.coin_symbol) return String(h.coin_symbol).toUpperCase();
  return null;
}
// Module-level in-memory mirror of the chart localStorage cache.
// Keeps getChartData from parsing potentially large JSON on every call.
const _CHART_CACHE_KEY = 'crypto_tracker_chart_cache_v1';
let _chartCache = (() => { try { return JSON.parse(localStorage.getItem(_CHART_CACHE_KEY) || '{}'); } catch { return {}; } })();

// Binance klines from whichever host answers first. api.binance.com is
// blocked on some networks and in some countries, where the request hangs
// until it times out; data-api.binance.vision is Binance's own public
// market-data mirror, with the same API. Both are asked at once and the
// first usable answer wins, so a blocked host costs nothing.
const BINANCE_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
// The smart read and the chart under it ask for the same candles at the same
// moment, so a request already on its way is shared.
const _klinesOnTheWay = new Map();
function binanceKlines(sym, interval, limit, ms = 6000) {
  const path = `/api/v3/klines?symbol=${encodeURIComponent(sym + 'USDT')}&interval=${interval}&limit=${limit}`;
  const sent = _klinesOnTheWay.get(path);
  if (sent) return sent;
  const req = Promise.any(BINANCE_HOSTS.map(async (h) => {
    const res = await fetchWithTimeout(h + path, ms);
    if (!res.ok) throw new Error(String(res.status));
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length) throw new Error('empty');
    return rows;
  })).finally(() => _klinesOnTheWay.delete(path));
  _klinesOnTheWay.set(path, req);
  return req;
}

// Candles for a token that trades only on decentralized exchanges
// (StonkBroker and its kind): no exchange the app asks lists it, and
// CoinGecko has no chart for it either, so the chart sat on "Fetching" and
// then said there was no data. DexScreener, which the app already prices
// these from, names the token's most liquid pool; GeckoTerminal gives that
// pool's candles, every timeframe included. The pool is remembered for a week.
const GT_NETWORK = { ethereum: 'eth', polygon: 'polygon_pos', avalanche: 'avax', fantom: 'ftm', sui: 'sui-network', sei: 'sei-evm', pulsechain: 'pulsechain' };
const GT_FRAME = { '15m': ['minute', 15], '1h': ['hour', 1], '4h': ['hour', 4], '1d': ['day', 1], '1w': ['day', 1] };
export function pickDexPool(pairs, symbol, refPrice) {
  const sym = String(symbol || '').toUpperCase();
  const ok = (Array.isArray(pairs) ? pairs : []).filter(p =>
    String(p?.baseToken?.symbol || '').toUpperCase() === sym && p?.pairAddress && p?.chainId &&
    Number(p?.priceUsd) > 0 && Number(p?.liquidity?.usd) >= 10000 &&
    (!(refPrice > 0) || (Number(p.priceUsd) / refPrice < 1.5 && refPrice / Number(p.priceUsd) < 1.5)));
  const best = ok.sort((a, b) => Number(b.liquidity.usd) - Number(a.liquidity.usd))[0];
  return best ? { net: GT_NETWORK[best.chainId] || best.chainId, address: best.pairAddress } : null;
}
export function parseGeckoOhlcv(body) {
  const rows = body?.data?.attributes?.ohlcv_list;
  return (Array.isArray(rows) ? rows : [])
    .map(k => ({ t: Number(k[0]) * 1000, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] || 0 }))
    .filter(k => k.t > 0 && k.c > 0 && k.h >= k.l)
    .sort((a, b) => a.t - b.t);
}
async function dexCandles(id, symbol, tf, limit, refPrice) {
  const sym = String(symbol || '').toUpperCase();
  if (!id || !sym || !GT_FRAME[tf]) return [];
  const poolKey = `dexpool::${id}`;
  let pool = _chartCache[poolKey]?.t > Date.now() - 7 * 864e5 ? _chartCache[poolKey].v : null;
  if (!pool) {
    const url = `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(sym)}`;
    const res = await fetchFirstOk([url, DENO_PROXY(url)], 5000);
    if (!res?.ok) return [];
    pool = pickDexPool((await res.json())?.pairs, sym, refPrice || priceCache[id]?.usd);
    if (!pool) return [];
    try { _chartCache[poolKey] = { t: Date.now(), v: pool }; localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache)); } catch {}
  }
  const [unit, agg] = GT_FRAME[tf];
  const url = `https://api.geckoterminal.com/api/v2/networks/${encodeURIComponent(pool.net)}/pools/${encodeURIComponent(pool.address)}/ohlcv/${unit}?aggregate=${agg}&limit=${Math.min(1000, limit)}&currency=usd`;
  const res = await fetchFirstOk([url, DENO_PROXY(url)], 6000);
  if (!res?.ok) return [];
  return parseGeckoOhlcv(await res.json());
}

// The chart timeframes, kept once chartSignals has loaded (peekCandles is synchronous).
let _chartPlans = null;

let metalCache = null;
let metalCacheTime = 0;
let stockCache = {};
let stockCacheTime = {};
let fiatRatesCache = null;
let fiatRatesCacheTime = 0;
const CACHE_DURATION = 60_000;
const METAL_CACHE_DURATION = 5 * 60_000;   // 5 min — metals update slowly
const STOCK_CACHE_DURATION = 2 * 60_000;   // 2 min
// While the US market is open a stock or ETF quote is asked for again after 30
// seconds, so the portfolio follows the market; out of hours two minutes is plenty.
const LIVE_US_MS = 30_000;
const stockTtl = (now = Date.now()) => (usSessionOpen(now) ? LIVE_US_MS : STOCK_CACHE_DURATION);
// A local listing (ETEL.CA, 2222.SR) whose exchange is in session is asked for
// again after this long, instead of the two minutes above. The free source is
// itself delayed, so this is about not adding our own delay on top of it.
const LIVE_INTL_MS = 20_000;
const intlFetchedAt = {};
const intlStale = (t, now) => isIntlTicker(t) && sessionOpen(t, now) && now - (intlFetchedAt[t] || 0) > LIVE_INTL_MS;
const FIAT_CACHE_DURATION = 15 * 60_000;   // 15 min — FX moves slowly

// Percent move since the previous daily close for a Yahoo futures symbol
// (GC=F, SI=F, …), or null. Yahoo sends no CORS headers, so the proxy is
// raced with the direct call as for Binance.
export async function metalDayChange(sym) {
  if (!sym) return null;
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
    const res = await fetchFirstOk([url, DENO_PROXY(url)], 5000);
    if (!res || !res.ok) return null;
    const r = (await res.json())?.chart?.result?.[0];
    const closes = (r?.indicators?.quote?.[0]?.close || []).filter(v => typeof v === 'number' && v > 0);
    const last = r?.meta?.regularMarketPrice;
    const prev = closes.length >= 2 ? closes[closes.length - 2] : null;
    if (!(last > 0) || !(prev > 0)) return null;
    const pct = (last / prev - 1) * 100;
    return isFinite(pct) && Math.abs(pct) < 25 ? pct : null;
  } catch { return null; }
}

// The last day of hourly closes for a Yahoo futures symbol, oldest first.
export async function metalDayLine(sym) {
  if (!sym) return [];
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1h&range=1d`;
    const res = await fetchFirstOk([url, DENO_PROXY(url)], 6000);
    if (!res || !res.ok) return [];
    const closes = (await res.json())?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || [];
    return closes.filter(v => typeof v === 'number' && v > 0);
  } catch { return []; }
}

// ─── Real-time metal prices (gold / silver) ───
// Tries gold-api.com first (CORS-enabled, no key), falls back to CoinGecko's
// pax-gold token for gold (tracks physical gold ~1:1).
async function fetchMetalsLive() {
  const now = Date.now();
  if (metalCache && now - metalCacheTime < METAL_CACHE_DURATION) return metalCache;

  const out = {};
  // Primary: gold-api.com — use fetchWithTimeout so a slow API doesn't hang
  // the entire price refresh cycle indefinitely.
  try {
    const [goldRes, silverRes, copperRes, platinumRes] = await Promise.all([
      fetchWithTimeout('https://api.gold-api.com/price/XAU'),
      fetchWithTimeout('https://api.gold-api.com/price/XAG'),
      fetchWithTimeout('https://api.gold-api.com/price/XCU'),
      fetchWithTimeout('https://api.gold-api.com/price/XPT'),
    ]);
    if (goldRes.ok) {
      const g = await goldRes.json();
      if (g && typeof g.price === 'number') {
        out[GOLD_ID] = { usd: g.price, usd_24h_change: 0, name: 'Gold (1 oz)', symbol: 'XAU', source: 'gold-api' };
      }
    }
    if (silverRes.ok) {
      const s = await silverRes.json();
      if (s && typeof s.price === 'number') {
        out[SILVER_ID] = { usd: s.price, usd_24h_change: 0, name: 'Silver (1 oz)', symbol: 'XAG', source: 'gold-api' };
      }
    }
    if (copperRes.ok) {
      const c = await copperRes.json();
      if (c && typeof c.price === 'number') {
        out[COPPER_ID] = { usd: c.price, usd_24h_change: 0, name: 'Copper (1 lb)', symbol: 'XCU', source: 'gold-api' };
      }
    }
    if (platinumRes.ok) {
      const pt = await platinumRes.json();
      if (pt && typeof pt.price === 'number') {
        out[PLATINUM_ID] = { usd: pt.price, usd_24h_change: 0, name: 'Platinum (1 oz)', symbol: 'XPT', source: 'gold-api' };
      }
    }
  } catch (err) { /* fall through */ }

  // gold-api.com gives a spot price and nothing else, so every metal read
  // +0.00% all day. The day's move comes from the futures' daily closes:
  // today's last price against yesterday's close.
  await Promise.all(Object.keys(out).map(async (id) => {
    const chg = await metalDayChange(yahooTickerFor(id));
    if (chg != null) out[id].usd_24h_change = chg;
  }));

  // Fallback for gold: CoinGecko pax-gold (PAXG tracks 1 oz gold)
  if (!out[GOLD_ID]) {
    try {
      const d = await fetchJSON(`${COINGECKO_BASE}/simple/price?ids=pax-gold&vs_currencies=usd&include_24hr_change=true`);
      if (d && d['pax-gold']?.usd) {
        out[GOLD_ID] = { usd: d['pax-gold'].usd, usd_24h_change: d['pax-gold'].usd_24h_change || 0, name: 'Gold (1 oz)', symbol: 'XAU', source: 'coingecko-paxg' };
      }
    } catch {}
  }

  if (Object.keys(out).length > 0) {
    metalCache = { ...(metalCache || {}), ...out };
    metalCacheTime = now;
  }
  return metalCache || {};
}

// ─── Binance bStocks — tokenized 1:1-backed securities (launched June 2026) ───
// These trade as /USDT pairs on the main Binance exchange (api.binance.com).
// Map: WalletLens ticker (lowercase) → Binance symbol
const BSTOCK_SYMBOLS = {
  nvdab: 'NVDABUSDT',
  tslab: 'TSLAB' + 'USDT',
  mubb:  'MUBB'  + 'USDT',
  sndkb: 'SNDKB' + 'USDT',
  crclb: 'CRCLB' + 'USDT',
}
// For historical charts: map bStock → underlying US stock on Stooq
const BSTOCK_UNDERLYING = {
  'stock:nvdab': 'nvda.us',
  'stock:tslab': 'tsla.us',
  'stock:mubb':  'mu.us',
  'stock:sndkb': 'sndk.us',
  'stock:crclb': 'crcl.us',
}

// ─── Real-time US stock prices via Stooq (CORS-enabled CSV) ───
// Returns { [coin_id]: { usd, usd_24h_change, name } } for the requested IDs.
function parseStooqRow(csv) {
  const lines = csv.trim().split('\n');
  if (lines.length < 2) return null;
  const headers = lines[0].split(',');
  const values = lines[1].split(',');
  const row = {};
  for (let i = 0; i < headers.length; i++) row[headers[i]] = values[i];
  const close = parseFloat(row.Close);
  const open = parseFloat(row.Open);
  if (!isFinite(close) || close <= 0) return null;
  const change = isFinite(open) && open > 0 ? ((close - open) / open) * 100 : 0;
  return { usd: close, usd_24h_change: change, name: row.Name || '' };
}

// One Binance bStock quote, or null. Routed through the Deno proxy first
// (bypasses CORS + regional Binance geo-blocks), then direct as fallback.
// Stooq and Yahoo do not list bStocks, so this is the only source that can
// price one; the batch path uses it instead of the stock fallback chain.
async function fetchBStockQuote(ticker) {
  const binanceSymbol = BSTOCK_SYMBOLS[String(ticker).toLowerCase()];
  if (!binanceSymbol) return null;
  const binanceUrl = `https://api.binance.com/api/v3/ticker/24hr?symbol=${binanceSymbol}`;
  for (const url of [DENO_PROXY(binanceUrl), binanceUrl]) {
    try {
      const res = await fetchWithTimeout(url, 6000);
      if (res.ok) {
        const data = await res.json();
        const price = parseFloat(data.lastPrice);
        const pct   = parseFloat(data.priceChangePercent);
        if (binanceRowLive(data) && isFinite(price) && price > 0) {
          return { usd: price, usd_24h_change: isFinite(pct) ? pct : 0, name: `${String(ticker).toUpperCase()} bStock` };
        }
      }
    } catch { /* try next */ }
  }
  return null;
}

async function fetchStockLive(coinId) {
  const ticker = coinId.startsWith(STOCK_PREFIX) ? coinId.slice(STOCK_PREFIX.length) : coinId;
  const now = Date.now();
  if (stockCache[coinId] && now - (stockCacheTime[coinId] || 0) < stockTtl(now)) {
    return stockCache[coinId];
  }

  const tickerUp = ticker.toUpperCase();

  // A foreign listing (2222.SR) has its own path: Yahoo, in local currency,
  // converted to USD. The US sources below would miss it or misprice it.
  if (isIntlTicker(tickerUp)) {
    const q = (await fetchIntlQuotes([tickerUp]))[tickerUp] || null;
    if (q) { stockCache[coinId] = q; stockCacheTime[coinId] = now; }
    return q;
  }

  // ── 0a. Binance bStock API — live 24/7 tokenized securities ──
  if (BSTOCK_SYMBOLS[ticker.toLowerCase()]) {
    const parsed = await fetchBStockQuote(ticker);
    if (parsed) { stockCache[coinId] = parsed; stockCacheTime[coinId] = now; return parsed; }
  }

  // ── 0b. Static prices file served from same origin (no CORS, always works) ──
  const staticPrices = await fetchStaticStockPrices()
  if (staticPrices?.[coinId]) {
    const p = staticPrices[coinId]
    stockCache[coinId] = p; stockCacheTime[coinId] = now;
    return p;
  }

  // ── 1. Stock price proxy (CORS-safe proxy, most reliable on mobile) ──
  if (STOCK_WORKER_URL) {
    try {
      const res = await fetchWithTimeout(`${STOCK_WORKER_URL}?symbol=${encodeURIComponent(tickerUp)}`, 7000);
      if (res.ok) {
        const data = await res.json();
        if (typeof data.price === 'number' && data.price > 0) {
          const parsed = { usd: data.price, usd_24h_change: data.change_pct || 0, name: data.name || '' };
          stockCache[coinId] = parsed; stockCacheTime[coinId] = now;
          return parsed;
        }
      }
    } catch { /* fall through */ }
  }

  // ── 2. Finnhub (CORS-enabled, 60 req/min free) ──
  if (FINNHUB_KEY) {
    try {
      const res = await fetchWithTimeout(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(tickerUp)}&token=${FINNHUB_KEY}`, 6000);
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.c === 'number' && data.c > 0) {
          const pct = data.pc > 0 ? ((data.c - data.pc) / data.pc) * 100 : 0;
          const parsed = { usd: data.c, usd_24h_change: pct, name: tickerUp };
          stockCache[coinId] = parsed; stockCacheTime[coinId] = now;
          return parsed;
        }
      }
    } catch { /* fall through */ }
  }

  // ── 3. Alpha Vantage (CORS-enabled, 25 req/day free) ──
  if (ALPHA_VANTAGE_KEY) {
    try {
      const res = await fetchWithTimeout(
        `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(tickerUp)}&apikey=${ALPHA_VANTAGE_KEY}`, 7000);
      if (res.ok) {
        const data = await res.json();
        const q = data?.['Global Quote'];
        const price = parseFloat(q?.['05. price']);
        const pct = parseFloat(q?.['10. change percent']);
        if (isFinite(price) && price > 0) {
          const parsed = { usd: price, usd_24h_change: isFinite(pct) ? pct : 0, name: tickerUp };
          stockCache[coinId] = parsed; stockCacheTime[coinId] = now;
          return parsed;
        }
      }
    } catch { /* fall through */ }
  }

  // ── 4. Yahoo Finance v8 direct (has CORS headers on some networks) ──
  const yahooV8 = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(tickerUp)}?interval=1d&range=2d`;
  try {
    const res = await fetchWithTimeout(yahooV8, 5000);
    if (res.ok) {
      const meta = (await res.json())?.chart?.result?.[0]?.meta;
      if (meta && typeof meta.regularMarketPrice === 'number') {
        const parsed = { usd: meta.regularMarketPrice, usd_24h_change: meta.regularMarketChangePercent || 0, name: meta.longName || meta.shortName || '' };
        stockCache[coinId] = parsed; stockCacheTime[coinId] = now;
        return parsed;
      }
    }
  } catch { /* fall through */ }

  // ── 5. Stooq direct ──
  const stooqUrl = `https://stooq.com/q/l/?s=${encodeURIComponent(ticker.toLowerCase())}.us&f=sd2t2ohlcvn&h&e=csv`;
  try {
    const res = await fetchWithTimeout(stooqUrl, 5000);
    if (res.ok) {
      const parsed = parseStooqRow(await res.text());
      if (parsed) { stockCache[coinId] = parsed; stockCacheTime[coinId] = now; return parsed; }
    }
  } catch { /* fall through */ }

  // ── 6. CORS proxies (Deno proxy first, then public fallbacks) ──
  for (const proxy of CORS_PROXIES) {
    for (const target of [stooqUrl, yahooV8]) {
      try {
        const res = await fetchWithTimeout(proxy(target), 6000);
        if (!res.ok) continue;
        const text = await res.text();
        // Try Stooq CSV parse
        const csv = parseStooqRow(text);
        if (csv) { stockCache[coinId] = csv; stockCacheTime[coinId] = now; return csv; }
        // Try Yahoo JSON parse
        try {
          const meta = JSON.parse(text)?.chart?.result?.[0]?.meta;
          if (meta && typeof meta.regularMarketPrice === 'number') {
            const parsed = { usd: meta.regularMarketPrice, usd_24h_change: meta.regularMarketChangePercent || 0, name: meta.longName || '' };
            stockCache[coinId] = parsed; stockCacheTime[coinId] = now; return parsed;
          }
        } catch { /* not JSON */ }
      } catch { /* next */ }
    }
  }

  return null;
}

// ─── Stocks on other markets ──────────────────────────────────────────────
// Tadawul, EGX, DFM, LSE, Tokyo and the rest, by Yahoo ticker (2222.SR).
// The same-origin function converts to USD itself; the browser fallback asks
// Yahoo directly, then through the relays, and converts with the app's own
// FX table. A quote with no known exchange rate is dropped rather than shown
// in the wrong currency. Each result keeps the local price for display.
async function fetchIntlQuotes(tickers) {
  const out = {};
  const want = [...new Set(tickers.map(t => String(t).toUpperCase()))];
  if (want.length === 0) return out;
  try {
    const res = await fetchWithTimeout(siteApi(`/api/stocks?symbols=${encodeURIComponent(want.join(','))}`), 9000);
    if (res.ok) {
      const data = await res.json();
      for (const [sym, q] of Object.entries(data || {})) {
        if (q && q.price > 0 && q.local) {
          out[sym.toUpperCase()] = { usd: q.price, usd_24h_change: q.change_pct || 0, name: q.name || sym, source: q.source || 'edge', local: q.local, asOf: q.as_of || null };
        }
      }
    }
  } catch {}
  const missing = want.filter(t => !out[t]);
  if (missing.length === 0) return out;
  const rates = await fetchFiatRates(); // X per 1 USD
  const results = await mapWithConcurrency(missing, YAHOO_FALLBACK_CONCURRENCY, async sym => {
    const target = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
    for (const via of [u => u, ...CORS_PROXIES]) {
      try {
        const res = await fetchWithTimeout(via(target), 5000);
        if (!res.ok) continue;
        const meta = (await res.json())?.chart?.result?.[0]?.meta;
        if (!(meta?.regularMarketPrice > 0)) continue;
        const local = toMajorUnit(meta.regularMarketPrice, meta.currency);
        const perUsd = rates[local.currency];
        if (!(perUsd > 0)) return null;
        const prev = meta.chartPreviousClose || meta.previousClose;
        const change = typeof meta.regularMarketChangePercent === 'number'
          ? meta.regularMarketChangePercent
          : prev > 0 ? ((meta.regularMarketPrice - prev) / prev) * 100 : 0;
        return { sym, q: { usd: local.price / perUsd, usd_24h_change: change, name: meta.longName || meta.shortName || sym, source: 'yahoo', local, asOf: meta.regularMarketTime ? meta.regularMarketTime * 1000 : null } };
      } catch {}
    }
    return null;
  });
  for (const r of results) if (r) out[r.sym] = r.q;
  return out;
}

/** USD per one unit of a foreign listing's quote currency, from its last quote. */
async function intlUsdFactor(ticker) {
  const t = String(ticker).toUpperCase();
  let q = batchStockCache[t];
  if (!q?.local?.price) q = (await fetchIntlQuotes([t]))[t];
  return q?.local?.price > 0 && q.usd > 0 ? q.usd / q.local.price : null;
}

/**
 * The DexScreener pair to price a token by: its symbol, at least $10k of
 * liquidity (thin pools are where copycat tokens with the same symbol live),
 * within a factor of three of the last known price when there is one, and
 * the deepest of what is left. null when nothing qualifies.
 */
export function pickDexPair(pairs, symbol, refPrice, { unique = false } = {}) {
  const sym = String(symbol || '').toUpperCase();
  const ok = (Array.isArray(pairs) ? pairs : []).filter(p =>
    String(p?.baseToken?.symbol || '').toUpperCase() === sym &&
    Number(p?.priceUsd) > 0 && Number(p?.liquidity?.usd) >= 10000);
  // Only a ticker for a coin, not the coin itself (a search result): any
  // second token trading under the same ticker makes the price a guess.
  if (unique && new Set(ok.map(p => `${p.chainId}:${String(p?.baseToken?.address || '').toLowerCase()}`)).size !== 1) return null;
  const near = refPrice > 0 ? ok.filter(p => Number(p.priceUsd) / refPrice < 3 && refPrice / Number(p.priceUsd) < 3) : ok;
  const best = near.sort((a, b) => Number(b.liquidity.usd) - Number(a.liquidity.usd))[0];
  return best ? { usd: Number(best.priceUsd), change: Number(best?.priceChange?.h24) || 0 } : null;
}

// ─── Real-time fiat FX rates (all quoted in USD per 1 unit of currency) ───
// Uses open.er-api.com (free, CORS-enabled, no key). Falls back to frankfurter.app.
async function fetchFiatRates() {
  const now = Date.now();
  if (fiatRatesCache && now - fiatRatesCacheTime < FIAT_CACHE_DURATION) return fiatRatesCache;

  // Primary: open.er-api.com — returns rates vs USD base
  try {
    const res = await fetchWithTimeout('https://open.er-api.com/v6/latest/USD', 8000);
    if (res.ok) {
      const data = await res.json();
      if (data?.rates) {
        // rates[X] = X per 1 USD — store as-is for direct multiplication
        const out = { USD: 1 };
        for (const [code, perUsd] of Object.entries(data.rates)) {
          if (typeof perUsd === 'number' && perUsd > 0) out[code] = perUsd;
        }
        fiatRatesCache = out;
        fiatRatesCacheTime = now;
        return out;
      }
    }
  } catch {}

  // Fallback: frankfurter.app (European Central Bank reference rates)
  try {
    const res = await fetchWithTimeout('https://api.frankfurter.app/latest?from=USD', 8000);
    if (res.ok) {
      const data = await res.json();
      if (data?.rates) {
        const out = { USD: 1 };
        for (const [code, perUsd] of Object.entries(data.rates)) {
          if (typeof perUsd === 'number' && perUsd > 0) out[code] = perUsd;
        }
        fiatRatesCache = out;
        fiatRatesCacheTime = now;
        return out;
      }
    }
  } catch {}

  return fiatRatesCache || { USD: 1 };
}

// ─── Batch stock quotes ───────────────────────────────────────────────────
// Fetches multiple tickers at once from Yahoo Finance v7 (supports CORS on
// most networks). Falls back to individual fetchStockLive calls for misses.
// Persisted to localStorage so a returning visitor sees last-known prices
// instantly (rendered on first paint) while a fresh fetch runs in the
// background — instead of staring at "—" until the network round-trip lands.
const STOCK_CACHE_KEY = 'crypto_tracker_stock_cache_v1';
const STOCK_CACHE_TIME_KEY = 'crypto_tracker_stock_cache_t_v1';
let batchStockCache = _loadCache(STOCK_CACHE_KEY);
let batchStockCacheTime = (() => { try { return Number(localStorage.getItem(STOCK_CACHE_TIME_KEY)) || 0; } catch { return 0; } })();
function _persistStockCache() {
  _saveCache(STOCK_CACHE_KEY, batchStockCache);
  try { localStorage.setItem(STOCK_CACHE_TIME_KEY, String(batchStockCacheTime)); } catch {}
}

// ── Tokenized stocks (xStocks by Backed) via CoinGecko ────────────────────
// xStocks are ERC-20/SPL tokens each backed 1:1 by a real share, so they price
// like any CoinGecko token. One markets call for the whole xstocks-ecosystem
// category returns price, 24h change, logo AND the canonical coin id for every
// xStock — far more reliable than guessing a Binance trading-pair symbol.
// Symbols are the underlying ticker + a trailing "X" (AAPLX → AAPL).
const XSTOCK_MARKET_KEY = 'crypto_tracker_xstock_mkt_v1';
let xstockMarket = _loadCache(XSTOCK_MARKET_KEY); // { [TICKER]: { usd, usd_24h_change, id, image, name, symbol, source } }
let xstockMarketTime = (() => { try { return Number(localStorage.getItem(XSTOCK_MARKET_KEY + '_t')) || 0; } catch { return 0; } })();

function _xstockTickerFromSymbol(sym) {
  const s = String(sym || '').toUpperCase();
  return s.endsWith('X') ? s.slice(0, -1) : s;
}

async function fetchXstockMarket() {
  const now = Date.now();
  if (Object.keys(xstockMarket).length && now - xstockMarketTime < STOCK_CACHE_DURATION) return xstockMarket;
  const url = `${COINGECKO_BASE}/coins/markets?vs_currency=usd&category=xstocks-ecosystem&per_page=250&price_change_percentage=24h`;
  const data = await fetchJSON(url);
  if (Array.isArray(data) && data.length) {
    const next = {};
    for (const c of data) {
      const ticker = _xstockTickerFromSymbol(c.symbol);
      const px = Number(c.current_price);
      if (!ticker || !isFinite(px) || px <= 0) continue;
      next[ticker] = {
        usd: px,
        usd_24h_change: Number(c.price_change_percentage_24h) || 0,
        id: c.id,
        image: c.image || '',
        name: c.name || ticker,
        symbol: String(c.symbol || '').toUpperCase(),
        source: 'coingecko',
      };
    }
    if (Object.keys(next).length) {
      xstockMarket = next;
      xstockMarketTime = now;
      _saveCache(XSTOCK_MARKET_KEY, xstockMarket);
      try { localStorage.setItem(XSTOCK_MARKET_KEY + '_t', String(now)); } catch {}
    }
  }
  return xstockMarket;
}

// Company logos for plain stocks. A tokenized share carries its company's
// logo on CoinGecko, so the xStocks market doubles as a logo table for the
// real ticker: stock:aapl shows the same Apple mark AAPLx does. Synchronous
// read from the cache, plus a one-shot load for when the cache is empty.
export function stockLogoFor(ticker) {
  return xstockMarket[String(ticker || '').toUpperCase()]?.image || ''
}
let _xsLogoLoad = null
export function loadStockLogos() {
  if (Object.keys(xstockMarket).length) return Promise.resolve(xstockMarket)
  return (_xsLogoLoad ||= fetchXstockMarket().catch(() => xstockMarket))
}

// Resolve a WalletLens xstock id (xstock:aapl) → CoinGecko coin id (apple-xstock).
async function xstockCoinId(id) {
  const ticker = id.slice(XSTOCK_PREFIX.length).toUpperCase();
  if (xstockMarket[ticker]?.id) return xstockMarket[ticker].id;
  const mkt = await fetchXstockMarket();
  return mkt[ticker]?.id || null;
}

function parseStooqBatchCsv(text) {
  // Stooq multi-ticker CSV: first line = headers, subsequent lines = one ticker each
  const lines = text.trim().split('\n');
  if (lines.length < 2) return null;
  const headers = lines[0].split(',');
  const nameIdx   = headers.indexOf('Name');
  const closeIdx  = headers.indexOf('Close');
  const openIdx   = headers.indexOf('Open');
  const out = {};
  for (let i = 1; i < lines.length; i++) {
    const vals = lines[i].split(',');
    const name = nameIdx >= 0 ? vals[nameIdx] : '';
    const close = parseFloat(vals[closeIdx]);
    const open  = parseFloat(vals[openIdx]);
    if (!isFinite(close) || close <= 0) continue;
    const change = isFinite(open) && open > 0 ? ((close - open) / open) * 100 : 0;
    // Symbol is the Name column value (Stooq uses full name; use ticker from caller)
    // Use position in lines to map back to tickers — stored separately
    out[i - 1] = { usd: close, usd_24h_change: change, name };
  }
  return out;
}

/**
 * Batch stock prices, the way crypto prices already work.
 *
 * Crypto does no live upstream work per request: a cron writes market.json,
 * every client reads that one file from its own origin, and nothing fans out
 * to a third party while somebody is waiting. Stocks did the opposite — the
 * Buy Asset picker asked /api/stocks for all 130 popular tickers, and that
 * function then queried Stooq and Yahoo live, per request, per visitor.
 *
 * It could not work. 130 symbols across two Yahoo hosts is up to 260
 * subrequests against Cloudflare's limit of 50 per invocation, and the
 * function's own timeouts summed past the caller's budget, so the picker
 * showed a dash on every row while the price field sat on FETCHING.
 *
 * stock-prices.json already existed and already covered 125 of those 130
 * tickers — it is why the dashboard ticker kept working while this did not.
 * The five it misses are bStock entries, which Stooq cannot price anyway.
 *
 * So the file comes first here, exactly as market.json does for crypto, and
 * the edge function is asked only about whatever is genuinely missing. On the
 * common path that is nothing, and no third-party request happens at all.
 */
async function fetchTwelveDataBatch(tickers) {
  // While the US market is open, every ticker is quoted live: the snapshot is
  // rebuilt only three times a day, so reading it first left popular stocks
  // and ETFs hours behind the market (a user saw totals "not updating"). The
  // snapshot still fills any ticker the live sources missed. Out of hours the
  // snapshot holds the last close, so it is read first and the network skipped.
  if (usSessionOpen()) {
    // No per-ticker proxy fan-out here: it is for outages, and every 30 s it
    // would hammer free proxies. The snapshot covers a gap instead.
    const live = (await _fetchStocksRemote(tickers, { fanout: false })) || {};
    const gaps = tickers.filter(t => !live[String(t).toUpperCase()]);
    if (gaps.length) {
      const snap = await fetchStaticStockPrices();
      for (const t of gaps) {
        const p = snap?.[`${STOCK_PREFIX}${String(t).toLowerCase()}`];
        if (p && p.usd > 0) live[String(t).toUpperCase()] = { usd: p.usd, usd_24h_change: p.usd_24h_change || 0, name: '', source: 'snapshot' };
      }
    }
    return live;
  }
  const out = {};
  const staticPrices = await fetchStaticStockPrices();
  if (staticPrices) {
    for (const t of tickers) {
      const p = staticPrices[`${STOCK_PREFIX}${String(t).toLowerCase()}`];
      if (p && p.usd > 0) {
        out[String(t).toUpperCase()] = {
          usd: p.usd,
          usd_24h_change: p.usd_24h_change || 0,
          name: '',
          source: 'snapshot',
        };
      }
    }
  }

  const remaining = tickers.filter(t => !out[String(t).toUpperCase()]);
  if (remaining.length === 0) return out;

  const live = await _fetchStocksRemote(remaining);
  return live ? { ...out, ...live } : out;
}

/** The live paths, for the few tickers the snapshot does not carry. */
async function _fetchStocksRemote(tickers, { fanout = true } = {}) {
  // ── 0. Same-origin /api/stocks Pages Function — runs server-side, no CORS ──
  try {
    // Headroom over the function's own 4.5s budget. At 6s this raced the
    // edge and lost: the response was discarded and every fallback below is
    // a third-party host, which on a filtered device reaches nothing at all.
    const url = siteApi(`/api/stocks?symbols=${encodeURIComponent(tickers.join(','))}`);
    const res = await fetchWithTimeout(url, 9000);
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data === 'object' && !data.error) {
        const out = {};
        for (const [sym, q] of Object.entries(data)) {
          if (typeof q.price === 'number' && q.price > 0) {
            out[sym.toUpperCase()] = { usd: q.price, usd_24h_change: q.change_pct || 0, name: q.name || sym, source: q.source || 'edge' };
          }
        }
        if (Object.keys(out).length > 0) return out;
      }
    }
  } catch {}

  // ── 1. Stooq batch CSV — all tickers in one request, no key, CORS-enabled ──
  try {
    const syms = tickers.map(t => `${t.toLowerCase()}.us`).join('%3B'); // %3B = ;
    const url = `https://stooq.com/q/l/?s=${syms}&f=sd2t2ohlcvn&h&e=csv`;
    // Stooq has no CORS headers → direct fetch fails in the browser. Try direct
    // (works on some networks) then fall back to our server-side proxy.
    let res = await fetchWithTimeout(url, 6000).catch(() => null);
    if (!res || !res.ok) res = await fetchWithTimeout(DENO_PROXY(url), 7000).catch(() => null);
    if (res && res.ok) {
      const text = await res.text();
      const byIdx = parseStooqBatchCsv(text);
      if (byIdx && Object.keys(byIdx).length > 0) {
        const out = {};
        for (const [idx, data] of Object.entries(byIdx)) {
          const sym = tickers[Number(idx)];
          if (sym) out[sym.toUpperCase()] = { ...data, source: 'stooq' };
        }
        if (Object.keys(out).length > 0) return out;
      }
    }
  } catch {}

  // ── 2. corsproxy → Yahoo Finance v8 chart for each ticker, capped concurrency ──
  // Only reached once both batch sources above have failed for every ticker
  // (e.g. an outage), so `tickers` can be the full ~130-symbol watchlist.
  // Firing all of them at once — each retrying up to CORS_PROXIES.length
  // proxies — would burst hundreds of simultaneous cross-origin requests at
  // free proxy services, tanking the page and likely getting the client
  // rate-limited. Cap in-flight ticker fetches instead.
  if (!fanout) return null;
  try {
    const results = await mapWithConcurrency(tickers, YAHOO_FALLBACK_CONCURRENCY, async sym => {
      for (const wrap of CORS_PROXIES) {
        try {
          const target = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
          const res = await fetchWithTimeout(wrap(target), 5000);
          if (!res.ok) continue;
          const meta = (await res.json())?.chart?.result?.[0]?.meta;
          if (meta && typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0) {
            return { sym: sym.toUpperCase(), usd: meta.regularMarketPrice, usd_24h_change: meta.regularMarketChangePercent || 0, name: meta.longName || sym };
          }
        } catch {}
      }
      return null;
    }, { giveUpAfter: YAHOO_FALLBACK_CONCURRENCY });
    const out = {};
    for (const r of results) {
      if (r) out[r.sym] = { usd: r.usd, usd_24h_change: r.usd_24h_change, name: r.name, source: 'yahoo-proxy' };
    }
    if (Object.keys(out).length > 0) return out;
  } catch {}

  return null;
}

async function fetchOneTicker(sym) {
  const ticker = sym.toUpperCase();
  // 1. Yahoo v8/chart — no crumb needed for single-symbol calls
  for (const host of ['query1', 'query2']) {
    try {
      const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=5d`;
      const res = await fetchWithTimeout(url, 4000);
      if (res.ok) {
        const meta = (await res.json())?.chart?.result?.[0]?.meta;
        if (meta && typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0) {
          return { usd: meta.regularMarketPrice, usd_24h_change: meta.regularMarketChangePercent || 0, name: meta.longName || meta.shortName || ticker, source: 'yahoo' };
        }
      }
    } catch {}
  }
  // 2. Stooq CSV (direct, then server-side proxy — Stooq has no CORS headers)
  try {
    const stooqUrl = `https://stooq.com/q/l/?s=${encodeURIComponent(ticker.toLowerCase())}.us&f=sd2t2ohlcvn&h&e=csv`;
    let res = await fetchWithTimeout(stooqUrl, 4000).catch(() => null);
    if (!res || !res.ok) res = await fetchWithTimeout(DENO_PROXY(stooqUrl), 6000).catch(() => null);
    if (res && res.ok) {
      const parsed = parseStooqRow(await res.text());
      if (parsed) return { ...parsed, source: 'stooq' };
    }
  } catch {}
  // 3. CORS proxy → Yahoo v8
  for (const wrap of CORS_PROXIES) {
    try {
      const target = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=5d`;
      const res = await fetchWithTimeout(wrap(target), 4000);
      if (!res.ok) continue;
      const meta = (await res.json())?.chart?.result?.[0]?.meta;
      if (meta && typeof meta.regularMarketPrice === 'number' && meta.regularMarketPrice > 0) {
        return { usd: meta.regularMarketPrice, usd_24h_change: meta.regularMarketChangePercent || 0, name: meta.longName || ticker, source: 'yahoo-proxy' };
      }
    } catch {}
  }
  return null;
}

// Tickers that every batch source failed to price, and when. They are left
// out of the batch refresh for UNPRICEABLE_TTL instead of being retried on
// every call: a symbol no source lists (a delisted ticker, a bStock before
// it routed to Binance) used to cost ~16 doomed third-party requests per
// refresh, and the popular-ticker pre-warm below ran that on every page load.
// Persisted so a reload does not start the fan-out over.
const STOCK_MISS_KEY = 'wl_stock_miss_v1';
const UNPRICEABLE_TTL = 30 * 60_000;
let stockMissAt = (() => { try { return JSON.parse(localStorage.getItem(STOCK_MISS_KEY) || '{}') || {}; } catch { return {}; } })();
const recentlyUnpriceable = (t, now = Date.now()) => now - (stockMissAt[t] || 0) < UNPRICEABLE_TTL;
function _persistStockMisses() {
  try { localStorage.setItem(STOCK_MISS_KEY, JSON.stringify(stockMissAt)); } catch {}
}

async function _refreshBatchStocks(tickers) {
  const now = Date.now();
  const missing = tickers.filter(t =>
    (!batchStockCache[t] || now - batchStockCacheTime > stockTtl(now) || intlStale(t, now))
    && !(!batchStockCache[t] && recentlyUnpriceable(t, now)));
  if (missing.length === 0) return batchStockCache;

  // Foreign listings first, on their own path; the US sources cannot price them.
  const intlMissing = missing.filter(isIntlTicker);
  if (intlMissing.length > 0) {
    const intl = await fetchIntlQuotes(intlMissing);
    for (const [sym, data] of Object.entries(intl)) { batchStockCache[sym] = data; intlFetchedAt[sym] = Date.now(); }
  }
  // bStocks trade only on Binance; the Stooq/Yahoo chain below cannot price them.
  const bMissing = missing.filter(t => BSTOCK_SYMBOLS[t.toLowerCase()]);
  if (bMissing.length > 0) {
    const quotes = await Promise.all(bMissing.map(async t => ({ t, q: await fetchBStockQuote(t) })));
    for (const { t, q } of quotes) if (q) batchStockCache[t] = q;
  }
  const usMissing = missing.filter(t => !isIntlTicker(t) && !BSTOCK_SYMBOLS[t.toLowerCase()]);

  // Primary: Twelve Data → Stooq batch → Yahoo proxy
  const batchResult = usMissing.length ? await fetchTwelveDataBatch(usMissing) : null;
  if (batchResult) {
    for (const [sym, data] of Object.entries(batchResult)) {
      batchStockCache[sym] = data;
    }
  }

  // For any tickers the batch missed, fall back to individual Yahoo/Stooq
  // fetches — capped like the proxy fallback above, so a full outage on a
  // ~130-ticker list does not open 130 request chains at once.
  const stillMissing = usMissing.filter(t => !batchStockCache[t]);
  if (stillMissing.length > 0) {
    const results = await mapWithConcurrency(stillMissing, YAHOO_FALLBACK_CONCURRENCY, async t => ({ t, data: await fetchOneTicker(t) }),
      { giveUpAfter: YAHOO_FALLBACK_CONCURRENCY, ok: r => !!r.data });
    for (const r of results) {
      if (r?.data) batchStockCache[r.t] = r.data;
    }
  }

  // Remember what nothing could price, and forget what something now did.
  // Only when some source answered at all: a run where everything failed is
  // a network problem (offline, outage), not proof the symbols are unpriceable.
  let missChanged = false;
  const anyPriced = missing.some(t => batchStockCache[t]);
  for (const t of missing) {
    if (batchStockCache[t]) { if (stockMissAt[t]) { delete stockMissAt[t]; missChanged = true; } }
    else if (anyPriced) { stockMissAt[t] = now; missChanged = true; }
  }
  if (missChanged) _persistStockMisses();

  // Mark fresh only if we actually have data; a fully-failed poll must retry.
  if (Object.keys(batchStockCache).length > 0) { batchStockCacheTime = now; _persistStockCache(); }
  return batchStockCache;
}

// De-duped background refresh so many callers opening the sheet don't each
// fire their own network fan-out.
let _stockRefreshInFlight = null;
function _refreshBatchStocksInBackground(tickers) {
  if (_stockRefreshInFlight) return _stockRefreshInFlight;
  const before = batchStockCacheTime;
  _stockRefreshInFlight = _refreshBatchStocks(tickers)
    .then(r => {
      // The dashboard asks again at once instead of waiting for its next poll,
      // but only when quotes really arrived: a failed refresh leaves the cache
      // stale, and announcing it would set off another refresh straight away.
      if (batchStockCacheTime !== before) {
        try { if (typeof window !== 'undefined') window.dispatchEvent(new Event('wl-stock-prices')) } catch { /* no window */ }
      }
      return r;
    })
    .finally(() => { _stockRefreshInFlight = null; });
  return _stockRefreshInFlight;
}

async function fetchBatchStocks(tickers) {
  const now = Date.now();
  const haveAll = tickers.every(t => batchStockCache[t]);
  // Stale-while-revalidate: if every requested ticker already has a cached
  // price, return it instantly (so prices paint immediately) and only kick a
  // background refresh when it's gone stale. We block on the network only when
  // some ticker has never been fetched — there's nothing to show otherwise.
  if (haveAll) {
    if (now - batchStockCacheTime > stockTtl(now) || tickers.some(t => intlStale(t, now))) _refreshBatchStocksInBackground(tickers);
    return batchStockCache;
  }
  return _refreshBatchStocks(tickers);
}
// Map a WalletLens asset id to a Stooq symbol string for historical CSV downloads.
// Yahoo Finance uses different symbols than Stooq for metals.
// GC=F (gold), SI=F (silver), HG=F (copper), PL=F (platinum).
function yahooTickerFor(id) {
  if (id === GOLD_ID) return 'GC=F';
  if (id === SILVER_ID) return 'SI=F';
  if (id === COPPER_ID) return 'HG=F';
  if (id === PLATINUM_ID) return 'PL=F';
  if (BSTOCK_UNDERLYING[id]) return BSTOCK_UNDERLYING[id].replace(/\.us$/, '').toUpperCase();
  if (id.startsWith(STOCK_PREFIX)) return id.slice(STOCK_PREFIX.length).toUpperCase();
  return null;
}

function stooqSymbolFor(id) {
  if (id === GOLD_ID) return 'xauusd';
  if (id === SILVER_ID) return 'xagusd';
  if (id === COPPER_ID) return 'xcuusd';
  if (id === PLATINUM_ID) return 'xptusd';
  // bStocks: use underlying stock history (NVDAB → nvda.us, etc.)
  if (BSTOCK_UNDERLYING[id]) return BSTOCK_UNDERLYING[id];
  if (id.startsWith(STOCK_PREFIX)) {
    const t = id.slice(STOCK_PREFIX.length);
    return isIntlTicker(t) ? null : `${t.toLowerCase()}.us`; // foreign listings have no Stooq .us symbol
  }
  return null;
}

function parseStooqCsv(text, days) {
  const lines = text.trim().split('\n');
  if (lines.length < 2) return [];
  const headers = lines[0].split(',');
  const closeIdx = headers.indexOf('Close');
  const dateIdx = headers.indexOf('Date');
  if (closeIdx < 0 || dateIdx < 0) return [];
  const rows = lines.slice(1)
    .map(l => l.split(','))
    .map(cols => ({ date: cols[dateIdx], close: parseFloat(cols[closeIdx]) }))
    .filter(r => r.date && isFinite(r.close) && r.close > 0);
  const tail = rows.slice(-Math.max(days, 7));
  return tail.map(r => ({ date: r.date, time: r.date, price: r.close }));
}

// Stooq daily CSV — returns [{ date, time, price }] for the most recent `days` rows.
async function fetchStooqHistory(symbol, days = 30) {
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol)}&i=d`;
  try {
    const res = await fetchWithTimeout(url, 5000);
    if (res.ok) {
      const out = parseStooqCsv(await res.text(), days);
      if (out.length > 0) return out;
    }
  } catch {}
  for (const wrap of CORS_PROXIES) {
    try {
      const res = await fetchWithTimeout(wrap(url), 5000);
      if (res.ok) {
        const out = parseStooqCsv(await res.text(), days);
        if (out.length > 0) return out;
      }
    } catch {}
  }
  return [];
}


// Yahoo Finance v8 OHLCV fetch for stocks, ETFs, metals
async function fetchYahooOHLCV(ticker, days = 180) {
  // BRK.B is BRK-B on Yahoo, but 2222.SR keeps its exchange suffix.
  const up = (ticker || '').toUpperCase()
  const sym = isIntlTicker(up) ? up : up.replace(/\./g, '-')
  const range = days <= 7 ? '5d' : days <= 60 ? '3mo' : days <= 180 ? '6mo' : '1y'
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']

  // Helper to parse Yahoo chart JSON into OHLCV rows
  const parseYahoo = (data) => {
    const result = data?.chart?.result?.[0]
    if (!result?.indicators?.quote?.[0]) return []
    const q = result.indicators.quote[0]
    const ts = result.timestamp || []
    const out = []
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i]
      if (isFinite(o) && isFinite(h) && isFinite(l) && isFinite(c) && o > 0 && h > 0 && l > 0 && c > 0) {
        out.push({ date: new Date(ts[i] * 1000).toISOString().slice(0, 10), open: o, high: h, low: l, close: c, volume: v || 0 })
      }
    }
    return out
  }

  // 1. Try direct Yahoo Finance hosts first
  for (const host of hosts) {
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=${range}`
      const res = await fetchWithTimeout(url, 8000)
      if (!res.ok) continue
      const data = await res.json()
      const out = parseYahoo(data)
      if (out.length > 10) return out
    } catch {}
  }

  // 2. Fallback through Deno proxy (browser CORS blocks direct Yahoo)
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=${range}`
    const res = await fetchWithTimeout(DENO_PROXY(url), 10000)
    if (res.ok) {
      const data = await res.json()
      const out = parseYahoo(data)
      if (out.length > 10) return out
    }
  } catch {}
  // 3. Last resort: other CORS proxies
  for (const wrap of CORS_PROXIES.filter(p => p !== DENO_PROXY)) {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=${range}`
      const res = await fetchWithTimeout(wrap(url), 8000)
      if (!res.ok) continue
      const text = await res.text()
      let data
      try { data = JSON.parse(text) } catch { continue }
      const out = parseYahoo(data)
      if (out.length > 10) return out
    } catch {}
  }

  return []
}

// Yahoo candles fetched by the browser: Yahoo's two hosts directly and each
// CORS relay, raced, first usable answer wins. The fallback for when the
// /api/candles function gets nothing (Yahoo blocks some server IPs).
async function fetchYahooCandlesFromBrowser(ticker, tf) {
  const { YAHOO_PLANS, parseYahooCandles, groupCandles } = await import('./chartSignals');
  const plan = YAHOO_PLANS[tf] || YAHOO_PLANS['1d'];
  const path = `/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${plan.interval}&range=${plan.range}`;
  const urls = [
    `https://query1.finance.yahoo.com${path}`,
    `https://query2.finance.yahoo.com${path}`,
    ...CORS_PROXIES.map(wrap => wrap(`https://query1.finance.yahoo.com${path}`)),
  ];
  const attempt = async (url) => {
    const res = await fetchWithTimeout(url, 9000);
    if (!res.ok) throw new Error(String(res.status));
    const rows = parseYahooCandles(JSON.parse(await res.text()));
    if (rows.length <= 10) throw new Error('empty');
    return plan.group ? groupCandles(rows, plan.group) : rows;
  };
  try { return await Promise.any(urls.map(attempt)); } catch { return []; }
}

// Per-wallet holdings for QR snapshots — getPortfolio() aggregates across
// wallets (no wallet_id on holdings), which previously collapsed multi-wallet
// portfolios into the first wallet on restore.
async function holdingsPerWallet(wallets) {
  const out = []
  for (const w of wallets) {
    const hs = await api.getPortfolio(w.id)
    for (const h of hs) out.push({ ...h, wallet_id: w.id })
  }
  return out
}

// ─── The user's country, for opening the stock picker on their market ───
// Cloudflare's view of the connection first (/api/geo), then the device's
// language region and time zone. Remembered for a week.
const COUNTRY_KEY = 'wl_country';
let _countryLoad = null;
export function detectCountry() {
  try {
    const hit = JSON.parse(localStorage.getItem(COUNTRY_KEY) || 'null');
    if (hit?.c && Date.now() - hit.t < 7 * 864e5) return Promise.resolve(hit.c);
  } catch {}
  return (_countryLoad ||= (async () => {
    let c = '';
    try {
      const res = await fetchWithTimeout(siteApi('/api/geo'), 3000);
      if (res.ok) c = String((await res.json())?.country || '').toUpperCase();
    } catch {}
    if (!/^[A-Z]{2}$/.test(c) || c === 'XX' || c === 'T1') c = countryFromDevice();
    if (c) { try { localStorage.setItem(COUNTRY_KEY, JSON.stringify({ c, t: Date.now() })); } catch {} }
    return c;
  })());
}

// ─── Every stock listed on a market ─────────────────────────────────────
// From /api/market-list (the whole exchange, largest first, local price and
// USD). Kept in memory for 15 minutes per market. Each row also primes the
// price cache, so a stock picked from the list is priced at once.
const _marketLists = {};
export async function getMarketList(market) {
  const hit = _marketLists[market];
  if (hit && Date.now() - hit.t < 15 * 60 * 1000) return hit.v;
  try {
    const res = await fetchWithTimeout(siteApi(`/api/market-list?market=${encodeURIComponent(market)}`), 12000);
    if (!res.ok) return null;
    const body = await res.json();
    // Rows of [t, n, p, cur, u, c] (ticker, name, local price, currency, USD, change %).
    // Older responses sent objects under `stocks`; read either shape.
    const stocks = Array.isArray(body?.rows)
      ? body.rows.filter(r => Array.isArray(r) && r[0]).map(([t, n, p, cur, u, c]) => ({ t, n, p, cur, u, c }))
      : (Array.isArray(body?.stocks) ? body.stocks.filter(x => x?.t) : []);
    if (stocks.length === 0) return null;
    const v = { total: body.total || stocks.length, stocks };
    _marketLists[market] = { t: Date.now(), v };
    for (const x of stocks) {
      if (x.u > 0 && !batchStockCache[x.t]) {
        batchStockCache[x.t] = { usd: x.u, usd_24h_change: x.c || 0, name: x.n, source: 'screener', local: { price: x.p, currency: x.cur } };
      }
    }
    return v;
  } catch { return null; }
}

// ─── Search for a listed company on any market ─────────────────────────
// Our function first (Yahoo search, server side), then Yahoo through the
// relays. Shares and ETFs only: [{ symbol, name, exchange }].
export async function searchStocks(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const pick = (data) => (Array.isArray(data?.quotes) ? data.quotes : [])
    .filter(x => x?.symbol && (x.quoteType === 'EQUITY' || x.quoteType === 'ETF'))
    .slice(0, 12)
    .map(x => ({ symbol: String(x.symbol).toUpperCase(), name: x.shortname || x.longname || x.symbol, exchange: x.exchDisp || x.exchange || '' }));
  try {
    const res = await fetchWithTimeout(siteApi(`/api/stock-search?q=${encodeURIComponent(q)}`), 6000);
    if (res.ok) {
      const body = await res.json();
      if (Array.isArray(body?.results) && body.results.length) return body.results;
    }
  } catch {}
  const target = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=15&newsCount=0&listsCount=0`;
  for (const via of [u => u, ...CORS_PROXIES]) {
    try {
      const res = await fetchWithTimeout(via(target), 5000);
      if (!res.ok) continue;
      const found = pick(JSON.parse(await res.text()));
      if (found.length) return found;
    } catch {}
  }
  return [];
}

/** A finite number from whatever was stored (a number, or one saved as text), else 0. */
const num = (v) => { const n = typeof v === 'string' ? Number(v.trim()) : Number(v); return Number.isFinite(n) ? n : 0 }

/** A restored trade made whole: numbers as numbers, and a date (its own, the day it was recorded, or today). */
export function cleanTx(t) {
  const amount = Math.abs(num(t?.amount)), price = Math.max(0, num(t?.price_per_unit))
  const date = /^\d{4}-\d{2}-\d{2}/.test(String(t?.date || '')) ? String(t.date).slice(0, 10)
    : /^\d{4}-\d{2}-\d{2}/.test(String(t?.created_at || '')) ? String(t.created_at).slice(0, 10)
    : new Date().toISOString().slice(0, 10)
  return { ...t, amount, price_per_unit: price, total_cost: Number.isFinite(Number(t?.total_cost)) && t?.total_cost !== '' && t?.total_cost != null ? Number(t.total_cost) : amount * price, date }
}

export const api = {
  // Wallets
  getWallets: async () => loadData('wallets'),

  createWallet: async ({ name, description }) => {
    const wallets = loadData('wallets');
    const wallet = {
      id: bumpId('crypto_tracker_next_wallet_id'),
      name,
      description: description || '',
      created_at: new Date().toISOString(),
    };
    wallets.unshift(wallet);
    saveData('wallets', wallets);
    return wallet;
  },

  deleteWallet: async (id) => {
    const wallets = loadData('wallets').filter(w => w.id !== id);
    saveData('wallets', wallets);
    const txs = loadData('transactions').filter(t => t.wallet_id !== id);
    saveData('transactions', txs);
    return null;
  },

  // Transactions
  getTransactions: async (walletId) => {
    let txs = loadData('transactions');
    if (walletId) txs = txs.filter(t => t.wallet_id === parseInt(walletId));
    // A trade with no date (an old or hand-edited backup) sorts last, not crashes the list.
    return txs.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  },

  getPortfolio: async (walletId) => api.peekPortfolio(walletId),

  // The same holdings, read without a promise, so Home's first frame can draw
  // them. They are on this device; nothing about them needs waiting for.
  peekPortfolio: (walletId) => {
    let txs = loadData('transactions');
    if (walletId) txs = txs.filter(t => t.wallet_id === parseInt(walletId));
    // Sort ascending so cost-basis removal uses the correct running average.
    // For transactions on the SAME calendar date, fall back to insertion order
    // (id ascending) — otherwise a same-day sell logged after a buy would be
    // applied to a zero balance first (clamped to 0) and the trade wouldn't
    // reflect. Transactions are stored newest-first, so date alone leaves
    // same-day trades in reverse chronological order.
    txs = txs.slice().sort((a, b) => {
      const d = (a.date || '').localeCompare(b.date || '');
      if (d !== 0) return d;
      return (a.id || 0) - (b.id || 0);
    });

    const holdings = {};
    for (let tx of txs) {
      // Gold, silver or cash an import filed as crypto ("xau", "usd") joins
      // the real holding instead of standing beside it as a second one.
      const moved = reclassifyAsset(tx.coin_id, tx.coin_symbol, tx.category);
      if (moved) tx = { ...tx, ...moved };
      // Normalize crypto IDs so legacy/mis-IDed transactions (e.g. "avalanche")
      // fold into the same holding as the canonical ID ("avalanche-2"). Non-crypto
      // assets use prefixed IDs (stock:, fiat:, metal:) and are left untouched.
      const cid = (tx.category === 'crypto' || !tx.category)
        ? normalizeCoinId(tx.coin_id, tx.coin_symbol)
        : tx.coin_id;
      if (!holdings[cid]) {
        holdings[cid] = {
          coin_id: cid,
          coin_symbol: tx.coin_symbol,
          coin_name: tx.coin_name || '',
          coin_image: tx.coin_image || '',
          category: tx.category || 'crypto',
          amount: 0,
          total_invested: 0,
        };
      }
      // Latest non-empty metadata wins
      if (tx.coin_name) holdings[cid].coin_name = tx.coin_name;
      if (tx.coin_image) holdings[cid].coin_image = tx.coin_image;
      if (tx.category) holdings[cid].category = tx.category;

      // Numbers only. An import can leave an amount as text ("0.5"), and
      // adding text to a number joins them ("00.5"), which dropped the whole
      // holding; a cost that is not a number made every total NaN.
      const qty = num(tx.amount);
      if (!(qty > 0)) continue;
      tx = { ...tx, amount: qty, total_cost: num(tx.total_cost) };
      if (tx.type === 'buy' || tx.type === 'deposit') {
        holdings[cid].amount += tx.amount;
        holdings[cid].total_invested += tx.total_cost;
      } else if (tx.type === 'sell' || tx.type === 'withdraw') {
        const h = holdings[cid];
        // Deduct cost basis (avg_cost × sold_qty) not sell proceeds, so avg buy price stays correct.
        // Clamp the sold quantity to the running balance — an oversell (typo or
        // missing buy record) must not drive the holding negative, which would
        // silently eat into any later buys.
        const avgCost = h.amount > 0 ? h.total_invested / h.amount : 0;
        const sold = Math.min(tx.amount, Math.max(0, h.amount));
        h.total_invested = Math.max(0, h.total_invested - avgCost * sold);
        h.amount = Math.max(0, h.amount - sold);
      }
    }

    return Object.values(holdings).filter(h => h.amount > 0.00000001);
  },

  addTransaction: async (data) => {
    const txs = loadData('transactions');
    // Stored as numbers whatever the caller sent: text, a missing price or a
    // negative amount would otherwise corrupt every sum made from this trade.
    data = { ...data, amount: Math.abs(num(data.amount)), price_per_unit: Math.max(0, num(data.price_per_unit)) };
    const totalCost = data.amount * data.price_per_unit;
    // Saved under the asset's own id and class, so nothing new is a duplicate.
    const moved = reclassifyAsset(data.coin_id, data.coin_symbol, data.category);
    if (moved) data = { ...data, ...moved };
    const category = data.category || 'crypto';
    const coin_id = category === 'crypto'
      ? normalizeCoinId(data.coin_id, data.coin_symbol)
      : data.coin_id;
    const tx = {
      id: bumpId('crypto_tracker_next_tx_id'),
      wallet_id: parseInt(data.wallet_id),
      type: data.type,
      category,
      coin_id,
      coin_symbol: data.coin_symbol,
      coin_name: data.coin_name || '',
      coin_image: data.coin_image || '',
      amount: data.amount,
      price_per_unit: data.price_per_unit,
      total_cost: totalCost,
      exchange: data.exchange || '',
      notes: data.notes || '',
      date: data.date || new Date().toISOString().split('T')[0],
      created_at: new Date().toISOString(),
    };
    txs.unshift(tx);

    // Update manual price for non-crypto assets so holdings show current value
    if (category !== 'crypto') {
      const manual = loadData('manual_prices', {});
      manual[data.coin_id] = {
        usd: data.price_per_unit,
        usd_24h_change: manual[data.coin_id]?.usd_24h_change || 0,
        updated_at: new Date().toISOString(),
      };
      saveData('manual_prices', manual);
    }

    saveData('transactions', txs);
    return tx;
  },

  deleteTransaction: async (id) => {
    const txs = loadData('transactions').filter(t => t.id !== id);
    saveData('transactions', txs);
    return null;
  },

  /**
   * Fill in a cost basis the network was too slow to supply, after the fact.
   *
   * Seeding a holding at its live price is what makes P&L start at zero. When
   * the price fetch has to be abandoned to keep a screen responsive, the
   * alternative is a price of 0 — and a position bought at nothing shows as an
   * infinite gain, which is worse than the wait it avoided.
   *
   * So the write goes ahead at 0 and this repairs it once prices arrive, in
   * the background, with nobody watching a spinner. Only transactions still
   * sitting at 0 are touched, so a real edit is never overwritten and running
   * this twice changes nothing the second time.
   *
   * Returns the number of transactions repaired.
   */
  backfillCostBasis: async (coinIds) => {
    const wanted = new Set();
    for (const id of coinIds || []) {
      if (!id) continue;
      wanted.add(id);
      // addTransaction stores crypto under its canonical id, which is not
      // always the id the caller asked for a price by.
      wanted.add(normalizeCoinId(id));
    }
    if (wanted.size === 0) return 0;

    // Check for work before going looking for prices. The common case is that
    // the fetch beat its deadline and there is nothing here to repair, and a
    // price fan-out fired for no reason is the same cost as one fired for a
    // reason.
    const txs = loadData('transactions');
    const needy = txs.filter(tx => !(tx.price_per_unit > 0) && wanted.has(tx.coin_id));
    if (needy.length === 0) return 0;

    const prices = await api.getPrices([...wanted].join(','));
    let patched = 0;
    for (const tx of needy) {
      const usd = prices?.[tx.coin_id]?.usd;
      if (!(usd > 0)) continue;
      tx.price_per_unit = usd;
      tx.total_cost = tx.amount * usd;
      patched++;
    }
    if (patched > 0) saveData('transactions', txs);
    return patched;
  },

  // Manual (non-crypto) prices
  getManualPrices: () => loadData('manual_prices', {}),
  setManualPrice: (coinId, price) => {
    const manual = loadData('manual_prices', {});
    const prev = manual[coinId];
    const prevPrice = prev?.usd || price;
    const change = prevPrice > 0 ? ((price - prevPrice) / prevPrice) * 100 : 0;
    manual[coinId] = { usd: price, usd_24h_change: change, updated_at: new Date().toISOString() };
    saveData('manual_prices', manual);
    return manual[coinId];
  },

  // Prices — routes each id to the right source:
  //   stock:XXX   → Stooq (real-time US stock close)
  //   metal:xau/xag → gold-api.com (live spot metal price, with CoinGecko fallback)
  //   <crypto id> → CoinGecko simple/price
  //   everything else → manual price cache (localStorage)
  // Synchronous read of whatever prices are already cached (localStorage-backed
  // for stocks/xstocks/crypto). Lets the UI paint last-known prices on first
  // render, before the async getPrices() network fan-out resolves.
  // The last market ranking this device saw, whatever its age, with any live
  // price already in priceCache laid over it. Synchronous, so a list can open
  // full instead of empty while getMarketData() fetches the fresh one.
  getCachedMarketData: (perPage = 50) => {
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(MARKET_CACHE_KEY) || '{}'); } catch {}
    const rows = (cache[250]?.v?.length ? cache[250].v : cache[50]?.v) || [];
    return rows.slice(0, perPage).map(c => {
      const p = priceCache[c.id];
      return p?.usd > 0 ? { ...c, current_price: p.usd, price_change_percentage_24h: p.usd_24h_change ?? c.price_change_percentage_24h } : c;
    });
  },

  getCachedPrices: (ids) => {
    const out = {};
    for (const id of String(ids || '').split(',').filter(Boolean)) {
      if (id.startsWith(STOCK_PREFIX)) {
        const t = id.slice(STOCK_PREFIX.length).toUpperCase();
        if (batchStockCache[t]) out[id] = batchStockCache[t];
      } else if (id.startsWith(XSTOCK_PREFIX)) {
        const t = id.slice(XSTOCK_PREFIX.length).toUpperCase();
        if (xstockMarket[t]) out[id] = xstockMarket[t];
      } else if (priceCache[id]) {
        out[id] = priceCache[id];
      }
    }
    return out;
  },
  getPrices: (() => {
    // In-flight cache: if the same id-set is already being fetched, return the
    // same promise instead of firing a second identical fan-out.
    const _inFlight = new Map();
    return async (ids) => {
    if (!ids) return {};
    // Order-insensitive key so "btc,eth" and "eth,btc" dedupe to one fan-out.
    const key = ids.split(',').filter(Boolean).sort().join(',');
    if (_inFlight.has(key)) return _inFlight.get(key);
    const coinIds = ids.split(',').filter(Boolean);
    const manual = loadData('manual_prices', {});

    const stockIds = coinIds.filter(id => id.startsWith(STOCK_PREFIX));
    const xstockIds = coinIds.filter(id => id.startsWith(XSTOCK_PREFIX));
    const metalIds = coinIds.filter(id => id === GOLD_ID || id === SILVER_ID || id === COPPER_ID || id === PLATINUM_ID);
    const fiatIds = coinIds.filter(id => id.startsWith(FIAT_PREFIX));
    const cryptoLikeIds = coinIds.filter(id =>
      !id.startsWith(STOCK_PREFIX) && !id.startsWith(XSTOCK_PREFIX) && id !== GOLD_ID && id !== SILVER_ID && id !== COPPER_ID && id !== PLATINUM_ID &&
      !id.startsWith('bond:') && !id.startsWith('other:') && !id.startsWith(FIAT_PREFIX)
    );
    const manualFallbackIds = coinIds.filter(id => id.startsWith('bond:') || id.startsWith('other:'));

    const result = {};

    // Fire all three remote sources in parallel
    const tasks = [];

    // Metals
    if (metalIds.length > 0) {
      tasks.push(fetchMetalsLive().then(metals => {
        for (const id of metalIds) {
          if (metals[id]) { result[id] = metals[id]; priceCache[id] = metals[id]; }
          else if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
          // Last known price beats $0. Crypto has always done this via
          // priceCache; metals, stocks and fiat did not, so a single blip in
          // their upstream showed the holding as worthless.
          else if (priceCache[id]?.usd > 0) result[id] = { ...priceCache[id], stale: true };
        }
        _saveCache(PRICE_CACHE_KEY, priceCache);
      }).catch(() => {
        for (const id of metalIds) {
          if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
          else if (priceCache[id]?.usd > 0) result[id] = { ...priceCache[id], stale: true };
        }
      }));
    }

    // Fiat currencies — convert each ISO code to USD-per-unit via live FX.
    // fetchFiatRates returns units-per-USD (e.g. EGP ≈ 52), so the USD value
    // of ONE unit is the reciprocal (1 EGP ≈ $0.019).
    if (fiatIds.length > 0) {
      tasks.push(fetchFiatRates().then(rates => {
        for (const id of fiatIds) {
          const code = id.slice(FIAT_PREFIX.length).toUpperCase();
          const perUsd = rates[code];
          if (typeof perUsd === 'number' && perUsd > 0) {
            result[id] = { usd: 1 / perUsd, usd_24h_change: 0, source: 'er-api', name: code };
            priceCache[id] = result[id];
          } else if (manual[id]) {
            result[id] = { ...manual[id], source: 'manual' };
          } else if (priceCache[id]?.usd > 0) {
            result[id] = { ...priceCache[id], stale: true };
          }
        }
        _saveCache(PRICE_CACHE_KEY, priceCache);
      }).catch(() => {
        for (const id of fiatIds) {
          if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
          else if (priceCache[id]?.usd > 0) result[id] = { ...priceCache[id], stale: true };
        }
      }));
    }

    // Stocks — batch fetch first, fall back to individual for misses
    if (stockIds.length > 0) {
      tasks.push((async () => {
        const tickers = stockIds.map(id => id.slice(STOCK_PREFIX.length).toUpperCase());
        await fetchBatchStocks(tickers);
        await Promise.all(stockIds.map(async id => {
          const ticker = id.slice(STOCK_PREFIX.length).toUpperCase();
          if (batchStockCache[ticker]) {
            result[id] = batchStockCache[ticker];
            priceCache[id] = batchStockCache[ticker];
          } else {
            // Individual fallback for tickers batch missed
            const live = await fetchStockLive(id);
            if (live) { result[id] = { ...live, source: 'stooq' }; priceCache[id] = result[id]; }
            else if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
            // Markets close and stooq rate-limits; a stale quote is far more
            // useful than pricing the position at zero.
            else if (priceCache[id]?.usd > 0) result[id] = { ...priceCache[id], stale: true };
          }
        }));
        _saveCache(PRICE_CACHE_KEY, priceCache);
      })().catch(() => {
        for (const id of stockIds) {
          if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
          else if (priceCache[id]?.usd > 0) result[id] = { ...priceCache[id], stale: true };
        }
      }));
    }

    // Tokenized stocks (xStocks) — priced from CoinGecko. Each xStock is a token
    // backed 1:1 by the real share, listed on CoinGecko with its own price, 24h
    // change and logo. One category fetch covers every xStock. We key by ticker
    // (AAPLX → AAPL) so xstock:aapl resolves regardless of the coin's slug.
    if (xstockIds.length > 0) {
      tasks.push((async () => {
        const mkt = await fetchXstockMarket();
        for (const id of xstockIds) {
          const ticker = id.slice(XSTOCK_PREFIX.length).toUpperCase();
          if (mkt[ticker]) result[id] = mkt[ticker];
          else if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
        }
      })());
    }

    // Crypto (CoinGecko) — only IDs that don't already have a manual override
    const cryptoIds = cryptoLikeIds.filter(id => !manual[id]);
    const manualCryptoLike = cryptoLikeIds.filter(id => manual[id]);
    for (const id of manualCryptoLike) result[id] = { ...manual[id], source: 'manual' };

    if (cryptoIds.length > 0) {
      tasks.push((async () => {
        const now = Date.now();
        // Per coin. See priceFetchedAt for why the global clock was wrong.
        const needsFresh = cryptoIds.some(
          id => !priceCache[id] || now - (priceFetchedAt[id] || 0) > CACHE_DURATION,
        );
        // Entry identity before the fetch. Every write below replaces the entry
        // with a new object, so an id still holding the same reference
        // afterwards is one nothing came back for.
        const beforeFetch = {};
        for (const id of cryptoIds) beforeFetch[id] = priceCache[id];
        // Ids THIS pass has not filled yet — which is not the same question as
        // "ids with nothing in the cache", and the difference is the whole bug.
        //
        // priceCache is persisted, so a coin you have ever seen a price for
        // has an entry forever. Every stage below used to skip any id that had
        // one, so the moment a coin was cached, Binance was the only source
        // that could ever refresh it again. For a coin Binance does not list —
        // STONKBROKER, BASECAT, any small token — that meant never: CoinGecko,
        // CryptoCompare, CoinCap, CoinPaprika, the static market snapshot and
        // the id-resolver were all skipped on its behalf, and the entry from
        // whenever it was first fetched was handed back for good.
        //
        // That is the original report. STONKBROKER was not offered a day-old
        // 0.0112966 because the network failed; it was offered a day-old price
        // because nothing was ever going to ask again.
        //
        // Identity against the pre-fetch entry, so an id another stage has
        // already filled this pass is still skipped and the stages stay cheap.
        //
        // Gated on needsFresh because the old filter was doing double duty: it
        // decided which ids a stage still needed AND, by going empty once
        // everything was cached, throttled the stages between polls. Only the
        // first job was its to do, so the throttle is stated here instead of
        // being a side effect of the bug. When needsFresh is false every id is
        // cached and inside the window, so there is nothing to ask for anyway.
        const unfilled = () => (needsFresh
          ? cryptoIds.filter(id => !priceCache[id] || priceCache[id] === beforeFetch[id])
          : []);
        if (needsFresh) {
          // ── Primary fast path: Binance public /api/v3/ticker/24hr ──
          // CORS-enabled, no key, very fast. We map each CoinGecko id to its
          // exchange ticker (built-in overrides + user's recorded coin_symbol)
          // and ask for all USDT pairs in one batch. Stables resolve to ~$1.
          try {
            const txs = loadData('transactions');
            const knownSymbols = {}; // id -> ticker (sym)
            const symToId = {};      // ticker -> id (reverse lookup)
            for (const id of cryptoIds) {
              const sym = _symbolForId(id, txs);
              if (sym) { knownSymbols[id] = sym; symToId[sym] = id; }
            }
            const stables = new Set(['USDT','USDC','DAI','FDUSD','TUSD','BUSD']);
            const stableIds = Object.entries(knownSymbols).filter(([,s]) => stables.has(s)).map(([id]) => id);
            const tradeable = Object.entries(knownSymbols).filter(([,s]) => !stables.has(s));
            // Binance's batch /ticker/24hr returns 400 if ANY symbol in the list
            // is invalid, killing the whole call. Fetch every USDT pair in one
            // unfiltered request (~3000 rows, gzipped ~150KB) and look up our
            // tickers locally so unknown symbols can never poison the batch.
            if (tradeable.length > 0) {
              try {
                // Binance is geo-blocked from some IPs (e.g. Egypt, Turkey), so
                // the request also goes through our server-side proxy — both at
                // once rather than proxy-after-direct. See fetchFirstOk: run in
                // sequence, the users the direct call blocks were exactly the
                // users who paid its full timeout first, with the rest of the
                // crypto pipeline queued behind them.
                const _bUrl = 'https://api.binance.com/api/v3/ticker/24hr';
                const res = await fetchFirstOk([_bUrl, DENO_PROXY(_bUrl)], 6000);
                if (res && res.ok) {
                  const list = await res.json();
                  if (Array.isArray(list)) {
                    const wanted = new Set(tradeable.map(([,s]) => `${s}USDT`));
                    for (const row of list) {
                      const sym = String(row.symbol || '');
                      if (!wanted.has(sym)) continue;
                      const tkr = sym.replace(/USDT$/, '');
                      const id = symToId[tkr];
                      if (!id) continue;
                      if (!binanceRowLive(row)) continue;
                      const usd = parseFloat(row.lastPrice);
                      if (!isFinite(usd) || usd <= 0) continue;
                      priceCache[id] = {
                        ...(priceCache[id] || {}),
                        usd,
                        usd_24h_change: parseFloat(row.priceChangePercent) || 0,
                        symbol: tkr,
                        source: 'binance',
                      };
                    }
                    lastPriceFetch = now;
                    _saveCache(PRICE_CACHE_KEY, priceCache);
                  }
                }
              } catch {}
            }
            // Stables → assume $1
            for (const id of stableIds) {
              priceCache[id] = {
                ...(priceCache[id] || {}),
                usd: 1,
                usd_24h_change: 0,
                symbol: knownSymbols[id],
                source: 'stable',
              };
            }
            if (stableIds.length > 0) _saveCache(PRICE_CACHE_KEY, priceCache);
          } catch {}

          // Only call CoinGecko for IDs Binance didn't fill — skip the whole
          // round-trip if Binance covered everything (common case for top coins).
          const afterBinance = unfilled();
          if (afterBinance.length > 0) {
            // Race CoinGecko (all proxies in parallel) and CryptoCompare simultaneously.
            // Whichever responds first fills the cache; the other fills any gaps.
            const _txs2 = loadData('transactions');
            const _stables = new Set(['USDT','USDC','DAI','FDUSD','TUSD','BUSD']);
            const ccSyms = afterBinance.map(id => _symbolForId(id, _txs2)).filter(s => s && !_stables.has(s));
            const [cgData, ccPrices] = await Promise.all([
              fetchJSONFast(
                `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${afterBinance.join(',')}&per_page=250&page=1&sparkline=false&price_change_percentage=24h`
              ),
              ccSyms.length > 0
                ? fetchWithTimeout(`https://min-api.cryptocompare.com/data/pricemultifull?fsyms=${ccSyms.join(',')}&tsyms=USD`, 5000)
                    .then(r => r.ok ? r.json() : null).catch(() => null)
                : null,
            ]);
            if (Array.isArray(cgData) && cgData.length > 0) {
              for (const c of cgData) {
                // A listed coin CoinGecko no longer prices (current_price null)
                // is not an answer: writing it marked the coin filled and kept
                // every later source, DexScreener included, from trying.
                if (!c?.id || !(Number(c.current_price) > 0)) continue;
                priceCache[c.id] = {
                  usd: c.current_price,
                  usd_24h_change: c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h ?? 0,
                  usd_market_cap: c.market_cap || 0,
                  name: c.name,
                  symbol: c.symbol,
                };
                if (c.image) coinImageCache[c.id] = c.image;
              }
              lastPriceFetch = now;
              lastImageFetch = now;
              _saveCache(PRICE_CACHE_KEY, priceCache);
              _saveCache(IMAGE_CACHE_KEY, coinImageCache);
            }
            // Fill any gaps with CryptoCompare data
            if (ccPrices?.RAW) {
              for (const id of afterBinance) {
                if (priceCache[id]) continue;
                const sym = _symbolForId(id, _txs2);
                if (!sym) continue;
                const raw = ccPrices.RAW[sym]?.USD;
                if (raw && typeof raw.PRICE === 'number' && raw.PRICE > 0) {
                  priceCache[id] = { usd: raw.PRICE, usd_24h_change: raw.CHANGEPCT24HOUR || 0, symbol: sym, source: 'cryptocompare' };
                }
              }
              if (afterBinance.some(id => priceCache[id]?.source === 'cryptocompare')) {
                lastPriceFetch = now;
                _saveCache(PRICE_CACHE_KEY, priceCache);
              }
            }
          }
          // Fallback: CoinCap for any IDs still missing
          const missing = unfilled();
          if (missing.length > 0) {
            // Raced across the proxies, not walked through them one by one:
            // this is the fourth tier, and the sequential version added up to
            // 15s on its own to a request chain that had already spent most of
            // a minute failing.
            const ccData = await fetchJSONFast(
              `https://rest.coincap.io/v3/assets?ids=${missing.join(',')}&limit=${missing.length}`
            );
            const list = Array.isArray(ccData?.data) ? ccData.data : [];
            for (const a of list) {
              const usd = parseFloat(a.priceUsd);
              if (isFinite(usd) && usd > 0) {
                priceCache[a.id] = {
                  usd,
                  usd_24h_change: parseFloat(a.changePercent24Hr) || 0,
                  usd_market_cap: parseFloat(a.marketCapUsd) || 0,
                };
              }
            }
            if (list.length > 0) {
              lastPriceFetch = now;
              _saveCache(PRICE_CACHE_KEY, priceCache);
            }
          }
          // Last resort: CoinPaprika (no key, native CORS)
          const stillMissing = unfilled();
          if (stillMissing.length > 0) {
            // CoinPaprika uses its own IDs (e.g. "btc-bitcoin") — map common CoinGecko IDs
            const PAPRIKA_ID_MAP = {
              'bitcoin':'btc-bitcoin','ethereum':'eth-ethereum','tether':'usdt-tether',
              'binancecoin':'bnb-binance-coin','ripple':'xrp-xrp','cardano':'ada-cardano',
              'solana':'sol-solana','dogecoin':'doge-dogecoin','tron':'trx-tron',
              'avalanche-2':'avax-avalanche','polkadot':'dot-polkadot','litecoin':'ltc-litecoin',
              'chainlink':'link-chainlink','uniswap':'uni-uniswap','cosmos':'atom-cosmos',
              'near':'near-near-protocol','usd-coin':'usdc-usd-coin','dai':'dai-dai',
              'bitcoin-cash':'bch-bitcoin-cash','shiba-inu':'shib-shiba-inu','sui':'sui-sui',
              'aptos':'apt-aptos','arbitrum':'arb-arbitrum','optimism':'op-optimism',
            };
            await Promise.all(stillMissing.map(async id => {
              const pid = PAPRIKA_ID_MAP[id];
              if (!pid) return;
              try {
                const res = await fetchWithTimeout(`https://api.coinpaprika.com/v1/tickers/${pid}`, 3000);
                if (res.ok) {
                  const d = await res.json();
                  const usd = d?.quotes?.USD?.price;
                  if (typeof usd === 'number' && usd > 0) {
                    priceCache[id] = {
                      usd,
                      usd_24h_change: d?.quotes?.USD?.percent_change_24h || 0,
                      usd_market_cap: d?.quotes?.USD?.market_cap || 0,
                      source: 'coinpaprika',
                    };
                  }
                }
              } catch {}
            }));
            _saveCache(PRICE_CACHE_KEY, priceCache);
          }
          // Absolute last resort: the same-origin /market.json snapshot
          // (≤30 min old) — works even when every crypto API and proxy is
          // blocked by the user's network.
          const finalMissing = unfilled();
          if (finalMissing.length > 0) {
            const mkt = await _loadStaticMarket();
            if (mkt) {
              const byId = new Map(mkt.map(c => [c.id, c]));
              for (const id of finalMissing) {
                const c = byId.get(id);
                if (c && typeof c.current_price === 'number' && c.current_price > 0) {
                  priceCache[id] = {
                    usd: c.current_price,
                    usd_24h_change: c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h ?? 0,
                    usd_market_cap: c.market_cap || 0,
                    name: c.name,
                    symbol: c.symbol,
                    source: 'snapshot',
                  };
                  if (c.image) coinImageCache[id] = c.image;
                }
              }
              _saveCache(PRICE_CACHE_KEY, priceCache);
              _saveCache(IMAGE_CACHE_KEY, coinImageCache);
            }
          }
        }
          // Nothing recognised the id itself. Every source above keys off a
          // canonical CoinGecko-style slug or a tradeable ticker, so an id that
          // came from voice/screenshot import — where it is an AI's guess — or
          // from a renamed coin misses all of them and the holding prices at $0.
          //
          // Resolve it by symbol instead: ask CoinGecko which coin actually has
          // that ticker, then price the real id and file the answer under the
          // id the user's holding uses. The mapping is persisted, so this costs
          // one extra request per unknown coin, ever.
          const unresolved = unfilled();
          if (unresolved.length > 0) {
            const _txs3 = loadData('transactions');
            const resolvedPairs = [];
            await Promise.all(unresolved.map(async id => {
              const sym = _symbolForId(id, _txs3);
              if (!sym) return;
              let realId = _idAliasCache[id];
              if (!realId) {
                try {
                  const s = await fetchJSONFast(`${COINGECKO_BASE}/search?query=${encodeURIComponent(sym)}`);
                  const hit = Array.isArray(s?.coins)
                    ? s.coins.find(c => String(c?.symbol || '').toUpperCase() === sym)
                    : null;
                  if (hit?.id) {
                    realId = hit.id;
                    _idAliasCache[id] = realId;
                    _saveCache(ID_ALIAS_CACHE_KEY, _idAliasCache);
                  }
                } catch { /* leave unresolved */ }
              }
              if (realId && realId !== id) resolvedPairs.push([id, realId]);
            }));

            if (resolvedPairs.length > 0) {
              const realIds = [...new Set(resolvedPairs.map(([, r]) => r))];
              const md = await fetchJSONFast(
                `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${realIds.join(',')}&per_page=250&page=1&sparkline=false&price_change_percentage=24h`
              );
              if (Array.isArray(md) && md.length > 0) {
                const byReal = new Map(md.map(c => [c.id, c]));
                for (const [origId, realId] of resolvedPairs) {
                  const c = byReal.get(realId);
                  if (!c || !(c.current_price > 0)) continue;
                  priceCache[origId] = {
                    usd: c.current_price,
                    usd_24h_change: c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h ?? 0,
                    usd_market_cap: c.market_cap || 0,
                    name: c.name,
                    symbol: c.symbol,
                    source: 'coingecko-resolved',
                  };
                  if (c.image) coinImageCache[origId] = c.image;
                }
                _saveCache(PRICE_CACHE_KEY, priceCache);
                _saveCache(IMAGE_CACHE_KEY, coinImageCache);
              }
            }
          }
        // ── Last resort: DexScreener, for tokens that only trade on-chain ──
        // A small Base or Solana token (BASECAT and its kind) is listed by no
        // exchange the stages above ask, so when CoinGecko does not answer
        // nothing can price it. DexScreener prices every DEX pair. Searched by
        // symbol, so the pair is chosen with care: the right symbol, real
        // liquidity, and when an earlier price is known, one near it.
        if (needsFresh) {
          const stillNeed = unfilled().slice(0, 10);
          const txs = stillNeed.length ? loadData('transactions') : [];
          await Promise.all(stillNeed.map(async id => {
            const known = _symbolForId(id, txs);
            const hinted = !known && _searchSymbols[id];
            const sym = known || hinted || String(id).toUpperCase();
            try {
              const url = `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(sym)}`;
              const res = await fetchFirstOk([url, DENO_PROXY(url)], 6000);
              if (!res?.ok) return;
              const pick = pickDexPair((await res.json())?.pairs, sym, priceCache[id]?.usd, { unique: !!hinted });
              if (!pick) return;
              priceCache[id] = { ...(priceCache[id] || {}), usd: pick.usd, usd_24h_change: pick.change, symbol: sym, source: 'dexscreener' };
            } catch {}
          }));
          if (stillNeed.length) _saveCache(PRICE_CACHE_KEY, priceCache);
        }
        // Stamped after the sources have been tried, not before, so a pass
        // that throws does not mark these coins as recently asked for.
        const doneAt = Date.now();
        if (needsFresh) {
          for (const id of cryptoIds) {
            priceFetchedAt[id] = doneAt;
            // Identity, not value: a source that reprices a coin to the same
            // number still writes a new object, and a coin nothing answered
            // for still holds the one it had.
            if (priceCache[id] && priceCache[id] !== beforeFetch[id]) priceFreshAt[id] = doneAt;
          }
        }
        for (const id of cryptoIds) {
          if (!priceCache[id]) continue;
          // A cached value nothing refreshed is STALE, and saying so is the
          // whole point.
          //
          // Metals, fiat and stocks have always marked their fallbacks this
          // way. Crypto did not: when every source failed it handed back
          // whatever was in localStorage, indistinguishable from a live quote.
          // On a network whose resolver drops api.coingecko.com — and that is
          // a real network, it is the one this app was already routed through
          // the site to survive — the trade sheet then prefilled a price from
          // whenever the coin was last reachable AS THE COST BASIS OF A BUY.
          // Reported as STONKBROKER offering 0.0112966 against a live 0.01285.
          const fresh = doneAt - (priceFreshAt[id] || 0) <= CACHE_DURATION;
          result[id] = {
            ...priceCache[id],
            source: priceCache[id].source || 'coingecko',
            ...(fresh ? {} : { stale: true }),
          };
        }
      })());
    }

    // Manual-only categories (bonds, other). A real asset the owner described
    // (a flat, a car) is valued from its last real price and its yearly
    // change, so it keeps up with time instead of freezing at the purchase.
    let estimates = {};
    try { if (manualFallbackIds.length) estimates = realEstimates(); } catch { estimates = {}; }
    for (const id of manualFallbackIds) {
      if (estimates[id] > 0) result[id] = { usd: estimates[id], usd_24h_change: 0, source: 'estimate' };
      else if (manual[id]) result[id] = { ...manual[id], source: 'manual' };
    }

    const promise = Promise.all(tasks)
      .then(() => result)
      .finally(() => _inFlight.delete(key));
    _inFlight.set(key, promise);
    return promise;
  };
  })(),

  // Fetch coin images from market data (more reliable than search thumb)
  getCoinImages: (() => {
    // In-flight cache, same pattern as getPrices above: if the same id-set is
    // already being fetched (e.g. Dashboard's initial load and a background
    // refresh land in the same tick), share the one fetch instead of firing
    // a second identical fan-out.
    const _inFlight = new Map();
    return async (ids) => {
    if (!ids) return {};
    const key = ids.split(',').filter(Boolean).sort().join(',');
    if (_inFlight.has(key)) return _inFlight.get(key);
    const promise = (async () => {
    const now = Date.now();
    const coinIds = ids.split(',').filter(Boolean);
    const allCached = coinIds.every(id => !!coinImageCache[id]);

    if (!allCached || now - lastImageFetch > CACHE_DURATION * 5) {
      const data = await fetchJSON(
        `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${ids}&per_page=100&page=1`
      );
      if (Array.isArray(data)) {
        for (const coin of data) {
          if (coin.image) coinImageCache[coin.id] = coin.image;
        }
        lastImageFetch = now;
        _saveCache(IMAGE_CACHE_KEY, coinImageCache);
      }

      // For any coin not returned by the batch (e.g. renamed ID), try individual lookup
      const missing = coinIds.filter(id => !coinImageCache[id] && !id.startsWith('metal:') && !id.startsWith('stock:') && !id.startsWith('fiat:'));
      await Promise.all(missing.slice(0, 5).map(async id => {
        try {
          const coin = await fetchJSON(`${COINGECKO_BASE}/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
          if (coin?.image?.large) coinImageCache[id] = coin.image.large;
          else if (coin?.image?.thumb) coinImageCache[id] = coin.image.thumb;
        } catch {}
      }));
      if (missing.length) _saveCache(IMAGE_CACHE_KEY, coinImageCache);
    }

    const result = {};
    for (const id of coinIds) {
      if (coinImageCache[id]) result[id] = coinImageCache[id];
    }
    return result;
    })().finally(() => _inFlight.delete(key));
    _inFlight.set(key, promise);
    return promise;
    };
  })(),

  getCoinCatalogue: () => _loadCoinCatalogue(),

  // One CoinGecko request for a set of coin ids (the ids search returns),
  // raced over the proxies: about a second, four at most. The full getPrices
  // path tries its sources one after another, which for coins that are hard
  // to price could take twenty seconds before anything showed. This answers
  // what CoinGecko knows at once; getPrices then fills only what it missed.
  quickPrices: async (ids) => {
    const list = [...new Set((ids || []).filter(Boolean))].slice(0, 50);
    if (!list.length) return {};
    const d = await fetchJSONFast(`${COINGECKO_BASE}/simple/price?ids=${list.map(encodeURIComponent).join(',')}&vs_currencies=usd&include_24hr_change=true`);
    const out = {};
    for (const id of list) {
      const usd = Number(d?.[id]?.usd);
      if (usd > 0) out[id] = { usd, usd_24h_change: Number(d[id].usd_24h_change) || 0 };
    }
    return out;
  },

  // Prices from WalletLens's own server (the push worker's /quotes): it asks
  // CoinGecko, Yahoo and Coinbase from Cloudflare, with no CORS proxy in the
  // way, and keeps each answer for five minutes. Same origin as the page, so
  // nothing a blocklist or a throttled proxy can slow down. Ids and tickers
  // only: no amounts or anything else about the portfolio.
  serverQuotes: async (coins) => {
    const list = (coins || [])
      .filter(c => c?.id && /^[a-z0-9._-]{1,80}$/i.test(c.id) && /^[A-Z0-9.=^-]{1,20}$/.test(String(c.symbol || '').toUpperCase()))
      .slice(0, 40);
    if (!list.length) return {};
    const key = (c) => `crypto:${String(c.id).toLowerCase()}:${String(c.symbol).toUpperCase()}`;
    try {
      const res = await fetchWithTimeout(`${PUSH_API}/quotes?a=${encodeURIComponent(list.map(key).join(','))}`, 6000);
      const d = res?.ok ? await res.json() : null;
      const out = {};
      for (const c of list) {
        const usd = Number(d?.quotes?.[key(c)]);
        if (usd > 0) out[c.id] = { usd, usd_24h_change: null };
      }
      return out;
    } catch { return {}; }
  },

  // The app's own coin list (the data worker's coins.json, kept on the
  // device): answers a search at once, before CoinGecko's search returns.
  searchLocal: async (query) => {
    try { return await searchCatalogue(query); } catch { return []; }
  },

  searchCoins: async (query) => {
    if (!query) return [];
    const data = await fetchJSONFast(`${COINGECKO_BASE}/search?query=${encodeURIComponent(query)}`);
    // CoinGecko unreachable, or throttled into an empty answer. Searching the
    // local catalogue is the difference between finding a coin and the picker
    // looking broken — and on a device that cannot reach any third-party host,
    // this is the only path that ever returns anything.
    if (!data || !Array.isArray(data.coins) || !data.coins.length) {
      return searchCatalogue(query);
    }
    const results = (data.coins || []).slice(0, 20).map(c => ({
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      thumb: c.thumb,
      large: c.large,
    }));
    // Cache image URLs immediately so CoinLogo finds them without CDN fallbacks
    let changed = false;
    for (const c of results) {
      if (c.id && c.symbol) _searchSymbols[c.id] = String(c.symbol).toUpperCase();
      if (c.id && (c.large || c.thumb) && !coinImageCache[c.id]) {
        coinImageCache[c.id] = c.large || c.thumb;
        changed = true;
      }
    }
    if (changed) _saveCache(IMAGE_CACHE_KEY, coinImageCache);
    return results;
  },

  // Get detailed coin data for AI analysis
  getCoinDetail: async (id) => {
    if (!id) return null;
    return await fetchJSON(
      `${COINGECKO_BASE}/coins/${id}?localization=false&tickers=false&community_data=false&developer_data=false`
    );
  },

  // Chart data for asset detail — routes by id:
  //   stock:XXX / metal:xau / metal:xag → Stooq daily CSV
  //   bond:/other: → synthesize from user's own transaction history
  //   crypto id   → CoinGecko market_chart
  getChartData: async (id, days = 7) => {
    if (!id) return [];
    // Tokenized stocks (xStocks) are CoinGecko tokens — resolve xstock:aapl to
    // its coin id (apple-xstock) and fall through to the CoinGecko market_chart
    // path below, reusing the same caching and fallbacks as any crypto asset.
    if (id.startsWith(XSTOCK_PREFIX)) {
      const cgId = await xstockCoinId(id);
      if (!cgId) return [];
      id = cgId;
    }
    // A foreign listing: Yahoo's daily closes, converted to USD.
    if (id.startsWith(STOCK_PREFIX) && isIntlTicker(id.slice(STOCK_PREFIX.length))) {
      const t = id.slice(STOCK_PREFIX.length).toUpperCase();
      const fx = await intlUsdFactor(t);
      if (!fx) return [];
      const rows = await fetchYahooOHLCV(t, days);
      const step = Math.max(1, Math.floor(rows.length / 80));
      return rows.filter((_, i) => i % step === 0).map(r => ({ date: r.date, time: r.date, price: r.close * fx }));
    }
    const stooqSym = stooqSymbolFor(id);
    if (stooqSym) {
      const hist = await fetchStooqHistory(stooqSym, days);
      const step = Math.max(1, Math.floor(hist.length / 80));
      return hist.filter((_, i) => i % step === 0);
    }
    if (id.startsWith('bond:') || id.startsWith('other:')) {
      const txs = loadData('transactions').filter(t => t.coin_id === id);
      const manual = loadData('manual_prices', {})[id];
      const pts = txs
        .slice()
        .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
        .map(t => ({ date: t.date, time: t.date, price: t.price_per_unit }));
      if (manual?.usd && (pts.length === 0 || pts[pts.length - 1].price !== manual.usd)) {
        pts.push({ date: 'Now', time: 'Now', price: manual.usd });
      }
      return pts;
    }

    // Localstorage cache: 5 min TTL per (id, days). Returns cached series
    // immediately if fresh, otherwise tries CoinGecko, then CoinCap, then
    // falls back to whatever we have in 30d signals cache.
    const CHART_TTL = 5 * 60 * 1000;
    const cacheKey = `${id}::${days}`;
    const hit = _chartCache[cacheKey];
    if (hit && Date.now() - hit.t < CHART_TTL && Array.isArray(hit.v) && hit.v.length > 0) {
      return hit.v;
    }

    const finalize = (rawPrices) => {
      const step = Math.max(1, Math.floor(rawPrices.length / 80));
      const series = rawPrices.filter((_, i) => i % step === 0).map(([ts, price]) => ({
        date: new Date(ts).toLocaleDateString(),
        time: new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        price,
      }));
      try {
        _chartCache[cacheKey] = { t: Date.now(), v: series };
        localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache));
      } catch {}
      return series;
    };

    // Primary: CoinGecko
    const data = await fetchJSON(
      `${COINGECKO_BASE}/coins/${id}/market_chart?vs_currency=usd&days=${days}`
    );
    if (data && Array.isArray(data.prices) && data.prices.length > 0) {
      return finalize(data.prices);
    }

    // Fallback: CoinCap history (CORS-enabled, no key)
    try {
      const interval = days <= 1 ? 'm15' : days <= 7 ? 'h1' : days <= 30 ? 'h6' : 'd1';
      const end = Date.now();
      const start = end - days * 24 * 60 * 60 * 1000;
      const ccData = await fetchJSON(
        `https://rest.coincap.io/v3/assets/${id}/history?interval=${interval}&start=${start}&end=${end}`
      );
      const list = Array.isArray(ccData?.data) ? ccData.data : [];
      if (list.length > 0) {
        const rawPrices = list
          .map(p => [Number(p.time), parseFloat(p.priceUsd)])
          .filter(([, v]) => isFinite(v) && v > 0);
        if (rawPrices.length > 0) return finalize(rawPrices);
      }
    } catch {}

    // Last resort: reuse cached signals priceSeries (1h cached) — coarse
    // but better than empty.
    try {
      const sig = JSON.parse(localStorage.getItem('crypto_tracker_signals_cache_v1') || '{}');
      const series = sig?.[id]?.v?.priceSeries;
      if (Array.isArray(series) && series.length > 0) {
        return series.map(p => ({ date: p.date, time: '', price: p.price }));
      }
    } catch {}

    // Stale cache as final fallback (better something than nothing)
    if (hit && Array.isArray(hit.v) && hit.v.length > 0) return hit.v;
    return [];
  },

  // The last 24 hours of prices for a holdings row, oldest first, so its
  // line covers the same window as the 24 h change printed beside it.
  //
  // Binance hourly closes first: one cheap request, no CoinGecko rate limit.
  // A ticker can name a different token on Binance (a rebrand, a clash), so
  // the series is only trusted when its last close is within 3% of the
  // price the app shows; otherwise CoinGecko's own day chart is used.
  getDaySpark: async (id, symbol, livePrice) => {
    const sym = String(symbol || '').toUpperCase();
    const cacheKey = `day::${id}`;
    const hit = _chartCache[cacheKey];
    if (hit && Date.now() - hit.t < 10 * 60 * 1000 && Array.isArray(hit.v) && hit.v.length > 3) return hit.v;
    const keep = (v) => {
      try { _chartCache[cacheKey] = { t: Date.now(), v }; localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache)); } catch {}
      return v;
    };
    if (api.hasLiveCandles(id, sym)) {
      try {
        const rows = await binanceKlines(sym, '1h', 25);
        const v = rows.map(k => +k[4]).filter(n => n > 0);
        const last = v[v.length - 1];
        if (v.length > 12 && (!(livePrice > 0) || Math.abs(last / livePrice - 1) < 0.03)) return keep(v);
      } catch {}
    }
    // Metals: the daily series is two or three points, too few to draw, so
    // the day comes from the futures contract's hourly closes instead.
    if ([GOLD_ID, SILVER_ID, COPPER_ID, PLATINUM_ID].includes(id)) {
      const v = await metalDayLine(yahooTickerFor(id));
      if (v.length > 3) return keep(v);
    }
    try {
      const pts = await api.getChartData(id, 1);
      const v = (pts || []).map(p => Number(p.price)).filter(n => Number.isFinite(n) && n > 0);
      if (v.length > 3) return keep(v);
    } catch {}
    return [];
  },

  // Candles for the v2 asset chart: [{ t, o, h, l, c }], oldest first.
  //
  // Crypto comes from Binance (SYMBOL/USDT), which has real open/high/low/close
  // at every interval and is already allowed by the CSP. `warmup` extra candles
  // are fetched before the visible range so long EMAs (200) are settled by the
  // first candle on screen. Anything Binance does not list — stocks, metals,
  // stablecoins, obscure tokens — falls back to the close-only series the
  // classic chart uses, turned into candles (candlesFromCloses marks them).
  // Whether an asset has real exchange candles (Binance), so intraday
  // timeframes mean something. Everything else charts from daily closes.
  hasLiveCandles: (id, symbol) => {
    const sym = String(symbol || '').toUpperCase();
    const STABLE = ['USDT', 'USDC', 'DAI', 'BUSD', 'TUSD', 'FDUSD', 'USDP', 'PYUSD', 'USDE'];
    return !!id && !!sym && !STABLE.includes(sym) && !/^(stock:|xstock:|fiat:|bond:|other:|metal:)/.test(id) && id !== GOLD_ID && id !== SILVER_ID;
  },

  // The ticker the /api/candles function asks Yahoo for: stocks and
  // tokenized stocks by their ticker, metals by their futures contract.
  // null for anything without a market chart (cash, bonds, custom assets).
  candleTicker: (id) => {
    if (!id) return null;
    const METALS = { [GOLD_ID]: 'GC=F', [SILVER_ID]: 'SI=F', [COPPER_ID]: 'HG=F', [PLATINUM_ID]: 'PL=F' };
    if (METALS[id]) return METALS[id];
    if (BSTOCK_UNDERLYING[id]) return BSTOCK_UNDERLYING[id].replace(/\.us$/, '').toUpperCase();
    for (const pre of [STOCK_PREFIX, XSTOCK_PREFIX]) {
      if (id.startsWith(pre)) {
        const t = id.slice(pre.length).toUpperCase();
        return isIntlTicker(t) ? t : t.replace(/\./g, '-'); // 2222.SR keeps its suffix; BRK.B is BRK-B
      }
    }
    return null;
  },

  // Candles for the indicator chart, by timeframe (candle size): 15m, 1h,
  // 4h, 1d or 1w. `warmup` extra candles load before the visible window so
  // the long EMAs are settled by the time they are drawn.
  //
  // `livePrice`, when known, guards against charting the wrong coin: Binance
  // is asked by ticker alone, and a ticker can belong to a different token
  // there (a rebrand, a clash). A last close more than 5% away from the price
  // the app shows means it is not this coin, so its own price history is
  // used instead of a confident chart of something else.
  // The candles saved last time for this chart, whatever their age (up to
  // three days), so the chart draws at once and the fresh ones replace them.
  // Synchronous: only the cache, no request. null when nothing is saved.
  peekCandles: (id, symbol, tf = '1d', warmup = 200, plans = null) => {
    const P = plans || _chartPlans;
    if (!id || !P) return null;
    const plan = P[tf] || P['1d'];
    const sym = String(symbol || '').toUpperCase();
    const fresh = (hit) => hit && Array.isArray(hit.v) && hit.v.length > 10 && Date.now() - hit.t < 3 * 864e5;
    if (api.hasLiveCandles(id, sym)) {
      const hit = _chartCache[`candles2::${sym}::${plan.interval}::${Math.min(1000, plan.visible + warmup)}`];
      if (fresh(hit)) return { candles: hit.v, visible: plan.visible, closeOnly: false };
    }
    const ticker = api.candleTicker(id);
    if (ticker) {
      const hit = _chartCache[`candles2::${ticker}::${tf}`];
      if (fresh(hit)) return { candles: hit.v, visible: Math.min(plan.visible, hit.v.length), closeOnly: false };
    }
    const dex = _chartCache[`candles2::dex:${id}::${tf}`];
    if (fresh(dex)) return { candles: dex.v, visible: Math.min(plan.visible, dex.v.length), closeOnly: false };
    return null;
  },

  // Loads the daily charts of the given assets into the cache one at a time,
  // in the background, so picking one shows its chart at once.
  prefetchCandles: async (assets, tf = '1d') => {
    for (const a of (assets || []).slice(0, 12)) {
      if (!a?.coin_id || api.peekCandles(a.coin_id, a.coin_symbol, tf)?.candles) continue;
      if (!api.hasLiveCandles(a.coin_id, a.coin_symbol) && !api.candleTicker(a.coin_id)) continue;
      try { await api.getCandles(a.coin_id, a.coin_symbol, tf, 200, 0); } catch { /* next one */ }
    }
  },

  getCandles: async (id, symbol, tf = '1d', warmup = 200, livePrice = 0) => {
    const { candlesFromCloses, weeklyFromDaily, matchesLivePrice, CHART_TIMEFRAMES } = await import('./chartSignals');
    _chartPlans = CHART_TIMEFRAMES;
    const sameCoin = (candles) => matchesLivePrice(candles, livePrice);
    const plan = CHART_TIMEFRAMES[tf] || CHART_TIMEFRAMES['1d'];
    const sym = String(symbol || '').toUpperCase();
    if (api.hasLiveCandles(id, sym)) {
      const limit = Math.min(1000, plan.visible + warmup);
      const cacheKey = `candles2::${sym}::${plan.interval}::${limit}`;
      const hit = _chartCache[cacheKey];
      if (hit && Date.now() - hit.t < 5 * 60 * 1000 && Array.isArray(hit.v) && hit.v.length && sameCoin(hit.v)) return { candles: hit.v, visible: plan.visible, closeOnly: false };
      try {
        const rows = await binanceKlines(sym, plan.interval, limit);
        const candles = rows
          .map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] || 0 }))
          .filter(k => k.c > 0 && k.h >= k.l);
        if (candles.length > 10 && sameCoin(candles)) {
          try { _chartCache[cacheKey] = { t: Date.now(), v: candles }; localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache)); } catch {}
          return { candles, visible: plan.visible, closeOnly: false };
        }
      } catch {}
    }
    // Stocks and metals: our own /api/candles function (Yahoo, then Stooq),
    // server-side, so no CORS proxies in the way.
    const ticker = api.candleTicker(id);
    if (ticker) {
      // A foreign listing's candles come in its own currency; the app prices
      // in USD, so they are scaled by the current rate (and not shown at all
      // when no rate is known, rather than drawn in the wrong currency).
      let fx = 1;
      if (id.startsWith(STOCK_PREFIX) && isIntlTicker(ticker)) {
        fx = await intlUsdFactor(ticker);
        if (!fx) return { candles: [], visible: 0, closeOnly: false };
      }
      const toUsd = (rows) => fx === 1 ? rows : rows.map(k => ({ ...k, o: k.o * fx, h: k.h * fx, l: k.l * fx, c: k.c * fx }));
      const cacheKey = `candles2::${ticker}::${tf}`;
      const hit = _chartCache[cacheKey];
      if (hit && Date.now() - hit.t < 5 * 60 * 1000 && Array.isArray(hit.v) && hit.v.length) return { candles: hit.v, visible: Math.min(plan.visible, hit.v.length), closeOnly: false };
      try {
        const res = await fetchWithTimeout(siteApi(`/api/candles?symbol=${encodeURIComponent(ticker)}&interval=${tf}`), 9000);
        if (res.ok) {
          const body = await res.json();
          let candles = (Array.isArray(body?.candles) ? body.candles : [])
            .map(k => (k.v != null ? { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v } : { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c }))
            .filter(k => k.c > 0 && k.h >= k.l);
          if (candles.length > 10) {
            candles = toUsd(candles);
            try { _chartCache[cacheKey] = { t: Date.now(), v: candles }; localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache)); } catch {}
            return { candles, visible: Math.min(plan.visible, candles.length), closeOnly: false };
          }
        }
      } catch {}
      // Yahoo refuses some cloud servers, so the function can come back
      // empty. The browser then asks Yahoo itself, directly and through the
      // CORS relays all at once, and takes the first usable answer.
      const candles = toUsd(await fetchYahooCandlesFromBrowser(ticker, tf));
      if (candles.length > 10) {
        try { _chartCache[cacheKey] = { t: Date.now(), v: candles }; localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache)); } catch {}
        return { candles, visible: Math.min(plan.visible, candles.length), closeOnly: false };
      }
      // The close-only fallback below asks the same upstreams again, slowly.
      return { candles: [], visible: 0, closeOnly: false };
    }
    // A token only decentralized exchanges trade: its pool's real candles.
    if (api.hasLiveCandles(id, sym)) {
      const dexKey = `candles2::dex:${id}::${tf}`;
      const hit = _chartCache[dexKey];
      if (hit && Date.now() - hit.t < 5 * 60 * 1000 && Array.isArray(hit.v) && hit.v.length > 10) return { candles: hit.v, visible: Math.min(plan.visible, hit.v.length), closeOnly: false };
      try {
        let candles = await dexCandles(id, sym, tf, (tf === '1w' ? 7 : 1) * (plan.visible + warmup), livePrice);
        if (tf === '1w') candles = weeklyFromDaily(candles);
        if (candles.length > 10 && sameCoin(candles)) {
          try { _chartCache[dexKey] = { t: Date.now(), v: candles }; localStorage.setItem(_CHART_CACHE_KEY, JSON.stringify(_chartCache)); } catch {}
          return { candles, visible: Math.min(plan.visible, candles.length), closeOnly: false };
        }
      } catch {}
    }
    // Fallback: the classic close-only series over the timeframe's span.
    // Those are daily closes, so an intraday timeframe has nothing to show.
    if (['15m', '1h', '4h'].includes(tf)) return { candles: [], visible: 0, closeOnly: true };
    const pts = await api.getChartData(id, plan.days);
    const daily = candlesFromCloses((pts || []).map(p => ({ ...p, t: p.date })));
    // Those are daily closes, so 1W groups them into real weekly candles:
    // EMAs and signals computed on daily candles labelled weekly are wrong.
    const candles = tf === '1w' ? weeklyFromDaily(daily) : daily;
    return { candles, visible: candles.length, closeOnly: true };
  },

  // Holdings for a specific coin (for sell quantity picker)
  getHoldingsForCoin: async (coinId) => {
    const portfolio = await api.getPortfolio();
    return portfolio.find(h => h.coin_id === coinId) || null;
  },

  // Resilient market snapshot. Returns the same shape as CoinGecko's
  // /coins/markets (id, symbol, name, current_price, image,
  // market_cap, price_change_percentage_24h, total_volume, ...).
  // Order: localStorage cache (instant) → CoinGecko → CoinCap → empty.
  // Persisted to localStorage so the page never paints blank.
  getMarketData: async () => {
    const data = await _loadMarketSnapshot(50);
    return data;
  },

  getWhaleMarketSnapshot: async () => {
    return await _loadMarketSnapshot(250);
  },

  // CoinGecko trending — what people are searching most right now
  getTrendingCoins: async () => {
    const data = await fetchJSON(`${COINGECKO_BASE}/search/trending`);
    const items = Array.isArray(data?.coins) ? data.coins : [];
    return items.map(({ item }) => ({
      id: item?.id,
      name: item?.name,
      symbol: item?.symbol,
      thumb: item?.small || item?.thumb,
      market_cap_rank: item?.market_cap_rank,
      score: item?.score,
      price_btc: item?.price_btc,
    }));
  },

  // Recent large BTC transactions from blockchain.info's unconfirmed feed.
  // CORS-enabled, no key required. Filter to txs > $minUsd.
  getLargeBtcTransactions: async (minUsd = 1_000_000) => {
    const [txData, priceData] = await Promise.all([
      fetchJSON('https://blockchain.info/unconfirmed-transactions?format=json&cors=true'),
      fetchJSON(`${COINGECKO_BASE}/simple/price?ids=bitcoin&vs_currencies=usd`),
    ]);
    const btcUsd = priceData?.bitcoin?.usd || 0;
    const txs = Array.isArray(txData?.txs) ? txData.txs : [];
    const SAT = 1e8;
    const out = [];
    for (const tx of txs) {
      const totalSat = (tx.out || []).reduce((s, o) => s + (o.value || 0), 0);
      const btc = totalSat / SAT;
      const usd = btc * btcUsd;
      if (usd >= minUsd) {
        out.push({
          hash: tx.hash,
          time: tx.time ? new Date(tx.time * 1000) : new Date(),
          btc,
          usd,
          inputs: (tx.inputs || []).length,
          outputs: (tx.out || []).length,
        });
      }
    }
    return out.sort((a, b) => b.usd - a.usd).slice(0, 12);
  },

  // Compute "smart" indicators for a single coin from its OHLC-ish chart data.
  // Returns volume pulse, accumulation/distribution score, momentum, volatility.
  getCoinSmartSignals: async (coinId, days = 30) => {
    const nonCrypto =
      coinId === GOLD_ID ||
      coinId === SILVER_ID ||
      coinId === COPPER_ID ||
      coinId === PLATINUM_ID ||
      coinId.startsWith(STOCK_PREFIX) ||
      coinId.startsWith(FIAT_PREFIX) ||
      coinId.startsWith('bond:') ||
      coinId.startsWith('other:');
    if (!coinId || nonCrypto) return null;
    const data = await fetchJSON(
      `${COINGECKO_BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=${days}`
    );
    const prices = Array.isArray(data?.prices) ? data.prices : [];
    const volumes = Array.isArray(data?.total_volumes) ? data.total_volumes : [];
    if (prices.length < 5 || volumes.length < 5) return null;

    const recentN = Math.max(2, Math.floor(prices.length / days));
    const last24Vol = volumes.slice(-recentN).reduce((s, v) => s + v[1], 0);
    const avgDailyVol = volumes.reduce((s, v) => s + v[1], 0) / days;
    const volPulse = avgDailyVol > 0 ? last24Vol / avgDailyVol : 0;

    // Accumulation/Distribution: compare close-to-close direction vs volume.
    let accumScore = 0;
    let totalVol = 0;
    const minLen = Math.min(prices.length, volumes.length);
    for (let i = 1; i < minLen; i++) {
      const dir = Math.sign(prices[i][1] - prices[i - 1][1]);
      const v = volumes[i][1];
      accumScore += dir * v;
      totalVol += v;
    }
    const adNormalized = totalVol > 0 ? accumScore / totalVol : 0; // -1..1

    // Momentum: short-vs-long EMA-ish ratio
    const sma = (n) => {
      const slice = prices.slice(-n);
      return slice.reduce((s, p) => s + p[1], 0) / slice.length;
    };
    const fast = sma(Math.max(2, Math.floor(recentN * 3)));
    const slow = sma(Math.max(4, Math.floor(prices.length / 2)));
    const momentum = slow > 0 ? (fast - slow) / slow : 0;

    // Volatility: stdev of log returns over the window
    const returns = [];
    for (let i = 1; i < prices.length; i++) {
      const r = Math.log(prices[i][1] / prices[i - 1][1]);
      if (isFinite(r)) returns.push(r);
    }
    const meanR = returns.length > 0 ? returns.reduce((s, r) => s + r, 0) / returns.length : 0;
    const variance = returns.length > 0 ? returns.reduce((s, r) => s + (r - meanR) ** 2, 0) / returns.length : 0;
    const volatility = Math.sqrt(variance) * Math.sqrt(365); // annualised

    // Recent high/low range position (0 = at low, 1 = at high)
    const window = prices.slice(-Math.min(prices.length, recentN * 7));
    const hi = Math.max(...window.map(p => p[1]));
    const lo = Math.min(...window.map(p => p[1]));
    const lastPrice = prices[prices.length - 1][1];
    const rangePos = hi > lo ? (lastPrice - lo) / (hi - lo) : 0.5;

    // Composite "Whale Score": -100 (heavy distribution) to +100 (heavy accumulation)
    const whaleScore = Math.max(-100, Math.min(100, Math.round(
      adNormalized * 60 + Math.tanh(momentum * 5) * 25 + (volPulse > 1 ? Math.min(15, (volPulse - 1) * 10) : 0)
    )));

    // Daily-bucketed price series — one price per day (latest known) for
    // portfolio value reconstruction on the Dashboard trend chart.
    const daily = {};
    for (const [ts, p] of prices) {
      const dayKey = new Date(ts).toISOString().slice(0, 10);
      daily[dayKey] = p;
    }
    const priceSeries = Object.entries(daily)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, price]) => ({ date, price }));

    return {
      volPulse,            // ratio of last-24h volume to daily average over window
      adNormalized,        // -1..1 accumulation/distribution
      momentum,            // -1..1 fast vs slow MA delta
      volatility,          // annualised stdev of log returns
      rangePos,             // 0..1 position in recent range
      whaleScore,          // -100..100 composite
      lastPrice,
      windowDays: days,
      priceSeries,         // [{ date: 'YYYY-MM-DD', price }]
      // Portfolio-level analytics helpers
      maxDrawdown: (() => {
        let peak = -Infinity, maxDD = 0;
        for (const p of prices) {
          if (p[1] > peak) peak = p[1];
          const dd = peak > 0 ? (p[1] - peak) / peak : 0;
          if (dd < maxDD) maxDD = dd;
        }
        return Math.abs(maxDD);
      })(),
      return30d: prices.length > 1 ? (prices[prices.length - 1][1] - prices[0][1]) / prices[0][1] : 0,
    };
  },

  // Bulk smart signals with 1h localStorage cache. Non-crypto IDs silently skipped.
  getBulkSmartSignals: async (coinIds, days = 30) => {
    const out = {};
    if (!Array.isArray(coinIds) || coinIds.length === 0) return out;
    const CACHE_KEY = 'crypto_tracker_signals_cache_v2';
    const TTL_MS = 60 * 60 * 1000;
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch {}
    const now = Date.now();
    const toFetch = [];
    for (const id of coinIds) {
      const hit = cache[id];
      if (hit && now - hit.t < TTL_MS && hit.v) {
        out[id] = hit.v;
      } else {
        toFetch.push(id);
      }
    }
    // Fetch up to 3 coins concurrently — enough to saturate CoinGecko's free
    // tier without triggering rate-limits. Sequential 120ms delays would take
    // 10s+ for a 50-coin portfolio; this cuts it to under 2s.
    const CONCURRENCY = 3;
    for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
      const batch = toFetch.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async id => {
        try {
          const s = await api.getCoinSmartSignals(id, days);
          out[id] = s;
          cache[id] = { t: now, v: s };
        } catch { out[id] = null; }
      }));
      // Brief pause between batches to stay within CoinGecko's 10–30 req/min free limit
      if (i + CONCURRENCY < toFetch.length) await new Promise(r => setTimeout(r, 350));
    }
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
    return out;
  },

  // Bulk technical analysis (RSI, MACD, Bollinger, trend, support/resistance)
  // per holding, computed from ~`days` of daily closes. Crypto closes come from
  // CoinGecko; stocks, ETFs and precious metals come from Stooq daily history
  // (same indicator math — price action is asset-agnostic). Truly price-feedless
  // assets (fiat, bonds, real estate, cash, "other") return null. 1h cache.
  getBulkTechnicals: async (coinIds, days = 180) => {
    const out = {};
    if (!Array.isArray(coinIds) || coinIds.length === 0) return out;
    // Classify each id: 'crypto' → CoinGecko, 'stooq' → Stooq CSV, null → skip.
    const sourceFor = (id) => {
      if (!id) return null;
      // Stocks, ETFs, metals — use Stooq/Yahoo for OHLCV data.
      if (stooqSymbolFor(id)) return 'stooq';
      if (id.startsWith(STOCK_PREFIX)) return 'stooq'; // foreign listings: Yahoo, on the same path
      // Bonds, fiat, real estate, cash — no meaningful price series.
      if (id.startsWith(FIAT_PREFIX) || id.startsWith('bond:') ||
          id.startsWith('real:') || id.startsWith('cash:')) return null;
      // 'other:' assets (oil, watch, car) — skip unless we add data later.
      if (id.startsWith('other:')) return null;
      return 'crypto';
    };

    const CACHE_KEY = 'crypto_tracker_ta_cache_v3';
    const TTL_MS = 60 * 60 * 1000;
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch {}
    const now = Date.now();
    const toFetch = [];
    for (const id of coinIds) {
      const src = sourceFor(id);
      if (!src) { out[id] = null; continue; }
      const hit = cache[id];
      if (hit && now - hit.t < TTL_MS) { out[id] = hit.v; continue; }
      toFetch.push({ id, src });
    }
    const CONCURRENCY = 3;
    for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
      const batch = toFetch.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async ({ id, src }) => {
        try {
          let closes = [];
          if (src === 'stooq') {
            const yahooSym = yahooTickerFor(id) || stooqSymbolFor(id)
            const stooqSym = stooqSymbolFor(id)
            // Try Yahoo OHLCV first with correct ticker (gives highs/lows/volumes for advanced indicators).
            let yahooData = await fetchYahooOHLCV(yahooSym, days)
            if (!stooqSym) {
              // A foreign listing has no Stooq fallback, and its candles are
              // in local currency: convert them, or skip the asset.
              const fx = await intlUsdFactor(yahooSym)
              yahooData = fx ? yahooData.map(r => ({ ...r, open: r.open * fx, high: r.high * fx, low: r.low * fx, close: r.close * fx })) : []
              if (yahooData.length > 20) { closes = yahooData.map(r => r.close); out[id + ':ohlcv'] = yahooData }
            } else if (yahooData.length > 20) {
              closes = yahooData.map(r => r.close)
              out[id + ':ohlcv'] = yahooData // stored for analyzeTechnicals
            } else {
              // Fallback to Stooq CSV (closes only)
              const hist = await fetchStooqHistory(stooqSym, days)
              closes = hist.map(r => r.price).filter(p => isFinite(p) && p > 0)
              // Try Yahoo again with longer range and also try Stooq symbol
              const yahooLonger = await fetchYahooOHLCV(yahooSym, 365)
              if (yahooLonger.length > 20) {
                out[id + ':ohlcv'] = yahooLonger
              } else {
                // Last resort: try Stooq symbol on Yahoo
                const yahooStooq = await fetchYahooOHLCV(stooqSym.toUpperCase(), 365)
                if (yahooStooq.length > 20) out[id + ':ohlcv'] = yahooStooq
              }
            }
          } else {
            const data = await fetchJSON(
              `${COINGECKO_BASE}/coins/${id}/market_chart?vs_currency=usd&days=${days}`
            );
            const prices = Array.isArray(data?.prices) ? data.prices : [];
            // Collapse to one close per calendar day for stable daily indicators.
            const daily = {};
            for (const [ts, p] of prices) daily[new Date(ts).toISOString().slice(0, 10)] = p;
            closes = Object.entries(daily)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([, p]) => p);

            // Also fetch OHLCV data for advanced indicators (ADX, CCI, Ichimoku etc.)
            try {
              const ohlcvData = await fetchJSON(
                `${COINGECKO_BASE}/coins/${id}/ohlc?vs_currency=usd&days=${Math.min(days, 90)}`
              );
              if (Array.isArray(ohlcvData) && ohlcvData.length > 10) {
                const ohlcv = ohlcvData.map(r => ({
                  date: new Date(r[0]).toISOString().slice(0, 10),
                  open: r[1], high: r[2], low: r[3], close: r[4],
                  volume: 0, // CoinGecko OHLC doesn't include volume
                }));
                out[id + ':ohlcv'] = ohlcv;
              }
            } catch {}
          }
          if (closes.length < 20) { out[id] = null; cache[id] = { t: now, v: null }; return; }
          // Pass OHLCV data for advanced indicators when available
          const ohlcv = out[id + ':ohlcv'] || null
          // Loaded on first use, not imported at the top: a static import put the
          // TA engine in the entry's modulepreloads, so every page (landing,
          // blog, dashboard) downloaded it whether or not anything asked for TA.
          const { analyzeTechnicals } = await import('./technicals')
          const ta = analyzeTechnicals(closes, closes[closes.length - 1], ohlcv)
          // Attach raw OHLCV to ta so synthesis functions can derive fundamentals for non-crypto
          if (ohlcv && ohlcv.length > 0) ta.ohlcv = ohlcv
          if (out[id + ':ohlcv']) delete out[id + ':ohlcv']
          out[id] = ta;
          cache[id] = { t: now, v: ta };
        } catch { out[id] = null; }
      }));
      if (i + CONCURRENCY < toFetch.length) await new Promise(r => setTimeout(r, 350));
    }
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
    return out;
  },

  // Bulk fundamental/on-chain-proxy data per crypto holding from CoinGecko's
  // /coins/markets (one batched call). Gives market-cap rank, FDV, supply
  // figures, ATH distance and multi-window price change — the inputs for the
  // fundamental + on-chain pillars of the Magic Indicator. 1h cache.
  getBulkFundamentals: async (coinIds) => {
    const out = {};
    if (!Array.isArray(coinIds) || coinIds.length === 0) return out;
    const isNonCrypto = (id) =>
      !id ||
      id === GOLD_ID || id === SILVER_ID || id === COPPER_ID || id === PLATINUM_ID ||
      id.startsWith(STOCK_PREFIX) || id.startsWith(FIAT_PREFIX) ||
      id.startsWith('bond:') || id.startsWith('other:') ||
      id.startsWith('metal:') || id.startsWith('stock:') || id.startsWith('real:') || id.startsWith('cash:');

    const CACHE_KEY = 'crypto_tracker_fundamentals_cache_v2';
    const TTL_MS = 60 * 60 * 1000;
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch {}
    const now = Date.now();
    const cryptoIds = [];
    for (const id of coinIds) {
      if (isNonCrypto(id)) { out[id] = null; continue; }
      const hit = cache[id];
      if (hit && now - hit.t < TTL_MS) { out[id] = hit.v; continue; }
      cryptoIds.push(id);
    }
    if (cryptoIds.length === 0) return out;

    const map = (m) => ({
      currentPrice: m.current_price ?? null,
      marketCap: m.market_cap ?? 0,
      marketCapRank: m.market_cap_rank ?? null,
      fdv: m.fully_diluted_valuation ?? null,
      totalVolume: m.total_volume ?? 0,
      circulatingSupply: m.circulating_supply ?? null,
      totalSupply: m.total_supply ?? null,
      maxSupply: m.max_supply ?? null,
      ath: m.ath ?? null,
      athChangePct: m.ath_change_percentage ?? null,
      atlChangePct: m.atl_change_percentage ?? null,
      change24h: m.price_change_percentage_24h_in_currency ?? m.price_change_percentage_24h ?? null,
      change7d: m.price_change_percentage_7d_in_currency ?? null,
      change30d: m.price_change_percentage_30d_in_currency ?? null,
    });

    try {
      // CoinGecko allows a comma-separated ids filter; chunk to stay well under URL limits.
      const CHUNK = 100;
      for (let i = 0; i < cryptoIds.length; i += CHUNK) {
        const slice = cryptoIds.slice(i, i + CHUNK);
        const ids = encodeURIComponent(slice.join(','));
        const data = await fetchJSON(
          `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${ids}&order=market_cap_desc&per_page=${slice.length}&page=1&sparkline=false&price_change_percentage=24h%2C7d%2C30d`
        );
        if (Array.isArray(data)) {
          for (const m of data) {
            if (!m?.id) continue;
            out[m.id] = map(m);
            cache[m.id] = { t: now, v: out[m.id] };
          }
        }
        if (i + CHUNK < cryptoIds.length) await new Promise(r => setTimeout(r, 350));
      }
    } catch { /* leave missing ids as undefined */ }
    // Any id we couldn't resolve falls back to its (possibly stale) cache or null.
    for (const id of cryptoIds) if (!(id in out)) out[id] = cache[id]?.v ?? null;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch {}
    return out;
  },

  // Exchanges
  getExchanges: async () => loadData('exchanges'),

  addExchange: async (data) => {
    const exchanges = loadData('exchanges');
    const ex = {
      id: bumpId('crypto_tracker_next_ex_id'),
      name: data.name,
      is_connected: data.api_key ? 1 : 0,
      created_at: new Date().toISOString(),
    };
    exchanges.unshift(ex);
    saveData('exchanges', exchanges);
    return ex;
  },

  deleteExchange: async (id) => {
    const exchanges = loadData('exchanges').filter(e => e.id !== id);
    saveData('exchanges', exchanges);
    return null;
  },

  syncExchange: async () => {
    return { error: 'Exchange sync requires the backend server. Run locally with: npm run dev' };
  },

  // Per-coin sell plan: multiple price targets, each with a quantity to sell at that price.
  // Shape: { [coin_id]: { targets: [{ id, price, quantity }, ...] } }
  // Legacy shape { amount } is migrated on read into a single-target plan with null quantity (sell all).
  getCoinTargets: async () => {
    try {
      const data = localStorage.getItem('crypto_tracker_coin_targets');
      const raw = data ? JSON.parse(data) : {};
      const normalized = {};
      for (const [coinId, v] of Object.entries(raw)) {
        if (v && Array.isArray(v.targets)) {
          normalized[coinId] = { targets: v.targets };
        } else if (v && typeof v.amount === 'number') {
          // Migrate legacy single-price target
          normalized[coinId] = {
            targets: [{ id: Date.now(), price: v.amount, quantity: null }],
          };
        }
      }
      return normalized;
    } catch { return {}; }
  },

  // Legacy single-target setter (replaces any existing plan with one target that sells all holdings)
  setCoinTarget: async (coinId, amount) => {
    const targets = await api.getCoinTargets();
    targets[coinId] = { targets: [{ id: Date.now(), price: amount, quantity: null }] };
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(targets));
    return targets;
  },

  addCoinTarget: async (coinId, { price, quantity }) => {
    const targets = await api.getCoinTargets();
    if (!targets[coinId]) targets[coinId] = { targets: [] };
    const newTarget = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      price: parseFloat(price),
      quantity: quantity === null || quantity === '' || quantity === undefined ? null : parseFloat(quantity),
    };
    targets[coinId].targets.push(newTarget);
    targets[coinId].targets.sort((a, b) => a.price - b.price);
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(targets));
    return targets;
  },

  updateCoinTargetItem: async (coinId, targetId, { price, quantity }) => {
    const targets = await api.getCoinTargets();
    const plan = targets[coinId];
    if (!plan) return targets;
    plan.targets = plan.targets.map(t =>
      t.id === targetId
        ? { ...t, price: parseFloat(price), quantity: quantity === null || quantity === '' || quantity === undefined ? null : parseFloat(quantity) }
        : t
    ).sort((a, b) => a.price - b.price);
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(targets));
    return targets;
  },

  removeCoinTargetItem: async (coinId, targetId) => {
    const targets = await api.getCoinTargets();
    const plan = targets[coinId];
    if (!plan) return targets;
    plan.targets = plan.targets.filter(t => t.id !== targetId);
    if (plan.targets.length === 0) delete targets[coinId];
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(targets));
    return targets;
  },

  removeCoinTarget: async (coinId) => {
    const targets = await api.getCoinTargets();
    delete targets[coinId];
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(targets));
    return targets;
  },

  // Import / Export as shareable code.
  // New format: 'WLZ:' + base64(gzip(JSON)) — ~60-70% shorter than plain base64.
  // Legacy format: plain base64(JSON) — still accepted on import.
  exportCode: async () => {
    // Strip large/redundant fields from each transaction before encoding.
    // coin_image  — re-fetched from CoinGecko; often 70-100 chars per tx.
    // total_cost  — always amount × price_per_unit; reconstructed on import.
    // created_at  — precise timestamp; not needed for portfolio state.
    // Dropping these typically reduces a 3-QR backup to a single QR code.
    // eslint-disable-next-line no-unused-vars
    const stripTx = ({ coin_image, total_cost, created_at, ...rest }) => rest
    const data = {
      w: loadData('wallets'),
      t: loadData('transactions').map(stripTx),
      e: loadData('exchanges'),
      mp: loadData('manual_prices', {}),
      ra: loadData(RA_STORE, {}),
      ct: (() => { try { return JSON.parse(localStorage.getItem('crypto_tracker_coin_targets') || '{}'); } catch { return {}; } })(),
      ids: {
        w: localStorage.getItem('crypto_tracker_next_wallet_id') || '1',
        t: localStorage.getItem('crypto_tracker_next_tx_id') || '1',
        e: localStorage.getItem('crypto_tracker_next_ex_id') || '1',
      },
      v: 3,
    };
    const json = JSON.stringify(data);
    try {
      if (typeof CompressionStream !== 'undefined') {
        const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
        const buf = await new Response(stream).arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return 'WLZ:' + btoa(bin);
      }
    } catch (err) {
      console.error('Gzip export failed, falling back:', err);
    }
    try {
      const enc = new TextEncoder().encode(json);
      let bin = '';
      for (let i = 0; i < enc.length; i++) bin += String.fromCharCode(enc[i]);
      return 'WLZ:' + btoa(bin);
    } catch (err) {
      console.error('Export error:', err);
      return null;
    }
  },



  // Compact QR snapshot — only current holdings (no transaction history).
  // Always fits in a single QR code regardless of how many transactions exist.
  // Prefix 'WLQS:' distinguishes it from a full backup code on import.
  exportQrSnapshot: async () => {
    const wallets = loadData('wallets')
    const holdings = await holdingsPerWallet(wallets)
    const manualPrices = loadData('manual_prices', {})
    const snapshot = {
      sv: 1,
      w: wallets.map(w => ({ i: w.id, n: w.name })),
      h: holdings.map(h => {
        const avgPrice = h.amount > 0 ? (h.total_invested / h.amount) : 0
        return {
          w: h.wallet_id || (wallets[0]?.id ?? 1),
          c: h.coin_id,
          s: h.coin_symbol,
          n: h.coin_name || '',
          a: h.amount,
          p: avgPrice,
          ca: h.category || 'crypto',
        }
      }),
      mp: manualPrices,
    }
    const json = JSON.stringify(snapshot)
    try {
      if (typeof CompressionStream !== 'undefined') {
        const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))
        const buf = await new Response(stream).arrayBuffer()
        const bytes = new Uint8Array(buf)
        let bin = ''
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
        return 'WLQS:' + btoa(bin)
      }
    } catch {}
    const enc = new TextEncoder().encode(json)
    let bin = ''
    for (let i = 0; i < enc.length; i++) bin += String.fromCharCode(enc[i])
    return 'WLQS:' + btoa(bin)
  },

  // Deep-link QR: encodes a URL that opens walletlens.live and auto-imports.
  // Uses URL-safe base64 (no +/=) so the ?wqi= param needs no percent-encoding.
  exportQrDeepLink: async () => {
    const wallets = loadData('wallets')
    const holdings = await holdingsPerWallet(wallets)
    const manualPrices = loadData('manual_prices', {})
    const snapshot = {
      sv: 1,
      w: wallets.map(w => ({ i: w.id, n: w.name })),
      h: holdings.map(h => {
        const avgPrice = h.amount > 0 ? (h.total_invested / h.amount) : 0
        return {
          w: h.wallet_id || (wallets[0]?.id ?? 1),
          c: h.coin_id, s: h.coin_symbol, n: h.coin_name || '',
          a: h.amount, p: avgPrice, ca: h.category || 'crypto',
        }
      }),
      mp: manualPrices,
    }
    const json = JSON.stringify(snapshot)
    let bin = ''
    try {
      if (typeof CompressionStream !== 'undefined') {
        const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))
        const buf = await new Response(stream).arrayBuffer()
        const bytes = new Uint8Array(buf)
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
      } else {
        const enc = new TextEncoder().encode(json)
        for (let i = 0; i < enc.length; i++) bin += String.fromCharCode(enc[i])
      }
    } catch {
      const enc = new TextEncoder().encode(json)
      bin = ''
      for (let i = 0; i < enc.length; i++) bin += String.fromCharCode(enc[i])
    }
    const b64url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
    return 'https://walletlens.live/?wqi=' + b64url
  },

  // Parse a code without committing anything. Returns a summary the UI can display for confirmation.
  previewImportCode: async (code) => {
    try {
      let trimmed = (code || '').trim();
      // Accept deep-link URL format produced by exportQrDeepLink
      const wqiMatch = trimmed.match(/[?&]wqi=([A-Za-z0-9_-]+)/)
      if (wqiMatch) {
        const raw = wqiMatch[1]
        const b64 = raw.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - raw.length % 4) % 4)
        trimmed = 'WLQS:' + b64
      }
      let jsonString;
      const isSnapshot = trimmed.startsWith('WLQS:')
      if (trimmed.startsWith('WLZ:') || isSnapshot) {
        const payload = trimmed.slice(isSnapshot ? 5 : 4);
        const bin = atob(payload);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        try {
          const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          jsonString = await new Response(stream).text();
        } catch {
          jsonString = new TextDecoder().decode(bytes);
        }
      } else {
        const b = atob(trimmed);
        const bb = new Uint8Array(b.length);
        for (let i = 0; i < b.length; i++) bb[i] = b.charCodeAt(i);
        jsonString = new TextDecoder().decode(bb);
      }
      const data = JSON.parse(jsonString);

      // WLQS snapshot: convert compact holdings back to full wallet+transaction arrays
      if (isSnapshot && data.sv) {
        const today = new Date().toISOString().split('T')[0]
        const wallets = (data.w || []).map(w => ({ id: w.i, name: w.n }))
        const walletId = wallets[0]?.id ?? 1
        let txId = 1
        const transactions = (data.h || []).map(h => ({
          id: txId++,
          wallet_id: h.w ?? walletId,
          type: 'buy',
          category: h.ca || 'crypto',
          coin_id: h.c,
          coin_symbol: h.s,
          coin_name: h.n || '',
          coin_image: '',
          amount: h.a,
          price_per_unit: h.p,
          total_cost: h.a * h.p,
          exchange: '',
          notes: '',
          date: today,
          created_at: new Date().toISOString(),
        }))
        const ids = { w: String((wallets.length || 0) + 1), t: String(txId + 1), e: '1' }
        return {
          success: true,
          summary: { wallets: wallets.length, transactions: transactions.length, exchanges: 0, targets: 0, manualPrices: Object.keys(data.mp || {}).length, byCategory: {}, version: 'snapshot' },
          diff: { txDelta: transactions.length, added: [], removed: [], changed: [], hasChanges: true },
          _raw: { wallets, transactions, exchanges: [], targets: {}, manualPrices: data.mp || {}, ids },
        }
      }

      const wallets = Array.isArray(data.w || data.wallets) ? (data.w || data.wallets) : [];
      const transactions = Array.isArray(data.t || data.transactions) ? (data.t || data.transactions) : [];
      // Reconstruct fields stripped by the compact export (coin_image, total_cost, created_at).
      // Old full exports still include them; this is a no-op for those.
      // Also backfill wallet_id: very old backups (pre-multi-wallet) omit it, and a
      // transaction with no wallet_id is silently dropped by any wallet-filtered
      // view (parseInt(undefined) === NaN never matches), so restored holdings
      // vanish the moment a specific wallet is selected. Pin them to the first wallet.
      const fallbackWalletId = wallets[0]?.id ?? 1
      for (const tx of transactions) {
        if (tx.total_cost == null) tx.total_cost = (tx.amount || 0) * (tx.price_per_unit || 0)
        if (!tx.coin_image) tx.coin_image = ''
        if (!tx.created_at) tx.created_at = tx.date || new Date().toISOString()
        if (tx.wallet_id == null) tx.wallet_id = fallbackWalletId
      }
      const exchanges = Array.isArray(data.e || data.exchanges) ? (data.e || data.exchanges) : [];
      const targets = (data.ct || data.coin_targets || {});
      const manualPrices = data.mp || {};
      // Count CURRENT holdings per category: compute net balance per coin_id
      // (buys/deposits minus sells/withdraws) and only count coin_ids with
      // non-zero balance, so fully-sold-out positions don't inflate the chips.
      const balances = {};
      const catFor = (tx) => {
        let cat = tx.category;
        const id = String(tx.coin_id || '');
        if (!cat) {
          if (id === GOLD_ID) cat = 'gold';
          else if (id === SILVER_ID) cat = 'silver';
          else if (id === COPPER_ID) cat = 'copper';
          else if (id === PLATINUM_ID) cat = 'platinum';
          else if (id.startsWith(STOCK_PREFIX)) cat = 'stock';
          else if (id.startsWith(FIAT_PREFIX)) cat = 'fiat';
          else cat = 'crypto';
        }
        return cat;
      };
      for (const tx of transactions) {
        const id = String(tx.coin_id || '');
        if (!id) continue;
        const amt = Number(tx.amount) || 0;
        if (!balances[id]) balances[id] = { amount: 0, category: catFor(tx) };
        if (tx.type === 'buy' || tx.type === 'deposit') balances[id].amount += amt;
        else if (tx.type === 'sell' || tx.type === 'withdraw') balances[id].amount -= amt;
      }
      const byCategory = {};
      for (const { amount, category } of Object.values(balances)) {
        if (amount > 1e-9) byCategory[category] = (byCategory[category] || 0) + 1;
      }
      // Diff against current state: which holdings are added / removed /
      // changed, plus tx-count delta, so the user can review before
      // committing rather than blindly overwriting.
      const currentTxs = loadData('transactions');
      const incomingHoldings = _foldBalances(transactions);
      const currentHoldings = _foldBalances(currentTxs);
      const allIds = new Set([...Object.keys(incomingHoldings), ...Object.keys(currentHoldings)]);
      const added = [], removed = [], changed = [];
      for (const id of allIds) {
        const a = currentHoldings[id]?.amount || 0;
        const b = incomingHoldings[id]?.amount || 0;
        if (a < 1e-9 && b > 1e-9) added.push({ coin_id: id, symbol: incomingHoldings[id].symbol, amount: b });
        else if (a > 1e-9 && b < 1e-9) removed.push({ coin_id: id, symbol: currentHoldings[id].symbol, amount: a });
        else if (Math.abs(a - b) > 1e-9) changed.push({ coin_id: id, symbol: incomingHoldings[id]?.symbol || currentHoldings[id]?.symbol, from: a, to: b });
      }

      return {
        success: true,
        summary: {
          wallets: wallets.length,
          transactions: transactions.length,
          exchanges: exchanges.length,
          targets: Object.keys(targets).length,
          manualPrices: Object.keys(manualPrices).length,
          byCategory,
          version: data.v || 1,
        },
        diff: {
          txDelta: transactions.length - currentTxs.length,
          added,
          removed,
          changed,
          hasChanges: added.length + removed.length + changed.length > 0,
        },
        _raw: { wallets, transactions, exchanges, targets, manualPrices, realAssets: data.ra && typeof data.ra === 'object' ? data.ra : null, ids: data.ids || {} },
      };
    } catch (err) {
      return { success: false, error: err.message || 'Invalid backup code' };
    }
  },

  importCode: async (code) => {
    const preview = await api.previewImportCode(code);
    if (!preview.success) return preview;
    // Snapshot current state before overwriting, so the user has a one-tap undo.
    try {
      const snapshot = {
        t: Date.now(),
        wallets: loadData('wallets'),
        transactions: loadData('transactions'),
        exchanges: loadData('exchanges'),
        manual_prices: loadData('manual_prices', {}),
        real_assets: loadData(RA_STORE, {}),
        coin_targets: (() => { try { return JSON.parse(localStorage.getItem('crypto_tracker_coin_targets') || '{}'); } catch { return {}; } })(),
        ids: {
          w: localStorage.getItem('crypto_tracker_next_wallet_id') || '1',
          t: localStorage.getItem('crypto_tracker_next_tx_id') || '1',
          e: localStorage.getItem('crypto_tracker_next_ex_id') || '1',
        },
      };
      localStorage.setItem('crypto_tracker_pre_import_snapshot', JSON.stringify(snapshot));
    } catch {}

    const { wallets, exchanges, targets, manualPrices, realAssets, ids } = preview._raw;
    // A backup from an old version or another tool can carry text for numbers
    // or a trade with no date; mend them once here, not on every screen.
    const transactions = (preview._raw.transactions || []).filter(t => t && typeof t === 'object').map(cleanTx);
    saveData('wallets', wallets);
    saveData('transactions', transactions);
    saveData('exchanges', exchanges);
    saveData('manual_prices', manualPrices);
    // A backup from before real asset details existed leaves them as they are.
    if (realAssets) saveData(RA_STORE, realAssets);
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(targets));
    const maxWId = Math.max(wallets.reduce((m, w) => Math.max(m, w.id || 0), 0) + 1, parseInt(ids.w) || 1);
    const maxTId = Math.max(transactions.reduce((m, t) => Math.max(m, t.id || 0), 0) + 1, parseInt(ids.t) || 1);
    const maxEId = Math.max(exchanges.reduce((m, e) => Math.max(m, e.id || 0), 0) + 1, parseInt(ids.e) || 1);
    localStorage.setItem('crypto_tracker_next_wallet_id', String(maxWId));
    localStorage.setItem('crypto_tracker_next_tx_id', String(maxTId));
    localStorage.setItem('crypto_tracker_next_ex_id', String(maxEId));
    priceCache = {};
    lastPriceFetch = 0;
    coinImageCache = {};
    lastImageFetch = 0;
    return { success: true, wallets: wallets.length, transactions: transactions.length };
  },

  hasImportSnapshot: () => {
    try { return !!localStorage.getItem('crypto_tracker_pre_import_snapshot'); }
    catch { return false; }
  },

  // Roll back the last import. Returns { success, when } or { success: false }.
  restoreLastImport: async () => {
    let snap;
    try { snap = JSON.parse(localStorage.getItem('crypto_tracker_pre_import_snapshot') || 'null'); } catch {}
    if (!snap) return { success: false, error: 'No snapshot to restore' };
    saveData('wallets', snap.wallets || []);
    saveData('transactions', snap.transactions || []);
    saveData('exchanges', snap.exchanges || []);
    saveData('manual_prices', snap.manual_prices || {});
    if (snap.real_assets) saveData(RA_STORE, snap.real_assets);
    localStorage.setItem('crypto_tracker_coin_targets', JSON.stringify(snap.coin_targets || {}));
    if (snap.ids) {
      localStorage.setItem('crypto_tracker_next_wallet_id', String(snap.ids.w || 1));
      localStorage.setItem('crypto_tracker_next_tx_id', String(snap.ids.t || 1));
      localStorage.setItem('crypto_tracker_next_ex_id', String(snap.ids.e || 1));
    }
    localStorage.removeItem('crypto_tracker_pre_import_snapshot');
    priceCache = {};
    lastPriceFetch = 0;
    coinImageCache = {};
    lastImageFetch = 0;
    return { success: true, when: snap.t };
  },

  // Ensure a default wallet exists
  ensureWallet: async () => {
    const wallets = loadData('wallets');
    if (wallets.length === 0) {
      const wallet = {
        id: bumpId('crypto_tracker_next_wallet_id'),
        name: 'My Wallet',
        description: '',
        created_at: new Date().toISOString(),
      };
      wallets.push(wallet);
      saveData('wallets', wallets);
      return wallet;
    }
    return wallets[0];
  },

  // Multi-chain whale feed — BTC (blockchain.info) + ETH (Blockchair free tier)
  getWhaleAlertFeed: async (minUsd = 500_000) => {
    const [btcPrice, ethPrice, btcData, ethData] = await Promise.all([
      fetchJSON(`${COINGECKO_BASE}/simple/price?ids=bitcoin&vs_currencies=usd`).catch(() => null),
      fetchJSON(`${COINGECKO_BASE}/simple/price?ids=ethereum&vs_currencies=usd`).catch(() => null),
      fetchJSON('https://blockchain.info/unconfirmed-transactions?format=json&cors=true').catch(() => null),
      fetchJSON('https://api.blockchair.com/ethereum/mempool/transactions?limit=100&s=value(desc)').catch(() => null),
    ])
    const btcUsd = btcPrice?.bitcoin?.usd || 0
    const ethUsd = ethPrice?.ethereum?.usd || 0
    const SAT = 1e8
    const WEI = 1e18
    const out = []

    for (const tx of (btcData?.txs || [])) {
      const totalSat = (tx.out || []).reduce((s, o) => s + (o.value || 0), 0)
      const btc = totalSat / SAT
      const usd = btc * btcUsd
      if (usd >= minUsd) out.push({ hash: tx.hash, chain: 'BTC', symbol: '₿', amount: btc, usd, time: tx.time ? new Date(tx.time * 1000) : new Date() })
    }

    for (const tx of (ethData?.data || [])) {
      const eth = (tx.value || 0) / WEI
      const usd = eth * ethUsd
      if (usd >= minUsd) out.push({ hash: tx.hash, chain: 'ETH', symbol: 'Ξ', amount: eth, usd, time: new Date() })
    }

    return out.sort((a, b) => b.usd - a.usd).slice(0, 20)
  },

  // ── Coin notes (private, localStorage) ──
  getCoinNote: (coinId) => {
    const notes = loadData('coin_notes', {})
    return Array.isArray(notes) ? '' : (notes[coinId] || '')
  },
  saveCoinNote: (coinId, note) => {
    const notes = loadData('coin_notes', {})
    const obj = Array.isArray(notes) ? {} : notes
    if (note.trim()) obj[coinId] = note.trim()
    else delete obj[coinId]
    saveData('coin_notes', obj)
  },

  // Top exchanges by 24h volume with net flow signal from CoinGecko
  getExchangeFlows: async () => {
    const data = await fetchJSON(`${COINGECKO_BASE}/exchanges?per_page=12&page=1`)
    if (!Array.isArray(data)) return []
    return data.map(e => ({
      id: e.id,
      name: e.name,
      image: e.image,
      volume24h: e.trade_volume_24h_btc || 0,
      volumeNorm: e.trade_volume_24h_btc_normalized || 0,
      trustScore: e.trust_score || 0,
      trustRank: e.trust_score_rank || 99,
      url: e.url,
      country: e.country || '',
    }))
  },

  // ── Economic calendar ────────────────────────────────────────────────
  // MarketWatch-style macro calendar (CPI, FOMC, jobs, GDP …). Served from
  // /economic-calendar.json, refreshed a few times a day by a GitHub Actions
  // cron off the keyless FairEconomy feed. Same-origin so it loads on any
  // network that can reach the site. Returns { updated, events: [...] }.
  getEconomicCalendar: async () => {
    try {
      const res = await fetchWithTimeout(
        dataUrl('economic-calendar.json') + '?t=' + Math.floor(Date.now() / 1_800_000),
        5000
      )
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data?.events)) {
          return { updated: data.updated || '', events: data.events }
        }
      }
    } catch {}
    return { updated: '', events: [] }
  },

  getFiatRates: fetchFiatRates,
};
