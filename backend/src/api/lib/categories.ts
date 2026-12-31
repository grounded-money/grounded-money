export type CategoryGroup = 'bills' | 'spending' | 'income' | 'excluded';

export interface Category {
  id: string;
  name: string;
  group: CategoryGroup;
  icon: string;
  color: string;
  /** Irregular-expense fund: monthly contribution accrues into `saved`. */
  fund?: boolean;
  /** 'manual' = fixed monthly; 'auto' = derived from the linked bill. */
  fundMode?: 'manual' | 'auto';
  /** Fund target and monthly contribution, integer cents. */
  fundTarget?: number | null;
  fundMonthly?: number | null;
  /** First month (YYYY-MM) contributions count toward the fund. */
  fundStart?: string | null;
  /** When true, budget alerts and digest "over budget" skip this category. */
  alertsMuted?: boolean;
  /** Hidden (deleted) categories are excluded from pickers and budgets. */
  hidden?: boolean;
}

const c = (
  id: string,
  name: string,
  group: CategoryGroup,
  icon: string,
  color: string,
): Category => ({ id, name, group, icon, color });

export const SEED_CATEGORIES: Category[] = [
  c('bills-utilities', 'Bills and Utilities', 'bills', 'receipt', '#F0B54D'),
  c('auto-transport', 'Auto and Transport', 'spending', 'car', '#5CC8B2'),
  c('car-maintenance', 'Car Maintenance', 'spending', 'wrench', '#8FA8FF'),
  c('charitable', 'Charitable Donations', 'spending', 'heart-handshake', '#93D177'),
  c('dining', 'Dining and Drinks', 'spending', 'utensils', '#F28B82'),
  c('family-care', 'Family Care', 'spending', 'baby', '#C9A7F5'),
  c('gifts', 'Gifts', 'spending', 'gift', '#F5C26B'),
  c('groceries', 'Groceries', 'spending', 'shopping-basket', '#93D177'),
  c('health-wellness', 'Health and Wellness', 'spending', 'heart-pulse', '#F28B82'),
  c('home-garden', 'Home and Garden', 'spending', 'home', '#A3B5AD'),
  c('house-supplies', 'House Supplies', 'spending', 'package', '#8FA8FF'),
  c('medical', 'Medical', 'spending', 'stethoscope', '#F28B82'),
  c('prepping', 'Prepping', 'spending', 'tent', '#93D177'),
  c('shopping', 'Shopping', 'spending', 'shopping-bag', '#C9A7F5'),
  c('fun-money', "Ben's Fun Money", 'spending', 'gamepad-2', '#F5C26B'),
  c('fun-money-2', "Kathryn's Fun Money", 'spending', 'music', '#8FA8FF'),
  c('income', 'Income', 'income', 'banknote', '#93D177'),
  c('uncategorized', 'Uncategorized', 'spending', 'tag', '#A3B5AD'),
  c('transfers', 'Transfers', 'excluded', 'arrow-left-right', '#4A6B86'),
  c('card-payments', 'Card Payments', 'excluded', 'credit-card', '#4A6B86'),
  c('reimbursements', 'Reimbursements', 'excluded', 'undo-2', '#4A6B86'),
  c('split', 'Split', 'excluded', 'split', '#8FA8FF'),
];

const PFC_MAP: Record<string, string> = {
  FOOD_AND_DRINK: 'dining',
  TRANSPORTATION: 'auto-transport',
  TRAVEL: 'auto-transport',
  SHOPPING: 'shopping',
  ENTERTAINMENT: 'fun-money',
  PERSONAL_CARE: 'health-wellness',
  MEDICAL: 'medical',
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'home-garden',
  GOVERNMENT_AND_NON_PROFIT: 'charitable',
  INCOME: 'income',
  LOAN_PAYMENTS: 'bills-utilities',
  BANK_FEES: 'bills-utilities',
  RENT_AND_UTILITIES: 'bills-utilities',
  TRANSFER_IN: 'transfers',
  TRANSFER_OUT: 'transfers',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'card-payments',
};

export function categoryIdForPfc(primary: string | null | undefined): string {
  if (!primary) return 'uncategorized';
  return PFC_MAP[primary] ?? 'uncategorized';
}

export const CATEGORY_GROUP_LABELS: Record<CategoryGroup, string> = {
  bills: 'Bills',
  spending: 'Spending',
  income: 'Income',
  excluded: 'Excluded',
};

// ---------- category CRUD ----------

