import { randomBytes } from 'node:crypto';
import { deleteItem, getItem, putItem, queryAll, updateItem } from './db.js';
import { applyCryptoPrices, normalizeSymbol, type CryptoPriceInfo } from './crypto.js';

/**
 * Net worth: assets minus credit and loan balances.
 *
 * Accounts live in the ACCT partition. Plaid-synced accounts classify by
 * `type` (depository/investment/brokerage/other = asset, credit/loan =
 * debt). Manual items (`manual: true`) carry `manualKind` plus `assetGroup`
 * or `debtKind` and always use `type: 'other'` so they never leak into the
 * Home account groups. `isHome` marks a manual asset (e.g. house value)
 * that the "Include home" switch can exclude. Balances are dollars,
 * matching the ACCT convention.
 *
 * History comes from daily SNAP#YYYY records written by sync. New snapshots
 * store totals directly; older ones only have per-account `balances`, which
 * we re-derive by type.
 */

export class NetWorthError extends Error {}

const ACCT_PK = 'ACCT';
const ITEM_PK = 'ITEM';
const COUNTER_SK = '#count';

export type AssetGroup = 'cash' | 'investments' | 'crypto' | 'other';
export type DebtKind = 'credit' | 'loan';
export type NwRange = '1M' | '3M' | '6M' | '1Y' | 'All';

export const RANGE_DAYS: Record<Exclude<NwRange, 'All'>, number> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
};

export const ASSET_GROUPS: { key: AssetGroup; label: string }[] = [
  { key: 'cash', label: 'Cash' },
  { key: 'investments', label: 'Investments' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'other', label: 'Other' },
];

export const DEBT_GROUPS: { key: DebtKind; label: string }[] = [
  { key: 'credit', label: 'Credit cards' },
  { key: 'loan', label: 'Loans' },
];

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v ? v : null;
}

export function isDebtAccount(a: Record<string, unknown>): boolean {
  if (a.manualKind === 'debt') return true;
  return a.type === 'credit' || a.type === 'loan';
}

/**
 * "Home" position: a manual item flagged `isHome`, or a Plaid mortgage
 * (loan subtype). Excluded entirely when "Include home" is off.
 */
export function isHomeItem(a: Record<string, unknown>): boolean {
  if (a.isHome === true) return true;
  return a.type === 'loan' && a.subtype === 'mortgage';
}

export function assetGroupOf(a: Record<string, unknown>): AssetGroup {
  if (a.manual === true) {
    const g = a.assetGroup;
    if (g === 'cash' || g === 'investments' || g === 'crypto' || g === 'other') {
      return g;
    }
    return 'other';
  }
  if (a.type === 'depository') return 'cash';
  if (a.type === 'investment' || a.type === 'brokerage') return 'investments';
  return 'other';
}

export function debtKindOf(a: Record<string, unknown>): DebtKind {
  if (a.manual === true && (a.debtKind === 'credit' || a.debtKind === 'loan')) {
    return a.debtKind;
  }
  return a.type === 'loan' ? 'loan' : 'credit';
}

/** Accounts that count toward net worth: visible and not opted out. */
export function nwAccounts(accounts: Record<string, unknown>[]) {
  return accounts.filter((a) => a.hidden !== true && a.inNetWorth !== false);
}

/** Headline totals for the daily snapshot record. */
export function nwTotals(accounts: Record<string, unknown>[]) {
  let assets = 0;
  let debts = 0;
  let home = 0;
  let homeDebt = 0;
  for (const a of nwAccounts(accounts)) {
    const current = num(a.current) ?? 0;
    if (isDebtAccount(a)) {
      debts += current;
      if (isHomeItem(a)) homeDebt += current;
    } else {
      assets += current;
      if (isHomeItem(a)) home += current;
    }
  }
  return { assets, debts, netWorth: assets - debts, home, homeDebt };
}

export interface NwItem {
  id: string;
  name: string;
  institution: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  current: number | null;
  available: number | null;
  limit: number | null;
  apr: number | null;
  loanOriginal: number | null;
  currency: string;
  manual: boolean;
  isHome: boolean;
  inNetWorth: boolean;
  assetGroup: AssetGroup | null;
  debtKind: DebtKind | null;
  cryptoSymbol: string | null;
  cryptoQty: number | null;
  cryptoPrice: number | null;
  pricedAt: string | null;
  itemId: string | null;
  updatedAt: string | null;
}

