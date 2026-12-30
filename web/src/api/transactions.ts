import { api } from './client';
import type {
  Category,
  ManualTransactionBody,
  Transaction,
  TransactionPatch,
  TransactionsResponse,
} from '../types';

export interface TxnFilters {
  month?: string;
  /** Comma-separated YYYY-MM list for batched search. */
  months?: string;
  q?: string;
  accountId?: string;
  categoryId?: string;
  group?: string;
  pending?: string;
  ignored?: string;
  review?: string;
  limit?: number;
  skipReview?: string;
}

export function getTransactions(filters: TxnFilters = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return api<TransactionsResponse>(`/transactions${qs ? `?${qs}` : ''}`);
}

export function getCategories() {
  return api<{ categories: Category[] }>('/categories');
}

export function updateTransaction(id: string, patch: TransactionPatch) {
  return api<Transaction>(`/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });
}

export function createTransaction(body: ManualTransactionBody) {
  return api<Transaction>('/transactions', { method: 'POST', body });
}

export function deleteTransaction(id: string) {
  return api<{ ok: boolean }>(`/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function putSplits(
  id: string,
  splits: { categoryId: string; amount: number }[],
) {
  return api<Transaction>(`/transactions/${encodeURIComponent(id)}/splits`, {
    method: 'PUT',
    body: { splits },
  });
}

export function createRuleForMerchant(name: string, categoryId: string) {
  return api('/rules', {
    method: 'POST',
    body: {
      match: 'contains',
      text: name,
      actions: { categoryId },
    },
  });
}
