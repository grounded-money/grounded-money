import {
  getAccessToken,
  listItems,
  refreshItemBalances,
  refreshItemLiabilities,
  refreshItemTransactions,
  writeSnapshot,
} from './plaiddata.js';
import { syncItemTransactions, type SyncItemResult } from './transactions.js';
import {
  syncItemRecurring,
  syncManualFundBillTransactions,
} from './recurring.js';
import {
  runBudgetAlerts,
  runFundSettlement,
  runPriceAlerts,
  type PriceChange,
} from './alerts.js';
import { updateItem } from './db.js';

export interface SyncAllResult {
  results: SyncItemResult[];
}

interface ItemSync {
  result?: SyncItemResult;
  priceChanges: PriceChange[];
}

/**
 * Sync a single connection end to end. Per-item failures are captured in the
 * result rather than thrown so one bad bank can't sink the whole run.
 */
async function syncOneItem(
  item: Record<string, unknown>,
  forcePlaidRefresh: boolean,
): Promise<ItemSync> {
  const institution =
    typeof item.institution === 'string' ? item.institution : undefined;
  const itemId = item.SK as string;

  if (item.status !== 'ok') {
    return {
      priceChanges: [],
      result: forcePlaidRefresh
        ? {
            itemId,
            institution,
            ok: false,
            error: `Connection needs attention (${String(item.status)})`,
          }
        : undefined,
    };
  }

  // One SSM read feeds transactions, recurring, balances and liabilities.
  const accessToken = await getAccessToken(itemId);

  let refreshError: string | undefined;
  if (forcePlaidRefresh) {
    try {
      await refreshItemTransactions(itemId, accessToken);
    } catch (e) {
      refreshError = `Transaction refresh failed: ${
        e instanceof Error ? e.message : String(e)
      }`;
    }
  }

  const txn = await syncItemTransactions(itemId, {
    waitForLockMs: forcePlaidRefresh ? 30_000 : 0,
    accessToken,
  });

  // Recurring streams refresh alongside transactions; a failure here must
  // not fail the transaction sync.
  const priceChanges: PriceChange[] = [];
  if (txn.ok) {
    try {
      const rec = await syncItemRecurring(itemId, accessToken);
      priceChanges.push(...(rec.priceChanges ?? []));
    } catch (e) {
      console.error(
        `[sync] recurring failed for ${itemId}: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  let balanceError: string | undefined;
  try {
    await refreshItemBalances(itemId, forcePlaidRefresh, accessToken);
    await refreshItemLiabilities(itemId, accessToken).catch((e) => {
      // Items without credit accounts are expected to fail.
      if ((e as { body?: { error_code?: string } })?.body?.error_code === 'NO_LIABILITY_ACCOUNTS') return;
      console.error(
        `[sync] liabilities failed for ${itemId}: ${e instanceof Error ? e.message : e}`,
      );
    });
  } catch (e) {
    balanceError = e instanceof Error ? e.message : 'balance refresh failed';
  }

  const error = [refreshError, txn.ok ? undefined : txn.error, balanceError]
    .filter(Boolean)
    .join('; ');
  return {
    priceChanges,
    result: {
      ...txn,
      institution,
      ok: !error,
      ...(error ? { error } : {}),
    },
  };
}

/**
 * Full sync for every healthy connection: transactions first, then balances,
 * then today's snapshot. Items sync in parallel — per-item locks prevent
 * concurrent syncs of the same item. Safe to call from the API, the webhook
 * Lambda, and the daily schedule.
 */
export async function syncAll(
  options: { forcePlaidRefresh?: boolean } = {},
): Promise<SyncAllResult> {
  const items = await listItems();
  const forcePlaidRefresh = options.forcePlaidRefresh === true;

  const settled = await Promise.all(
    items.map((item) =>
      syncOneItem(item, forcePlaidRefresh).catch((e) => ({
        priceChanges: [] as PriceChange[],
        result: {
          itemId: item.SK as string,
          institution:
            typeof item.institution === 'string'
              ? item.institution
              : undefined,
          ok: false,
          error: e instanceof Error ? e.message : 'sync failed',
        } satisfies SyncItemResult,
      })),
    ),
  );

  const results = settled
    .map((s) => s.result)
    .filter((r): r is SyncItemResult => r !== undefined);
  const priceChanges = settled.flatMap((s) => s.priceChanges);

  // Manual recurring bills linked to funds get their charges matched by
  // name/amount — Plaid bills are categorized in the recurring stamp loop.
  await syncManualFundBillTransactions().catch((e) => {
    console.error(`[sync] manual fund bills failed: ${e}`);
  });

  await writeSnapshot();
  // Alerts never fail a sync; each dedupes via SENT records.
  await runPriceAlerts(priceChanges).catch((e) => {
    console.error(`[sync] price alerts failed: ${e}`);
  });
  await runBudgetAlerts().catch((e) => {
    console.error(`[sync] budget alerts failed: ${e}`);
  });
  await runFundSettlement().catch((e) => {
    console.error(`[sync] fund settlement failed: ${e}`);
  });
  return { results };
}

export async function markItemStatus(itemId: string, status: string) {
  await updateItem('ITEM', itemId, { status, statusChangedAt: new Date().toISOString() });
}
