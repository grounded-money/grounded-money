import { randomBytes } from 'node:crypto';
import { deleteItem, getItem, putItem, queryAll, updateItem } from './db.js';

/**
 * Goals: savings targets with a manual saved amount or one linked account.
 *
 * Records live in the GOAL partition (SK = id). Money is integer cents.
 * The daily SNAP#YYYY records carry a `goals` map (goalId -> saved cents)
 * written by sync, which feeds the actual-vs-plan chart; the live value
 * always wins for today so manual edits show immediately.
 */

export class GoalError extends Error {}

const GOAL_PK = 'GOAL';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type SavedSource = 'manual' | 'account';

export interface GoalRecord {
  PK: string;
  SK: string;
  id: string;
  name: string;
  target: number; // cents
  startDate: string; // YYYY-MM-DD
  targetDate: string; // YYYY-MM-DD
  savedSource: SavedSource;
  savedAmount: number | null; // cents, manual source only
  accountId: string | null; // ACCT SK, account source only
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

function todayNY() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function now() {
  return new Date().toISOString();
}

function parseDate(d: string) {
  const [y, m, dd] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, dd);
}

function daysBetween(from: string, to: string) {
  return Math.round((parseDate(to) - parseDate(from)) / 86400000);
}

/** Whole calendar months from `today` (YYYY-MM-DD) to the target month. */
export function monthsLeft(today: string, targetDate: string) {
  const [y1, m1] = today.slice(0, 7).split('-').map(Number);
  const [y2, m2] = targetDate.slice(0, 7).split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

/** Linear planned savings on `date` for a goal starting at 0 on startDate. */
export function plannedSaved(
  target: number,
  startDate: string,
  targetDate: string,
  date: string,
) {
  const total = daysBetween(startDate, targetDate);
  if (total <= 0) return target;
  const frac = Math.min(1, Math.max(0, daysBetween(startDate, date) / total));
  return Math.round(target * frac);
}

export interface GoalMath {
  saved: number;
  toGo: number;
  neededPerMonth: number;
  plannedSaved: number;
  behindBy: number;
  onTrack: boolean;
}

export function goalMath(
  g: Pick<GoalRecord, 'target' | 'startDate' | 'targetDate'>,
  saved: number,
  today: string,
): GoalMath {
  const toGo = g.target - saved;
  const left = monthsLeft(today, g.targetDate);
  const neededPerMonth =
    left > 0 ? Math.max(0, Math.ceil(toGo / left)) : Math.max(0, toGo);
  const planned = plannedSaved(g.target, g.startDate, g.targetDate, today);
  const behindBy = Math.max(0, planned - saved);
  return {
    saved,
    toGo,
    neededPerMonth,
    plannedSaved: planned,
    behindBy,
    onTrack: behindBy === 0,
  };
}

// ---------- records ----------

async function listRecords(): Promise<GoalRecord[]> {
  const rows = await queryAll(GOAL_PK);
  return rows.filter(
    (r) => typeof r.SK === 'string' && !r.SK.startsWith('#'),
  ) as unknown as GoalRecord[];
}

async function accountMap() {
  const rows = await queryAll('ACCT');
  const map = new Map<string, Record<string, unknown>>();
  for (const a of rows) {
    if (typeof a.SK === 'string') map.set(a.SK, a);
  }
  return map;
}

/** Saved cents for one goal given the account table. */
export function savedForGoal(
  g: Pick<GoalRecord, 'savedSource' | 'savedAmount' | 'accountId'>,
  accounts: Map<string, Record<string, unknown>>,
) {
  if (g.savedSource === 'account' && g.accountId) {
    const a = accounts.get(g.accountId);
    const current = a?.current;
    if (typeof current === 'number' && Number.isFinite(current)) {
      return Math.round(current * 100);
    }
  }
  return g.savedAmount ?? 0;
}

/** goalId -> saved cents, for the daily snapshot record. */
export async function goalSavedMap(
  accounts: Record<string, unknown>[],
): Promise<Record<string, number>> {
  const goals = await listRecords();
  if (goals.length === 0) return {};
  const byId = new Map(accounts.map((a) => [a.SK as string, a]));
  const out: Record<string, number> = {};
  for (const g of goals) {
    out[g.id] = savedForGoal(g, byId);
  }
  return out;
}

// ---------- series ----------

/**
 * Actual saved over time: SNAP#YYYY `goals` maps plus today's live value
 * (which always wins so edits show up without waiting for a sync).
 */
async function goalSeries(
  goals: GoalRecord[],
  savedById: Map<string, number>,
  today: string,
) {
  const startYear = Math.min(...goals.map((g) => Number(g.startDate.slice(0, 4))));
  const endYear = Number(today.slice(0, 4));
  // goalId -> date -> saved
  const points = new Map<string, Map<string, number>>();
  for (let y = startYear; y <= endYear; y++) {
    const rows = await queryAll(`SNAP#${y}`);
    for (const r of rows) {
      const date = r.SK as string;
      const gm = r.goals as Record<string, number> | undefined;
      if (!gm || typeof gm !== 'object') continue;
      for (const g of goals) {
        const v = gm[g.id];
        if (typeof v === 'number' && Number.isFinite(v)) {
          const m = points.get(g.id) ?? new Map<string, number>();
          m.set(date, v);
          points.set(g.id, m);
        }
      }
    }
  }
  return new Map(
    goals.map((g) => {
      const m = points.get(g.id) ?? new Map<string, number>();
      m.set(today, savedById.get(g.id) ?? 0);
      const series = [...m.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, saved]) => ({ date, saved }));
      return [g.id, series] as const;
    }),
  );
}

