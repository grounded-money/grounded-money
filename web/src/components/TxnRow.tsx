import { EyeOff, RefreshCw } from 'lucide-react';
import { CategoryIcon } from './CategoryIcon';
import { formatMoney } from '../utils/format';
import type { Category, Transaction } from '../types';

export function TxnRow({
  txn,
  category,
  onClick,
}: {
  txn: Transaction;
  category?: Category;
  onClick?: () => void;
}) {
  const display = -txn.amount; // internal: positive = money out
  const inflow = txn.amount < 0;
  const ignored = (txn.ignore ?? 'none') !== 'none';
  const [y, m, d] = txn.date.split('-').map(Number);
  const dateLabel = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(
    'en-US',
    { month: 'short', day: 'numeric', timeZone: 'UTC' },
  );

  return (
    <button
      className={`txn-row${ignored ? ' txn-ignored' : ''}`}
      onClick={onClick}
      style={{ width: '100%', textAlign: 'left' }}
    >
      <CategoryIcon icon={category?.icon} color={category?.color} />
      <span className="txn-row-main">
        <span className="txn-row-name">
          {txn.customName || txn.name}
          {txn.pending && <span className="txn-pending">Pending</span>}
        </span>
        <span className="txn-row-sub muted">
          {dateLabel}
          {txn.source === 'manual' ? ' · Manual' : ''}
          {txn.note ? ` · ${txn.note}` : ''}
        </span>
      </span>
      <span className="txn-row-amounts">
        {ignored && (
          <EyeOff size={14} className="muted" aria-label="Ignored" />
        )}
        {txn.pending && <RefreshCw size={14} className="muted" aria-hidden />}
        <span
          className="txn-amount"
          style={inflow ? { color: 'var(--good)' } : undefined}
        >
          {inflow ? '+' : '−'}
          {formatMoney(Math.abs(display), { cents: true })}
        </span>
      </span>
    </button>
  );
}
