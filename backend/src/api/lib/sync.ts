import {
  listItems,
  refreshItemBalances,
  refreshItemLiabilities,
  writeSnapshot,
} from './plaiddata.js';
import { syncItemTransactions, type SyncItemResult } from './transactions.js';
import { syncItemRecurring } from './recurring.js';
import { updateItem } from './db.js';

export interface SyncAllResult {
  results: SyncItemResult[];
}

/**
 * Full sync for every healthy connection: transactions first, then balances,
 * then today's snapshot. Safe to call from the API, the webhook Lambda, and
 * the daily schedule — per-item locks prevent concurrent syncs.
 */
export async function syncAll(): Promise<SyncAllResult> {
  const items = await listItems();
  const results: SyncItemResult[] = [];

  for (const item of items) {
    if (item.status !== 'ok') continue;
    const itemId = item.SK as string;
    const txn = await syncItemTransactions(itemId);
    if (!txn.ok) {
      results.push(txn);
      continue;
    }
    // Recurring streams refresh alongside transactions; a failure here must
    // not fail the transaction sync.
    try {
      await syncItemRecurring(itemId);
    } catch (e) {
      console.error(
        `[sync] recurring failed for ${itemId}: ${e instanceof Error ? e.message : e}`,
      );
    }
    try {
      await refreshItemBalances(itemId);
      await refreshItemLiabilities(itemId).catch((e) => {
        // Items without credit accounts are expected to fail.
        if ((e as { body?: { error_code?: string } })?.body?.error_code === 'NO_LIABILITY_ACCOUNTS') return;
        console.error(
          `[sync] liabilities failed for ${itemId}: ${e instanceof Error ? e.message : e}`,
        );
      });
      results.push({ ...txn, ok: true });
    } catch (e) {
      results.push({
        ...txn,
        ok: false,
        error: e instanceof Error ? e.message : 'balance refresh failed',
      });
    }
  }

  await writeSnapshot();
  return { results };
}

export async function markItemStatus(itemId: string, status: string) {
  await updateItem('ITEM', itemId, { status, statusChangedAt: new Date().toISOString() });
}
