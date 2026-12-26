import { createHash, randomBytes } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from './aws.js';
import {
  deleteItem,
  getItem,
  putItem,
  queryAll,
} from './db.js';
import { listCategories, type Category } from './categories.js';
import {
  allTxnRows,
  EDITABLE_FIELDS,
  monthOf,
  noteTxnMonths,
  now,
  txnSK,
} from './transactions.js';

export class ImportError extends Error {}

// ---------- parsing ----------

const EXPECTED_COLUMNS = [
  'Date',
  'Original Date',
  'Account Type',
  'Account Name',
  'Account Number',
  'Institution Name',
  'Name',
  'Custom Name',
  'Amount',
  'Description',
  'Category',
  'Note',
  'Ignored From',
  'Tax Deductible',
  'Transaction Tags',
];

export interface ParsedRow {
  row: number;
  date: string;
  originalDate: string;
  accountType: string;
  accountName: string;
  accountNumber: string;
  institution: string;
  name: string;
  customName: string;
  amountCents: number;
  description: string;
  categoryName: string;
  note: string;
  ignore: 'none' | 'budget' | 'everything';
  taxDeductible: boolean;
  tags: string[];
  flags: string[];
  accountKey: string;
  csvHash: string;
}

export interface UnparsedRow {
  row: number;
  error: string;
}

export interface ParseResult {
  rows: ParsedRow[];
  unparsed: UnparsedRow[];
}

function sha1(s: string) {
  return createHash('sha1').update(s).digest('hex');
}

/** Lowercase, curly quotes -> straight, collapse whitespace. */
export function norm(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKC')
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanAccountName(name: string): string {
  return name
    .replace(/(?:\.{3}|[•·*xX])\s*\d{0,4}\s*$/, '')
    .replace(/[.\s]+$/, '')
    .trim();
}

function last4(text: string): string {
  const digits = text.replace(/\D/g, '');
  return digits.slice(-4);
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned) && !/^-\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  return Math.round(parseFloat(cleaned) * 100);
}

export function parseCsv(text: string): ParseResult {
  let records: Record<string, string>[];
  try {
    records = parse(text, {
      columns: true,
      skip_empty_lines: true,
      bom: true,
      relax_column_count: true,
      trim: false,
    }) as Record<string, string>[];
  } catch (e) {
    throw new ImportError(
      `Could not parse CSV: ${e instanceof Error ? e.message : 'bad file'}`,
    );
  }

  const rows: ParsedRow[] = [];
  const unparsed: UnparsedRow[] = [];

  records.forEach((rec, i) => {
    const rowNum = i + 2; // header is row 1
    const get = (k: string) => String(rec[k] ?? '').trim();
    const fail = (error: string) => unparsed.push({ row: rowNum, error });

    const date = get('Date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return fail(`bad date "${date}"`);
    }
    const amountCents = parseAmount(get('Amount'));
    if (amountCents === null) return fail(`bad amount "${get('Amount')}"`);
    if (amountCents === 0) return fail('zero amount');

    const institution = get('Institution Name');
    const accountName = cleanAccountName(get('Account Name'));
    const accountNumber = last4(get('Account Number'));
    const accountType = get('Account Type');
    const flags: string[] = [];
    if (accountType && !['cash', 'credit card'].includes(norm(accountType))) {
      flags.push(`account type "${accountType}"`);
    }

    const ignoredRaw = get('Ignored From');
    let ignore: ParsedRow['ignore'] = 'none';
    if (ignoredRaw) {
      const v = norm(ignoredRaw);
      if (v === 'everything' || v === 'budget') ignore = v;
      else flags.push(`ignored-from "${ignoredRaw}"`);
    }

    const description = get('Description');
    const name = get('Name') || 'Transaction';
    const accountKey = accountNumber
      ? `${norm(institution)}|${accountNumber}`
      : `name|${norm(accountName)}`;
    const csvHash = sha1(
      [
        accountKey,
        date,
        String(amountCents),
        norm(description || name),
      ].join('|'),
    );

    rows.push({
      row: rowNum,
      date,
      originalDate: get('Original Date'),
      accountType,
      accountName,
      accountNumber,
      institution,
      name,
      customName: get('Custom Name'),
      amountCents,
      description,
      categoryName: get('Category'),
      note: get('Note'),
      ignore,
      taxDeductible: /^yes$/i.test(get('Tax Deductible')),
      tags: get('Transaction Tags')
        .split('|')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 20),
      flags,
      accountKey,
      csvHash,
    });
  });

  return { rows, unparsed };
}

// ---------- plan ----------

export interface AccountCtx {
  key: string;
  id: string;
  isNew: boolean;
  label: string;
  type: string;
  subtype: string | null;
  mask: string | null;
  institution: string;
}

