import { randomBytes } from 'node:crypto';
import { deleteItem, getItem, putItem, queryAll } from './db.js';
import { SEED_CATEGORIES } from './categories.js';

export interface RuleActions {
  categoryId?: string;
  customName?: string;
  addTags?: string[];
  ignore?: 'none' | 'budget' | 'everything';
}

export interface Rule {
  PK: string;
  SK: string;
  id: string;
  match: 'contains' | 'exact';
  text: string;
  actions: RuleActions;
  enabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export class RuleError extends Error {}

function pad(n: number) {
  return String(n).padStart(6, '0');
}

function ruleSK(priority: number, id: string) {
  return `${pad(priority)}#${id}`;
}

function toApi(r: Rule) {
  const { PK: _p, SK: _s, ...rest } = r;
  return rest;
}

export async function listRules(): Promise<Omit<Rule, 'PK' | 'SK'>[]> {
  const rows = (await queryAll('RULE')) as unknown as Rule[];
  return rows.sort((a, b) => a.SK.localeCompare(b.SK)).map(toApi);
}

export async function getRule(id: string): Promise<Rule | null> {
  const rows = (await queryAll('RULE')) as unknown as Rule[];
  return rows.find((r) => r.id === id) ?? null;
}

export async function listEnabledRules(): Promise<Rule[]> {
  const rows = (await queryAll('RULE')) as unknown as Rule[];
  return rows
    .filter((r) => r.enabled)
    .sort((a, b) => a.SK.localeCompare(b.SK));
}

async function validateActions(actions: unknown): Promise<RuleActions> {
  if (actions === undefined || actions === null) return {};
  if (typeof actions !== 'object') throw new RuleError('invalid actions');
  const a = actions as Record<string, unknown>;
  const out: RuleActions = {};
  if (a.categoryId !== undefined) {
    const v = String(a.categoryId);
    if (!v) throw new RuleError('invalid category');
    const isSeed = SEED_CATEGORIES.some((c) => c.id === v);
    if (!isSeed && !(await getItem('CAT', v))) {
      throw new RuleError('Unknown category');
    }
    out.categoryId = v;
  }
  if (a.customName !== undefined) out.customName = String(a.customName);
  if (a.addTags !== undefined) {
    out.addTags = Array.isArray(a.addTags)
      ? a.addTags.map(String).slice(0, 20)
      : [];
  }
  if (a.ignore !== undefined) {
    const v = String(a.ignore);
    if (!['none', 'budget', 'everything'].includes(v)) {
      throw new RuleError('ignore must be none, budget or everything');
    }
    out.ignore = v as RuleActions['ignore'];
  }
  return out;
}

export function ruleMatches(
  rule: Pick<Rule, 'match' | 'text'>,
  txn: {
    name?: unknown;
    merchantName?: unknown;
    customName?: unknown;
    description?: unknown;
  },
): boolean {
  const needle = rule.text.trim().toLowerCase();
  if (!needle) return false;
  const fields = [txn.name, txn.merchantName, txn.customName].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  if (rule.match === 'exact') {
    return fields.some((f) => f.trim().toLowerCase() === needle);
  }
  const hay = fields.join(' ').toLowerCase();
  return hay.includes(needle);
}

export async function createRule(body: Record<string, unknown>) {
  const text = String(body.text ?? '').trim();
  if (!text) throw new RuleError('text is required');
  const match = body.match === 'exact' ? 'exact' : 'contains';
  const actions = await validateActions(body.actions);
  if (Object.keys(actions).length === 0) {
    throw new RuleError('at least one action is required');
  }
  const existing = (await queryAll('RULE')) as unknown as Rule[];
  const priority =
    typeof body.priority === 'number'
      ? body.priority
      : Math.max(0, ...existing.map((r) => r.priority)) + 10 || 10;
  const id = `r-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const rec: Rule = {
    PK: 'RULE',
    SK: ruleSK(priority, id),
    id,
    match,
    text,
    actions,
    enabled: true,
    priority,
    createdAt: now,
    updatedAt: now,
  };
  await putItem(rec as unknown as Record<string, unknown>);
  return toApi(rec);
}

export async function updateRule(id: string, body: Record<string, unknown>) {
  const rule = await getRule(id);
  if (!rule) throw new RuleError('Rule not found');
  const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (body.text !== undefined) {
    const v = String(body.text ?? '').trim();
    if (!v) throw new RuleError('text is required');
    updates.text = v;
  }
  if (body.match !== undefined) {
    if (!['contains', 'exact'].includes(String(body.match))) {
      throw new RuleError('match must be contains or exact');
    }
    updates.match = body.match;
  }
  if (body.enabled !== undefined) updates.enabled = body.enabled === true;
  if (body.actions !== undefined) updates.actions = await validateActions(body.actions);
  if (body.priority !== undefined && typeof body.priority === 'number') {
    updates.priority = body.priority;
  }

  const newPriority = (updates.priority as number | undefined) ?? rule.priority;
  const merged = { ...rule, ...updates } as Rule;
  // SK encodes priority, so a priority change means delete + put.
  if (newPriority !== rule.priority) {
    await deleteItem('RULE', rule.SK);
    merged.SK = ruleSK(newPriority, id);
    merged.priority = newPriority;
    await putItem(merged as unknown as Record<string, unknown>);
  } else {
    await putItem(merged as unknown as Record<string, unknown>);
  }
  return toApi(merged);
}

export async function deleteRule(id: string) {
  const rule = await getRule(id);
  if (!rule) throw new RuleError('Rule not found');
  await deleteItem('RULE', rule.SK);
  return { ok: true };
}

/**
 * Compute the transaction updates a rule would apply to one stored
 * transaction record, respecting userEdited. Returns null when the rule
 * does not match or nothing would change.
 */
export function ruleUpdatesFor(
  rule: Pick<Rule, 'match' | 'text' | 'actions' | 'enabled'>,
  txn: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!rule.enabled) return null;
  if (!ruleMatches(rule, txn)) return null;
  const userEdited = new Set<string>(
    (txn.userEdited as string[] | undefined) ?? [],
  );
  const updates: Record<string, unknown> = {};
  const a = rule.actions ?? {};
  if (a.categoryId && !userEdited.has('categoryId')) {
    updates.categoryId = a.categoryId;
  }
  if (a.customName && !userEdited.has('customName')) {
    updates.customName = a.customName;
  }
  if (a.addTags?.length && !userEdited.has('tags')) {
    const existing = new Set<string>(
      (txn.tags as string[] | undefined) ?? [],
    );
    const merged = [...existing];
    for (const t of a.addTags) {
      if (!existing.has(t)) merged.push(t);
    }
    if (merged.length !== existing.size) updates.tags = merged;
  }
  if (a.ignore && a.ignore !== 'none' && !userEdited.has('ignore')) {
    updates.ignore = a.ignore;
  }
  return Object.keys(updates).length ? updates : null;
}
