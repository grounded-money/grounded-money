import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listItems: vi.fn(),
  refreshItemBalances: vi.fn(),
  refreshItemLiabilities: vi.fn(),
  refreshItemTransactions: vi.fn(),
  writeSnapshot: vi.fn(),
  syncItemTransactions: vi.fn(),
  syncItemRecurring: vi.fn(),
  runBudgetAlerts: vi.fn(),
  runPriceAlerts: vi.fn(),
  updateItem: vi.fn(),
}));

vi.mock('./plaiddata.js', () => ({
  listItems: mocks.listItems,
  refreshItemBalances: mocks.refreshItemBalances,
  refreshItemLiabilities: mocks.refreshItemLiabilities,
  refreshItemTransactions: mocks.refreshItemTransactions,
  PlaidRefreshCooldownError: class PlaidRefreshCooldownError extends Error {},
  writeSnapshot: mocks.writeSnapshot,
}));
vi.mock('./transactions.js', () => ({
  syncItemTransactions: mocks.syncItemTransactions,
}));
vi.mock('./recurring.js', () => ({
  syncItemRecurring: mocks.syncItemRecurring,
}));
vi.mock('./alerts.js', () => ({
  runBudgetAlerts: mocks.runBudgetAlerts,
  runPriceAlerts: mocks.runPriceAlerts,
}));
vi.mock('./db.js', () => ({ updateItem: mocks.updateItem }));

import { syncAll } from './sync.js';

describe('syncAll', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.listItems.mockResolvedValue([
      { SK: 'item-1', institution: 'Wells Fargo', status: 'ok' },
    ]);
    mocks.refreshItemBalances.mockResolvedValue(undefined);
    mocks.refreshItemLiabilities.mockResolvedValue(undefined);
    mocks.refreshItemTransactions.mockResolvedValue(undefined);
    mocks.writeSnapshot.mockResolvedValue(undefined);
    mocks.syncItemTransactions.mockImplementation(async (itemId: string) => ({
      itemId,
      ok: true,
      added: 0,
      modified: 0,
      removed: 0,
    }));
    mocks.syncItemRecurring.mockResolvedValue({ priceChanges: [] });
    mocks.runBudgetAlerts.mockResolvedValue(undefined);
    mocks.runPriceAlerts.mockResolvedValue(undefined);
  });

  it('forces Plaid refreshes only for an on-demand sync', async () => {
    await syncAll({ forcePlaidRefresh: true });

    expect(mocks.refreshItemTransactions).toHaveBeenCalledWith('item-1');
    expect(mocks.syncItemTransactions).toHaveBeenCalledWith('item-1', {
      waitForLockMs: 30_000,
    });
    expect(mocks.refreshItemBalances).toHaveBeenCalledWith('item-1', true);
  });

  it('keeps scheduled and webhook syncs on the normal cached path', async () => {
    await syncAll();

    expect(mocks.refreshItemTransactions).not.toHaveBeenCalled();
    expect(mocks.syncItemTransactions).toHaveBeenCalledWith('item-1', undefined);
    expect(mocks.refreshItemBalances).toHaveBeenCalledWith('item-1', false);
  });

  it('reports unhealthy connections instead of silently skipping them', async () => {
    mocks.listItems.mockResolvedValue([
      { SK: 'item-1', institution: 'Wells Fargo', status: 'login_required' },
    ]);

    const result = await syncAll({ forcePlaidRefresh: true });

    expect(result.results).toEqual([
      {
        itemId: 'item-1',
        institution: 'Wells Fargo',
        ok: false,
        error: 'Connection needs attention (login_required)',
      },
    ]);
    expect(mocks.refreshItemTransactions).not.toHaveBeenCalled();
  });
});