export interface TxnCtx {
  id: string;
  month: string;
  date: string;
  accountId: string | null;
  amount: number;
  source?: string;
  pending?: boolean;
  csvHashes?: string[];
  // full record kept for updates
  rec: Record<string, unknown>;
}

export interface PlanAction {
  type: 'match' | 'split' | 'new';
  row?: ParsedRow;
  rows?: ParsedRow[];
  txn?: TxnCtx;
  accountId: string;
  categoryId: string;
  // For splits: per-row category resolved during planning.
  splitParts?: { categoryId: string; amountCents: number; csvHash: string }[];
}

export interface ImportPlan {
  actions: PlanAction[];
  accounts: AccountCtx[];
  newCategories: string[];
  newTags: string[];
  uncertain: { row: number; name: string; amount: number; date: string; reason: string }[];
  unparsed: UnparsedRow[];
  stats: {
    rows: number;
    duplicates: number;
    matched: number;
    splitRows: number;
    newRows: number;
    uncertainRows: number;
    minDate: string | null;
    maxDate: string | null;
  };
}

function daysBetween(a: string, b: string) {
  return Math.abs(
    (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000,
  );
}

function acctTypeMap(accountType: string): { type: string; subtype: string | null } {
  const v = norm(accountType);
  if (v === 'cash') return { type: 'depository', subtype: 'checking' };
  if (v === 'credit card') return { type: 'credit', subtype: 'credit card' };
  return { type: accountType || 'other', subtype: null };
}

/**
 * Pure planning step: given parsed rows and DB context, decide what each row
 * becomes. Shared by preview and commit so counts always agree.
 */
export function buildPlan(
  parsed: ParseResult,
  ctx: {
    accounts: AccountCtx[]; // existing only; keys normalized
    txns: TxnCtx[];
    categoryIds: Map<string, string>; // norm name -> id
    tagNames: Set<string>; // norm names
    hashCounts: Map<string, number>; // csvHash -> times already stored
  },
): ImportPlan {
  const accountByKey = new Map(ctx.accounts.map((a) => [a.key, a]));
  const plannedAccounts = new Map<string, AccountCtx>();
  const usedAccounts = new Map<string, AccountCtx>();
  const accountFor = (row: ParsedRow): AccountCtx => {
    const existing = accountByKey.get(row.accountKey);
    if (existing) {
      usedAccounts.set(existing.key, existing);
      return existing;
    }
    let p = plannedAccounts.get(row.accountKey);
    if (!p) {
      const { type, subtype } = acctTypeMap(row.accountType);
      p = {
        key: row.accountKey,
        id: `imp-acct-${sha1(row.accountKey).slice(0, 12)}`,
        isNew: true,
        label: row.accountName || row.institution || 'Imported account',
        type,
        subtype,
        mask: row.accountNumber || null,
        institution: row.institution,
      };
      plannedAccounts.set(row.accountKey, p);
    }
    usedAccounts.set(p.key, p);
    return p;
  };

  // Category + tag resolution (creates tracked for commit).
  const categoryIds = new Map(ctx.categoryIds);
  const newCategories: string[] = [];
  const newTags: string[] = [];
  const tagNames = new Set(ctx.tagNames);
  const categoryFor = (name: string): string => {
    const n = norm(name);
    if (!n) return 'uncategorized';
    const hit = categoryIds.get(n);
    if (hit) return hit;
    const id = `imported-${sha1(n).slice(0, 10)}`;
    categoryIds.set(n, id);
    newCategories.push(name);
    return id;
  };
  const tagsFor = (tags: string[]): string[] => {
    const out: string[] = [];
    for (const t of tags) {
      const n = norm(t);
      if (!n) continue;
      if (!tagNames.has(n)) {
        tagNames.add(n);
        newTags.push(t);
      }
      out.push(t);
    }
    return out;
  };

  // Dedupe: the k-th identical row in the file is new only if fewer than k
  // copies already exist in the DB.
  const fileHashSeen = new Map<string, number>();
  const live: ParsedRow[] = [];
  let duplicates = 0;
  const hashTotal = new Map<string, number>();
  for (const r of parsed.rows) {
    hashTotal.set(r.csvHash, (hashTotal.get(r.csvHash) ?? 0) + 1);
  }
  for (const r of parsed.rows) {
    const n = (fileHashSeen.get(r.csvHash) ?? 0) + 1;
    fileHashSeen.set(r.csvHash, n);
    const existing = ctx.hashCounts.get(r.csvHash) ?? 0;
    if (n <= existing) duplicates++;
    else live.push(r);
  }
  for (const r of live) tagsFor(r.tags);

  const plaid = ctx.txns.filter(
    (t) => t.source === 'plaid' && t.pending !== true,
  );
  const claimed = new Set<string>();
  const actions: PlanAction[] = [];
  const uncertain: ImportPlan['uncertain'] = [];

  const byAccountAmountDate = (row: ParsedRow) =>
    plaid.filter(
      (t) =>
        !claimed.has(t.id) &&
        t.accountId === accountFor(row).id &&
        t.amount === row.amountCents,
    );

  const remaining: ParsedRow[] = [];
  for (const row of live) {
    const acct = accountFor(row);
    const candidates = byAccountAmountDate(row).filter(
      (t) => daysBetween(t.date, row.date) <= 3,
    );
    if (candidates.length === 1) {
      claimed.add(candidates[0].id);
      actions.push({
        type: 'match',
        row,
        txn: candidates[0],
        accountId: acct.id,
        categoryId: categoryFor(row.categoryName),
      });
    } else if (candidates.length > 1) {
      uncertain.push({
        row: row.row,
        name: row.name,
        amount: row.amountCents,
        date: row.date,
        reason: `${candidates.length} possible matches`,
      });
      remaining.push(row);
    } else {
      // Near miss for the uncertain list: same account+amount, date too far.
      const far = byAccountAmountDate(row);
      if (far.length > 0) {
        uncertain.push({
          row: row.row,
          name: row.name,
          amount: row.amountCents,
          date: row.date,
          reason: 'date more than 3 days from bank transaction',
        });
      }
      remaining.push(row);
    }
  }

  // Sum-match: >=2 leftover rows sharing account+date+description that add up
  // to one unclaimed Plaid amount become splits of it.
  const groups = new Map<string, ParsedRow[]>();
  for (const row of remaining) {
    const key = [
      accountFor(row).id,
      row.date,
      norm(row.description || row.name),
    ].join('|');
    const g = groups.get(key) ?? [];
    g.push(row);
    groups.set(key, g);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sum = group.reduce((t, r) => t + r.amountCents, 0);
    const acctId = accountFor(group[0]).id;
    const hits = plaid.filter(
      (t) =>
        !claimed.has(t.id) &&
        t.accountId === acctId &&
        t.amount === sum &&
        t.date === group[0].date,
    );
    if (hits.length === 1) {
      claimed.add(hits[0].id);
      actions.push({
        type: 'split',
        rows: group,
        txn: hits[0],
        accountId: acctId,
        categoryId: categoryFor(group[0].categoryName),
        splitParts: group.map((r) => ({
          categoryId: categoryFor(r.categoryName),
          amountCents: r.amountCents,
          csvHash: r.csvHash,
        })),
      });
    } else if (hits.length > 1) {
      for (const r of group) {
        uncertain.push({
          row: r.row,
          name: r.name,
          amount: r.amountCents,
          date: r.date,
          reason: `${hits.length} possible split matches`,
        });
      }
    }
  }

  const dates = live.map((r) => r.date).sort();
  const matchedRows = actions.filter((a) => a.type === 'match').length;
  const splitRowCount = actions
    .filter((a) => a.type === 'split')
    .reduce((t, a) => t + (a.rows?.length ?? 0), 0);

  // Everything else becomes a new imported transaction — including uncertain
  // rows, which are flagged in the preview but never silently merged.
  const handled = new Set<number>();
  for (const a of actions) {
    if (a.row) handled.add(a.row.row);
    for (const r of a.rows ?? []) handled.add(r.row);
  }
  for (const row of live) {
    if (handled.has(row.row)) continue;
    const acct = accountFor(row);
    actions.push({
      type: 'new',
      row,
      accountId: acct.id,
      categoryId: categoryFor(row.categoryName),
    });
  }
  const newRows = live.length - matchedRows - splitRowCount;

  return {
    actions,
    accounts: [...usedAccounts.values()],
    newCategories,
    newTags,
    uncertain,
    unparsed: parsed.unparsed,
    stats: {
      rows: parsed.rows.length,
      duplicates,
      matched: matchedRows,
      splitRows: splitRowCount,
      newRows,
      uncertainRows: uncertain.length,
      minDate: dates[0] ?? null,
      maxDate: dates[dates.length - 1] ?? null,
    },
  };
}

// ---------- DB context ----------

export function monthRangesCovering(
  minDate: string,
  maxDate: string,
): { month: string; startDate: string; endDate: string }[] {
  // CSV match window is ±3 days, so pad the range by a few days each side.
  const lo = new Date(Date.parse(`${minDate}T00:00:00Z`) - 4 * 86400000);
  const hi = new Date(Date.parse(`${maxDate}T00:00:00Z`) + 4 * 86400000);
  if (Number.isNaN(lo.getTime()) || Number.isNaN(hi.getTime())) return [];
  const loDate = lo.toISOString().slice(0, 10);
  const hiDate = hi.toISOString().slice(0, 10);
  const ranges: { month: string; startDate: string; endDate: string }[] = [];
  const d = new Date(Date.UTC(lo.getUTCFullYear(), lo.getUTCMonth(), 1));
  const end = new Date(Date.UTC(hi.getUTCFullYear(), hi.getUTCMonth(), 1));
  while (d <= end) {
    const month = d.toISOString().slice(0, 7);
    const monthStart = `${month}-01`;
    const monthEnd = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
    )
      .toISOString()
      .slice(0, 10);
    ranges.push({
      month,
      startDate: loDate > monthStart ? loDate : monthStart,
      endDate: hiDate < monthEnd ? hiDate : monthEnd,
    });
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return ranges;
}

// Return only fields needed for matching and planning.
const TXN_MATCH_FIELDS = [
  'id',
  'month',
  'date',
  'accountId',
  'amount',
  'source',
  'pending',
  'csvHashes',
  'tags',
];

async function loadContext(minDate?: string | null, maxDate?: string | null) {
  // Query only the partitions we need — a full-table scan is too slow (and
  // too expensive in RCU) once the table holds real transaction history.
  const monthRanges =
    minDate && maxDate ? monthRangesCovering(minDate, maxDate) : [];
  const [acctRows, itemRows, tagRows, cats, txnPages] = await Promise.all([
    queryAll('ACCT'),
    queryAll('ITEM'),
    queryAll('TAG'),
    listCategories(),
    Promise.all(
      monthRanges.map(({ month, startDate, endDate }) =>
        queryAll(`TXN#${month}`, TXN_MATCH_FIELDS, [
          `${startDate}#`,
          `${endDate}#\uffff`,
        ]),
      ),
    ),
  ]);
  const items = itemRows.filter((r) => r.SK !== '#count');
  const institutionByItem = new Map(
    items.map((i) => [i.SK as string, (i.institution as string) ?? ''] as const),
  );
  const accounts: AccountCtx[] = [];
  for (const a of acctRows) {
    const inst =
      (a.importInstitution as string | undefined) ??
      institutionByItem.get(a.itemId as string) ??
      '';
    const mask = (a.mask as string | null) ?? '';
    if (!mask) continue;
    accounts.push({
      key: `${norm(inst)}|${mask}`,
      id: a.SK as string,
      isNew: false,
      label: (a.nickname as string) ?? (a.name as string) ?? '',
      type: (a.type as string) ?? 'other',
      subtype: (a.subtype as string | null) ?? null,
      mask,
      institution: inst,
    });
  }
  const txns: TxnCtx[] = [];
  const hashCounts = new Map<string, number>();
  for (const r of txnPages.flat()) {
    txns.push({
      id: r.id as string,
      month: r.month as string,
      date: r.date as string,
      accountId: (r.accountId as string | null) ?? null,
      amount: r.amount as number,
      source: r.source as string | undefined,
      pending: r.pending as boolean | undefined,
      csvHashes: r.csvHashes as string[] | undefined,
      rec: r,
    });
    for (const h of (r.csvHashes as string[] | undefined) ?? []) {
      hashCounts.set(h, (hashCounts.get(h) ?? 0) + 1);
    }
  }
  const categoryIds = new Map<string, string>();
  for (const c of cats as unknown as Category[]) {
    if (!categoryIds.has(norm(c.name))) categoryIds.set(norm(c.name), c.id);
  }
  const tagNames = new Set<string>();
  for (const t of tagRows) tagNames.add(norm(t.name as string));
  // Tags used on transactions but with no TAG record still count as known.
  for (const r of txnPages.flat()) {
    for (const t of (r.tags as string[] | undefined) ?? []) {
      tagNames.add(norm(t));
    }
  }
  return { accounts, txns, categoryIds, tagNames, hashCounts };
}

function previewOf(plan: ImportPlan) {
  return {
    stats: plan.stats,
    accounts: plan.accounts.map((a) => ({
      key: a.key,
      label: a.label,
      institution: a.institution,
      mask: a.mask,
      isNew: a.isNew,
    })),
    newCategories: plan.newCategories,
    newTags: plan.newTags,
    uncertain: plan.uncertain.slice(0, 100),
    unparsed: plan.unparsed.slice(0, 100),
  };
}

export async function previewImport(csv: string) {
  const parsed = parseCsv(csv);
  const dates = parsed.rows.map((r) => r.date).sort();
  const ctx = await loadContext(dates[0], dates[dates.length - 1]);
  return previewOf(buildPlan(parsed, ctx));
}

// ---------- commit ----------

const TAG_PK = 'TAG';

async function ensureAccount(a: AccountCtx) {
  const existing = await getItem('ACCT', a.id);
  if (existing) return;
  await pacedPut({
    PK: 'ACCT',
    SK: a.id,
    itemId: null,
    mask: a.mask,
    name: a.label,
    officialName: null,
    nickname: a.label,
    type: a.type,
    subtype: a.subtype,
    current: null,
    available: null,
    limit: null,
    currency: 'USD',
    hidden: true, // inactive: history kept, not shown as a live account
    manual: false,
    inNetWorth: false,
    imported: true,
    importInstitution: a.institution || null,
    updatedAt: now(),
  });
}

async function ensureCategory(name: string, id: string) {
  const slug = id;
  await pacedPut({
    PK: 'CAT',
    SK: slug,
    id: slug,
    name,
    group: 'spending',
    icon: 'tag',
    color: '#A3B5AD',
    hidden: false,
    createdAt: now(),
  });
}

async function ensureTag(name: string) {
  const id = `t-${norm(name).replace(/[^a-z0-9]+/g, '-') || 'tag'}-${randomBytes(2).toString('hex')}`;
  await pacedPut({
    PK: TAG_PK,
    SK: id,
    id,
    name,
    createdAt: now(),
  });
}

function fieldsForRow(row: ParsedRow, categoryId: string) {
  return {
    customName: row.customName || row.name || null,
    categoryId,
    note: row.note || null,
    tags: row.tags,
    ignore: row.ignore,
    taxDeductible: row.taxDeductible,
    reviewed: true,
  };
}

const PREV_FIELDS = [
  'categoryId',
  'customName',
  'note',
  'tags',
  'ignore',
  'taxDeductible',
  'reviewed',
  'userEdited',
  'splits',
] as const;

function snapshotPrev(rec: Record<string, unknown>) {
  const prev: Record<string, unknown> = {};
  for (const f of PREV_FIELDS) {
    if (f in rec) prev[f] = rec[f];
  }
  return prev;
}

// Commit is split into two phases so large files fit the table's provisioned
// throughput (and the Lambda timeout): startImport parses + plans + persists
// the action list; stepImport applies one chunk per call, paced under the
// write-capacity limit, resumable via the batch cursor.
//
// DynamoDB bills writes by item size (1 WCU = one <=1KB write/sec), so plan
// and prev-snapshot payloads are deflate-compressed and every write goes
// through a token bucket capped below the table's WCU.
const PLAN_CHUNK = 300; // actions per plan item == actions per step call
const PREV_CHUNK = 100; // prev snapshots per compressed item
const WCU_BUDGET = 18; // stay under the prod table's 20 WCU with headroom

let wcuTokens = WCU_BUDGET;
let wcuLastRefill = Date.now();

async function consumeWcu(cost: number) {
  // Bucket capacity must fit the largest single item — a compressed plan
  // chunk can cost more WCU than the sustained budget, and capping below
  // its cost would wait forever.
  const cap = Math.max(WCU_BUDGET, cost);
  for (;;) {
    const now = Date.now();
    wcuTokens = Math.min(
      cap,
      wcuTokens + ((now - wcuLastRefill) / 1000) * WCU_BUDGET,
    );
    wcuLastRefill = now;
    if (wcuTokens >= cost) {
      wcuTokens -= cost;
      return;
    }
    await new Promise((r) =>
      setTimeout(r, Math.ceil(((cost - wcuTokens) / WCU_BUDGET) * 1000)),
    );
  }
}

async function pacedPut(item: Record<string, unknown>) {
  const size = Buffer.byteLength(JSON.stringify(item));
  await consumeWcu(Math.max(1, Math.ceil(size / 1024)));
  await putItem(item);
}

function packJson(value: unknown) {
  return deflateSync(JSON.stringify(value)).toString('base64');
}

function unpackJson<T>(packed: string): T {
  return JSON.parse(inflateSync(Buffer.from(packed, 'base64')).toString()) as T;
}

interface StoredAction {
  type: 'match' | 'split' | 'new';
  row?: ParsedRow;
  rows?: ParsedRow[];
  txnId?: string;
  accountId?: string;
  categoryId?: string;
  splitParts?: { categoryId: string; amountCents: number; csvHash: string }[];
}

function serializeAction(a: PlanAction): StoredAction {
  // DynamoDB rejects undefined attributes — only set fields that exist.
  const out: StoredAction = { type: a.type };
  if (a.row) out.row = a.row;
  if (a.rows) out.rows = a.rows;
  if (a.txn?.id) out.txnId = a.txn.id;
  if (a.accountId) out.accountId = a.accountId;
  if (a.categoryId) out.categoryId = a.categoryId;
  if (a.splitParts) out.splitParts = a.splitParts;
  return out;
}

async function writeTxnRecord(rec: Record<string, unknown>) {
  const id = rec.id as string;
  const month = rec.month as string;
  const date = rec.date as string;
  // Imports never move dates, so a plain put + pointer suffices.
  await pacedPut({ ...rec, PK: `TXN#${month}`, SK: txnSK(date, id) });
  await pacedPut({
    PK: `TID#${id}`,
    SK: '-',
    id,
    month,
    date,
    updatedAt: now(),
  });
}

async function getTxnRec(id: string) {
  const ptr = await getItem(`TID#${id}`, '-');
  if (!ptr) return null;
  return getItem(`TXN#${ptr.month}`, txnSK(ptr.date as string, id));
}

async function applyMatchAction(
  a: StoredAction,
  batchId: string,
  rec: Record<string, unknown>,
) {
  const prev = snapshotPrev(rec);
  const fields = fieldsForRow(a.row!, a.categoryId!);
  const userEdited = new Set<string>(
    (rec.userEdited as string[] | undefined) ?? [],
  );
  for (const f of EDITABLE_FIELDS) {
    if (f in fields) {
      rec[f] = (fields as Record<string, unknown>)[f];
      userEdited.add(f);
    }
  }
  rec.userEdited = [...userEdited];
  rec.csvHashes = [
    ...new Set([
      ...(rec.csvHashes as string[] | undefined) ?? [],
      a.row!.csvHash,
    ]),
  ];
  rec.importBatch = batchId;
  rec.updatedAt = now();
  await pacedPut(rec);
  return prev;
}

async function applySplitAction(
  a: StoredAction,
  batchId: string,
  rec: Record<string, unknown>,
) {
  const prev = snapshotPrev(rec);
  const parts = (a.splitParts ?? []).map((p) => ({
    categoryId: p.categoryId,
    amount: p.amountCents,
  }));
  // Sum was verified equal to the Plaid amount during planning.
  const userEdited = new Set<string>(
    (rec.userEdited as string[] | undefined) ?? [],
  );
  userEdited.add('splits');
  rec.splits = parts;
  rec.userEdited = [...userEdited];
  const hashes = new Set(
    (rec.csvHashes as string[] | undefined) ?? [],
  );
  for (const p of a.splitParts ?? []) hashes.add(p.csvHash);
  rec.csvHashes = [...hashes];
  rec.importBatch = batchId;
  rec.updatedAt = now();
  await pacedPut(rec);
  return prev;
}

async function applyNewAction(a: StoredAction, batchId: string) {
  const row = a.row!;
  const month = monthOf(row.date);
  const id = `i-${randomBytes(5).toString('hex')}`;
  const rec = {
    PK: `TXN#${month}`,
    SK: txnSK(row.date, id),
    id,
    month,
    date: row.date,
    accountId: a.accountId,
    amount: row.amountCents,
    name: row.name,
    merchantName: null,
    description: row.description || null,
    originalDate: row.originalDate || null,
    plaidCategory: null,
    categoryId: a.categoryId,
    customName: row.customName || null,
    note: row.note || null,
    tags: row.tags,
    ignore: row.ignore,
    taxDeductible: row.taxDeductible,
    reviewed: true,
    pending: false,
    pendingTransactionId: null,
    source: 'import',
    userEdited: [...EDITABLE_FIELDS],
    csvHashes: [row.csvHash],
    importBatch: batchId,
    createdAt: now(),
    updatedAt: now(),
  };
  await writeTxnRecord(rec);
  return id;
}

export async function startImport(csv: string, filename?: string) {
  const t0 = Date.now();
  const lap = (label: string) =>
    console.log(`startImport ${label}: ${Date.now() - t0}ms`);
  const parsed = parseCsv(csv);
  if (parsed.rows.length === 0 && parsed.unparsed.length === 0) {
    throw new ImportError('No rows found in file');
  }
  const dates = parsed.rows.map((r) => r.date).sort();
  const ctx = await loadContext(dates[0], dates[dates.length - 1]);
  lap(`context rows=${parsed.rows.length}`);
  const plan = buildPlan(parsed, ctx);
  lap(`plan actions=${plan.actions.length}`);
  const batchId = `imp-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;

  for (const a of plan.accounts) await ensureAccount(a);
  for (const name of plan.newCategories) {
    const id = `imported-${sha1(norm(name)).slice(0, 10)}`;
    await ensureCategory(name, id);
  }
  for (const t of plan.newTags) await ensureTag(t);
  lap('ensured accounts/categories/tags');

  for (let i = 0; i < plan.actions.length; i += PLAN_CHUNK) {
    await pacedPut({
      PK: 'IMPORT',
      SK: `${batchId}#plan#${Math.floor(i / PLAN_CHUNK)}`,
      batchId,
      z: packJson(plan.actions.slice(i, i + PLAN_CHUNK).map(serializeAction)),
    });
  }
  lap('plan chunks written');

  const batch = {
    PK: 'IMPORT',
    SK: batchId,
    id: batchId,
    filename: filename ?? null,
    createdAt: now(),
    undone: false,
    status: 'committing',
    cursor: 0,
    totalActions: plan.actions.length,
    created: 0,
    matched: 0,
    splitGroups: 0,
    prevCalls: 0,
    idCalls: 0,
    stats: {
      rows: plan.stats.rows,
      duplicates: plan.stats.duplicates,
      uncertain: plan.stats.uncertainRows,
      unparsed: plan.unparsed.length,
    },
  };
  await pacedPut(batch);
  lap('batch record written');
  return { batchId, total: plan.actions.length, preview: previewOf(plan) };
}