export interface NwGroupView {
  key: string;
  label: string;
  total: number;
  items: NwItem[];
}

export interface NwView {
  totals: {
    assets: number;
    debts: number;
    netWorth: number;
    homeValue: number;
    homeDebt: number;
  };
  assetGroups: NwGroupView[];
  debtGroups: NwGroupView[];
}

function toNwItem(
  a: Record<string, unknown>,
  institution: Map<string, string>,
): NwItem {
  const id = str(a.SK) ?? '';
  return {
    id,
    name: str(a.nickname) ?? str(a.name) ?? id,
    institution:
      str(a.itemId) != null ? (institution.get(a.itemId as string) ?? null) : null,
    mask: str(a.mask),
    type: str(a.type) ?? 'other',
    subtype: str(a.subtype),
    current: num(a.current),
    available: num(a.available),
    limit: num(a.limit),
    apr: num(a.apr),
    loanOriginal: num(a.loanOriginal),
    currency: str(a.currency) ?? 'USD',
    manual: a.manual === true,
    isHome: isHomeItem(a),
    inNetWorth: a.inNetWorth !== false,
    assetGroup: isDebtAccount(a) ? null : assetGroupOf(a),
    debtKind: isDebtAccount(a) ? debtKindOf(a) : null,
    cryptoSymbol: str(a.cryptoSymbol)?.toUpperCase() ?? null,
    cryptoQty: num(a.cryptoQty),
    cryptoPrice: num(a.cryptoPrice),
    pricedAt: str(a.pricedAt),
    itemId: str(a.itemId),
    updatedAt: str(a.updatedAt),
  };
}

/**
 * Group accounts into the net-worth view. `includeHome=false` drops home
 * items (flagged manual assets/debts and Plaid mortgages) from both totals
 * and lists.
 */
export function netWorthView(
  accounts: Record<string, unknown>[],
  institution: Map<string, string>,
  includeHome = true,
): NwView {
  const assetMap = new Map<AssetGroup, NwItem[]>();
  const debtMap = new Map<DebtKind, NwItem[]>();
  let assets = 0;
  let debts = 0;
  let homeValue = 0;
  let homeDebt = 0;

  for (const a of nwAccounts(accounts)) {
    if (!includeHome && isHomeItem(a)) continue;
    const item = toNwItem(a, institution);
    const current = item.current ?? 0;
    if (isDebtAccount(a)) {
      debts += current;
      if (isHomeItem(a)) homeDebt += current;
      const k = debtKindOf(a);
      debtMap.set(k, [...(debtMap.get(k) ?? []), item]);
    } else {
      assets += current;
      if (isHomeItem(a)) homeValue += current;
      const k = assetGroupOf(a);
      assetMap.set(k, [...(assetMap.get(k) ?? []), item]);
    }
  }

  const sortItems = (items: NwItem[]) =>
    items.sort((x, y) => (y.current ?? 0) - (x.current ?? 0));

  return {
    totals: {
      assets,
      debts,
      netWorth: assets - debts,
      homeValue,
      homeDebt,
    },
    assetGroups: ASSET_GROUPS.map(({ key, label }) => {
      const items = sortItems(assetMap.get(key) ?? []);
      return {
        key,
        label,
        total: items.reduce((t, i) => t + (i.current ?? 0), 0),
        items,
      };
    }).filter((g) => g.items.length > 0),
    debtGroups: DEBT_GROUPS.map(({ key, label }) => {
      const items = sortItems(debtMap.get(key) ?? []);
      return {
        key,
        label,
        total: items.reduce((t, i) => t + (i.current ?? 0), 0),
        items,
      };
    }).filter((g) => g.items.length > 0),
  };
}

// ---------- daily snapshots ----------

function todayNY() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseDate(d: string) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd));
}

