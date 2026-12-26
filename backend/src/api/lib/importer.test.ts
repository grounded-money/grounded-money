import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPlan,
  monthRangesCovering,
  norm,
  parseCsv,
  type AccountCtx,
  type ImportPlan,
  type TxnCtx,
} from './importer.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(here, '../../../../fixtures/rocket-money-sample.csv');
const fixture = readFileSync(fixturePath, 'utf8');

describe('monthRangesCovering', () => {
  it('pads the match range and bounds each month separately', () => {
    expect(monthRangesCovering('2025-02-01', '2025-02-28')).toEqual([
      { month: '2025-01', startDate: '2025-01-28', endDate: '2025-01-31' },
      { month: '2025-02', startDate: '2025-02-01', endDate: '2025-02-28' },
      { month: '2025-03', startDate: '2025-03-01', endDate: '2025-03-04' },
    ]);
  });
});

const ACCOUNTS: AccountCtx[] = [
  {
    key: 'first test bank|1234',
    id: 'acct-1',
    isNew: false,
    label: 'Everyday Checking',
    type: 'depository',
    subtype: 'checking',
    mask: '1234',
    institution: 'First Test Bank',
  },
];

function plaidTxn(
  id: string,
  amount: number,
  date: string,
  accountId = 'acct-1',
): TxnCtx {
  return {
    id,
    month: date.slice(0, 7),
    date,
    accountId,
    amount,
    source: 'plaid',
    pending: false,
    rec: {},
  };
}

const TXNS: TxnCtx[] = [
  plaidTxn('p-match', 12000, '2025-11-12'), // direct match: Utilities 120.00
  plaidTxn('p-split', 1500, '2025-11-10'), // sum match: 8.00 + 7.00
  plaidTxn('p-far', 3000, '2025-11-28'), // near miss -> uncertain
];

const CATEGORY_IDS = new Map(
  [
    'Groceries',
    'Dining and Drinks',
    'Bills and Utilities',
    'Health and Wellness',
    'Shopping',
    'Home and Garden',
  ].map((n) => [norm(n), n.toLowerCase().replace(/ /g, '-')] as const),
);

function ctx(hashCounts = new Map<string, number>()) {
  return {
    accounts: ACCOUNTS,
    txns: TXNS,
    categoryIds: CATEGORY_IDS,
    tagNames: new Set<string>(),
    hashCounts,
  };
}

function planFor(csv: string, hashCounts?: Map<string, number>): ImportPlan {
  return buildPlan(parseCsv(csv), ctx(hashCounts));
}

describe('parseCsv', () => {
  it('parses the fixture: 8 valid rows, 1 unparsed', () => {
    const { rows, unparsed } = parseCsv(fixture);
    expect(rows).toHaveLength(8);
    expect(unparsed).toHaveLength(1);
    expect(unparsed[0].row).toBe(10);
  });

  it('reads tags split on | and keeps account key parts', () => {
    const { rows } = parseCsv(fixture);
    const grocery = rows.find((r) => r.name === 'Grocery Store')!;
    expect(grocery.tags).toEqual(['new', 'another']);
    expect(grocery.accountKey).toBe('first test bank|1234');
    expect(grocery.accountName).toBe('Everyday Checking'); // ...1234 stripped
    expect(grocery.amountCents).toBe(8245); // positive = money out
    expect(grocery.ignore).toBe('none');
    expect(grocery.taxDeductible).toBe(false);
  });
});

describe('buildPlan', () => {
  it('matches direct, splits sums, flags uncertain, imports the rest', () => {
    const plan = planFor(fixture);
    const s = plan.stats;
    expect(s.rows).toBe(8);
    expect(s.duplicates).toBe(0);
    expect(s.matched).toBe(1);
    expect(s.splitRows).toBe(2);
    expect(s.uncertainRows).toBe(1);
    expect(s.newRows).toBe(5);
    expect(s.minDate).toBe('2025-11-03');
    expect(s.maxDate).toBe('2025-11-22');

    const match = plan.actions.find((a) => a.type === 'match')!;
    expect(match.txn!.id).toBe('p-match');
    expect(match.row!.name).toBe('Utilities Co');

    const split = plan.actions.find((a) => a.type === 'split')!;
    expect(split.txn!.id).toBe('p-split');
    expect(split.rows).toHaveLength(2);
    expect(split.splitParts!.map((p) => p.amountCents).sort()).toEqual([
      700, 800,
    ]);

    expect(plan.uncertain).toHaveLength(1);
    expect(plan.uncertain[0].name).toBe('Pharmacy');
    expect(plan.uncertain[0].reason).toMatch(/3 days/);

    // New categories: Entertainment isn't a seed name; tags new+another.
    expect(plan.newCategories).toEqual(['Entertainment']);
    expect(plan.newTags.sort()).toEqual(['another', 'new']);

    // All rows resolved to the existing test account -> no new accounts.
    expect(plan.accounts).toHaveLength(1);
    expect(plan.accounts[0].isNew).toBe(false);
  });

  it('re-importing the same file adds nothing', () => {
    const first = parseCsv(fixture);
    const hashCounts = new Map<string, number>();
    for (const r of first.rows) {
      hashCounts.set(r.csvHash, (hashCounts.get(r.csvHash) ?? 0) + 1);
    }
    const plan = planFor(fixture, hashCounts);
    expect(plan.stats.duplicates).toBe(8);
    expect(plan.actions).toHaveLength(0);
    expect(plan.stats.matched).toBe(0);
    expect(plan.stats.newRows).toBe(0);
  });

  it('does not drop look-alike rows (same hash counted, not deduped within file)', () => {
    const csv = [
      'Date,Original Date,Account Type,Account Name,Account Number,Institution Name,Name,Custom Name,Amount,Description,Category,Note,Ignored From,Tax Deductible,Transaction Tags',
      '2025-11-01,2025-11-01,Cash,Checking,1234,First Test Bank,Coffee A,,4.00,SAME DESC,Shopping,,,No,',
      '2025-11-01,2025-11-01,Cash,Checking,1234,First Test Bank,Coffee B,,4.00,SAME DESC,Shopping,,,No,',
    ].join('\n');
    // Two rows share date+amount+description -> same csvHash.
    const plan = planFor(csv);
    // Neither matches a plaid txn; both import as new (no silent dedupe).
    const news = plan.actions.filter((a) => a.type === 'new');
    expect(news).toHaveLength(2);
    expect(plan.stats.duplicates).toBe(0);
  });

  it('creates an inactive account when institution+last4 is unknown', () => {
    const csv = [
      'Date,Original Date,Account Type,Account Name,Account Number,Institution Name,Name,Custom Name,Amount,Description,Category,Note,Ignored From,Tax Deductible,Transaction Tags',
      '2025-11-01,2025-11-01,Credit Card,Rewards Card ...9999,9999,Other Bank,Store,,10.00,STORE BUY,Shopping,,,No,',
    ].join('\n');
    const plan = planFor(csv);
    expect(plan.accounts).toHaveLength(1);
    expect(plan.accounts[0].isNew).toBe(true);
    expect(plan.accounts[0].id).toMatch(/^imp-acct-/);
    expect(plan.accounts[0].type).toBe('credit');
    const a = plan.actions[0];
    expect(a.type).toBe('new');
    expect(a.accountId).toBe(plan.accounts[0].id);
  });
});