export async function stepImport(batchId: string) {
  const batch = await getItem('IMPORT', batchId);
  if (!batch) throw new ImportError('Import batch not found');
  if (batch.undone === true) throw new ImportError('Import was undone');
  const total = (batch.totalActions as number) ?? 0;
  const cursor = (batch.cursor as number) ?? 0;
  if (batch.status === 'done' || cursor >= total) {
    if (batch.status !== 'done') {
      await pacedPut({ ...batch, status: 'done', finishedAt: now() });
    }
    return {
      done: true,
      processed: total,
      total,
      counts: {
        created: (batch.created as number) ?? 0,
        matched: (batch.matched as number) ?? 0,
        splitGroups: (batch.splitGroups as number) ?? 0,
      },
    };
  }

  const chunkIdx = Math.floor(cursor / PLAN_CHUNK);
  const planItem = await getItem('IMPORT', `${batchId}#plan#${chunkIdx}`);
  const actions = planItem?.z
    ? unpackJson<StoredAction[]>(planItem.z as string)
    : [];
  const prevs: { id: string; prev: Record<string, unknown> }[] = [];
  const createdHere: string[] = [];
  const matchedHere: string[] = [];
  const newMonths = new Set<string>();
  let created = 0;
  let matched = 0;
  let splitGroups = 0;
  let skipped = 0;

  for (const a of actions) {
    if (a.type === 'match' || a.type === 'split') {
      const rec = a.txnId ? await getTxnRec(a.txnId) : null;
      if (!rec) {
        skipped++;
        continue;
      }
      const prev =
        a.type === 'match'
          ? await applyMatchAction(a, batchId, rec)
          : await applySplitAction(a, batchId, rec);
      prevs.push({ id: a.txnId!, prev });
      matchedHere.push(a.txnId!);
      if (a.type === 'match') matched++;
      else splitGroups++;
    } else {
      createdHere.push(await applyNewAction(a, batchId));
      if (a.row?.date) newMonths.add(monthOf(a.row.date));
      created++;
    }
  }
  if (newMonths.size > 0) await noteTxnMonths(newMonths);

  const newCursor = cursor + actions.length;
  const done = newCursor >= total;
  const prevCalls = (batch.prevCalls as number) ?? 0;
  const idCalls = (batch.idCalls as number) ?? 0;
  for (let i = 0; i < prevs.length; i += PREV_CHUNK) {
    await pacedPut({
      PK: 'IMPORT',
      SK: `${batchId}#prev#${prevCalls + Math.floor(i / PREV_CHUNK)}`,
      batchId,
      z: packJson(prevs.slice(i, i + PREV_CHUNK)),
    });
  }
  if (createdHere.length > 0 || matchedHere.length > 0) {
    await pacedPut({
      PK: 'IMPORT',
      SK: `${batchId}#ids#${idCalls}`,
      batchId,
      created: createdHere,
      matched: matchedHere,
    });
  }

  const updated: Record<string, unknown> = {
    ...batch,
    cursor: newCursor,
    status: done ? 'done' : 'committing',
    created: ((batch.created as number) ?? 0) + created,
    matched: ((batch.matched as number) ?? 0) + matched,
    splitGroups: ((batch.splitGroups as number) ?? 0) + splitGroups,
    prevCalls: prevCalls + Math.ceil(prevs.length / PREV_CHUNK),
    idCalls: idCalls + (createdHere.length > 0 || matchedHere.length > 0 ? 1 : 0),
  };
  if (done) updated.finishedAt = now();
  else delete updated.finishedAt;
  await pacedPut(updated);
  console.log(
    `stepImport ${batchId}: ${newCursor}/${total} (created=${created} matched=${matched} split=${splitGroups} skipped=${skipped})`,
  );

  return {
    done,
    processed: newCursor,
    total,
    counts: {
      created: updated.created as number,
      matched: updated.matched as number,
      splitGroups: updated.splitGroups as number,
      skipped,
    },
  };
}

