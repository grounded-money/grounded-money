import { updateItem } from './db.js';

/**
 * Crypto pricing for manual holdings. Quantities live on ACCT records
 * (`cryptoSymbol` + `cryptoQty`); value = qty × spot USD price, computed at
 * read time. Prices come from Coinbase's public exchange API first and
 * CoinPaprika's public API as a fallback for coins Coinbase doesn't list
 * (CoinGecko and CoinCap now require keys / are gone; CoinPaprika is
 * keyless). Results are
 * cached in-memory for 60s and the last good price is persisted on the
 * account (`cryptoPrice`/`pricedAt`) so a provider outage shows a stale
 * value instead of zero.
 */

export interface CryptoPriceInfo {
  price: number | null;
  source: 'coinbase' | 'paprika' | 'cache' | 'none';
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

const PAPRIKA_TTL_MS = 5 * 60_000;
let paprikaCache: { at: number; map: Map<string, number> } | null = null;

/** symbol → USD price across all CoinPaprika tickers (top-ranked wins). */
async function paprikaPrices(symbols: string[]): Promise<Map<string, number>> {
  const want = new Set(symbols.map((s) => s.toUpperCase()));
  const out = new Map<string, number>();
  if (want.size === 0) return out;
  if (!paprikaCache || Date.now() - paprikaCache.at > PAPRIKA_TTL_MS) {
    const data = await getJson(
      'https://api.coinpaprika.com/v1/tickers/?quotes=USD',
    );
    // getJson returns the parsed body; the tickers endpoint returns an array.
    const rows = Array.isArray(data) ? data : [];
    const map = new Map<string, number>();
    for (const t of rows as Record<string, unknown>[]) {
      const sym = typeof t.symbol === 'string' ? t.symbol.toUpperCase() : '';
      const price = Number(
        (t.quotes as Record<string, { price?: unknown }> | undefined)?.USD
          ?.price,
      );
      // Rows are rank-ordered; first occurrence of a symbol wins.
      if (sym && Number.isFinite(price) && price > 0 && !map.has(sym)) {
        map.set(sym, price);
      }
    }
    paprikaCache = { at: Date.now(), map };
  }
  for (const sym of want) {
    const p = paprikaCache.map.get(sym);
    if (p != null) out.set(sym, p);
  }
  return out;
}

export interface CoinResult {
  symbol: string;
  name: string;
  priceUsd: number | null;
}

/** Coin search for the picker, backed by CoinPaprika. */
export async function searchCoins(query: string): Promise<CoinResult[]> {
  const q = query.trim();
  if (q.length < 1) return [];
  const j = await getJson(
    `https://api.coinpaprika.com/v1/search/?q=${encodeURIComponent(q)}`,
  );
  const currencies = Array.isArray(j?.currencies)
    ? (j.currencies as Record<string, unknown>[])
    : [];
  const seen = new Set<string>();
  return currencies
    .map((c) => ({
      symbol: typeof c.symbol === 'string' ? c.symbol.toUpperCase() : '',
      name: typeof c.name === 'string' ? c.name : '',
      rank: typeof c.rank === 'number' ? c.rank : 1e9,
      active: c.is_active !== false,
    }))
    .filter((c) => {
      // Dedupe by symbol, keep the highest-ranked (first seen) entry.
      if (!c.symbol || !c.name || !c.active || seen.has(c.symbol)) return false;
      seen.add(c.symbol);
      return true;
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 20)
    .map(({ symbol, name }) => ({ symbol, name, priceUsd: null }));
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
  const needPaprika: string[] = [];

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
      needPaprika.push(sym);
    }
  }

  if (needPaprika.length > 0) {
    const cg = await paprikaPrices(needPaprika);
    for (const sym of needPaprika) {
      const p = cg.get(sym) ?? null;
      cache.set(sym, { price: p, at: now });
      result.set(sym, {
        price: p,
        source: p != null ? 'paprika' : 'none',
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
