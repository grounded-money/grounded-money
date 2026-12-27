import { describe, expect, it } from 'vitest';
import { SEED_CATEGORIES } from './categories.js';
import {
  aggregatePeriod,
  buildPeriods,
  categoryHistoryMonthKeys,
  categoryTrends,
  frequentMerchants,
  largestPurchases,
  txnSpendAmount,
  uncategorizedInPeriod,
} from './spending.js';

const cats = SEED_CATEGORIES;
const catGroup = new Map(cats.map((c) => [c.id, c.group] as const));

function txn(over: Record<string, unknown>) {
  return {
    id: 't1',
    date: '2026-12-10',
    amount: 1000,
    name: 'Store',
    categoryId: 'groceries',
    ignore: 'none',
    tags: [],
    ...over,
  };
}

describe('buildPeriods', () => {
  it('builds 12 months ending at the current month', () => {
    const p = buildPeriods('month', '2026-12-15');
    expect(p).toHaveLength(12);
    expect(p[11].key).toBe('2026-12');
    expect(p[11].current).toBe(true);
    expect(p[11].end).toBe('2026-12-15');
    expect(p[10].key).toBe('2026-11');
    expect(p[10].end).toBe('2026-11-30');
  });

  it('builds Monday-start weeks', () => {
    // 2026-12-15 is a Tuesday; week starts Mon 2026-12-14.
    const p = buildPeriods('week', '2026-12-15');
    expect(p).toHaveLength(12);
    expect(p[11].start).toBe('2026-12-14');
    expect(p[11].end).toBe('2026-12-15');
    expect(p[10].start).toBe('2026-12-07');
    expect(p[10].end).toBe('2026-12-13');
  });

  it('builds quarters and years', () => {
    const q = buildPeriods('quarter', '2026-12-15');
    expect(q[q.length - 1].key).toBe('2026-Q4');
    expect(q[q.length - 1].start).toBe('2026-10-01');
    const y = buildPeriods('year', '2026-12-15');
    expect(y).toHaveLength(6);
    expect(y[y.length - 1].key).toBe('2026');
    expect(y[y.length - 1].end).toBe('2026-12-15');
  });
});

