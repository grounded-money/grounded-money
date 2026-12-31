import { useMemo } from 'react';
import { formatMoney } from '../utils/format';

export interface DonutSegment {
  label: string;
  amount: number; // cents; only positive amounts get a segment
  color: string;
}

/** Donut with a gap between segments and a centered total. */
export function Donut({
  segments,
  centerTop,
  centerBottom,
  size = 168,
}: {
  segments: DonutSegment[];
  centerTop: string;
  centerBottom?: string;
  size?: number;
}) {
  const stroke = 22;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gap = 2;

  const arcs = useMemo(() => {
    const positive = segments.filter((s) => s.amount > 0);
    const total = positive.reduce((t, s) => t + s.amount, 0);
    if (total <= 0) return { arcs: [] as JSX.Element[], total: 0 };
    let offset = 0;
    const els: JSX.Element[] = [];
    positive.forEach((s, i) => {
      const frac = s.amount / total;
      const segmentLength = frac * c;
      const len = segmentLength - Math.min(gap, segmentLength * 0.15);
      els.push(
        <circle
          key={i}
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={s.color}
          strokeWidth={stroke}
          strokeDasharray={`${len} ${c - len}`}
          strokeDashoffset={-offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />,
      );
      offset += frac * c;
    });
    return { arcs: els, total };
  }, [segments, c, gap, r, size, stroke]);

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        flexShrink: 0,
      }}
      role="img"
      aria-label="Spending breakdown"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--bg)"
          strokeWidth={stroke}
        />
        {arcs.arcs}
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          padding: stroke,
        }}
      >
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>{centerTop}</span>
        <strong style={{ fontSize: 18, lineHeight: 1.2 }}>{centerBottom}</strong>
      </div>
    </div>
  );
}

