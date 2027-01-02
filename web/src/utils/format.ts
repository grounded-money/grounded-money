export function formatMoney(
  amount: number | null | undefined,
  opts: { cents?: boolean } = {},
): string {
  if (amount === null || amount === undefined) return '—';
  const dollars = opts.cents ? amount / 100 : amount;
  const hasCents = opts.cents && !Number.isInteger(dollars);
  return dollars.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  });
}

export function formatCompactMoney(dollars: number): string {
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
}

export function formatCompactMoneyForAxis(
  dollars: number,
  tickStep: number,
): string {
  const absolute = Math.abs(dollars);
  const unit =
    absolute >= 1_000_000_000
      ? { divisor: 1_000_000_000, suffix: 'B' }
      : absolute >= 1_000_000
        ? { divisor: 1_000_000, suffix: 'M' }
        : absolute >= 1_000
          ? { divisor: 1_000, suffix: 'k' }
          : null;
  const divisor = unit?.divisor ?? 1;
  const scaledStep = Math.abs(tickStep) / divisor;
  const fractionDigits =
    scaledStep > 0 ? Math.max(0, Math.ceil(-Math.log10(scaledStep))) : 0;
  if (!unit) {
    return dollars.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
  }

  const value = absolute / divisor;
  const formatted = value.toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  return `${dollars < 0 ? '-$' : '$'}${formatted}${unit.suffix}`;
}

export function currentMonthNY(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function txnDateLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const today = todayNY();
  if (date === today) return 'Today';
  if (date === shiftDate(today, -1)) return 'Yesterday';
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function todayNY(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function shiftDate(date: string, deltaDays: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function txnDayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  const diffMin = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hours = Math.round(diffMin / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}