describe('categoryHistoryMonthKeys', () => {
  it('returns only the selected recent month partitions across year boundaries', () => {
    expect(categoryHistoryMonthKeys('2026-02-15', 1)).toEqual(['2026-02']);
    expect(categoryHistoryMonthKeys('2026-02-15', 3)).toEqual([
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    expect(categoryHistoryMonthKeys('2026-02-15', 6)).toHaveLength(6);
    const twelveMonths = categoryHistoryMonthKeys('2026-02-15', 12);
    expect(twelveMonths).toHaveLength(12);
    expect(twelveMonths[0]).toBe('2025-03');
    expect(twelveMonths[11]).toBe('2026-02');
  });
});

describe('aggregatePeriod', () => {
  const txns = [
    txn({ id: 'a', amount: 5000, categoryId: 'groceries' }),
    txn({ id: 'b', amount: 2000, categoryId: 'dining' }),
    txn({ id: 'c', amount: -500, categoryId: 'groceries' }), // refund
    txn({ id: 'd', amount: 3000, categoryId: 'bills-utilities' }),
    txn({ id: 'e', amount: 9000, categoryId: 'card-payments' }), // excluded
    txn({ id: 'f', amount: -20000, categoryId: 'income' }), // income
    txn({ id: 'g', amount: 7000, categoryId: 'groceries', ignore: 'everything' }),
    txn({
      id: 'h',
      amount: 4000,
      categoryId: 'shopping',
      splits: [
        { categoryId: 'groceries', amount: 2500 },
        { categoryId: 'shopping', amount: 1500 },
      ],
    }),
  ];

  it('sums categories; refunds reduce; splits count by part', () => {
    const agg = aggregatePeriod(txns, cats, '2026-12-01', '2026-12-31', true);
    const byId = new Map(agg.byCategory.map((c) => [c.categoryId, c]));
    // groceries: 5000 - 500 + 2500 = 7000
    expect(byId.get('groceries')?.amount).toBe(7000);
    expect(byId.get('groceries')?.hasRefunds).toBe(true);
    expect(byId.get('dining')?.amount).toBe(2000);
    expect(byId.get('shopping')?.amount).toBe(1500);
    expect(byId.get('bills-utilities')?.amount).toBe(3000);
    // card payments and income never appear as spending
    expect(byId.has('card-payments')).toBe(false);
    expect(byId.has('income')).toBe(false);
    // ignored-everything txn contributes nothing
    expect(agg.totalSpent).toBe(7000 + 2000 + 3000 + 1500);
    expect(agg.income).toBe(20000);
    expect(agg.billsSpent).toBe(3000);
    expect(agg.otherSpent).toBe(agg.totalSpent - 3000);
  });

  it('donut total equals the sum of category amounts', () => {
    const agg = aggregatePeriod(txns, cats, '2026-12-01', '2026-12-31', true);
    const sum = agg.byCategory.reduce((s, c) => s + c.amount, 0);
    expect(sum).toBe(agg.totalSpent);
  });

  it('includeBills=false drops the bills amount from the total', () => {
    const withBills = aggregatePeriod(txns, cats, '2026-12-01', '2026-12-31', true);
    const without = aggregatePeriod(txns, cats, '2026-12-01', '2026-12-31', false);
    expect(without.totalSpent).toBe(withBills.totalSpent - 3000);
    expect(without.byCategory.some((c) => c.group === 'bills')).toBe(false);
  });

  it('groups excluded-category totals separately', () => {
    const agg = aggregatePeriod(txns, cats, '2026-12-01', '2026-12-31', true);
    const card = agg.excluded.find((e) => e.categoryId === 'card-payments');
    expect(card?.amount).toBe(9000);
  });

  it('counts an excluded transaction once even when multiple splits use that category', () => {
    const split = txn({
      id: 'split-card-payment',
      amount: 5000,
      categoryId: 'card-payments',
      splits: [
        { categoryId: 'card-payments', amount: 2000 },
        { categoryId: 'card-payments', amount: 3000 },
      ],
    });
    const agg = aggregatePeriod([split], cats, '2026-12-01', '2026-12-31', true);
    const card = agg.excluded.find((e) => e.categoryId === 'card-payments');
    expect(card?.count).toBe(1);
    expect(card?.amount).toBe(5000);
  });

  it('attributes tagged transactions to each tag', () => {
    const tagged = [
      txn({ id: 'a', amount: 1000, tags: ['new|another'] }),
      txn({ id: 'b', amount: 500, tags: ['new'] }),
    ];
    const agg = aggregatePeriod(tagged, cats, '2026-12-01', '2026-12-31', true);
    const byTag = new Map(agg.byTag.map((t) => [t.tag, t]));
    expect(byTag.get('new|another')?.amount).toBe(1000);
    expect(byTag.get('new')?.amount).toBe(500);
  });
});

describe('txnSpendAmount', () => {
  it('counts only bills+spending groups', () => {
    expect(txnSpendAmount(txn({ categoryId: 'transfers' }), catGroup, true)).toBe(0);
    expect(txnSpendAmount(txn({ categoryId: 'income', amount: -100 }), catGroup, true)).toBe(0);
    expect(txnSpendAmount(txn({ categoryId: 'groceries' }), catGroup, false)).toBe(1000);
    expect(txnSpendAmount(txn({ categoryId: 'bills-utilities' }), catGroup, false)).toBe(0);
  });
});

describe('frequentMerchants', () => {
  it('counts and averages by merchant', () => {
    const txns = [
      txn({ id: 'a', name: 'Coffee Shop', amount: 500 }),
      txn({ id: 'b', name: 'coffee shop', amount: 700 }),
      txn({ id: 'c', name: 'Other', amount: 100 }),
    ];
    const res = frequentMerchants(txns, catGroup, '2026-12-01', '2026-12-31', true);
    expect(res[0].key).toBe('coffee shop');
    expect(res[0].count).toBe(2);
    expect(res[0].total).toBe(1200);
    expect(res[0].avg).toBe(600);
  });
});

describe('largestPurchases', () => {
  it('returns the biggest positive spends first', () => {
    const txns = [
      txn({ id: 'a', amount: 100 }),
      txn({ id: 'b', amount: 9000 }),
      txn({ id: 'c', amount: -500, categoryId: 'groceries' }), // refund, excluded
    ];
    const res = largestPurchases(txns, catGroup, '2026-12-01', '2026-12-31', true);
    expect(res.map((r) => r.id)).toEqual(['b', 'a']);
    expect(res[0].spendAmount).toBe(9000);
  });
});

describe('uncategorizedInPeriod', () => {
  it('lists only uncategorized spending transactions', () => {
    const txns = [
      txn({ id: 'a', categoryId: 'uncategorized', amount: 300 }),
      txn({ id: 'b', categoryId: 'groceries', amount: 300 }),
      txn({ id: 'c', categoryId: 'uncategorized', amount: 300, ignore: 'everything' }),
    ];
    const res = uncategorizedInPeriod(txns, catGroup, '2026-12-01', '2026-12-31', true);
    expect(res.count).toBe(1);
    expect(res.items[0].id).toBe('a');
  });
});

describe('categoryTrends', () => {
  it('compares current month to 3- and 6-month averages', () => {
    const txns = [
      txn({ id: 'a', date: '2026-12-05', amount: 900, categoryId: 'groceries' }),
      txn({ id: 'b', date: '2026-11-05', amount: 300, categoryId: 'groceries' }),
      txn({ id: 'c', date: '2026-10-05', amount: 300, categoryId: 'groceries' }),
      txn({ id: 'd', date: '2026-09-05', amount: 300, categoryId: 'groceries' }),
      txn({ id: 'e', date: '2026-08-05', amount: 300, categoryId: 'groceries' }),
      txn({ id: 'f', date: '2026-07-05', amount: 300, categoryId: 'groceries' }),
    ];
    const res = categoryTrends(txns, cats, '2026-12-15');
    const g = res.find((r) => r.categoryId === 'groceries');
    expect(g?.current).toBe(900);
    expect(g?.avg3).toBe(300);
    expect(g?.avg6).toBe(300);
  });
});