function fmtDate(dt: Date) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function addDays(d: string, n: number) {
  const dt = parseDate(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDate(dt);
}

export interface NwPoint {
  date: string;
  assets: number;
  debts: number;
  netWorth: number;
  /** Home-flagged asset value (manual isHome assets). */
  home: number;
  /** Home-flagged debt balance (mortgages). */
  homeDebt: number;
}

/**
 * One point per snapshot day. New snapshots carry totals; older ones only
 * have per-account balances, re-derived by type (credit/loan = debt).
 */
export function snapshotPoint(rec: Record<string, unknown>): NwPoint | null {
  const date = str(rec.SK);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const storedNet = num(rec.netWorth);
  if (storedNet != null) {
    return {
      date,
      assets: num(rec.assets) ?? 0,
      debts: num(rec.debts) ?? 0,
      netWorth: storedNet,
      home: num(rec.home) ?? 0,
      homeDebt: num(rec.homeDebt) ?? 0,
    };
  }
  const balances = rec.balances as
    | Record<string, { current?: number | null; type?: string }>
    | undefined;
  if (!balances || typeof balances !== 'object') return null;
  let assets = 0;
  let debts = 0;
  for (const b of Object.values(balances)) {
    const v = typeof b?.current === 'number' ? b.current : 0;
    if (b?.type === 'credit' || b?.type === 'loan') debts += v;
    else assets += v;
  }
  return { date, assets, debts, netWorth: assets - debts, home: 0, homeDebt: 0 };
}

export function parseRange(param: string | undefined): NwRange {
  return param === '3M' || param === '6M' || param === '1Y' || param === 'All'
    ? param
    : '1M';
}

/**
 * Daily series for the chart: snapshot points inside the range, with today
 * replaced by live totals so manual edits show immediately.
 */
export function buildSeries(
  points: NwPoint[],
  today: string,
  range: NwRange,
  live: {
    assets: number;
    debts: number;
    netWorth: number;
    home: number;
    homeDebt: number;
  },
  includeHome: boolean,
): { date: string; assets: number; debts: number; netWorth: number }[] {
  const days = range === 'All' ? null : RANGE_DAYS[range];
  const floor = days == null ? null : addDays(today, -days);
  const seen = new Map<string, NwPoint>();
  for (const p of points) {
    if (p.date > today) continue;
    if (floor && p.date < floor) continue;
    seen.set(p.date, p);
  }
  const out = [...seen.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => {
      if (includeHome) {
        return { date: p.date, assets: p.assets, debts: p.debts, netWorth: p.netWorth };
      }
      return {
        date: p.date,
        assets: p.assets - p.home,
        debts: p.debts - p.homeDebt,
        netWorth: p.netWorth - p.home + p.homeDebt,
      };
    });
  // `live` is already computed with the includeHome filter applied.
  const livePoint = {
    date: today,
    assets: live.assets,
    debts: live.debts,
    netWorth: live.netWorth,
  };
  if (out.length && out[out.length - 1].date === today) out[out.length - 1] = livePoint;
  else out.push(livePoint);
  return out;
}

/** Net worth ~30 days ago for the change figures; null when no history. */
export function baseline30(points: NwPoint[], today: string) {
  const target = addDays(today, -30);
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const eligible = sorted.filter((p) => p.date <= target);
  const pick = eligible.length ? eligible[eligible.length - 1] : sorted[0];
  return pick ?? null;
}

// ---------- API ----------

async function loadAccounts() {
  const all = await queryAll(ACCT_PK);
  return all.filter((i) => i.hidden !== true) as Record<string, unknown>[];
}

async function institutionNames() {
  const items = await queryAll(ITEM_PK);
  const map = new Map<string, string>();
  for (const it of items) {
    if (it.SK === COUNTER_SK) continue;
    const name = str(it.institution);
    if (typeof it.SK === 'string' && name) map.set(it.SK, name);
  }
  return map;
}

async function snapshotPoints(today: string, range: NwRange) {
  const days = range === 'All' ? null : RANGE_DAYS[range];
  const startYear = days == null ? 2020 : Number(addDays(today, -days).slice(0, 4));
  const endYear = Number(today.slice(0, 4));
  const points: NwPoint[] = [];
  for (let y = startYear; y <= endYear; y++) {
    const rows = await queryAll(`SNAP#${y}`);
    for (const r of rows) {
      const p = snapshotPoint(r);
      if (p) points.push(p);
    }
  }
  return points;
}

export async function getNetWorth(rangeParam: string | undefined, includeHomeParam: string | undefined) {
  const range = parseRange(rangeParam);
  const includeHome = includeHomeParam !== '0' && includeHomeParam !== 'false';
  const today = todayNY();

  const [accounts, institution, points] = await Promise.all([
    loadAccounts(),
    institutionNames(),
    snapshotPoints(today, range),
  ]);
  // Refresh crypto holdings to live USD prices before computing totals.
  // Falls back to each record's last stored price on provider failure.
  const cryptoPrices = await applyCryptoPrices(accounts).catch(
    () => new Map<string, CryptoPriceInfo>(),
  );
  const view = netWorthView(accounts, institution, includeHome);

  const live = {
    assets: view.totals.assets,
    debts: view.totals.debts,
    netWorth: view.totals.netWorth,
    home: view.totals.homeValue,
    homeDebt: view.totals.homeDebt,
  };
  const series = buildSeries(points, today, range, live, includeHome);

  // 30-day change uses unfiltered history (home included in stored totals).
  const base = baseline30(points, today);
  const change = (key: 'assets' | 'debts' | 'netWorth') => {
    if (!base) return null;
    if (includeHome) return live[key] - base[key];
    if (key === 'assets') return live.assets - (base.assets - base.home);
    if (key === 'debts') return live.debts - (base.debts - base.homeDebt);
    return live.netWorth - (base.netWorth - base.home + base.homeDebt);
  };

  return {
    range,
    includeHome,
    today,
    totals: view.totals,
    change30: {
      assets: change('assets'),
      debts: change('debts'),
      netWorth: change('netWorth'),
      asOf: base?.date ?? null,
    },
    series,
    assetGroups: view.assetGroups,
    debtGroups: view.debtGroups,
    prices: cryptoPriceResponse(accounts, cryptoPrices),
  };
}

/** Per-symbol price info for the UI: live when fetched, else last stored. */
function cryptoPriceResponse(
  accounts: Record<string, unknown>[],
  live: Map<string, CryptoPriceInfo>,
) {
  const out: Record<
    string,
    { price: number | null; pricedAt: string | null; live: boolean; source: string | null }
  > = {};
  for (const a of accounts) {
    const sym = str(a.cryptoSymbol)?.toUpperCase();
    if (!sym || out[sym]) continue;
    const l = live.get(sym);
    out[sym] = {
      price: l?.price ?? num(a.cryptoPrice),
      pricedAt: l?.fetchedAt ?? str(a.pricedAt),
      live: l?.price != null,
      source: l?.source ?? null,
    };
  }
  return out;
}

// ---------- manual items ----------

function parseAmount(v: unknown, field: string): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) {
    throw new NetWorthError(`${field} must be a positive number`);
  }
  return Math.round(n * 100) / 100;
}

