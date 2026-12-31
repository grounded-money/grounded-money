import { api } from './client';

export type RecFrequency =
  | 'weekly'
  | 'biweekly'
  | 'semimonthly'
  | 'monthly'
  | 'bimonthly'
  | 'quarterly'
  | 'biannual'
  | 'yearly'
  | 'unknown';

export interface RecurringBill {
  id: string;
  kind: 'outflow' | 'inflow';
  name: string;
  merchantName: string | null;
  amount: number; // cents
  frequency: RecFrequency;
  avgDays: number | null;
  anchorDay: number | null;
  nextDate: string; // YYYY-MM-DD
  estimated: boolean;
  source: 'plaid' | 'manual';
  monthlyAmount: number;
  yearlyAmount: number;
  priceChange: { from: number; to: number; diff: number } | null;
  balancePayment?: boolean;
  cardName?: string | null;
  cardBalance?: number | null; // cents
  fundCategoryId?: string | null;
  fundName?: string | null;
}

export interface RecurringMatchTransaction {
  id: string;
  date: string;
  amount: number;
  name: string;
  customName?: string | null;
  merchantName?: string | null;
  description?: string | null;
  pending?: boolean;
  source?: string;
}

export interface RecurringMatchSuggestion {
  frequency: RecFrequency;
  avgDays: number;
  nextDate: string;
  matchCount: number;
}

export interface RecurringMatchesResponse {
  transaction: RecurringMatchTransaction;
  matches: RecurringMatchTransaction[];
  matchCount: number;
  suggestion: RecurringMatchSuggestion | null;
}

export interface PaydayInfo {
  date: string;
  amount: number | null;
  name: string | null;
  overridden: boolean;
}

export interface RecurringResponse {
  today: string;
  payday: PaydayInfo | null;
  paydayDay: number | null;
  bills: RecurringBill[];
  cardPayments: RecurringBill[];
  next7: { count: number; total: number };
}

export interface SettingsResponse {
  budgetWarningThreshold: number | null; // percent, null = no early warnings
  priceChangeAlerts: boolean;
  weeklySummaryEnabled: boolean;
  weeklySummaryDay: number; // 0=Sun .. 6=Sat, America/New_York
  weeklySummaryHour: number; // 0-23, America/New_York
  paydayDay: number | null;
}

export function getRecurring() {
  return api<RecurringResponse>('/recurring');
}

export function getRecurringMatches(transactionId: string) {
  return api<RecurringMatchesResponse>(
    `/recurring/matches?transactionId=${encodeURIComponent(transactionId)}`,
  );
}

export function createRecurring(body: {
  name: string;
  amount?: number; // dollars
  amountCents?: number;
  frequency?: RecFrequency;
  date?: string;
  transactionId?: string;
}) {
  return api<Record<string, unknown>>('/recurring', {
    method: 'POST',
    body,
  });
}

export function updateRecurring(
  id: string,
  body: {
    name?: string;
    amount?: number;
    amountCents?: number;
    frequency?: RecFrequency;
    nextDate?: string;
    dismissed?: boolean;
    fundCategoryId?: string | null;
  },
) {
  return api<{ ok: boolean; categorized?: number }>(
    `/recurring/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body,
    },
  );
}

export function getSettings() {
  return api<SettingsResponse>('/settings');
}

export function updateSettings(
  body: Partial<
    Pick<
      SettingsResponse,
      | 'paydayDay'
      | 'budgetWarningThreshold'
      | 'priceChangeAlerts'
      | 'weeklySummaryEnabled'
      | 'weeklySummaryDay'
      | 'weeklySummaryHour'
    >
  >,
) {
  return api<SettingsResponse>('/settings', { method: 'PATCH', body });
}
