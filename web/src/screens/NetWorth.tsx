import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Home, Plus, Trash2 } from 'lucide-react';
import {
  createManualAccount,
  deleteManualAccount,
  getNetWorth,
  searchCoins,
  updateManualAccount,
  type AssetGroupKey,
  type CoinResult,
  type DebtKindKey,
  type ManualItemBody,
  type NwItem,
  type NwRange,
  type NetWorthResponse,
} from '../api/networth';
import { AreaChart } from '../components/charts';
import { Sheet } from '../components/Sheet';
import { formatMoney } from '../utils/format';

const money = (dollars: number | null | undefined) => formatMoney(dollars);
const delta = (dollars: number | null | undefined) =>
  formatMoney(dollars, { cents: true });
const axisMoney = (dollars: number) => {
  const absolute = Math.abs(dollars);
  const unit =
    absolute >= 1_000_000_000
      ? { divisor: 1_000_000_000, suffix: 'B' }
      : absolute >= 1_000_000
        ? { divisor: 1_000_000, suffix: 'M' }
        : absolute >= 1_000
          ? { divisor: 1_000, suffix: 'k' }
          : null;
  if (!unit) return formatMoney(dollars);
  const scaled = absolute / unit.divisor;
  const number = scaled.toFixed(scaled >= 100 ? 0 : 1).replace(/\.0$/, '');
  return `${dollars < 0 ? '-$' : '$'}${number}${unit.suffix}`;
};

type Segment = 'summary' | 'assets' | 'debt';

const SEGMENTS: { key: Segment; label: string }[] = [
  { key: 'summary', label: 'Summary' },
  { key: 'assets', label: 'Assets' },
  { key: 'debt', label: 'Debt' },
];

const RANGES: NwRange[] = ['1M', '3M', '6M', '1Y', 'All'];

function pctOf(deltaV: number | null, live: number): number | null {
  if (deltaV == null) return null;
  const base = live - deltaV;
  if (base === 0) return null;
  return (deltaV / base) * 100;
}

function fmtPct(pct: number | null) {
  if (pct == null) return null;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function NetWorth({ onBack }: { onBack?: () => void }) {
  const [segment, setSegment] = useState<Segment>('summary');
  const [range, setRange] = useState<NwRange>('3M');
  const [includeHome, setIncludeHome] = useState(true);
  const [data, setData] = useState<NetWorthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState<'new' | NwItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getNetWorth(range, includeHome);
      setData(res);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't reach your data.");
    } finally {
      setLoading(false);
    }
  }, [range, includeHome]);

  useEffect(() => {
    load();
  }, [load]);

  const metric: 'netWorth' | 'assets' | 'debts' =
    segment === 'assets' ? 'assets' : segment === 'debt' ? 'debts' : 'netWorth';
  const metricLabel =
    metric === 'netWorth' ? 'Net worth' : metric === 'assets' ? 'Assets' : 'Debt';
  const live = data ? data.totals[metric] : 0;
  const change = data?.change30[metric] ?? null;
  // Debt shrinking is good; everything else growing is good.
  const good = change == null ? null : metric === 'debts' ? change < 0 : change > 0;

  return (
    <section aria-label="Net worth">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
        }}
      >
        {onBack && (
          <button className="icon-btn" aria-label="Back" onClick={onBack}>
            <ArrowLeft size={22} />
          </button>
        )}
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Net worth</h2>
        <button
          className="icon-btn"
          aria-label="Add manual item"
          onClick={() => setSheet('new')}
          style={{ color: 'var(--accent)' }}
        >
          <Plus size={22} />
        </button>
      </div>

      <div className="segmented" role="tablist" aria-label="Net worth view" style={{ marginBottom: 12 }}>
        {SEGMENTS.map((s) => (
          <button
            key={s.key}
            role="tab"
            aria-selected={segment === s.key}
            className={segment === s.key ? 'active' : ''}
            onClick={() => setSegment(s.key)}
          >
            {s.label}
          </button>
        ))}
      </div>

      {error && <p className="error">{error}</p>}
      {loading && !data && <p className="muted">Loading…</p>}

      {data && (
        <>
          <div className="card" style={{ marginBottom: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                marginBottom: 4,
              }}
            >
              <span className="muted" style={{ fontSize: 14 }}>
                {metricLabel}
              </span>
              <span
                style={{
                  fontSize: 20,
                  fontWeight: 700,
                  color:
                    good == null ? 'var(--text)' : good ? 'var(--good)' : 'var(--warn)',
                }}
              >
                {change == null
                  ? '—'
                  : `${change > 0 ? '+' : change < 0 ? '−' : ''}${delta(Math.abs(change))} in 30 days`}
              </span>
            </div>
            <div style={{ fontSize: 34, fontWeight: 700, margin: '4px 0 8px' }}>
              {money(live)}
            </div>
            <AreaChart
              values={data.series.map((p) => p[metric])}
              ariaLabel={`${metricLabel} over time`}
              showYAxis
              yAxisFormat={axisMoney}
            />
            <div
              className="segmented"
              role="tablist"
              aria-label="Chart range"
              style={{ marginTop: 12 }}
            >
              {RANGES.map((r) => (
                <button
                  key={r}
                  role="tab"
                  aria-selected={range === r}
                  className={range === r ? 'active' : ''}
                  onClick={() => setRange(r)}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {segment === 'summary' && (
            <SummaryCard data={data} onToggleHome={setIncludeHome} />
          )}
          {segment === 'assets' && (
            <>
              <GroupsCard
                groups={data.assetGroups}
                empty="No assets yet. Add one or link a bank."
                onEdit={(item) => setSheet(item)}
                renderSub={(item) => assetSub(item)}
              />
              <button
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: 12 }}
                onClick={() => setSheet('new')}
              >
                Add asset
              </button>
            </>
          )}
          {segment === 'debt' && (
            <>
              <GroupsCard
                groups={data.debtGroups}
                empty="No debts tracked. Add a card or loan balance."
                onEdit={(item) => setSheet(item)}
                renderSub={debtSub}
              />
              <button
                className="btn btn-secondary"
                style={{ width: '100%', marginTop: 12 }}
                onClick={() => setSheet('new')}
              >
                Add debt
              </button>
            </>
          )}
        </>
      )}

      {sheet && (
        <ManualItemSheet
          item={sheet === 'new' ? null : sheet}
          defaultKind={segment === 'debt' ? 'debt' : 'asset'}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            load();
          }}
        />
      )}
    </section>
  );
}