function toApi(
  g: GoalRecord,
  saved: number,
  today: string,
  accountName: string | null,
  series: { date: string; saved: number }[],
) {
  const math = goalMath(g, saved, today);
  const { PK: _pk, SK: _sk, ...rest } = g;
  return {
    ...rest,
    accountName,
    ...math,
    series,
  };
}

export async function listGoals() {
  const today = todayNY();
  const goals = await listRecords();
  if (goals.length === 0) return { goals: [] };

  const needsAccounts = goals.some(
    (g) => g.savedSource === 'account' && g.accountId,
  );
  const accounts = needsAccounts ? await accountMap() : new Map<string, Record<string, unknown>>();
  const savedById = new Map(goals.map((g) => [g.id, savedForGoal(g, accounts)]));
  const realSeries = await goalSeries(goals, savedById, today);

  return {
    goals: goals.map((g) => {
      const acct = g.accountId ? accounts.get(g.accountId) : undefined;
      const accountName =
        (acct?.nickname as string) ?? (acct?.name as string) ?? null;
      return toApi(
        g,
        savedById.get(g.id) ?? 0,
        today,
        accountName,
        realSeries.get(g.id) ?? [],
      );
    }),
  };
}

// ---------- writes ----------

function optDate(v: unknown, field: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v);
  if (!DATE_RE.test(s)) throw new GoalError(`${field} must be YYYY-MM-DD`);
  return s;
}

/** Dollars -> cents; null/'' -> null; rejects negatives. */
function dollarsToCents(v: unknown, field: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) {
    throw new GoalError(`${field} must be a non-negative number`);
  }
  return Math.round(n * 100);
}

/** Accepts `xCents` (integer cents) or `x` (dollars). */
function moneyField(
  body: Record<string, unknown>,
  dollarsKey: string,
  centsKey: string,
  field: string,
): number | null | undefined {
  if (body[centsKey] !== undefined) {
    const n = Number(body[centsKey]);
    if (!Number.isInteger(n) || n < 0) {
      throw new GoalError(`${field} must be a non-negative integer (cents)`);
    }
    return n;
  }
  if (body[dollarsKey] !== undefined) {
    return dollarsToCents(body[dollarsKey], field);
  }
  return undefined;
}

function checkColor(v: unknown) {
  if (typeof v === 'string' && !/^#[0-9a-fA-F]{6}$/.test(v)) {
    throw new GoalError('color must be a #rrggbb hex value');
  }
}

async function validateAccountId(v: unknown): Promise<string | null> {
  if (v === undefined || v === null || v === '') return null;
  const id = String(v);
  const rec = await getItem('ACCT', id);
  if (!rec) throw new GoalError('Unknown account');
  return id;
}

