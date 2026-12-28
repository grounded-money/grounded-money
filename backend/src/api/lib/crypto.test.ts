import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchUsdPrices, normalizeSymbol, searchCoins } from './crypto.js';

function jsonResponse(body: unknown, ok = true) {
  return { ok, json: async () => body } as Response;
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

  it('falls back to CoinCap for unlisted symbols', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('coinbase.com')) return jsonResponse({}, false);
        if (url.includes('coincap.io')) {
          return jsonResponse({
            data: [
              { symbol: 'DOGWIF', name: 'dogwifhat', priceUsd: '0.42', marketCapUsd: '400000000' },
              { symbol: 'BTC', name: 'Bitcoin', priceUsd: '95000', marketCapUsd: '1' },
            ],
          });
        }
        throw new Error(`unexpected ${url}`);
      }),
    );
    const prices = await fetchUsdPrices(['DOGWIF']);
    expect(prices.get('DOGWIF')?.price).toBe(0.42);
    expect(prices.get('DOGWIF')?.source).toBe('coincap');
  });

  it('returns null price when neither provider knows the symbol', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ data: [] })),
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
  it('returns ranked results', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          data: [
            { symbol: 'eth', name: 'Ethereum', priceUsd: '3000', marketCapUsd: '360000000000' },
            { symbol: 'ETC', name: 'Ethereum Classic', priceUsd: '20', marketCapUsd: '3000000000' },
          ],
        }),
      ),
    );
    const coins = await searchCoins('eth');
    expect(coins[0].symbol).toBe('ETH');
    expect(coins[0].priceUsd).toBe(3000);
    expect(coins[1].symbol).toBe('ETC');
  });

  it('returns empty for blank queries', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    expect(await searchCoins('   ')).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});
