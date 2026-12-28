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
