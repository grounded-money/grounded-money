import { describe, expect, it } from 'vitest';
import {
  assetGroupOf,
  baseline30,
  buildSeries,
  debtKindOf,
  isDebtAccount,
  netWorthView,
  nwAccounts,
  parseRange,
  snapshotPoint,
  type NwPoint,
} from './networth.js';

const INST = new Map([['item1', 'Chase']]);

function acct(over: Record<string, unknown>) {
  return {
    SK: 'a1',
    type: 'depository',
    current: 100,
    hidden: false,
    inNetWorth: true,
    ...over,
  };
}

describe('classification', () => {
  it('credit and loan types are debts; everything else is an asset', () => {
    expect(isDebtAccount(acct({ type: 'credit' }))).toBe(true);
    expect(isDebtAccount(acct({ type: 'loan' }))).toBe(true);
    expect(isDebtAccount(acct({ type: 'depository' }))).toBe(false);
    expect(isDebtAccount(acct({ type: 'investment' }))).toBe(false);
    expect(isDebtAccount(acct({ type: 'other' }))).toBe(false);
  });

  it('manual items classify by manualKind, not type', () => {
    const debt = acct({ manual: true, manualKind: 'debt', type: 'other' });
    const asset = acct({ manual: true, manualKind: 'asset', type: 'other' });
    expect(isDebtAccount(debt)).toBe(true);
    expect(isDebtAccount(asset)).toBe(false);
  });

  it('asset groups: depository=cash, investment/brokerage=investments, rest=other', () => {
    expect(assetGroupOf(acct({ type: 'depository' }))).toBe('cash');
    expect(assetGroupOf(acct({ type: 'investment' }))).toBe('investments');
    expect(assetGroupOf(acct({ type: 'brokerage' }))).toBe('investments');
    expect(assetGroupOf(acct({ type: 'other' }))).toBe('other');
    expect(
      assetGroupOf(acct({ manual: true, manualKind: 'asset', assetGroup: 'cash' })),
    ).toBe('cash');
  });

  it('debt kinds: loan type or manual debtKind=loan -> loans, else cards', () => {
    expect(debtKindOf(acct({ type: 'loan' }))).toBe('loan');
    expect(debtKindOf(acct({ type: 'credit' }))).toBe('credit');
    expect(
      debtKindOf(acct({ manual: true, manualKind: 'debt', debtKind: 'loan' })),
    ).toBe('loan');
    expect(
      debtKindOf(acct({ manual: true, manualKind: 'debt', debtKind: 'credit' })),
    ).toBe('credit');
  });
});

describe('nwAccounts / netWorthView', () => {
  it('excludes hidden and inNetWorth=false accounts', () => {
    const accounts = [
      acct({ SK: 'keep' }),
      acct({ SK: 'hidden', hidden: true }),
      acct({ SK: 'optout', inNetWorth: false }),
    ];
    expect(nwAccounts(accounts).map((a) => a.SK)).toEqual(['keep']);
  });

  it('assets minus debts = net worth; groups carry subtotals', () => {
    const view = netWorthView(
      [
        acct({ SK: 'chk', type: 'depository', current: 3000, itemId: 'item1', mask: '1234' }),
        acct({ SK: 'sav', type: 'depository', subtype: 'savings', current: 12000 }),
        acct({ SK: 'broker', type: 'brokerage', current: 40000 }),
        acct({ SK: 'card', type: 'credit', current: 1100, limit: 5000, apr: 19.99, itemId: 'item1' }),
        acct({ SK: 'loan', type: 'loan', current: 8000, loanOriginal: 20000 }),
        acct({ SK: 'house', manual: true, manualKind: 'asset', type: 'other', assetGroup: 'other', current: 300000, isHome: true }),
      ],
      INST,
    );
    expect(view.totals.assets).toBe(355000);
    expect(view.totals.debts).toBe(9100);
    expect(view.totals.netWorth).toBe(345900);
    expect(view.totals.homeValue).toBe(300000);

    const cash = view.assetGroups.find((g) => g.key === 'cash')!;
    expect(cash.total).toBe(15000);
    expect(cash.items.map((i) => i.id).sort()).toEqual(['chk', 'sav']);
    const inv = view.assetGroups.find((g) => g.key === 'investments')!;
    expect(inv.total).toBe(40000);
    const cards = view.debtGroups.find((g) => g.key === 'credit')!;
    expect(cards.items[0].apr).toBe(19.99);
    expect(cards.items[0].institution).toBe('Chase');
    const loans = view.debtGroups.find((g) => g.key === 'loan')!;
    expect(loans.total).toBe(8000);
  });

  it('includeHome=false removes home assets from totals and lists', () => {
    const accounts = [
      acct({ SK: 'chk', current: 1000 }),
      acct({ SK: 'house', manual: true, manualKind: 'asset', type: 'other', current: 300000, isHome: true }),
    ];
    const withHome = netWorthView(accounts, INST, true);
    const without = netWorthView(accounts, INST, false);
    expect(withHome.totals.netWorth).toBe(301000);
    expect(without.totals.netWorth).toBe(1000);
    expect(without.assetGroups.flatMap((g) => g.items).map((i) => i.id)).toEqual(['chk']);
  });

  it('includeHome=false removes Plaid mortgages and flagged debts too', () => {
    const accounts = [
      acct({ SK: 'chk', type: 'depository', current: 300000 }),
      acct({ SK: 'house', manual: true, manualKind: 'asset', type: 'other', current: 300000, isHome: true }),
      acct({ SK: 'mtg', type: 'loan', subtype: 'mortgage', current: 200000 }),
      acct({ SK: 'car', type: 'loan', subtype: 'auto', current: 15000 }),
      acct({ SK: 'manual-mtg', manual: true, manualKind: 'debt', type: 'other', debtKind: 'loan', current: 50000, isHome: true }),
    ];
    const withHome = netWorthView(accounts, INST, true);
    const without = netWorthView(accounts, INST, false);
    // With home: assets 600000, debts 265000 -> netWorth 335000
    expect(withHome.totals.netWorth).toBe(335000);
    expect(withHome.totals.homeDebt).toBe(250000);
    // Without: house + both home debts gone -> netWorth 285000
    expect(without.totals.netWorth).toBe(285000);
    expect(without.totals.debts).toBe(15000);
    const loanItems = without.debtGroups.flatMap((g) => g.items).map((i) => i.id);
    expect(loanItems).toEqual(['car']);
  });

  it('null balances count as zero but the item still lists', () => {
    const view = netWorthView(
      [acct({ SK: 'm', manual: true, manualKind: 'asset', type: 'other', current: null })],
      INST,
    );
    expect(view.totals.assets).toBe(0);
    expect(view.assetGroups[0].items).toHaveLength(1);
  });
});