function SummaryCard({
  data,
  onToggleHome,
}: {
  data: NetWorthResponse;
  onToggleHome: (v: boolean) => void;
}) {
  const rows: {
    label: string;
    value: number;
    change: number | null;
  }[] = [
    { label: 'Assets', value: data.totals.assets, change: data.change30.assets },
    { label: 'Debt', value: data.totals.debts, change: data.change30.debts },
    {
      label: 'Net worth',
      value: data.totals.netWorth,
      change: data.change30.netWorth,
    },
  ];
  return (
    <div className="card">
      {rows.map((r) => {
        const pct = fmtPct(pctOf(r.change, r.value));
        return (
          <div
            key={r.label}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              padding: '10px 0',
              borderTop: '1px solid var(--line)',
            }}
          >
            <span>{r.label}</span>
            <span style={{ textAlign: 'right' }}>
              <span style={{ fontWeight: 600, marginRight: 8 }}>{money(r.value)}</span>
              <span className="muted" style={{ fontSize: 13 }}>
                {pct ?? '—'}
              </span>
            </span>
          </div>
        );
      })}
      <label className="switch-row" style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 12 }}>
        <span>
          Include home
          {data.totals.homeValue > 0 && (
            <span className="muted" style={{ fontSize: 13, display: 'block' }}>
              {money(data.totals.homeValue)} of assets
              {data.totals.homeDebt > 0 &&
                ` · ${money(data.totals.homeDebt)} of debt`}
            </span>
          )}
        </span>
        <input
          type="checkbox"
          checked={data.includeHome}
          onChange={(e) => onToggleHome(e.target.checked)}
          aria-label="Include home in net worth"
        />
      </label>
    </div>
  );
}

function fmtQty(qty: number): string {
  return String(Number(qty.toFixed(8)));
}

function cryptoSub(item: NwItem): string {
  const parts: string[] = [];
  if (item.cryptoSymbol && item.cryptoQty != null) {
    parts.push(`${fmtQty(item.cryptoQty)} ${item.cryptoSymbol}`);
    if (item.cryptoPrice != null) {
      parts.push(
        `$${item.cryptoPrice.toLocaleString('en-US', { maximumFractionDigits: 2 })} each`,
      );
    } else {
      parts.push('price unavailable');
    }
  }
  return parts.join(' · ');
}

