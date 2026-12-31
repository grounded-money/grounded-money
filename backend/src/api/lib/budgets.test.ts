import { describe, expect, it } from 'vitest';
import {
  effective,
  fundActiveIn,
  fundView,
  isFundCat,
  spendByCategory,
} from './budgets.js';
import type { Category } from './categories.js';

const GROUPS = new Map([
  ['groceries', 'spending'],
  ['dining', 'spending'],
  ['bills-utilities', 'bills'],
  ['income', 'income'],
  ['transfers', 'excluded'],
] as const);

describe('spendByCategory', () => {
  const txns = [
    { date: '2025-12-01', amount: 3000, categoryId: 'groceries' },
    { date: '2025-12-02', amount: 8000, categoryId: 'groceries', ignore: 'budget' },
    { date: '2025-12-03', amount: 5000, categoryId: 'dining', ignore: 'everything' },
    { date: '2025-12-04', amount: 12000, categoryId: 'bills-utilities' },
    { date: '2025-12-05', amount: -2000, categoryId: 'groceries' }, // refund
    {
      date: '2025-12-06',
      amount: 10000,
      categoryId: 'groceries',
      splits: [
        { categoryId: 'groceries', amount: 6000 },
        { categoryId: 'dining', amount: 4000 },
      ],
    },
    { date: '2025-12-07', amount: 99900, categoryId: 'transfers' },
    { date: '2025-12-08', amount: 7000, categoryId: 'income' }, // money in, income group
  ];

  it('sums outflows and refunds per category, splits by part', () => {
    const { spent } = spendByCategory(txns, GROUPS);
    // groceries: 3000 + 8000 + (-2000) + 6000 split = 15000
    expect(spent.get('groceries')).toBe(15000);
    // dining: 4000 split only (the 5000 was ignored 'everything')
    expect(spent.get('dining')).toBe(4000);
    expect(spent.get('bills-utilities')).toBe(12000);
  });

  it('budget scope keeps spent intact but excludes ignore=budget from budgetSpent', () => {
    const { spent, budgetSpent } = spendByCategory(txns, GROUPS, 'budget');
    expect(spent.get('groceries')).toBe(15000);
    // groceries budget: 3000 - 2000 + 6000 = 7000 (the 8000 was budget-ignored)
    expect(budgetSpent.get('groceries')).toBe(7000);
    // dining unaffected
    expect(budgetSpent.get('dining')).toBe(4000);
  });

  it('excludes everything-ignored rows; group filtering happens downstream', () => {
    const { spent } = spendByCategory(txns, GROUPS);
    expect(spent.has('transfers')).toBe(true); // tracked; getBudgets filters by group
    expect(spent.get('transfers')).toBe(99900);
    expect(spent.get('income')).toBe(7000);
    // the 5000 dining txn was ignored 'everything' -> absent entirely
    expect(spent.get('dining')).toBe(4000);
  });
});

describe('effective', () => {
  const records = [
    { PK: 'BUDGET', SK: 'groceries#2025-10', key: 'groceries', month: '2025-10', amount: 10000 },
    { PK: 'BUDGET', SK: 'groceries#2025-12', key: 'groceries', month: '2025-12', amount: 15000 },
    { PK: 'BUDGET', SK: 'INCOME#2025-11', key: 'INCOME', month: '2025-11', amount: 500000 },
  ];

  it('uses the latest record at or before the month', () => {
    expect(effective(records, 'groceries', '2025-11')).toBe(10000);
    expect(effective(records, 'groceries', '2025-12')).toBe(15000);
    expect(effective(records, 'groceries', '2026-01')).toBe(15000);
    expect(effective(records, 'groceries', '2025-09')).toBeNull();
    expect(effective(records, 'INCOME', '2025-12')).toBe(500000);
  });
});

describe('funds', () => {
  const fundCat = {
    id: 'car-repair',
    name: 'Car repair',
    group: 'spending',
    icon: 'wrench',
    color: '#8FA8FF',
    fund: true,
    fundMonthly: 5000, // $50/mo
    fundTarget: 60000, // $600
    fundStart: '2026-10',
  } as Category;

  it('isFundCat only matches fund-flagged categories', () => {
    expect(isFundCat(fundCat)).toBe(true);
    expect(isFundCat({ ...fundCat, fund: false })).toBe(false);
    expect(isFundCat({ id: 'x' } as Category)).toBe(false);
  });

  it('saved = contributions since start minus spending in the category', () => {
    const spend = new Map([
      ['2026-10', 12000],
      ['2026-12', 3000],
    ]);
    // Oct, Nov, Dec = 3 contributions of $50 = $150; spend $150 -> saved $0
    const v = fundView(fundCat, spend, '2026-12');
    expect(v.contributions).toBe(15000);
    expect(v.spent).toBe(15000);
    expect(v.saved).toBe(0);
    expect(v.monthlyContribution).toBe(5000);
    expect(v.target).toBe(60000);
  });

  it('spending drops the balance without touching other categories', () => {
    const spend = new Map([['2026-11', 8000]]);
    const v = fundView(fundCat, spend, '2026-11');
    // Oct + Nov contributions = $100, minus $80 spent = $20 saved
    expect(v.saved).toBe(2000);
    expect(v.spent).toBe(8000);
  });

  it('fundStart in the future contributes nothing yet', () => {
    const v = fundView(
      { ...fundCat, fundStart: '2027-01' },
      new Map([['2026-12', 9999]]),
      '2026-12',
    );
    expect(v.contributions).toBe(0);
    expect(v.spent).toBe(0);
    expect(v.saved).toBe(0);
  });

  it('missing fundStart counts from the viewed month only', () => {
    const v = fundView(
      { ...fundCat, fundStart: null },
      new Map(),
      '2026-12',
    );
    expect(v.contributions).toBe(5000);
    expect(v.saved).toBe(5000);
  });

  it('fundActiveIn gates the budget contribution by start month', () => {
    expect(fundActiveIn(fundCat, '2026-09')).toBe(false);
    expect(fundActiveIn(fundCat, '2026-10')).toBe(true);
    expect(fundActiveIn({ ...fundCat, fundStart: null }, '2020-01')).toBe(true);
  });
});