describe('snapshotPoint', () => {
  it('reads stored totals when present', () => {
    const p = snapshotPoint({
      SK: '2026-12-01',
      netWorth: 1000,
      assets: 5000,
      debts: 4000,
      home: 500,
      homeDebt: 200,
    });
    expect(p).toEqual({
      date: '2026-12-01',
      assets: 5000,
      debts: 4000,
      netWorth: 1000,
      home: 500,
      homeDebt: 200,
    });
  });

  it('falls back to per-account balances for old snapshots', () => {
    const p = snapshotPoint({
      SK: '2026-11-01',
      balances: {
        chk: { current: 2000, type: 'depository' },
        card: { current: 500, type: 'credit' },
        inv: { current: 10000, type: 'investment' },
      },
    });
    expect(p).toEqual({
      date: '2026-11-01',
      assets: 12000,
      debts: 500,
      netWorth: 11500,
      home: 0,
      homeDebt: 0,
    });
  });

  it('rejects non-date SKs', () => {
    expect(snapshotPoint({ SK: 'meta' })).toBeNull();
    expect(snapshotPoint({})).toBeNull();
  });
});

describe('buildSeries', () => {
  const today = '2026-12-27';
  const points: NwPoint[] = [
    { date: '2026-10-01', assets: 1, debts: 0, netWorth: 1, home: 0, homeDebt: 0 },
    { date: '2026-11-15', assets: 2, debts: 1, netWorth: 1, home: 0, homeDebt: 0 },
    { date: '2026-12-20', assets: 3, debts: 1, netWorth: 2, home: 0, homeDebt: 0 },
    { date: '2026-12-27', assets: 99, debts: 0, netWorth: 99, home: 0, homeDebt: 0 }, // stale today snapshot
  ];
  const live = { assets: 5, debts: 2, netWorth: 3, home: 0, homeDebt: 0 };

  it('filters by range floor and appends live today', () => {
    const s1m = buildSeries(points, today, '1M', live, true);
    // floor = 2026-11-27: keeps 12-20 and today (replaced by live)
    expect(s1m.map((p) => p.date)).toEqual(['2026-12-20', '2026-12-27']);
    expect(s1m[1].netWorth).toBe(3);

    const s3m = buildSeries(points, today, '3M', live, true);
    expect(s3m.map((p) => p.date)).toEqual([
      '2026-10-01',
      '2026-11-15',
      '2026-12-20',
      '2026-12-27',
    ]);

    const sAll = buildSeries(points, today, 'All', live, true);
    expect(sAll).toHaveLength(4);
  });

  it('includeHome subtracts home value per point', () => {
    const pts: NwPoint[] = [
      { date: '2026-12-01', assets: 310, debts: 10, netWorth: 300, home: 300, homeDebt: 0 },
    ];
    const s = buildSeries(pts, today, 'All', { ...live, home: 0, homeDebt: 0 }, false);
    expect(s[0].netWorth).toBe(0);
    expect(s[s.length - 1].netWorth).toBe(3);
  });
});

describe('baseline30 / parseRange', () => {
  it('picks the latest point at or before today-30', () => {
    const points: NwPoint[] = [
      { date: '2026-11-01', assets: 1, debts: 0, netWorth: 1, home: 0, homeDebt: 0 },
      { date: '2026-11-20', assets: 2, debts: 0, netWorth: 2, home: 0, homeDebt: 0 },
      { date: '2026-12-26', assets: 9, debts: 0, netWorth: 9, home: 0, homeDebt: 0 },
    ];
    expect(baseline30(points, '2026-12-27')?.date).toBe('2026-11-20');
    expect(baseline30([], '2026-12-27')).toBeNull();
  });

  it('parseRange defaults to 1M and accepts known ranges', () => {
    expect(parseRange(undefined)).toBe('1M');
    expect(parseRange('bogus')).toBe('1M');
    expect(parseRange('All')).toBe('All');
    expect(parseRange('6M')).toBe('6M');
  });
});
