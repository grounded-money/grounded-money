import { describe, expect, it } from 'vitest';
import { effective, spendByCategory } from './budgets.js';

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