// ---------- undo / list ----------

export async function listImports() {
  const all = await queryAll('IMPORT');
  return all
    .filter((r) => !String(r.SK).includes('#'))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(({ PK: _p, SK: _s, createdIds, matchedIds, ...rest }) => ({
      ...rest,
      created:
        typeof rest.created === 'number'
          ? rest.created
          : ((createdIds as string[] | undefined)?.length ?? 0),
      matched:
        typeof rest.matched === 'number'
          ? rest.matched
          : ((matchedIds as string[] | undefined)?.length ?? 0),
    }));
}

export async function undoImport(batchId: string) {
  const batch = await getItem('IMPORT', batchId);
  if (!batch) throw new ImportError('Import batch not found');
  if (batch.undone === true) return { ok: true, alreadyUndone: true };

  // Delete transactions this batch created (legacy batches store the id list
  // on the batch record; chunked batches store it in #ids# items).
  const idChunks = (await queryAll('IMPORT')).filter(
    (r) => r.batchId === batchId && String(r.SK).includes('#ids#'),
  );
  const createdIds = [
    ...((batch.createdIds as string[] | undefined) ?? []),
    ...idChunks.flatMap((c) => (c.created as string[] | undefined) ?? []),
  ];
  for (const id of createdIds) {
    const ptr = await getItem(`TID#${id}`, '-');
    if (ptr) {
      await deleteItem(`TXN#${ptr.month}`, txnSK(ptr.date as string, id));
      await deleteItem(`TID#${id}`, '-');
    }
  }

  // Restore fields on Plaid transactions this batch touched.
  const prevItems = (await queryAll('IMPORT')).filter(
    (r) => r.batchId === batchId && String(r.SK).includes('#prev#'),
  );
  for (const chunk of prevItems) {
    const entries = chunk.z
      ? unpackJson<{ id: string; prev: Record<string, unknown> }[]>(
          chunk.z as string,
        )
      : ((chunk.prevs as
          | { id: string; prev: Record<string, unknown> }[]
          | undefined) ?? []);
    for (const entry of entries) {
      const ptr = await getItem(`TID#${entry.id}`, '-');
      if (!ptr) continue;
      const key = {
        PK: `TXN#${ptr.month}`,
        SK: txnSK(ptr.date as string, entry.id),
      };
      const rec = await getItem(key.PK, key.SK);
      if (!rec) continue;
      const sets: string[] = [];
      const names: Record<string, string> = {};
      const values: Record<string, unknown> = {};
      let i = 0;
      for (const [f, v] of Object.entries(entry.prev)) {
        names[`#f${i}`] = f;
        values[`:v${i}`] = v;
        sets.push(`#f${i} = :v${i}`);
        i++;
      }
      names['#cb'] = 'csvHashes';
      names['#ib'] = 'importBatch';
      names['#ua'] = 'updatedAt';
      values[':now'] = now();
      const setClause =
        sets.length > 0 ? `${sets.join(', ')}, #ua = :now` : '#ua = :now';
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: key,
          UpdateExpression: `SET ${setClause} REMOVE #cb, #ib`,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        }),
      );
      // Restore splits presence: if prev had no splits, remove the attribute.
      if (!('splits' in entry.prev)) {
        await ddb.send(
          new UpdateCommand({
            TableName: TABLE_NAME,
            Key: key,
            UpdateExpression: 'REMOVE splits',
          }),
        );
      }
    }
  }

  await putItem({
    ...batch,
    undone: true,
    undoneAt: now(),
  });
  return { ok: true };
}