function assetSub(item: NwItem): string {
  const parts: string[] = [];
  if (item.assetGroup === 'crypto') {
    const cs = cryptoSub(item);
    if (cs) parts.push(cs);
  }
  if (item.institution) parts.push(item.institution);
  if (item.mask) parts.push(`···${item.mask}`);
  if (item.manual) {
    parts.push('Manual');
    if (item.updatedAt) {
      parts.push(`updated ${new Date(item.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
    }
  }
  if (item.isHome) parts.push('Home');
  return parts.join(' · ');
}

function debtSub(item: NwItem): string {
  const parts: string[] = [];
  if (item.debtKind === 'credit' && item.limit != null && (item.current ?? 0) > 0) {
    parts.push(`${Math.round(((item.current ?? 0) / item.limit) * 100)}% of limit`);
  }
  if (item.debtKind === 'loan' && item.loanOriginal != null && item.loanOriginal > 0) {
    const paid = Math.max(
      0,
      Math.round((1 - (item.current ?? 0) / item.loanOriginal) * 100),
    );
    parts.push(`${paid}% paid`);
  }
  if (item.apr != null) parts.push(`APR ${item.apr}%`);
  if (item.manual) {
    parts.push('Manual');
    if (item.updatedAt) {
      parts.push(`updated ${new Date(item.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
    }
  }
  if (item.institution) parts.push(item.institution);
  if (item.mask) parts.push(`···${item.mask}`);
  if (item.isHome) parts.push('Home');
  return parts.join(' · ');
}

function GroupsCard({
  groups,
  empty,
  onEdit,
  renderSub,
}: {
  groups: { key: string; label: string; total: number; items: NwItem[] }[];
  empty: string;
  onEdit: (item: NwItem) => void;
  renderSub: (item: NwItem) => string;
}) {
  if (groups.length === 0) {
    return (
      <div className="card">
        <p className="muted" style={{ margin: 0 }}>
          {empty}
        </p>
      </div>
    );
  }
  return (
    <div className="card">
      {groups.map((g) => (
        <div key={g.key}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: '12px 0 4px',
              borderTop: '1px solid var(--line)',
            }}
          >
            <span style={{ fontWeight: 600 }}>{g.label}</span>
            <span style={{ fontWeight: 600 }}>{money(g.total)}</span>
          </div>
          {g.items.map((item) => {
            const sub = renderSub(item);
            const inner = (
              <>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 15,
                    }}
                  >
                    {item.name}
                    {item.isHome && <Home size={13} className="muted" aria-label="Home" />}
                  </span>
                  {sub && (
                    <span className="muted" style={{ fontSize: 13, display: 'block' }}>
                      {sub}
                    </span>
                  )}
                </span>
                <span style={{ fontWeight: 500 }}>{money(item.current)}</span>
              </>
            );
            const rowStyle = {
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 0',
              minHeight: 44,
              width: '100%',
              textAlign: 'left' as const,
            };
            return item.manual ? (
              <button
                key={item.id}
                style={rowStyle}
                onClick={() => onEdit(item)}
                aria-label={`Edit ${item.name}`}
              >
                {inner}
              </button>
            ) : (
              <div key={item.id} style={rowStyle}>
                {inner}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function ManualItemSheet({
  item,
  defaultKind,
  onClose,
  onSaved,
}: {
  item: NwItem | null;
  defaultKind: 'asset' | 'debt';
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = item != null;
  const [kind, setKind] = useState<'asset' | 'debt'>(
    isEdit ? (item!.debtKind != null ? 'debt' : 'asset') : defaultKind,
  );

  const [name, setName] = useState(item?.name ?? '');
  const [amount, setAmount] = useState(item?.current != null ? String(item.current) : '');
  const [assetGroup, setAssetGroup] = useState<AssetGroupKey>(
    item?.assetGroup ?? 'other',
  );
  const [isHome, setIsHome] = useState(item?.isHome ?? false);
  const [debtKind, setDebtKind] = useState<DebtKindKey>(item?.debtKind ?? 'credit');
  const [apr, setApr] = useState(item?.apr != null ? String(item.apr) : '');
  const [limit, setLimit] = useState(item?.limit != null ? String(item.limit) : '');
  const [loanOriginal, setLoanOriginal] = useState(
    item?.loanOriginal != null ? String(item.loanOriginal) : '',
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isCrypto = kind === 'asset' && assetGroup === 'crypto';
  const [coin, setCoin] = useState<CoinResult | null>(
    isEdit && item!.assetGroup === 'crypto' && item!.cryptoSymbol
      ? { symbol: item!.cryptoSymbol, name: item!.name, priceUsd: item!.cryptoPrice }
      : null,
  );
  const [coinQuery, setCoinQuery] = useState('');
  const [coinResults, setCoinResults] = useState<CoinResult[]>([]);
  const [coinSearching, setCoinSearching] = useState(false);
  const [cryptoQty, setCryptoQty] = useState(
    item?.cryptoQty != null ? String(item.cryptoQty) : '',
  );

  useEffect(() => {
    if (!isCrypto || coin) {
      setCoinResults([]);
      return;
    }
    const q = coinQuery.trim();
    if (q.length < 2) {
      setCoinResults([]);
      return;
    }
    const t = setTimeout(() => {
      setCoinSearching(true);
      searchCoins(q)
        .then(setCoinResults)
        .catch(() => setCoinResults([]))
        .finally(() => setCoinSearching(false));
    }, 250);
    return () => clearTimeout(t);
  }, [coinQuery, isCrypto, coin]);

  const save = async () => {
    const amt = Number(amount);
    if (!name.trim() && !(isCrypto && coin)) {
      setError('Enter a name');
      return;
    }
    let cryptoQtyNum: number | null = null;
    if (isCrypto) {
      if (!coin) {
        setError('Pick a coin');
        return;
      }
      cryptoQtyNum = Number(cryptoQty);
      if (!Number.isFinite(cryptoQtyNum) || cryptoQtyNum <= 0) {
        setError('Enter a quantity greater than 0');
        return;
      }
    } else if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter an amount greater than 0');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const body: ManualItemBody = isCrypto
        ? {
            kind,
            name: name.trim() || coin!.name,
            assetGroup: 'crypto',
            isHome: false,
            cryptoSymbol: coin!.symbol,
            cryptoQty: cryptoQtyNum!,
          }
        : {
            kind,
            name: name.trim(),
            amount: amt,
            ...(kind === 'asset'
              ? { assetGroup, isHome }
              : {
                  debtKind,
                  isHome,
                  apr: apr === '' ? null : Number(apr),
                  limit: limit === '' ? null : Number(limit),
                  loanOriginal: loanOriginal === '' ? null : Number(loanOriginal),
                }),
          };
      if (isEdit) {
        const { kind: _k, ...rest } = body;
        await updateManualAccount(item!.id, rest);
      } else {
        await createManualAccount(body);
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!isEdit) return;
    setSaving(true);
    try {
      await deleteManualAccount(item!.id);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete');
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  return (
    <Sheet title={isEdit ? 'Edit item' : 'Add manual item'} onClose={onClose}>
      {!isEdit && (
        <div className="segmented" role="tablist" aria-label="Item type" style={{ marginBottom: 12 }}>
          {(['asset', 'debt'] as const).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={kind === k}
              className={kind === k ? 'active' : ''}
              onClick={() => setKind(k)}
            >
              {k === 'asset' ? 'Asset' : 'Debt'}
            </button>
          ))}
        </div>
      )}

      <div className="field" style={{ marginBottom: 12 }}>
        <label htmlFor="nw-name">Name</label>
        <input
          id="nw-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={kind === 'asset' ? 'e.g. House, 401k' : 'e.g. Car loan, Card'}
          maxLength={80}
        />
      </div>
      {kind === 'asset' && (
        <div className="field" style={{ marginBottom: 12 }}>
          <label htmlFor="nw-group">Group</label>
          <select
            id="nw-group"
            value={assetGroup}
            onChange={(e) => setAssetGroup(e.target.value as AssetGroupKey)}
          >
            <option value="cash">Cash</option>
            <option value="investments">Investments</option>
            <option value="crypto">Crypto</option>
            <option value="other">Other</option>
          </select>
        </div>
      )}

      {isCrypto ? (
        <>
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="nw-coin">Coin</label>
            {coin ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minHeight: 44,
                }}
              >
                <span style={{ flex: 1 }}>
                  {coin.name}{' '}
                  <span className="muted">({coin.symbol})</span>
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setCoin(null);
                    setCoinQuery('');
                    setCoinResults([]);
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <input
                  id="nw-coin"
                  value={coinQuery}
                  onChange={(e) => setCoinQuery(e.target.value)}
                  placeholder="Search coins (e.g. bitcoin)"
                  autoComplete="off"
                />
                {coinResults.length > 0 && (
                  <div
                    style={{
                      border: '1px solid var(--line)',
                      borderRadius: 8,
                      marginTop: 4,
                      maxHeight: 200,
                      overflowY: 'auto',
                    }}
                  >
                    {coinResults.map((c) => (
                      <button
                        key={c.symbol}
                        type="button"
                        style={{
                          display: 'block',
                          width: '100%',
                          textAlign: 'left',
                          padding: '10px 12px',
                          background: 'none',
                          border: 'none',
                          borderBottom: '1px solid var(--line)',
                          cursor: 'pointer',
                        }}
                        onClick={() => {
                          setCoin(c);
                          setCoinQuery('');
                          setCoinResults([]);
                          if (!name.trim()) setName(c.name);
                        }}
                      >
                        {c.name}{' '}
                        <span className="muted">
                          · {c.symbol}
                          {c.priceUsd != null &&
                            ` · $${c.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}`}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {coinSearching && (
                  <p className="muted" style={{ fontSize: 13, margin: '4px 0 0' }}>
                    Searching…
                  </p>
                )}
                {!coinSearching && coinQuery.trim().length >= 2 && coinResults.length === 0 && (
                  <p className="muted" style={{ fontSize: 13, margin: '4px 0 0' }}>
                    No coins found
                  </p>
                )}
              </>
            )}
          </div>
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="nw-qty">Quantity</label>
            <input
              id="nw-qty"
              inputMode="decimal"
              value={cryptoQty}
              onChange={(e) => setCryptoQty(e.target.value)}
              placeholder="e.g. 0.5"
            />
            <p className="muted" style={{ fontSize: 13, margin: '4px 0 0' }}>
              Value updates live from the current price
            </p>
          </div>
        </>
      ) : (
        <div className="field" style={{ marginBottom: 12 }}>
          <label htmlFor="nw-amount">
            {kind === 'asset' ? 'Value' : 'Balance'} ($)
          </label>
          <input
            id="nw-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
          />
        </div>
      )}

      {kind === 'debt' && (
        <>
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="nw-debtkind">Type</label>
            <select
              id="nw-debtkind"
              value={debtKind}
              onChange={(e) => setDebtKind(e.target.value as DebtKindKey)}
            >
              <option value="credit">Credit card</option>
              <option value="loan">Loan</option>
            </select>
          </div>
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="nw-apr">APR (%) — optional</label>
            <input
              id="nw-apr"
              inputMode="decimal"
              value={apr}
              onChange={(e) => setApr(e.target.value)}
              placeholder="e.g. 19.99"
            />
          </div>
          {debtKind === 'credit' ? (
            <div className="field" style={{ marginBottom: 12 }}>
              <label htmlFor="nw-limit">Credit limit ($) — optional</label>
              <input
                id="nw-limit"
                inputMode="decimal"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                placeholder="0.00"
              />
            </div>
          ) : (
            <div className="field" style={{ marginBottom: 12 }}>
              <label htmlFor="nw-original">Original loan amount ($) — optional</label>
              <input
                id="nw-original"
                inputMode="decimal"
                value={loanOriginal}
                onChange={(e) => setLoanOriginal(e.target.value)}
                placeholder="0.00"
              />
            </div>
          )}
        </>
      )}

      {!isCrypto && (
        <label className="switch-row" style={{ marginBottom: 12 }}>
          <span>
            {kind === 'asset' ? 'This is my home' : 'This is my mortgage'}
            <span className="muted" style={{ fontSize: 13, display: 'block' }}>
              Excluded when “Include home” is off
            </span>
          </span>
          <input
            type="checkbox"
            checked={isHome}
            onChange={(e) => setIsHome(e.target.checked)}
            aria-label={kind === 'asset' ? 'This is my home' : 'This is my mortgage'}
          />
        </label>
      )}

      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving} style={{ width: '100%' }}>
        {saving ? 'Saving…' : isEdit ? 'Save' : 'Add'}
      </button>

      {isEdit && (
        <div style={{ marginTop: 12, textAlign: 'center' }}>
          {confirmDelete ? (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 13 }}>Delete this item?</span>
              <button className="btn" style={{ minHeight: 36, padding: '6px 12px', background: 'var(--warn)', color: '#1a1206' }} onClick={remove} disabled={saving}>
                Delete
              </button>
              <button className="btn btn-secondary" style={{ minHeight: 36, padding: '6px 12px' }} onClick={() => setConfirmDelete(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              style={{ color: 'var(--muted)', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <Trash2 size={14} /> Delete item
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}
