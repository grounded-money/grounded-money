import {
  listItems,
  refreshItemBalances,
  refreshItemLiabilities,
  refreshItemTransactions,
  PlaidRefreshCooldownError,
  writeSnapshot,
} from './plaiddata.js';
import { syncItemTransactions, type SyncItemResult } from './transactions.js';
import { syncItemRecurring } from './recurring.js';
import { runBudgetAlerts, runPriceAlerts, type PriceChange } from './alerts.js';
import { updateItem } from './db.js';

export interface SyncAllResult {
  results: SyncItemResult[];
}

/**
 * Full sync for every healthy connection: transactions first, then balances,
 * then today's snapshot. Safe to call from the API, the webhook Lambda, and
 * the daily schedule — per-item locks prevent concurrent syncs.
 */
export async function syncAll(
  options: { forcePlaidRefresh?: boolean } = {},
): Promise<SyncAllResult> {
  const items = await listItems();
  const results: SyncItemResult[] = [];
  const priceChanges: PriceChange[] = [];

  for (const item of items) {
    const institution =
      typeof item.institution === 'string' ? item.institution : undefined;
    const itemId = item.SK as string;
    if (item.status !== 'ok') {
      if (options.forcePlaidRefresh) {
        results.push({
          itemId,
          institution,
          ok: false,
          error: `Connection needs attention (${String(item.status)})`,
        });
      }
      continue;
    }

    let refreshError: string | undefined;
    if (options.forcePlaidRefresh) {
      try {
        await refreshItemTransactions(itemId);
      } catch (e) {
        if (e instanceof PlaidRefreshCooldownError) {
          results.push({ itemId, institution, ok: false, error: e.message });
          continue;
        }
        refreshError = `Transaction refresh failed: ${
          e instanceof Error ? e.message : String(e)
        }`;
      }
    }

    const txn = await syncItemTransactions(
      itemId,
      options.forcePlaidRefresh ? { waitForLockMs: 30_000 } : undefined,
    );
    if (!txn.ok && !options.forcePlaidRefresh) {
      results.push({ ...txn, institution });
      continue;
    }
    // Recurring streams refresh alongside transactions; a failure here must
    // not fail the transaction sync.
    if (txn.ok) {
      try {
        const rec = await syncItemRecurring(itemId);
        priceChanges.push(...(rec.priceChanges ?? []));
      } catch (e) {
        console.error(
          `[sync] recurring failed for ${itemId}: ${e instanceof Error ? e.message : e}`,
        );
      }
    }

    let balanceError: string | undefined;
    try {
      await refreshItemBalances(itemId, options.forcePlaidRefresh === true);
      await refreshItemLiabilities(itemId).catch((e) => {
        // Items without credit accounts are expected to fail.
        if ((e as { body?: { error_code?: string } })?.body?.error_code === 'NO_LIABILITY_ACCOUNTS') return;
        console.error(
          `[sync] liabilities failed for ${itemId}: ${e instanceof Error ? e.message : e}`,
        );
      });
    } catch (e) {
      balanceError = e instanceof Error ? e.message : 'balance refresh failed';
    }

    const error = [
      refreshError,
      txn.ok ? undefined : txn.error,
      balanceError,
    ]
      .filter(Boolean)
      .join('; ');
    results.push({
      ...txn,
      institution,
      ok: !error,
      ...(error ? { error } : {}),
    });
  }

  await writeSnapshot();
  // Alerts never fail a sync; each dedupes via SENT records.
  await runPriceAlerts(priceChanges).catch((e) => {
    console.error(`[sync] price alerts failed: ${e}`);
  });
  await runBudgetAlerts().catch((e) => {
    console.error(`[sync] budget alerts failed: ${e}`);
  });
  return { results };
}

export async function markItemStatus(itemId: string, status: string) {
  await updateItem('ITEM', itemId, { status, statusChangedAt: new Date().toISOString() });
}