function optAmount(v: unknown, field: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) {
    throw new NetWorthError(`${field} must be a non-negative number`);
  }
  return Math.round(n * 100) / 100;
}

const MANUAL_EDITABLE = [
  'name',
  'current',
  'assetGroup',
  'debtKind',
  'apr',
  'limit',
  'loanOriginal',
  'cryptoSymbol',
  'cryptoQty',
  'isHome',
  'inNetWorth',
] as const;

export async function createManualItem(body: Record<string, unknown>) {
  const kind = body.kind === 'debt' ? 'debt' : body.kind === 'asset' ? 'asset' : null;
  if (!kind) throw new NetWorthError('kind must be "asset" or "debt"');
  const name = str(body.name)?.trim();
  if (!name || name.length > 80) {
    throw new NetWorthError('name is required (max 80 characters)');
  }
  const g = body.assetGroup;
  const assetGroup =
    g === 'cash' || g === 'investments' || g === 'crypto' || g === 'other'
      ? g
      : 'other';
  const isCrypto = kind === 'asset' && assetGroup === 'crypto';
  // Crypto holdings are valued live from quantity × price, not a balance.
  const current = isCrypto
    ? null
    : parseAmount(body.amount ?? body.current, 'amount');
  let cryptoSymbol: string | null = null;
  let cryptoQty: number | null = null;
  if (isCrypto) {
    cryptoSymbol = normalizeSymbol(body.cryptoSymbol);
    if (!cryptoSymbol) {
      throw new NetWorthError('cryptoSymbol is required (e.g. BTC)');
    }
    const q = Number(body.cryptoQty);
    if (!Number.isFinite(q) || q <= 0) {
      throw new NetWorthError('cryptoQty must be a positive number');
    }
    cryptoQty = Math.round(q * 1e8) / 1e8;
  }

  const rec: Record<string, unknown> = {
    PK: ACCT_PK,
    SK: `manual-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    itemId: null,
    mask: null,
    name,
    officialName: null,
    nickname: name,
    nicknameCustom: false,
    type: 'other',
    subtype: null,
    current,
    available: null,
    limit: null,
    apr: null,
    loanOriginal: null,
    currency: 'USD',
    hidden: false,
    manual: true,
    manualKind: kind,
    cryptoSymbol,
    cryptoQty,
    cryptoPrice: null,
    pricedAt: null,
    inNetWorth: true,
    isHome: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (kind === 'asset') {
    rec.assetGroup = assetGroup;
  } else {
    rec.debtKind = body.debtKind === 'loan' ? 'loan' : 'credit';
    rec.limit = optAmount(body.limit, 'limit');
    rec.loanOriginal = optAmount(body.loanOriginal, 'loanOriginal');
    const apr = body.apr;
    if (apr !== undefined && apr !== null && apr !== '') {
      const n = typeof apr === 'number' ? apr : Number(apr);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        throw new NetWorthError('apr must be between 0 and 100');
      }
      rec.apr = n;
    }
  }
  rec.isHome = body.isHome === true;

  await putItem(rec);
  const { PK: _pk, ...rest } = rec;
  return rest;
}

export async function updateManualItem(
  id: string,
  body: Record<string, unknown>,
) {
  const existing = await getItem(ACCT_PK, id);
  if (!existing) throw new NetWorthError('Account not found');
  if (existing.manual !== true) {
    throw new NetWorthError('Only manual items can be edited here');
  }

  const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  const kind = existing.manualKind === 'debt' ? 'debt' : 'asset';

  if (body.name !== undefined) {
    const name = str(body.name)?.trim();
    if (!name || name.length > 80) {
      throw new NetWorthError('name is required (max 80 characters)');
    }
    updates.name = name;
    updates.nickname = name;
    updates.nicknameCustom = false;
  }
  if (body.amount !== undefined || body.current !== undefined) {
    updates.current = parseAmount(body.amount ?? body.current, 'amount');
  }
  if (kind === 'asset') {
    if (body.assetGroup !== undefined) {
      const g = body.assetGroup;
      updates.assetGroup =
        g === 'cash' || g === 'investments' || g === 'crypto' || g === 'other'
          ? g
          : 'other';
    }
    const group = (updates.assetGroup ?? existing.assetGroup) as string;
    if (group === 'crypto') {
      if (body.cryptoSymbol !== undefined) {
        const sym = normalizeSymbol(body.cryptoSymbol);
        if (!sym) {
          throw new NetWorthError('cryptoSymbol must be a valid ticker');
        }
        updates.cryptoSymbol = sym;
      }
      if (body.cryptoQty !== undefined) {
        const q = Number(body.cryptoQty);
        if (!Number.isFinite(q) || q <= 0) {
          throw new NetWorthError('cryptoQty must be a positive number');
        }
        updates.cryptoQty = Math.round(q * 1e8) / 1e8;
      }
    } else if (updates.assetGroup !== undefined) {
      // Moved off crypto: drop the holding fields.
      updates.cryptoSymbol = null;
      updates.cryptoQty = null;
      updates.cryptoPrice = null;
      updates.pricedAt = null;
    }
  } else {
    if (body.debtKind !== undefined) {
      updates.debtKind = body.debtKind === 'loan' ? 'loan' : 'credit';
    }
    if (body.limit !== undefined) updates.limit = optAmount(body.limit, 'limit');
    if (body.loanOriginal !== undefined) {
      updates.loanOriginal = optAmount(body.loanOriginal, 'loanOriginal');
    }
    if (body.apr !== undefined) {
      if (body.apr === null || body.apr === '') {
        updates.apr = null;
      } else {
        const n = typeof body.apr === 'number' ? body.apr : Number(body.apr);
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          throw new NetWorthError('apr must be between 0 and 100');
        }
        updates.apr = n;
      }
    }
  }
  if (body.isHome !== undefined) updates.isHome = body.isHome === true;
  if (body.inNetWorth !== undefined) {
    updates.inNetWorth = body.inNetWorth !== false;
  }

  const touched = Object.keys(updates).some(
    (k) => (MANUAL_EDITABLE as readonly string[]).includes(k),
  );
  if (!touched) throw new NetWorthError('Nothing to update');

  await updateItem(ACCT_PK, id, updates);
  return { ...(existing as Record<string, unknown>), ...updates };
}

export async function deleteManualItem(id: string) {
  const existing = await getItem(ACCT_PK, id);
  if (!existing) throw new NetWorthError('Account not found');
  if (existing.manual !== true) {
    throw new NetWorthError('Only manual items can be deleted');
  }
  await deleteItem(ACCT_PK, id);
  return { ok: true };
}