describe('auto funds', () => {
  const yearlyBill = {
    id: 'plaid:abc',
    name: 'State Farm',
    amount: 120000, // $1,200/yr
    frequency: 'yearly' as const,
    avgDays: null,
    anchorDay: 15,
    nextDate: '2026-12-15',
  };
  const autoCat = {
    id: 'state-farm',
    name: 'State Farm',
    group: 'bills',
    icon: 'shield',
    color: '#8FA8FF',
    fund: true,
    fundMode: 'auto',
    fundStart: '2026-01',
  } as Category;

  it('contributes amount/months-left each month and reaches the target', () => {
    // Bill due Dec 15 2026; Jan..Dec = 12 months -> $100/mo.
    const v = fundView(autoCat, new Map(), '2026-06', [yearlyBill]);
    expect(v.mode).toBe('auto');
    expect(v.monthlyContribution).toBe(10000);
    expect(v.saved).toBe(60000); // 6 months x $100
    expect(v.target).toBe(120000);
    expect(v.warning).toBeNull();
    expect(v.linkedBills).toHaveLength(1);
  });

  it('last month before the bill contributes the exact remainder', () => {
    const v = fundView(autoCat, new Map(), '2026-12', [yearlyBill]);
    expect(v.monthlyContribution).toBe(10000);
    expect(v.saved).toBe(120000);
  });

  it('spending mid-cycle raises later contributions to catch up', () => {
    // $600 spent in Jun; by Dec saved should still reach $1,200.
    const spend = new Map([['2026-06', 60000]]);
    const v = fundView(autoCat, spend, '2026-12', [yearlyBill]);
    expect(v.saved).toBe(120000);
    // Jul-Dec catch up $1,200 over 6 months -> $200/mo.
    expect(v.monthlyContribution).toBe(20000);
  });

  it('a big draw makes contributions exceed the flat amount', () => {
    // $1,000 spent in Jun leaves saved at -$400 entering Jul.
    const spend = new Map([['2026-06', 100000]]);
    const v = fundView(autoCat, spend, '2026-07', [yearlyBill]);
    // remaining = 120000 - (-40000) = 160000 over 6 months -> ~$266.67/mo
    expect(v.monthlyContribution).toBe(26667);
  });

  it('cycle restarts after the bill posts', () => {
    // Bill paid Dec 2026 ($1,200 spend); next occurrence Dec 2027.
    const spend = new Map([['2026-12', 120000]]);
    const v = fundView(autoCat, spend, '2027-06', [
      { ...yearlyBill, nextDate: '2027-12-15' },
    ]);
    // saved = 120000 contrib - 120000 spend = 0; Jul 2026..Jun 2027 saved 0,
    // then Jan-Jun 2027 rebuild: remaining 120000 over 12 -> $100/mo.
    expect(v.saved).toBe(60000);
    expect(v.monthlyContribution).toBe(10000);
  });

  it('fully funded fund contributes zero', () => {
    const spend = new Map();
    const lateStart = { ...autoCat, fundStart: '2025-01' } as Category;
    const v = fundView(lateStart, spend, '2026-06', [
      { ...yearlyBill, nextDate: '2026-12-15' },
    ]);
    // 18 months of saving vs $1,200 target -> contributions would exceed;
    // once saved >= amount contrib drops to 0 for the rest.
    expect(v.saved).toBeGreaterThanOrEqual(120000);
    expect(v.monthlyContribution).toBe(0);
  });

  it('warns and contributes zero with no linked bill or bad amount', () => {
    const noBill = fundView(autoCat, new Map(), '2026-06', []);
    expect(noBill.warning).toBe('no-bill');
    expect(noBill.monthlyContribution).toBe(0);
    const noAmount = fundView(autoCat, new Map(), '2026-06', [
      { ...yearlyBill, amount: 0 },
    ]);
    expect(noAmount.warning).toBe('no-amount');
    expect(noAmount.monthlyContribution).toBe(0);
  });

  it('manual fund with a linked bill shows a suggestion', () => {
    const manual = {
      id: 'manual-fund',
      name: 'Manual fund',
      group: 'spending',
      icon: 'piggy-bank',
      color: '#8FA8FF',
      fund: true,
      fundMode: 'manual',
      fundMonthly: 5000,
      fundStart: '2026-01',
    } as Category;
    const v = fundView(manual, new Map(), '2026-06', [yearlyBill]);
    expect(v.mode).toBe('manual');
    expect(v.monthlyContribution).toBe(5000);
    // saved through May = 5 x $50 = $250; remaining $950 over 7 months
    // (Jun..Dec) -> ~$135.71.
    expect(v.suggestedMonthly).toBe(13571);
  });
});
