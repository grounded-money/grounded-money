import { randomBytes } from 'node:crypto';
import { TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { plaid } from './plaid.js';
import { ddb, TABLE_NAME } from './aws.js';
import { deleteItem, getItem, putItem, queryAll, scanAll, updateItem } from './db.js';
import {
  categoryIdForPfc,
  listCategories,
  SEED_CATEGORIES,
} from './categories.js';
import { getAccessToken } from './plaiddata.js';
import {
  listEnabledRules,
  ruleMatches,
  ruleUpdatesFor,
  getRule,
  type Rule,
} from './rules.js';

export interface PlaidTxn {
  transaction_id: string;
  pending_transaction_id?: string | null;
  account_id: string;
  amount: number;
  date: string;
  authorized_date?: string | null;
  name?: string | null;
  merchant_name?: string | null;
  original_description?: string | null;
  pending?: boolean;
  personal_finance_category?: { primary?: string | null } | null;
  [key: string]: unknown;
}

const TXN_PK_PREFIX = 'TXN#';
const TID_PK_PREFIX = 'TID#';
const POINTER_SK = '-';

export function monthOf(date: string) {
  return date.slice(0, 7);
}

export function txnSK(date: string, id: string) {
  return `${date}#${id}`;
}

function txnPK(month: string) {
  return `${TXN_PK_PREFIX}${month}`;
}

function tidPK(id: string) {
  return `${TID_PK_PREFIX}${id}`;
}

export function now() {
  return new Date().toISOString();
}

export function todayNY() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

// Fields a user can edit. Sync never overwrites these once they appear in
// userEdited; pending -> posted carries them over.
export const EDITABLE_FIELDS = [
  'customName',
  'categoryId',
  'note',
  'tags',
  'ignore',
  'taxDeductible',
  'reviewed',
  'date',
] as const;

export type EditableField = (typeof EDITABLE_FIELDS)[number];

function pickEdited(src: Record<string, unknown>, into: Record<string, unknown>) {
  const edited = (src.userEdited as string[] | undefined) ?? [];
  for (const f of edited) {
    if ((EDITABLE_FIELDS as readonly string[]).includes(f) && f in src) {
      into[f] = src[f];
    }
  }
}

/**
 * Build the stored transaction record for a Plaid transaction, preserving any
 * user-edited fields passed via `preserve` (an existing record or a pending
 * transaction that just posted).
 */
export function mapPlaidTransaction(
  t: PlaidTxn,
  preserve?: Record<string, unknown> | null,
) {
  const date = t.date;
  const month = monthOf(date);
  const amountCents = Math.round(t.amount * 100);
  const rec: Record<string, unknown> = {
    PK: txnPK(month),
    SK: txnSK(date, t.transaction_id),
    id: t.transaction_id,
    month,
    date,
    accountId: t.account_id,
    amount: amountCents,
    name: t.name ?? t.merchant_name ?? 'Transaction',
    merchantName: t.merchant_name ?? null,
    description: t.original_description ?? t.name ?? null,
    plaidCategory: t.personal_finance_category?.primary ?? null,
    categoryId: categoryIdForPfc(t.personal_finance_category?.primary),
    note: null,
    tags: [],
    ignore: 'none',
    taxDeductible: false,
    reviewed: false,
    pending: t.pending === true,
    pendingTransactionId: t.pending_transaction_id ?? null,
    source: 'plaid',
    userEdited: [] as string[],
    createdAt: now(),
    updatedAt: now(),
  };

  const userEdited = new Set<string>();
  if (preserve) {
    pickEdited(preserve, rec);
    for (const f of (preserve.userEdited as string[] | undefined) ?? []) {
      userEdited.add(f);
    }
    if (preserve.splits !== undefined) rec.splits = preserve.splits;
    if (preserve.csvHashes !== undefined) rec.csvHashes = preserve.csvHashes;
  }
  rec.userEdited = [...userEdited];
  if (preserve?.createdAt) rec.createdAt = preserve.createdAt;
  // A user-edited date wins over Plaid's — keep partition keys consistent.
  if (rec.date !== date) {
    rec.month = monthOf(rec.date as string);
    rec.SK = txnSK(rec.date as string, t.transaction_id);
    rec.PK = txnPK(rec.month as string);
  }
  return rec;
}

async function getPointer(id: string) {
  return (await getItem(tidPK(id), POINTER_SK)) as
    | { month: string; date: string }
    | undefined;
}

async function putPointer(id: string, month: string, date: string) {
  await putItem({
    PK: tidPK(id),
    SK: POINTER_SK,
    id,
    month,
    date,
    updatedAt: now(),
  });
}

async function deleteTxnRecord(month: string, date: string, id: string) {
  await deleteItem(txnPK(month), txnSK(date, id));
  await deleteItem(tidPK(id), POINTER_SK);
}

async function getTxnById(id: string) {
  const ptr = await getPointer(id);
  if (!ptr) return null;
  const rec = await getItem(txnPK(ptr.month), txnSK(ptr.date, id));
  return (rec as Record<string, unknown> | undefined) ?? null;
}

const MONTHS_PK = 'TXNIDX';
const MONTHS_SK = 'months';

/**
 * Record which TXN# partitions contain data so 'all' queries can read just
 * those partitions instead of scanning the whole table.
 */
export async function noteTxnMonths(months: Iterable<string>) {
  const list = [...new Set(months)];
  if (list.length === 0) return;
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: MONTHS_PK, SK: MONTHS_SK },
      UpdateExpression: 'ADD #m :months',
      ExpressionAttributeNames: { '#m': 'months' },
      ExpressionAttributeValues: { ':months': new Set(list) },
    }),
  );
}