import { randomBytes } from 'node:crypto';
import { deleteItem, getItem, putItem, queryAll, scanAll, updateItem } from './db.js';
import { TABLE_NAME } from './aws.js';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from './aws.js';

export class CategoryError extends Error {}

const GROUPS: CategoryGroup[] = ['bills', 'spending', 'income', 'excluded'];
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function checkColor(v: unknown) {
  if (typeof v === 'string' && !COLOR_RE.test(v)) {
    throw new CategoryError('color must be a #rrggbb hex value');
  }
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function isSeedCategory(id: string) {
  return SEED_CATEGORIES.some((c) => c.id === id);
}

const FUND_KEYS = [
  'fund',
  'fundMode',
  'fundTarget',
  'fundMonthly',
  'fundStart',
] as const;

function fundFields(v: unknown): Partial<Category> {
  const o = v as Record<string, unknown> | undefined;
  if (!o) return {};
  const out: Partial<Category> = {};
  for (const k of FUND_KEYS) {
    if (o[k] !== undefined) (out as Record<string, unknown>)[k] = o[k];
  }
  return out;
}

const FUND_MONTH_RE = /^\d{4}-\d{2}$/;

/** Validate fund fields from a request body; returns normalized updates. */
export function checkFundFields(body: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  const cents = (v: unknown, field: string) => {
    if (v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isInteger(n) || n < 0) {
      throw new CategoryError(`${field} must be a non-negative integer (cents)`);
    }
    return n;
  };
  if (body.fundTarget !== undefined) {
    out.fundTarget = cents(body.fundTarget, 'fundTarget');
  }
  if (body.fundMonthly !== undefined) {
    out.fundMonthly = cents(body.fundMonthly, 'fundMonthly');
  }
  if (body.fundMode !== undefined) {
    const v = String(body.fundMode);
    if (v !== 'manual' && v !== 'auto') {
      throw new CategoryError('fundMode must be manual or auto');
    }
    out.fundMode = v;
  }
  if (body.fundStart !== undefined) {
    if (body.fundStart === null || body.fundStart === '') {
      out.fundStart = null;
    } else if (
      typeof body.fundStart === 'string' &&
      FUND_MONTH_RE.test(body.fundStart)
    ) {
      out.fundStart = body.fundStart;
    } else {
      throw new CategoryError('fundStart must be YYYY-MM');
    }
  }
  return out;
}

export async function listCategories(): Promise<Category[]> {
  const [custom, overrides] = await Promise.all([
    queryAll('CAT'),
    queryAll('CATOVERRIDE'),
  ]);
  const ov = new Map(
    overrides.map((o) => [o.SK as string, o] as const),
  );
  const seeds = SEED_CATEGORIES.map((c) => {
    const o = ov.get(c.id) as
      | (Partial<Category> & { hidden?: boolean })
      | undefined;
    return {
      ...c,
      name: o?.name ?? c.name,
      group: o?.group ?? c.group,
      icon: o?.icon ?? c.icon,
      color: o?.color ?? c.color,
      hidden: o?.hidden === true,
      alertsMuted: o?.alertsMuted === true,
      ...fundFields(o),
    };
  });
  return [
    // Older records may still carry a `custom` flag — drop it so created
    // categories are indistinguishable from seeds.
    ...(custom as unknown as (Category & { custom?: unknown })[]).map(
      ({ custom: _c, ...rest }) => rest as Category,
    ),
    ...seeds,
  ];
}

export async function createCategory(body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim();
  if (!name) throw new CategoryError('name is required');
  const group = String(body.group ?? 'spending') as CategoryGroup;
  if (!GROUPS.includes(group)) throw new CategoryError('invalid group');
  checkColor(body.color);
  let id = slugify(name) || `cat-${randomBytes(3).toString('hex')}`;
  if (isSeedCategory(id) || (await getItem('CAT', id))) {
    id = `${id}-${randomBytes(2).toString('hex')}`;
  }
  const rec = {
    PK: 'CAT',
    SK: id,
    id,
    name,
    group,
    icon: typeof body.icon === 'string' ? body.icon : 'tag',
    color: typeof body.color === 'string' ? body.color : '#5CC8B2',
    hidden: false,
    ...(body.fund === true ? { fund: true, ...checkFundFields(body) } : {}),
    createdAt: new Date().toISOString(),
  };
  await putItem(rec);
  const { PK: _p, SK: _s, ...rest } = rec;
  return rest;
}

export async function updateCategory(id: string, body: Record<string, unknown>) {
  const custom = await getItem('CAT', id);
  const seed = isSeedCategory(id);
  if (!custom && !seed) throw new CategoryError('Category not found');

  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const v = String(body.name ?? '').trim();
    if (v) updates.name = v;
  }
  if (body.hidden !== undefined) updates.hidden = body.hidden === true;
  if (body.alertsMuted !== undefined) {
    updates.alertsMuted = body.alertsMuted === true;
  }
  if (body.icon !== undefined && typeof body.icon === 'string') {
    updates.icon = body.icon;
  }
  if (body.color !== undefined) {
    checkColor(body.color);
    if (typeof body.color === 'string') updates.color = body.color;
  }
  if (body.group !== undefined && GROUPS.includes(body.group as CategoryGroup)) {
    updates.group = body.group;
  }
  if (body.fund !== undefined) updates.fund = body.fund === true;
  Object.assign(updates, checkFundFields(body));
  // Turning a fund off clears its fund fields.
  if (updates.fund === false) {
    updates.fundMode = 'manual';
    updates.fundTarget = null;
    updates.fundMonthly = null;
    updates.fundStart = null;
  }
  // Auto funds derive their contribution from a single linked bill.
  if (updates.fundMode === 'auto') {
    const recs = await queryAll('RECUR');
    const linked = recs.filter(
      (r) => r.fundCategoryId === id && r.dismissed !== true,
    );
    if (linked.length > 1) {
      throw new CategoryError(
        'Auto funds can link to only one bill — unlink bills first',
      );
    }
  }

  if (custom) {
    await updateItem('CAT', id, { ...updates, updatedAt: new Date().toISOString() });
  } else {
    // Seed categories get an override record; untouched fields keep defaults.
    const existing = (await getItem('CATOVERRIDE', id)) ?? {};
    await putItem({
      PK: 'CATOVERRIDE',
      SK: id,
      ...(existing as Record<string, unknown>),
      ...updates,
      updatedAt: new Date().toISOString(),
    });
  }
  return { ok: true };
}

