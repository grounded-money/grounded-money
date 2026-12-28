import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchUsdPrices, normalizeSymbol, searchCoins } from './crypto.js';

function jsonResponse(body: unknown, ok = true) {
  return { ok, json: async () => body } as Response;
}

// CoinPaprika /v1/tickers returns a bare array; wrap for getJson's Record type.
function paprikaTickers(prices: Record<string, number>) {
  return Object.entries(prices).map(([symbol, price]) => ({
    id: `${symbol.toLowerCase()}-test`,
    name: symbol,
    symbol,
    rank: 1,
    quotes: { USD: { price } },
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('normalizeSymbol', () => {
  it('uppercases and validates tickers', () => {
    expect(normalizeSymbol('btc')).toBe('BTC');
    expect(normalizeSymbol('  eth ')).toBe('ETH');
    expect(normalizeSymbol('1INCH')).toBe('1INCH');
    expect(normalizeSymbol('')).toBeNull();
    expect(normalizeSymbol('waytoolongsymbolxx')).toBeNull();
    expect(normalizeSymbol('has-dash')).toBeNull();
    expect(normalizeSymbol(42)).toBeNull();
  });
});

describe('fetchUsdPrices', () => {
  it('uses Coinbase when the product exists', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('coinbase.com')) {
          return jsonResponse({ price: '95000.50' });
        }
        throw new Error(`unexpected ${url}`);
      }),
    );
    const prices = await fetchUsdPrices(['BTC']);
    expect(prices.get('BTC')?.price).toBe(95000.5);
    expect(prices.get('BTC')?.source).toBe('coinbase');
  });

  it('falls back to CoinPaprika for unlisted symbols', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('coinbase.com')) return jsonResponse({}, false);
        if (url.includes('coinpaprika.com')) {
          return jsonResponse(
            paprikaTickers({ DOGWIF: 0.42, BTC: 95000 }),
          );
        }
        throw new Error(`unexpected ${url}`);
      }),
    );
    const prices = await fetchUsdPrices(['DOGWIF']);
    expect(prices.get('DOGWIF')?.price).toBe(0.42);
    expect(prices.get('DOGWIF')?.source).toBe('paprika');
  });

  it('returns null price when neither provider knows the symbol', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(paprikaTickers({}))),
    );
    const prices = await fetchUsdPrices(['NOTACOIN']);
    expect(prices.get('NOTACOIN')?.price).toBeNull();
    expect(prices.get('NOTACOIN')?.source).toBe('none');
  });

  it('skips invalid symbols', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    const prices = await fetchUsdPrices(['bad symbol!!']);
    expect(prices.size).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('searchCoins', () => {
  it('returns deduped, rank-ordered results', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          currencies: [
            { id: 'eth-ethereum', name: 'Ethereum', symbol: 'ETH', rank: 2, is_active: true },
            { id: 'eth2-wrapped', name: 'Wrapped ETH', symbol: 'ETH', rank: 50, is_active: true },
            { id: 'etc-ethereum-classic', name: 'Ethereum Classic', symbol: 'ETC', rank: 40, is_active: true },
          ],
        }),
      ),
    );
    const coins = await searchCoins('eth');
    expect(coins.map((c) => c.symbol)).toEqual(['ETH', 'ETC']);
    expect(coins[0].name).toBe('Ethereum');
  });

  it('returns empty for blank queries', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    expect(await searchCoins('   ')).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