/** Months that have transaction data, via the TXNIDX index (scan-backfill fallback). */
export async function txnMonths(): Promise<string[]> {
  const idx = await getItem(MONTHS_PK, MONTHS_SK);
  const raw = idx?.months as unknown;
  if (raw) {
    return raw instanceof Set
      ? [...raw]
      : Array.isArray(raw)
        ? raw.map(String)
        : [];
  }
  const all = await scanAll();
  const rows = all.filter(
    (r) => typeof r.PK === 'string' && r.PK.startsWith(TXN_PK_PREFIX),
  );
  const months = [...new Set(rows.map((r) => String(r.PK).slice(4)))];
  if (months.length > 0) await noteTxnMonths(months);
  return months;
}

/**
 * Fields the UI and all spend aggregations need. Omitting bookkeeping fields
 * (userEdited, csvHashes, timestamps, plaidCategory, pendingTransactionId)
 * roughly halves item size, which matters when reading many partitions.
 */
export const SLIM_TXN_FIELDS = [
  'id',
  'date',
  'month',
  'accountId',
  'amount',
  'name',
  'customName',
  'merchantName',
  'description',
  'categoryId',
  'note',
  'tags',
  'ignore',
  'taxDeductible',
  'reviewed',
  'pending',
  'source',
  'splits',
];

/** Read only the given month partitions, optionally projecting slim fields. */
export async function txnRowsForMonths(
  months: string[],
  fields: string[] = SLIM_TXN_FIELDS,
) {
  const pages = await Promise.all(
    months.map((m) => queryAll(txnPK(m), fields)),
  );
  return pages.flat() as Record<string, unknown>[];
}

/**
 * Every transaction row across all month partitions. Uses the month index;
 * on first run after deploy (index absent) it scans once and backfills it.
 */
export async function allTxnRows() {
  const idx = await getItem(MONTHS_PK, MONTHS_SK);
  const raw = idx?.months as unknown;
  if (raw) {
    const months =
      raw instanceof Set ? [...raw] : Array.isArray(raw) ? raw : [];
    const pages = await Promise.all(months.map((m) => queryAll(txnPK(m))));
    return pages.flat() as Record<string, unknown>[];
  }
  const all = await scanAll();
  const rows = all.filter(
    (r) => typeof r.PK === 'string' && r.PK.startsWith(TXN_PK_PREFIX),
  ) as Record<string, unknown>[];
  const months = [...new Set(rows.map((r) => String(r.PK).slice(4)))];
  if (months.length > 0) await noteTxnMonths(months);
  return rows;
}