export async function deleteCategory(id: string, reassignTo: string) {
  const custom = await getItem('CAT', id);
  const seed = isSeedCategory(id);
  if (!custom && !seed) {
    throw new CategoryError('Category not found');
  }
  if (id === reassignTo) {
    throw new CategoryError('Choose a different category for its transactions');
  }
  const target = await getItem('CAT', reassignTo);
  const targetSeed = isSeedCategory(reassignTo);
  if (!target && !targetSeed) {
    throw new CategoryError('Choose a category for its transactions');
  }
  // Reassign every transaction using this category — including split parts.
  const all = await scanAll();
  let moved = 0;
  for (const row of all) {
    if (typeof row.PK !== 'string' || !row.PK.startsWith('TXN#')) continue;
    const splits = row.splits as
      | { categoryId?: string; amount?: number }[]
      | undefined;
    const splitHit = splits?.some((s) => s.categoryId === id) ?? false;
    if (row.categoryId !== id && !splitHit) continue;
    if (splitHit) {
      // Splits can't be patched in place — rewrite the whole record.
      await putItem({
        ...row,
        categoryId: row.categoryId === id ? reassignTo : row.categoryId,
        splits: splits!.map((s) => ({
          ...s,
          categoryId: s.categoryId === id ? reassignTo : s.categoryId,
        })),
        updatedAt: new Date().toISOString(),
      });
    } else {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { PK: row.PK, SK: row.SK },
          UpdateExpression: 'SET categoryId = :c',
          ExpressionAttributeValues: { ':c': reassignTo },
        }),
      );
    }
    moved++;
  }
  // Bills pointing at this fund must not dangle.
  const recs = await queryAll('RECUR');
  for (const r of recs) {
    if (r.fundCategoryId !== id) continue;
    const rest = { ...(r as Record<string, unknown>) };
    delete rest.fundCategoryId;
    await putItem(rest);
  }
  if (custom) {
    await deleteItem('CAT', id);
  } else {
    // Seed categories live in code — deleting writes a hidden override.
    const existing = (await getItem('CATOVERRIDE', id)) ?? {};
    await putItem({
      PK: 'CATOVERRIDE',
      SK: id,
      ...(existing as Record<string, unknown>),
      hidden: true,
      updatedAt: new Date().toISOString(),
    });
  }
  return { ok: true, moved };
}
