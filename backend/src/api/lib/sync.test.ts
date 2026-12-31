import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listItems: vi.fn(),
  getAccessToken: vi.fn(),
  refreshItemBalances: vi.fn(),
  refreshItemLiabilities: vi.fn(),
  refreshItemTransactions: vi.fn(),
  writeSnapshot: vi.fn(),
  syncItemTransactions: vi.fn(),
  syncItemRecurring: vi.fn(),
  syncManualFundBillTransactions: vi.fn(),
  runBudgetAlerts: vi.fn(),
  runPriceAlerts: vi.fn(),
  runFundSettlement: vi.fn(),
  updateItem: vi.fn(),
}));

vi.mock('./plaiddata.js', () => ({
  listItems: mocks.listItems,
  getAccessToken: mocks.getAccessToken,
  refreshItemBalances: mocks.refreshItemBalances,
  refreshItemLiabilities: mocks.refreshItemLiabilities,
  refreshItemTransactions: mocks.refreshItemTransactions,
  writeSnapshot: mocks.writeSnapshot,
}));
vi.mock('./transactions.js', () => ({
  syncItemTransactions: mocks.syncItemTransactions,
}));
vi.mock('./recurring.js', () => ({
  syncItemRecurring: mocks.syncItemRecurring,
  syncManualFundBillTransactions: mocks.syncManualFundBillTransactions,
}));
vi.mock('./alerts.js', () => ({
  runBudgetAlerts: mocks.runBudgetAlerts,
  runPriceAlerts: mocks.runPriceAlerts,
  runFundSettlement: mocks.runFundSettlement,
}));
vi.mock('./db.js', () => ({ updateItem: mocks.updateItem }));

import { syncAll } from './sync.js';

describe('syncAll', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.listItems.mockResolvedValue([
      { SK: 'item-1', institution: 'Wells Fargo', status: 'ok' },
    ]);
    mocks.getAccessToken.mockResolvedValue('token-1');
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
    mocks.syncManualFundBillTransactions.mockResolvedValue({ categorized: 0 });
    mocks.runBudgetAlerts.mockResolvedValue(undefined);
    mocks.runPriceAlerts.mockResolvedValue(undefined);
    mocks.runFundSettlement.mockResolvedValue(undefined);
  });

  it('forces Plaid refreshes only for an on-demand sync', async () => {
    await syncAll({ forcePlaidRefresh: true });

    expect(mocks.getAccessToken).toHaveBeenCalledWith('item-1');
    expect(mocks.refreshItemTransactions).toHaveBeenCalledWith(
      'item-1',
      'token-1',
    );
    expect(mocks.syncItemTransactions).toHaveBeenCalledWith('item-1', {
      waitForLockMs: 30_000,
      accessToken: 'token-1',
    });
    expect(mocks.refreshItemBalances).toHaveBeenCalledWith(
      'item-1',
      true,
      'token-1',
    );
    expect(mocks.syncItemRecurring).toHaveBeenCalledWith('item-1', 'token-1');
    expect(mocks.refreshItemLiabilities).toHaveBeenCalledWith(
      'item-1',
      'token-1',
    );
  });

  it('keeps scheduled and webhook syncs on the normal cached path', async () => {
    await syncAll();

    expect(mocks.refreshItemTransactions).not.toHaveBeenCalled();
    expect(mocks.syncItemTransactions).toHaveBeenCalledWith('item-1', {
      waitForLockMs: 0,
      accessToken: 'token-1',
    });
    expect(mocks.refreshItemBalances).toHaveBeenCalledWith(
      'item-1',
      false,
      'token-1',
    );
  });

  it('syncs items in parallel', async () => {
    mocks.listItems.mockResolvedValue([
      { SK: 'item-1', institution: 'Wells Fargo', status: 'ok' },
      { SK: 'item-2', institution: 'Chase', status: 'ok' },
    ]);
    mocks.getAccessToken.mockImplementation(async (id: string) => `token-${id}`);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mocks.syncItemTransactions.mockImplementation(async (itemId: string) => {
      await gate;
      return { itemId, ok: true, added: 0, modified: 0, removed: 0 };
    });

    const pending = syncAll();
    // Both items must reach syncItemTransactions before either can finish.
    await vi.waitFor(() =>
      expect(mocks.syncItemTransactions).toHaveBeenCalledTimes(2),
    );
    release();
    const res = await pending;
    expect(res.results.map((r) => r.itemId)).toEqual(['item-1', 'item-2']);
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
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
  });
});