async function writeTxn(rec: Record<string, unknown>) {
  const id = rec.id as string;
  const month = rec.month as string;
  const date = rec.date as string;
  const existingPtr = await getPointer(id);
  const moved =
    existingPtr && (existingPtr.month !== month || existingPtr.date !== date);
  if (moved && existingPtr) {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Delete: {
              TableName: TABLE_NAME,
              Key: {
                PK: txnPK(existingPtr.month),
                SK: txnSK(existingPtr.date, id),
              },
            },
          },
          {
            Put: {
              TableName: TABLE_NAME,
              Item: {
                ...rec,
                PK: txnPK(month),
                SK: txnSK(date, id),
              },
            },
          },
          {
            Put: {
              TableName: TABLE_NAME,
              Item: {
                PK: tidPK(id),
                SK: POINTER_SK,
                id,
                month,
                date,
                updatedAt: now(),
              },
            },
          },
        ],
      }),
    );
    return;
  }
  await putItem(rec);
  await putPointer(id, month, date);
}

async function applyPlaidTransaction(t: PlaidTxn, rules: Rule[] = []) {
  const id = t.transaction_id;
  const pendingId = t.pending_transaction_id;

  // Pending -> posted: carry every user edit from the pending record.
  let carried: Record<string, unknown> | null = null;
  if (pendingId) {
    const pending = await getTxnById(pendingId);
    if (pending) {
      carried = pending;
      await deleteTxnRecord(
        pending.month as string,
        pending.date as string,
        pendingId,
      );
    }
  }

  // Modified event: merge user edits already stored on this transaction.
  const existing = await getTxnById(id);
  let preserve: Record<string, unknown> | null = null;
  if (carried && existing) {
    preserve = { ...carried };
    pickEdited(existing, preserve);
    const edited = new Set<string>([
      ...((carried.userEdited as string[]) ?? []),
      ...((existing.userEdited as string[]) ?? []),
    ]);
    preserve.userEdited = [...edited];
  } else {
    preserve = carried ?? existing;
  }

  const rec = mapPlaidTransaction(t, preserve);

  // Rules fill fields the user hasn't edited (user edit > rule > PFC map).
  for (const rule of rules) {
    const updates = ruleUpdatesFor(rule, rec);
    if (updates) {
      Object.assign(rec, updates);
      break;
    }
  }

  await writeTxn(rec);
}

async function removePlaidTransaction(transactionId: string) {
  const ptr = await getPointer(transactionId);
  if (!ptr) return;
  await deleteTxnRecord(ptr.month, ptr.date, transactionId);
}

const LOCK_MS = 5 * 60 * 1000;

async function acquireLock(itemId: string): Promise<boolean> {
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: 'ITEM', SK: itemId },
        UpdateExpression: 'SET lockUntil = :until',
        ConditionExpression:
          'attribute_not_exists(lockUntil) OR lockUntil < :now',
        ExpressionAttributeValues: {
          ':until': Date.now() + LOCK_MS,
          ':now': Date.now(),
        },
      }),
    );
    return true;
  } catch {
    return false;
  }
}

async function releaseLock(itemId: string) {
  await updateItem('ITEM', itemId, { lockUntil: 0 });
}

export interface SyncItemResult {
  itemId: string;
  institution?: string;
  ok: boolean;
  added?: number;
  modified?: number;
  removed?: number;
  error?: string;
}

/** Run `fn` over `items` with at most `limit` in flight. */
async function mapLimit<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        await fn(items[next++]);
      }
    }),
  );
}

// Each transaction write is several DynamoDB round-trips; applying pages
// sequentially made large syncs take minutes. Bounded concurrency keeps us
// well under table throughput limits.
const APPLY_CONCURRENCY = 10;

