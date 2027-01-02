import { api } from './client';
import type { Transaction } from '../types';

export type SpendRange = 'week' | 'month' | 'quarter' | 'year';
export type CategoryUnits = 1 | 2 | 3 | 4;

export interface SpendPeriodStat {
  key: string;
  label: string;
  start: string;
  end: string;
  current: boolean;
  income: number; // cents
  spend: number; // cents
}

export interface CategorySpend {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  group: 'bills' | 'spending' | 'income' | 'excluded';
  amount: number; // cents, net (refunds reduce)
  count: number;
  hasRefunds: boolean;
}

export interface TagSpend {
  tag: string;
  amount: number;
  count: number;
}

export interface MerchantSpend {
  key: string;
  name: string;
  count: number;
  total: number;
  avg: number;
}

export interface CategoryTrend {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  current: number;
  avg3: number;
  avg6: number;
}

export interface SpendingResponse {
  range: SpendRange;
  includeBills: boolean;
  period: { key: string; label: string; start: string; end: string; current: boolean };
  periods: SpendPeriodStat[];
  summary: {
    income: number;
    totalSpent: number;
    billsSpent: number;
    otherSpent: number;
    net: number;
  };
  breakdown: {
    total: number;
    byCategory: CategorySpend[];
    byTag: TagSpend[];
  };
  trends: CategoryTrend[];
  frequent: MerchantSpend[];
  largest: (Transaction & { spendAmount: number })[];
  uncategorized: { count: number; items: Transaction[] };
  excluded: CategorySpend[];
}

export interface CategoryPeriodInfo {
  key: string;
  label: string;
  start: string;
  end: string;
  current: boolean;
}

export interface CategorySeriesPoint {
  key: string;
  label: string;
  start: string;
  end: string;
  spent: number;
}

export interface CategoryDetailResponse {
  range: SpendRange;
  period: CategoryPeriodInfo;
  periods: CategoryPeriodInfo[];
  series: CategorySeriesPoint[];
  category: {
    id: string;
    name: string;
    group: string;
    icon: string;
    color: string;
  };
  budget: {
    limit: number | null;
    spent: number;
    budgetSpent: number;
    left: number | null;
  } | null;
  watching: boolean;
  transactions: (Transaction & { categoryAmount: number })[];
  total: number;
}

export interface WatchlistItem {
  id: string;
  type: 'merchant' | 'category';
  value: string;
  label: string;
  createdAt: string;
  thisMonth: number;
  monthlyAvg: number;
  series: { month: string; amount: number }[];
}

export function getSpending(
  range: SpendRange,
  includeBills: boolean,
  period?: string,
) {
  const params = new URLSearchParams({ range });
  if (!includeBills) params.set('includeBills', '0');
  if (period) params.set('period', period);
  return api<SpendingResponse>(`/spending?${params.toString()}`);
}

export function getCategoryDetail(
  id: string,
  opts: { range?: SpendRange; period?: string; units?: CategoryUnits } = {},
) {
  const params = new URLSearchParams();
  if (opts.range) params.set('range', opts.range);
  if (opts.period) params.set('period', opts.period);
  if (opts.units) params.set('units', String(opts.units));
  const qs = params.toString();
  return api<CategoryDetailResponse>(
    `/spending/category/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
  );
}

export function getWatchlists() {
  return api<{ watchlists: WatchlistItem[] }>('/watchlists');
}

export function createWatchlist(body: { type: 'merchant' | 'category'; value: string }) {
  return api<WatchlistItem>('/watchlists', { method: 'POST', body });
}

export function deleteWatchlist(id: string) {
  return api<{ ok: boolean }>(`/watchlists/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getWatchlistTransactions(id: string, month: string) {
  return api<{ transactions: Transaction[]; total: number }>(
    `/watchlists/${encodeURIComponent(id)}/transactions?month=${encodeURIComponent(month)}`,
  );
}
