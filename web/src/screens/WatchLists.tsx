import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import {
  createWatchlist,
  deleteWatchlist,
  getWatchlistTransactions,
  getWatchlists,
  type WatchlistItem,
} from '../api/spending';
import { getCategories } from '../api/transactions';
import { CategoryIcon } from '../components/CategoryIcon';
import { CategoryPicker } from '../components/CategoryPicker';
import { SparkBars } from '../components/charts';
import { Sheet } from '../components/Sheet';
import { TxnDetail } from '../components/TxnDetail';
import { TxnRow } from '../components/TxnRow';
import { formatMoney, monthLabel } from '../utils/format';
import type { Category, Transaction } from '../types';

const money = (cents: number) => formatMoney(cents, { cents: true });

export function WatchLists({ onBack }: { onBack?: () => void }) {
  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [monthSheet, setMonthSheet] = useState<{
    watch: WatchlistItem;
    month: string;
    txns: Transaction[] | null;
  } | null>(null);
  const [detail, setDetail] = useState<Transaction | null>(null);

  const load = useCallback(async () => {
    setItems(null); // show the loading state while refetching
    try {
      const res = await getWatchlists();
      setItems(res.watchlists);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Can't load watch lists");
    }
  }, []);

  useEffect(() => {
    load();
    getCategories()
      .then((c) => setCategories(c.categories))
      .catch(() => {});
  }, [load]);

  const openMonth = (w: WatchlistItem, index: number) => {
    const month = w.series[index]?.month;
    if (!month) return;
    setMonthSheet({ watch: w, month, txns: null });
    getWatchlistTransactions(w.id, month)
      .then((r) =>
        setMonthSheet((cur) =>
          cur && cur.watch.id === w.id && cur.month === month
            ? { ...cur, txns: r.transactions }
            : cur,
        ),
      )
      .catch(() =>
        setMonthSheet((cur) =>
          cur && cur.watch.id === w.id && cur.month === month
            ? { ...cur, txns: [] }
            : cur,
        ),
      );
  };

  const remove = async (id: string) => {
    try {
      await deleteWatchlist(id);
      setItems((list) => (list ?? []).filter((w) => w.id !== id));
    } catch {
      setError("Couldn't remove — try again");
    }
  };

  return (
    <section aria-label="Watch lists">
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
            <ChevronLeft size={22} />
          </button>
        )}
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Watch lists</h2>
        <button
          className="icon-btn"
          aria-label="Add watch list"
          onClick={() => setAdding(true)}
          style={{ color: 'var(--accent)' }}
        >
          <Plus size={22} />
        </button>
      </div>

      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            No watch lists yet. Tap + to track a merchant or category — no
            limit, just a heads-up on what you're spending.
          </p>
        </div>
      )}

      {items?.map((w) => (
        <div className="card" key={w.id} style={{ marginBottom: 12 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 8,
            }}
          >
            <CategoryIcon
              icon={w.type === 'category' ? 'tag' : 'search'}
              color="var(--accent)"
              size={34}
            />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span
                style={{
                  display: 'block',
                  fontSize: 16,
                  fontWeight: 600,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {w.label}
              </span>
              <span className="muted" style={{ fontSize: 12 }}>
                {w.type === 'category' ? 'Category' : 'Merchant'}
              </span>
            </span>
            <button
              className="icon-btn"
              aria-label={`Remove ${w.label}`}
              onClick={() => remove(w.id)}
            >
              <Trash2 size={18} />
            </button>
          </div>
          <SparkBars
            values={w.series.map((s) => s.amount)}
            labels={w.series.map((s) => monthLabel(s.month))}
            onSelect={(i) => openMonth(w, i)}
          />
          <div
            className="muted"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              marginTop: 6,
            }}
          >
            <span>6 months ago</span>
            <span>This month {money(w.thisMonth)}</span>
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 13,
              marginTop: 4,
            }}
          >
            <span className="muted">Monthly average</span>
            <span style={{ fontWeight: 600 }}>{money(w.monthlyAvg)}</span>
          </div>
        </div>
      ))}

      {monthSheet && (
        <Sheet
          title={`${monthSheet.watch.label} · ${monthLabel(monthSheet.month)}`}
          onClose={() => setMonthSheet(null)}
        >
          {monthSheet.txns === null ? (
            <p className="muted">Loading…</p>
          ) : monthSheet.txns.length === 0 ? (
            <p className="muted">No matching transactions this month.</p>
          ) : (
            <div className="card txn-list" style={{ padding: 0 }}>
              {monthSheet.txns.map((t) => (
                <TxnRow
                  key={t.id}
                  txn={t}
                  category={categories.find((c) => c.id === t.categoryId)}
                  onClick={() => setDetail(t)}
                />
              ))}
            </div>
          )}
        </Sheet>
      )}

      {detail && (
        <TxnDetail
          txn={detail}
          categories={categories}
          onClose={() => setDetail(null)}
          onUpdated={(updated) => {
            setDetail(updated);
            setMonthSheet((cur) =>
              cur
                ? {
                    ...cur,
                    txns:
                      cur.txns?.map((t) =>
                        t.id === updated.id ? { ...t, ...updated } : t,
                      ) ?? null,
                  }
                : cur,
            );
          }}
          onDeleted={() => {
            setDetail(null);
            setMonthSheet((cur) =>
              cur
                ? {
                    ...cur,
                    txns:
                      cur.txns?.filter((t) => t.id !== detail.id) ?? null,
                  }
                : cur,
            );
            load();
          }}
        />
      )}

      {adding && (
        <AddWatch
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            load();
          }}
        />
      )}
    </section>
  );
}

function AddWatch({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [type, setType] = useState<'merchant' | 'category'>('merchant');
  const [merchant, setMerchant] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getCategories()
      .then((c) => setCategories(c.categories))
      .catch(() => {});
  }, []);

  const save = async () => {
    const value = type === 'merchant' ? merchant.trim() : categoryId;
    if (!value) {
      setError(type === 'merchant' ? 'Enter a merchant name' : 'Pick a category');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await createWatchlist({ type, value });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Sheet title="New watch list" onClose={onClose}>
      <div className="segmented" role="tablist" aria-label="Watch type">
        <button
          role="tab"
          aria-selected={type === 'merchant'}
          className={type === 'merchant' ? 'active' : ''}
          onClick={() => setType('merchant')}
        >
          Merchant
        </button>
        <button
          role="tab"
          aria-selected={type === 'category'}
          className={type === 'category' ? 'active' : ''}
          onClick={() => setType('category')}
        >
          Category
        </button>
      </div>
      {type === 'merchant' ? (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="watch-merchant">Merchant contains</label>
          <input
            id="watch-merchant"
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            placeholder="e.g. coffee"
          />
        </div>
      ) : (
        <div style={{ marginTop: 12 }}>
          <label className="muted" style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
            Category
          </label>
          <CategoryPicker
            categories={categories}
            value={categoryId}
            onChange={setCategoryId}
          />
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <button className="btn" onClick={save} disabled={saving}>
        {saving ? 'Saving…' : 'Watch'}
      </button>
    </Sheet>
  );
}