export async function syncItemTransactions(
  itemId: string,
  options: { waitForLockMs?: number; accessToken?: string | null } = {},
): Promise<SyncItemResult> {
  const accessToken =
    options.accessToken ?? (await getAccessToken(itemId));
  if (!accessToken) {
    return { itemId, ok: false, error: 'Connection not found' };
  }
  let locked = await acquireLock(itemId);
  const waitUntil = Date.now() + (options.waitForLockMs ?? 0);
  while (!locked && Date.now() < waitUntil) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    locked = await acquireLock(itemId);
  }
  if (!locked) {
    return { itemId, ok: false, error: 'Sync already in progress' };
  }
  try {
    const api = await plaid();
    const item = await getItem('ITEM', itemId);
    const storedCursor = (item?.cursor as string | null) ?? undefined;
    const rules = await listEnabledRules();
    let cursor = storedCursor;
    let added = 0;
    let modified = 0;
    let removed = 0;
    const months = new Set<string>();

    // Page through /transactions/sync. On a mid-pagination mutation, restart
    // from the stored cursor (nothing was applied yet for this run).
    for (;;) {
      let res;
      try {
        res = await api.transactions.sync({
          access_token: accessToken,
          cursor,
          count: 500,
          options: { include_original_description: true },
        });
      } catch (e) {
        const code = (e as { body?: { error_code?: string } })?.body?.error_code;
        if (code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') {
          cursor = storedCursor;
          added = modified = removed = 0;
          continue;
        }
        if (code === 'ITEM_LOGIN_REQUIRED') {
          await updateItem('ITEM', itemId, { status: 'login_required' });
        }
        throw e;
      }

      // added -> modified -> removed preserves pending->posted carry-over
      // ordering while each batch applies with bounded concurrency.
      const addedTxns = (res.added ?? []) as unknown as PlaidTxn[];
      const modifiedTxns = (res.modified ?? []) as unknown as PlaidTxn[];
      const removedIds = (res.removed ?? []).map((t) => t.transaction_id);
      await mapLimit(addedTxns, APPLY_CONCURRENCY, async (txn) => {
        months.add(monthOf(txn.date));
        await applyPlaidTransaction(txn, rules);
      });
      await mapLimit(modifiedTxns, APPLY_CONCURRENCY, async (txn) => {
        months.add(monthOf(txn.date));
        await applyPlaidTransaction(txn, rules);
      });
      await mapLimit(removedIds, APPLY_CONCURRENCY, async (id) => {
        await removePlaidTransaction(id);
      });
      added += addedTxns.length;
      modified += modifiedTxns.length;
      removed += removedIds.length;

      cursor = res.next_cursor ?? cursor;
      if (!res.has_more) break;
    }

    // Cursor is saved only after every page has been applied.
    await noteTxnMonths(months);
    await updateItem('ITEM', itemId, { cursor: cursor ?? null });
    return { itemId, ok: true, added, modified, removed };
  } catch (e) {
    return {
      itemId,
      ok: false,
      error: e instanceof Error ? e.message : 'sync failed',
    };
  } finally {
    await releaseLock(itemId).catch(() => {});
  }
}

// ---------- reads ----------

export interface TxnQuery {
  month?: string;
  /** Explicit month partitions to search (YYYY-MM), e.g. batched search. */
  months?: string[];
  q?: string;
  accountId?: string;
  categoryId?: string;
  group?: string;
  pending?: string;
  ignored?: string;
  review?: string;
  limit?: number;
}

function toApi(rec: Record<string, unknown>) {
  const { PK: _pk, SK: _sk, ...rest } = rec;
  return rest;
}

function inCategory(
  rec: Record<string, unknown>,
  categoryId: string,
): boolean {
  if (rec.categoryId === categoryId) return true;
  const splits = rec.splits as { categoryId?: string }[] | undefined;
  return Array.isArray(splits) && splits.some((s) => s.categoryId === categoryId);
}

function matchesQuery(
  rec: Record<string, unknown>,
  q: TxnQuery,
  groupIds?: Set<string> | null,
) {
  if (q.accountId && rec.accountId !== q.accountId) return false;
  if (q.categoryId && !inCategory(rec, q.categoryId)) return false;
  if (groupIds) {
    const splits = rec.splits as { categoryId?: string }[] | undefined;
    const ids = [rec.categoryId as string, ...(splits ?? []).map((s) => s.categoryId ?? '')];
    if (!ids.some((id) => groupIds.has(id))) return false;
  }
  if (q.pending === '1' && rec.pending !== true) return false;
  if (q.pending === '0' && rec.pending === true) return false;
  if (q.ignored === '1' && rec.ignore === 'none') return false;
  if (q.ignored === 'budget' && rec.ignore !== 'budget') return false;
  if (q.ignored === 'everything' && rec.ignore !== 'everything') return false;
  if (
    q.review === '1' &&
    (rec.reviewed === true || rec.categoryId !== 'uncategorized')
  ) {
    return false;
  }
  if (q.q) {
    const needle = q.q.trim().toLowerCase();
    const amount = rec.amount as number;
    const amountStr = String(Math.abs(amount));
    const dollars = (Math.abs(amount) / 100).toFixed(2);
    const numeric =
      /^-?\d+(\.\d{1,2})?$/.test(needle) &&
      (Math.round(parseFloat(needle) * 100) === Math.abs(amount) ||
        amountStr.includes(needle.replace(/[^\d.]/g, '')) ||
        dollars.includes(needle));
    const textHit = [rec.name, rec.customName, rec.description, rec.note]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
    if (!textHit && !numeric) return false;
  }
  return true;
}

