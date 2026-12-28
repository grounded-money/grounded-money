import { updateItem } from './db.js';

/**
 * Crypto pricing for manual holdings. Quantities live on ACCT records
 * (`cryptoSymbol` + `cryptoQty`); value = qty × spot USD price, computed at
 * read time. Prices come from Coinbase's public exchange API first and
 * CoinCap's public API as a fallback for coins Coinbase doesn't list
 * (CoinGecko requires an API key now; CoinCap is keyless). Results are
 * cached in-memory for 60s and the last good price is persisted on the
 * account (`cryptoPrice`/`pricedAt`) so a provider outage shows a stale
 * value instead of zero.
 */

export interface CryptoPriceInfo {
  price: number | null;
  source: 'coinbase' | 'coincap' | 'cache' | 'none';
  fetchedAt: string | null;
}

const CACHE_TTL_MS = 60_000;
const SYMBOL_RE = /^[A-Z0-9]{2,15}$/;

const cache = new Map<string, { price: number | null; at: number }>();

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'grounded-money' },
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function coinbasePrice(symbol: string): Promise<number | null> {
  const j = await getJson(
    `https://api.exchange.coinbase.com/products/${encodeURIComponent(`${symbol}-USD`)}/ticker`,
  );
  const p = typeof j?.price === 'string' ? Number(j.price) : NaN;
  return Number.isFinite(p) && p > 0 ? p : null;
}

const COINCAP_TTL_MS = 5 * 60_000;
let coinCapCache: { at: number; map: Map<string, number> } | null = null;

/** symbol → USD price across all CoinCap assets (highest market cap wins). */
async function coinCapPrices(
  symbols: string[],
): Promise<Map<string, number>> {
  const want = new Set(symbols.map((s) => s.toUpperCase()));
  const out = new Map<string, number>();
  if (want.size === 0) return out;
  if (!coinCapCache || Date.now() - coinCapCache.at > COINCAP_TTL_MS) {
    const j = await getJson('https://api.coincap.io/v2/assets?limit=2000');
    const map = new Map<string, { price: number; mcap: number }>();
    const data = Array.isArray(j?.data) ? j.data : [];
    for (const a of data as Record<string, unknown>[]) {
      const sym = typeof a.symbol === 'string' ? a.symbol.toUpperCase() : '';
      const price = Number(a.priceUsd);
      const mcap = Number(a.marketCapUsd) || 0;
      if (!sym || !Number.isFinite(price) || price <= 0) continue;
      const prev = map.get(sym);
      if (!prev || mcap > prev.mcap) map.set(sym, { price, mcap });
    }
    coinCapCache = {
      at: Date.now(),
      map: new Map([...map].map(([k, v]) => [k, v.price])),
    };
  }
  for (const sym of want) {
    const p = coinCapCache.map.get(sym);
    if (p != null) out.set(sym, p);
  }
  return out;
}

export interface CoinResult {
  symbol: string;
  name: string;
  priceUsd: number | null;
}

/** Coin search for the picker, backed by CoinCap. */
export async function searchCoins(query: string): Promise<CoinResult[]> {
  const q = query.trim();
  if (q.length < 1) return [];
  const j = await getJson(
    `https://api.coincap.io/v2/assets?search=${encodeURIComponent(q)}&limit=50`,
  );
  const data = Array.isArray(j?.data) ? (j.data as Record<string, unknown>[]) : [];
  return data
    .map((a) => ({
      symbol: typeof a.symbol === 'string' ? a.symbol.toUpperCase() : '',
      name: typeof a.name === 'string' ? a.name : '',
      priceUsd: Number.isFinite(Number(a.priceUsd)) ? Number(a.priceUsd) : null,
      mcap: Number(a.marketCapUsd) || 0,
    }))
    .filter((a) => a.symbol && a.name)
    .sort((a, b) => b.mcap - a.mcap)
    .slice(0, 20)
    .map(({ symbol, name, priceUsd }) => ({ symbol, name, priceUsd }));
}

export function normalizeSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const sym = raw.trim().toUpperCase();
  return SYMBOL_RE.test(sym) ? sym : null;
}

/** USD price per symbol; null when no provider knows it. */
export async function fetchUsdPrices(
  symbols: string[],
): Promise<Map<string, CryptoPriceInfo>> {
  const result = new Map<string, CryptoPriceInfo>();
  const now = Date.now();
  const needCap: string[] = [];

  for (const raw of symbols) {
    const sym = normalizeSymbol(raw);
    if (!sym) continue;
    const hit = cache.get(sym);
    if (hit && now - hit.at < CACHE_TTL_MS) {
      result.set(sym, {
        price: hit.price,
        source: 'cache',
        fetchedAt: new Date(hit.at).toISOString(),
      });
      continue;
    }
    const cb = await coinbasePrice(sym);
    if (cb != null) {
      cache.set(sym, { price: cb, at: now });
      result.set(sym, {
        price: cb,
        source: 'coinbase',
        fetchedAt: new Date(now).toISOString(),
      });
    } else {
      needCap.push(sym);
    }
  }

  if (needCap.length > 0) {
    const cg = await coinCapPrices(needCap);
    for (const sym of needCap) {
      const p = cg.get(sym) ?? null;
      cache.set(sym, { price: p, at: now });
      result.set(sym, {
        price: p,
        source: p != null ? 'coincap' : 'none',
        fetchedAt: new Date(now).toISOString(),
      });
    }
  }
  return result;
}

/**
 * Refresh `current` (USD value) on every crypto holding and persist the
 * unit price. Mutates the passed account records so callers see fresh
 * values without re-reading. Returns symbol → price info for the response.
 */
export async function applyCryptoPrices(
  accounts: Record<string, unknown>[],
): Promise<Map<string, CryptoPriceInfo>> {
  const holdings = accounts.filter(
    (a) =>
      a.assetGroup === 'crypto' &&
      typeof a.cryptoSymbol === 'string' &&
      typeof a.cryptoQty === 'number' &&
      a.cryptoQty > 0,
  );
  if (holdings.length === 0) return new Map();

  const symbols = [...new Set(holdings.map((a) => a.cryptoSymbol as string))];
  const prices = await fetchUsdPrices(symbols);
  const applied = new Map<string, CryptoPriceInfo>();

  for (const a of holdings) {
    const sym = (a.cryptoSymbol as string).toUpperCase();
    const info = prices.get(sym);
    if (!info) continue;
    applied.set(sym, info);
    if (info.price == null) continue;
    const qty = a.cryptoQty as number;
    const value = Math.round(qty * info.price * 100) / 100;
    const pricedAt = info.fetchedAt ?? new Date().toISOString();
    a.current = value;
    a.cryptoPrice = info.price;
    a.pricedAt = pricedAt;
    try {
      await updateItem('ACCT', a.SK as string, {
        current: value,
        cryptoPrice: info.price,
        pricedAt,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // price still applies in-memory; persistence retries next read
    }
  }
  return applied;
}