/** Vertical bars with values above; `current` index highlighted. */
export function BarChart({
  values,
  labels,
  colors,
  height = 96,
  onSelect,
}: {
  values: number[];
  labels?: string[];
  colors?: string[];
  height?: number;
  onSelect?: (index: number) => void;
}) {
  const max = Math.max(...values.map(Math.abs), 1);
  const W = 360;
  const H = height;
  const top = 16;
  const viewHeight = top + H + 22;
  const slot = W / Math.max(values.length, 1);
  const barW = Math.min(24, slot * 0.55);
  return (
    <svg
      viewBox={`0 0 ${W} ${viewHeight}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: viewHeight, display: 'block' }}
      role={onSelect ? 'group' : 'img'}
      aria-label={onSelect ? 'Monthly totals — tap a month' : 'Monthly totals'}
    >
      {values.map((v, i) => {
        const h = Math.max(2, (Math.abs(v) / max) * H);
        const x = i * slot + (slot - barW) / 2;
        const y = top + H - h;
        const color = colors?.[i] ?? (i === values.length - 1 ? 'var(--accent)' : 'var(--prior)');
        const dollars = Math.round(v / 100);
        const valueLabel =
          Math.abs(dollars) < 1000
            ? dollars.toLocaleString()
            : `${(dollars / 1000).toFixed(1).replace(/\.0$/, '')}k`;
        return (
          <g
            key={i}
            role={onSelect ? 'button' : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={
              onSelect
                ? `Show transactions for ${labels?.[i] ?? `month ${i + 1}`}`
                : undefined
            }
            onClick={onSelect ? () => onSelect(i) : undefined}
            onKeyDown={
              onSelect
                ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(i);
                    }
                  }
                : undefined
            }
            style={onSelect ? { cursor: 'pointer' } : undefined}
          >
            <rect x={x} y={y} width={barW} height={h} rx={1.5} fill={color} />
            <text
              x={x + barW / 2}
              y={Math.max(top - 4, y - 4)}
              textAnchor="middle"
              fontSize={10}
              fill="var(--muted)"
            >
              {v === 0 ? '' : valueLabel}
            </text>
            <text
              x={i * slot + slot / 2}
              y={top + H + 16}
              textAnchor="middle"
              fontSize={10}
              fill="var(--muted)"
            >
              {labels?.[i] ?? ''}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Filled line/area chart with horizontal gridlines. Handles empty, single
 * point, flat and negative series.
 */
export function AreaChart({
  values,
  height = 120,
  color = 'var(--accent)',
  gridlines = 4,
  ariaLabel = 'Trend',
  showYAxis = false,
  yAxisFormat = (value) => value.toLocaleString('en-US'),
}: {
  values: number[];
  height?: number;
  color?: string;
  gridlines?: number;
  ariaLabel?: string;
  showYAxis?: boolean;
  yAxisFormat?: (value: number, tickStep: number) => string;
}) {
  const W = 360;
  const padLeft = showYAxis ? 64 : 2;
  const padRight = 2;
  const padTop = 10;
  const padBottom = 6;
  const plotH = height - padTop - padBottom;
  const plotW = W - padLeft - padRight;

  if (values.length === 0) {
    return (
      <p className="muted" style={{ margin: '8px 0', fontSize: 13 }}>
        Builds as data comes in.
      </p>
    );
  }

  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    const pad = Math.abs(max) > 0 ? Math.abs(max) * 0.05 : 1;
    min -= pad;
    max += pad;
  }
  const span = max - min;
  const tickStep = span / (gridlines - 1);
  const x = (i: number) =>
    values.length === 1
      ? padLeft + plotW / 2
      : padLeft + (i / (values.length - 1)) * plotW;
  const y = (v: number) => padTop + (1 - (v - min) / span) * plotH;

  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const line = pts.join(' ');
  const area = `${padLeft},${padTop + plotH} ${line} ${W - padRight},${padTop + plotH}`;
  const lastX = values.length === 1 ? padLeft + plotW / 2 : W - padRight;
  const lastY = y(values[values.length - 1]);

  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height, display: 'block' }}
      role="img"
      aria-label={ariaLabel}
    >
      {Array.from({ length: gridlines }, (_, i) => {
        const gy = padTop + (plotH * i) / (gridlines - 1);
        return (
          <g key={i}>
            <line
              x1={padLeft}
              x2={W - padRight}
              y1={gy}
              y2={gy}
              stroke="var(--line)"
              strokeWidth="1"
              opacity="0.5"
            />
            {showYAxis && (
              <text
                x={padLeft - 6}
                y={gy + 3}
                textAnchor="end"
                fontSize="10"
                fill="var(--muted)"
              >
                {yAxisFormat(max - (span * i) / (gridlines - 1), tickStep)}
              </text>
            )}
          </g>
        );
      })}
      {showYAxis && (
        <line
          x1={padLeft}
          x2={padLeft}
          y1={padTop}
          y2={padTop + plotH}
          stroke="var(--line)"
          strokeWidth="1"
        />
      )}
      <polygon points={area} fill={color} opacity="0.15" />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={lastX} cy={lastY} r="3.5" fill={color} />
    </svg>
  );
}

/** Tiny bar strip for watch-list sparklines. Tappable when onSelect given. */
export function SparkBars({
  values,
  color = 'var(--accent)',
  onSelect,
  labels,
}: {
  values: number[];
  color?: string;
  onSelect?: (index: number) => void;
  /** Optional per-bar labels (e.g. month names) for tap targets. */
  labels?: string[];
}) {
  const max = Math.max(...values.map(Math.abs), 1);
  const bar = (v: number, key: number | string) => (
    <div
      key={key}
      style={{
        flex: 1,
        height: `${Math.max(6, (Math.abs(v) / max) * 100)}%`,
        background: v === 0 ? 'var(--line)' : color,
        borderRadius: 2,
      }}
    />
  );
  return (
    <div
      style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 28 }}
      role={onSelect ? 'group' : undefined}
      aria-label={onSelect ? 'Monthly totals — tap a month' : undefined}
    >
      {values.map((v, i) =>
        onSelect ? (
          <button
            key={i}
            type="button"
            onClick={() => onSelect(i)}
            aria-label={`Show transactions for ${labels?.[i] ?? `month ${i + 1}`}`}
            style={{
              flex: 1,
              height: '100%',
              display: 'flex',
              alignItems: 'flex-end',
              background: 'none',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              minWidth: 0,
            }}
          >
            {bar(v, i)}
          </button>
        ) : (
          bar(v, i)
        ),
      )}
    </div>
  );
}

function parseDay(d: string) {
  const [y, m, dd] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, dd);
}

/**
 * Goal progress chart: filled actual savings against the planned path.
 * All amounts in cents.
 */
export function GoalChart({
  points,
  target,
  startDate,
  targetDate,
  height = 140,
}: {
  points: { date: string; saved: number }[];
  target: number; // cents
  startDate: string;
  targetDate: string;
  height?: number;
}) {
  const W = 360;
  const padLeft = 48;
  const padRight = 8;
  const padTop = 10;
  const padBottom = 22;
  const plotH = height - padTop - padBottom;
  const plotW = W - padLeft - padRight;

  const actual = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of points) m.set(p.date, p.saved);
    return m;
  }, [points]);

  const dates = useMemo(() => {
    const set = new Set<string>([
      startDate,
      targetDate,
      ...[...actual.keys()].filter(
        (date) => date >= startDate && date <= targetDate,
      ),
    ]);
    return [...set].sort();
  }, [startDate, targetDate, actual]);

  const span = Math.max(parseDay(targetDate) - parseDay(startDate), 1);
  const plannedAt = (d: string) =>
    Math.round(
      (target * Math.min(1, Math.max(0, (parseDay(d) - parseDay(startDate)) / span))),
    );

  const maxVal = Math.max(
    target,
    ...dates.map((date) => actual.get(date) ?? 0),
    1,
  );

  const dateSpan = parseDay(targetDate) - parseDay(startDate);
  const x = (date: string) =>
    dateSpan > 0
      ? padLeft +
        Math.min(
          1,
          Math.max(0, (parseDay(date) - parseDay(startDate)) / dateSpan),
        ) *
          plotW
      : padLeft + plotW / 2;
  const y = (v: number) =>
    padTop + (1 - Math.min(maxVal, Math.max(0, v)) / maxVal) * plotH;

  const lineFor = (fn: (d: string) => number | null) => {
    const pts: string[] = [];
    dates.forEach((d) => {
      const v = fn(d);
      if (v !== null) pts.push(`${x(d).toFixed(1)},${y(v).toFixed(1)}`);
    });
    return pts.join(' ');
  };

  const plannedLine = lineFor((d) => plannedAt(d));
  const actualDates = dates.filter((d) => actual.has(d));
  const actualSeries = actualDates.map((date) => ({
    date,
    saved: actual.get(date) ?? 0,
  }));
  if (actualSeries.length > 0 && actualSeries[0].date > startDate) {
    actualSeries.unshift({ date: startDate, saved: 0 });
  }
  const actualPoints = actualSeries.map(({ date, saved }) => ({
    x: x(date),
    y: y(saved),
  }));
  const actualLine = actualPoints
    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(' ');
  const actualArea =
    actualPoints.length > 1
      ? `${actualPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} ${actualPoints[actualPoints.length - 1].x.toFixed(1)},${y(0).toFixed(1)} ${actualPoints[0].x.toFixed(1)},${y(0).toFixed(1)}`
      : '';
  const axisTicks = [maxVal, maxVal / 2, 0];
  const fmtLabel = (d: string) =>
    new Date(parseDay(d)).toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height, display: 'block' }}
        role="img"
        aria-label={`Saved versus planned goal progress, vertical axis from zero to ${formatMoney(maxVal, { cents: true })}`}
      >
        {axisTicks.map((tick, i) => (
          <g key={i}>
            <line
              x1={padLeft}
              x2={W - padRight}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--line)"
              strokeWidth="1"
            />
            <text
              x={padLeft - 6}
              y={y(tick) + 3}
              textAnchor="end"
              fontSize="10"
              fill="var(--muted)"
            >
              {formatMoney(tick, { cents: true })}
            </text>
          </g>
        ))}
        <line
          x1={padLeft}
          x2={padLeft}
          y1={padTop}
          y2={y(0)}
          stroke="var(--line)"
          strokeWidth="1"
        />
        {actualArea && (
          <polygon
            points={actualArea}
            fill="var(--accent)"
            opacity="0.32"
          />
        )}
        {plannedLine && (
          <polyline
            points={plannedLine}
            fill="none"
            stroke="var(--prior)"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
        )}
        {actualLine && (
          <polyline
            points={actualLine}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        <circle
          cx={x(targetDate)}
          cy={y(target)}
          r="4"
          fill="none"
          stroke="var(--prior)"
          strokeWidth="1.5"
        />
        <text
          x={padLeft}
          y={height - 4}
          fontSize="10"
          fill="var(--muted)"
        >
          {fmtLabel(startDate)}
        </text>
        <text
          x={W - padRight}
          y={height - 4}
          textAnchor="end"
          fontSize="10"
          fill="var(--muted)"
        >
          {fmtLabel(targetDate)}
        </text>
      </svg>
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          gap: 16,
          fontSize: 11,
          color: 'var(--muted)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            aria-hidden
            style={{
              width: 10,
              height: 10,
              borderRadius: 2,
              background: 'var(--accent)',
              opacity: 0.6,
            }}
          />
          Saved
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            aria-hidden
            style={{
              width: 14,
              borderTop: '2px dashed var(--prior)',
            }}
          />
          Planned
        </span>
      </div>
    </div>
  );
}

/** Paired income/spend mini bars for the period picker. */
export function MiniPair({ income, spend }: { income: number; spend: number }) {
  const max = Math.max(income, spend, 1);
  const h = (v: number) => `${Math.max(8, (v / max) * 100)}%`;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'flex-end', gap: 2, height: 22 }} aria-hidden>
      <span
        style={{
          width: 4,
          height: h(income),
          background: 'var(--good)',
          borderRadius: 1,
        }}
      />
      <span
        style={{
          width: 4,
          height: h(spend),
          background: 'var(--accent)',
          borderRadius: 1,
        }}
      />
    </span>
  );
}