export async function listTransactions(q: TxnQuery) {
  let rows: Record<string, unknown>[];
  if (q.months?.length) {
    const pages = await Promise.all(
      q.months.map((m) => queryAll(txnPK(m))),
    );
    rows = pages.flat();
  } else if (q.month && q.month !== 'all') {
    rows = (await queryAll(txnPK(q.month))) as Record<string, unknown>[];
  } else {
    rows = await allTxnRows();
  }
  let groupIds: Set<string> | null = null;
  if (q.group) {
    const cats = await listCategories();
    groupIds = new Set(
      (cats as unknown as { id: string; group: string }[])
        .filter((c) => c.group === q.group)
        .map((c) => c.id),
    );
  }
  const filtered = rows
    .filter((r) => matchesQuery(r, q, groupIds))
    .sort((a, b) => String(b.SK).localeCompare(String(a.SK)));
  const limit = q.limit ?? 200;
  const out: {
    transactions: Record<string, unknown>[];
    total: number;
    months?: string[];
  } = {
    transactions: filtered.slice(0, limit).map(toApi),
    total: filtered.length,
  };
  // Batched search needs the full month list to know when it's done.
  if (q.months) {
    out.months = (await txnMonths()).sort().reverse();
  }
  return out;
}

export async function reviewCount(month?: string) {
  const rows = await listTransactions({ month, limit: 10000 });
  return rows.transactions.filter(
    (t) => t.reviewed !== true && t.categoryId === 'uncategorized',
  ).length;
}

// ---------- edits ----------

export class TxnError extends Error {}

export async function updateTransaction(
  id: string,
  body: Record<string, unknown>,
) {
  const rec = await getTxnById(id);
  if (!rec) throw new TxnError('Transaction not found');

  const userEdited = new Set<string>(
    (rec.userEdited as string[] | undefined) ?? [],
  );
  const set = (field: EditableField, value: unknown) => {
    rec[field] = value;
    userEdited.add(field);
  };

  if (body.name !== undefined) {
    const v = String(body.name ?? '').trim();
    set('customName', v === '' ? null : v);
  }
  if (body.categoryId !== undefined) {
    const v = String(body.categoryId ?? '');
    const valid =
      SEED_CATEGORIES.some((c) => c.id === v) ||
      (await queryAll('CAT')).some((c) => c.id === v);
    if (!valid) throw new TxnError('Unknown category');
    set('categoryId', v);
  }
  if (body.note !== undefined) set('note', body.note ? String(body.note) : null);
  if (body.tags !== undefined) {
    set(
      'tags',
      Array.isArray(body.tags) ? body.tags.map(String).slice(0, 20) : [],
    );
  }
  if (body.ignore !== undefined) {
    const v = String(body.ignore);
    if (!['none', 'budget', 'everything'].includes(v)) {
      throw new TxnError('ignore must be none, budget or everything');
    }
    set('ignore', v);
  }
  if (body.taxDeductible !== undefined) {
    set('taxDeductible', body.taxDeductible === true);
  }
  if (body.reviewed !== undefined) {
    set('reviewed', body.reviewed === true);
  }
  if (body.date !== undefined) {
    const v = String(body.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      throw new TxnError('date must be YYYY-MM-DD');
    }
    set('date', v);
    rec.month = monthOf(v);
  }

  rec.userEdited = [...userEdited];
  rec.updatedAt = now();
  await writeTxn(rec);
  await noteTxnMonths([rec.month as string]);
  return toApi(rec);
}

