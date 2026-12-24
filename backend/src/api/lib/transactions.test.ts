import { describe, expect, it } from 'vitest';
import { categoryIdForPfc } from './categories.js';
import { mapPlaidTransaction, type PlaidTxn } from './transactions.js';

const base: PlaidTxn = {
  transaction_id: 'txn-1',
  account_id: 'acct-1',
  amount: 23.66,
  date: '2026-12-20',
  name: 'Coffee Shop',
  merchant_name: 'Coffee Shop',
  original_description: 'COFFEE SHOP #123',
  pending: false,
  personal_finance_category: { primary: 'FOOD_AND_DRINK' },
};

describe('categoryIdForPfc', () => {
  it('maps known primaries', () => {
    expect(categoryIdForPfc('FOOD_AND_DRINK')).toBe('dining');
    expect(categoryIdForPfc('INCOME')).toBe('income');
    expect(categoryIdForPfc('TRANSFER_OUT')).toBe('transfers');
  });
  it('falls back to uncategorized', () => {
    expect(categoryIdForPfc(null)).toBe('uncategorized');
    expect(categoryIdForPfc('SOMETHING_NEW')).toBe('uncategorized');
  });
});

describe('mapPlaidTransaction', () => {
  it('stores money as integer cents, positive = out', () => {
    const rec = mapPlaidTransaction(base);
    expect(rec.amount).toBe(2366);
    expect(rec.month).toBe('2026-12');
    expect(rec.PK).toBe('TXN#2026-12');
    expect(rec.SK).toBe('2026-12-20#txn-1');
    expect(rec.categoryId).toBe('dining');
    expect(rec.source).toBe('plaid');
  });

  it('keeps negative amounts for inflows', () => {
    const rec = mapPlaidTransaction({ ...base, amount: -1200 });
    expect(rec.amount).toBe(-120000);
  });

  it('rounds fractional cents', () => {
    const rec = mapPlaidTransaction({ ...base, amount: 10.005 });
    expect(rec.amount).toBe(1001);
  });

  it('carries user edits from a preserved (pending) record', () => {
    const pending = {
      customName: 'Team lunch',
      categoryId: 'groceries',
      note: 'with Sam',
      ignore: 'budget',
      taxDeductible: true,
      reviewed: true,
      userEdited: ['customName', 'categoryId', 'note', 'ignore', 'taxDeductible', 'reviewed'],
      createdAt: '2026-12-19T00:00:00.000Z',
    };
    const rec = mapPlaidTransaction(base, pending);
    expect(rec.customName).toBe('Team lunch');
    expect(rec.categoryId).toBe('groceries');
    expect(rec.note).toBe('with Sam');
    expect(rec.ignore).toBe('budget');
    expect(rec.taxDeductible).toBe(true);
    expect(rec.reviewed).toBe(true);
    expect(rec.createdAt).toBe('2026-12-19T00:00:00.000Z');
    expect(rec.userEdited).toContain('customName');
    expect(rec.userEdited).toContain('reviewed');
  });

  it('does not carry fields that were not user-edited', () => {
    const pending = {
      customName: 'should not carry',
      categoryId: 'groceries',
      userEdited: ['customName'],
    };
    const rec = mapPlaidTransaction(base, pending);
    expect(rec.customName).toBe('should not carry');
    expect(rec.categoryId).toBe('dining');
  });
});