// ---------- export ----------

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportCsv() {
  const [txns, acctRows, cats] = await Promise.all([
    allTxnRows(),
    queryAll('ACCT'),
    listCategories(),
  ]);
  const catName = new Map(
    (cats as unknown as Category[]).map((c) => [c.id, c.name] as const),
  );
  const acctLabel = new Map<string, string>();
  for (const a of acctRows) {
    const inst = (a.importInstitution as string | undefined) ?? '';
    acctLabel.set(
      a.SK as string,
      [inst, a.mask ? `···${a.mask}` : ''].filter(Boolean).join(' ') ||
        ((a.nickname as string) ?? ''),
    );
  }
  txns.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const header = [
    'Date',
    'Name',
    'Custom Name',
    'Amount',
    'Category',
    'Note',
    'Transaction Tags',
    'Account',
    'Source',
  ];
  const lines = [header.join(',')];
  for (const t of txns) {
    lines.push(
      [
        t.date,
        t.name,
        t.customName ?? '',
        ((t.amount as number) / 100).toFixed(2),
        catName.get(t.categoryId as string) ?? t.categoryId,
        t.note ?? '',
        ((t.tags as string[] | undefined) ?? []).join('|'),
        acctLabel.get(t.accountId as string) ?? '',
        t.source ?? 'plaid',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return { csv: lines.join('\n'), count: txns.length };
}