export async function createManualTransaction(body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim();
  if (!name) throw new TxnError('name is required');
  const date =
    typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date
      : todayNY();
  let amountCents: number;
  if (typeof body.amountCents === 'number') {
    amountCents = Math.round(body.amountCents);
  } else if (typeof body.amount === 'number') {
    amountCents = Math.round(body.amount * 100);
  } else {
    throw new TxnError('amount is required');
  }
  if (!Number.isFinite(amountCents) || amountCents === 0) {
    throw new TxnError('amount must be a non-zero number');
  }
  const categoryId = String(body.categoryId ?? 'uncategorized');
  const id = `m-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const month = monthOf(date);
  const rec = {
    PK: txnPK(month),
    SK: txnSK(date, id),
    id,
    month,
    date,
    accountId: typeof body.accountId === 'string' ? body.accountId : null,
    amount: amountCents,
    name,
    merchantName: null,
    description: null,
    plaidCategory: null,
    categoryId,
    note: body.note ? String(body.note) : null,
    tags: [],
    ignore: 'none',
    taxDeductible: false,
    reviewed: true,
    pending: false,
    pendingTransactionId: null,
    source: 'manual',
    userEdited: [...EDITABLE_FIELDS],
    createdAt: now(),
    updatedAt: now(),
  };
  await writeTxn(rec);
  await noteTxnMonths([month]);
  return toApi(rec);
}

export async function deleteTransaction(id: string) {
  const rec = await getTxnById(id);
  if (!rec) throw new TxnError('Transaction not found');
  if (rec.source !== 'manual' && rec.source !== 'import') {
    throw new TxnError('Only manual and imported transactions can be deleted');
  }
  await deleteTxnRecord(rec.month as string, rec.date as string, id);
  return { ok: true };
}

export interface SplitPart {
  categoryId: string;
  amount: number; // integer cents, same sign convention as the transaction
}

export async function putSplits(id: string, splits: unknown) {
  const rec = await getTxnById(id);
  if (!rec) throw new TxnError('Transaction not found');
  if (!Array.isArray(splits)) {
    throw new TxnError('splits must be an array');
  }
  if (splits.length === 0) {
    // Empty array clears the split.
    const userEdited = new Set<string>(
      (rec.userEdited as string[] | undefined) ?? [],
    );
    userEdited.add('splits');
    userEdited.add('categoryId');
    rec.categoryId = 'uncategorized';
    delete rec.splits;
    rec.userEdited = [...userEdited];
    rec.updatedAt = now();
    await putItem(rec);
    return toApi(rec);
  }
  if (splits.length > 10) {
    throw new TxnError('splits must have 1-10 rows');
  }
  const parts: SplitPart[] = [];
  const customCats = await queryAll('CAT');
  const validCategories = new Set(
    SEED_CATEGORIES.map((c) => c.id).concat(customCats.map((c) => c.SK as string)),
  );
  for (const s of splits as Record<string, unknown>[]) {
    const categoryId = String(s?.categoryId ?? '');
    const amount = Math.round(Number(s?.amount));
    if (categoryId === 'split') {
      throw new TxnError('Cannot split into the Split category');
    }
    if (!validCategories.has(categoryId)) {
      throw new TxnError('Unknown split category');
    }
    if (!Number.isFinite(amount) || amount === 0) {
      throw new TxnError('split amounts must be non-zero');
    }
    parts.push({ categoryId, amount });
  }
  const total = parts.reduce((t, p) => t + p.amount, 0);
  if (total !== (rec.amount as number)) {
    throw new TxnError(
      `splits must total the transaction amount (${((rec.amount as number) / 100).toFixed(2)})`,
    );
  }
  const userEdited = new Set<string>(
    (rec.userEdited as string[] | undefined) ?? [],
  );
  userEdited.add('splits');
  userEdited.add('categoryId');
  rec.categoryId = 'split';
  rec.splits = parts;
  rec.userEdited = [...userEdited];
  rec.updatedAt = now();
  await putItem(rec);
  return toApi(rec);
}

export async function applyRuleToPast(ruleId: string) {
  const rule = await getRule(ruleId);
  if (!rule) throw new TxnError('Rule not found');
  const all = await scanAll();
  const rows = all.filter((r) =>
    typeof r.PK === 'string' && r.PK.startsWith('TXN#'),
  ) as Record<string, unknown>[];
  let matched = 0;
  let updated = 0;
  for (const row of rows) {
    if (!ruleMatches(rule, row)) continue;
    matched++;
    const updates = ruleUpdatesFor(rule, row);
    if (!updates) continue;
    await updateItem(row.PK as string, row.SK as string, {
      ...updates,
      updatedAt: now(),
    });
    updated++;
  }
  return { matched, updated };
}

export { listCategories } from './categories.js';