export async function createGoal(body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim();
  if (!name || name.length > 80) {
    throw new GoalError('name is required (max 80 characters)');
  }
  const target = moneyField(body, 'target', 'targetCents', 'target');
  if (target === null || target === undefined || target <= 0) {
    throw new GoalError('target must be a positive amount');
  }
  const startDate = optDate(body.startDate, 'startDate') ?? todayNY();
  const targetDate = optDate(body.targetDate, 'targetDate');
  if (!targetDate) throw new GoalError('targetDate is required');
  if (targetDate < startDate) {
    throw new GoalError('targetDate must be on or after startDate');
  }
  const savedSource: SavedSource =
    body.savedSource === 'account' ? 'account' : 'manual';
  const accountId =
    savedSource === 'account' ? await validateAccountId(body.accountId) : null;
  const savedAmount =
    moneyField(body, 'savedAmount', 'savedCents', 'savedAmount') ?? 0;
  checkColor(body.color);

  const id = `g-${randomBytes(4).toString('hex')}`;
  const rec: GoalRecord = {
    PK: GOAL_PK,
    SK: id,
    id,
    name,
    target,
    startDate,
    targetDate,
    savedSource,
    savedAmount: savedSource === 'manual' ? savedAmount : null,
    accountId,
    color: typeof body.color === 'string' ? body.color : null,
    createdAt: now(),
    updatedAt: now(),
  };
  await putItem(rec as unknown as Record<string, unknown>);
  return listGoals();
}

export async function updateGoal(id: string, body: Record<string, unknown>) {
  const existing = await getItem(GOAL_PK, id);
  if (!existing) throw new GoalError('Goal not found');
  const g = existing as unknown as GoalRecord;

  const updates: Record<string, unknown> = { updatedAt: now() };

  if (body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 80) {
      throw new GoalError('name is required (max 80 characters)');
    }
    updates.name = name;
  }
  const target = moneyField(body, 'target', 'targetCents', 'target');
  if (target !== undefined) {
    if (target === null || target <= 0) {
      throw new GoalError('target must be a positive amount');
    }
    updates.target = target;
  }
  const startDate = optDate(body.startDate, 'startDate');
  if (startDate !== null) updates.startDate = startDate;
  const targetDate = optDate(body.targetDate, 'targetDate');
  if (targetDate !== null) updates.targetDate = targetDate;

  const nextStart = (updates.startDate as string | undefined) ?? g.startDate;
  const nextTarget = (updates.targetDate as string | undefined) ?? g.targetDate;
  if (nextTarget < nextStart) {
    throw new GoalError('targetDate must be on or after startDate');
  }

  if (body.savedSource !== undefined) {
    const src = body.savedSource === 'account' ? 'account' : 'manual';
    updates.savedSource = src;
    if (src === 'manual') {
      updates.accountId = null;
      updates.savedAmount = g.savedAmount ?? 0;
    } else {
      updates.savedAmount = null;
      updates.accountId = await validateAccountId(body.accountId ?? g.accountId);
      if (!updates.accountId) {
        throw new GoalError('accountId is required for account savings');
      }
    }
  } else if (body.accountId !== undefined && g.savedSource === 'account') {
    updates.accountId = await validateAccountId(body.accountId);
    if (!updates.accountId) {
      throw new GoalError('accountId cannot be empty for account savings');
    }
  }

  const savedAmount = moneyField(body, 'savedAmount', 'savedCents', 'savedAmount');
  if (savedAmount !== undefined) {
    if (savedAmount === null) {
      throw new GoalError('savedAmount must be a non-negative number');
    }
    updates.savedAmount = savedAmount;
  }

  if (body.color !== undefined) {
    checkColor(body.color);
    updates.color = typeof body.color === 'string' ? body.color : null;
  }

  await updateItem(GOAL_PK, id, updates);
  return listGoals();
}

export async function deleteGoal(id: string) {
  const existing = await getItem(GOAL_PK, id);
  if (!existing) throw new GoalError('Goal not found');
  await deleteItem(GOAL_PK, id);
  return { ok: true };
}
