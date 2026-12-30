import { api } from './client';
import type {
  AccountsResponse,
  BankItem,
  LinkTokenResponse,
} from '../types';

export function getAccounts() {
  return api<AccountsResponse>('/accounts');
}

export function getItems() {
  return api<{ items: BankItem[]; accounts: AccountsResponse['accounts'] }>(
    '/plaid/items',
  );
}

export function createLinkToken(mode: 'create' | 'update', itemId?: string) {
  return api<LinkTokenResponse>('/plaid/link-token', {
    method: 'POST',
    body: { mode, itemId },
  });
}

export function exchangePublicToken(
  publicToken: string,
  institutionId?: string,
) {
  return api<{ itemId: string }>('/plaid/exchange', {
    method: 'POST',
    body: { public_token: publicToken, institution_id: institutionId },
  });
}

export function reconnectItem(itemId: string) {
  return api<{ ok: boolean }>('/plaid/reconnect', {
    method: 'POST',
    body: { itemId },
  });
}

export function renameAccount(id: string, nickname: string) {
  return api<{ nickname: string }>(`/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { nickname },
  });
}

export function unlinkItem(itemId: string) {
  return api<{ ok: boolean }>('/plaid/unlink', {
    method: 'POST',
    body: { itemId },
  });
}

export function refreshBalances() {
  return api<{
    results: {
      itemId: string;
      institution?: string;
      ok: boolean;
      error?: string;
    }[];
  }>('/plaid/refresh', { method: 'POST' });
}
