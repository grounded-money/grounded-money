import { api } from './client';

export type NwRange = '1M' | '3M' | '6M' | '1Y' | 'All';
export type AssetGroupKey = 'cash' | 'investments' | 'crypto' | 'other';
export type DebtKindKey = 'credit' | 'loan';

export interface NwItem {
  id: string;
  name: string;
  institution: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  current: number | null; // dollars
  available: number | null;
  limit: number | null;
  apr: number | null;
  loanOriginal: number | null;
  currency: string;
  manual: boolean;
  isHome: boolean;
  inNetWorth: boolean;
  assetGroup: AssetGroupKey | null;
  debtKind: DebtKindKey | null;
  cryptoSymbol: string | null;
  cryptoQty: number | null;
  cryptoPrice: number | null;
  pricedAt: string | null;
  itemId: string | null;
  updatedAt: string | null;
}

export interface NwGroup {
  key: string;
  label: string;
  total: number;
  items: NwItem[];
}

export interface NetWorthResponse {
  range: NwRange;
  includeHome: boolean;
  today: string;
  totals: {
    assets: number;
    debts: number;
    netWorth: number;
    homeValue: number;
    homeDebt: number;
  };
  change30: {
    assets: number | null;
    debts: number | null;
    netWorth: number | null;
    asOf: string | null;
  };
  series: { date: string; assets: number; debts: number; netWorth: number }[];
  assetGroups: NwGroup[];
  debtGroups: NwGroup[];
  prices: Record<
    string,
    { price: number | null; pricedAt: string | null; live: boolean; source: string | null }
  >;
}

export interface CoinResult {
  symbol: string;
  name: string;
  priceUsd: number | null;
}

export interface ManualItemBody {
  kind: 'asset' | 'debt';
  name: string;
  amount?: number; // dollars; omitted for crypto (qty × live price)
  assetGroup?: AssetGroupKey;
  cryptoSymbol?: string;
  cryptoQty?: number;
  isHome?: boolean;
  debtKind?: DebtKindKey;
  apr?: number | null;
  limit?: number | null;
  loanOriginal?: number | null;
}

export function getNetWorth(range: NwRange, includeHome: boolean) {
  const params = new URLSearchParams({ range });
  if (!includeHome) params.set('includeHome', '0');
  return api<NetWorthResponse>(`/networth?${params.toString()}`);
}

export function searchCoins(q: string) {
  return api<{ coins: CoinResult[] }>(
    `/networth/coins?q=${encodeURIComponent(q)}`,
  ).then((r) => r.coins);
}

export function createManualAccount(body: ManualItemBody) {
  return api<Record<string, unknown>>('/accounts', { method: 'POST', body });
}

export function updateManualAccount(id: string, body: Partial<ManualItemBody>) {
  return api<Record<string, unknown>>(`/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  });
}

export function deleteManualAccount(id: string) {
  return api<{ ok: boolean }>(`/accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
