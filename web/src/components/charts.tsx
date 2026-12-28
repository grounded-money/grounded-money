import { useMemo } from 'react';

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
}: {
  values: number[];
  height?: number;
  color?: string;
  gridlines?: number;
  ariaLabel?: string;
}) {
  const W = 360;
  const padX = 2;
  const padTop = 10;
  const padBottom = 6;
  const plotH = height - padTop - padBottom;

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
  const x = (i: number) =>
    values.length === 1
      ? W / 2
      : padX + (i / (values.length - 1)) * (W - padX * 2);
  const y = (v: number) => padTop + (1 - (v - min) / span) * plotH;

  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const line = pts.join(' ');
  const area = `${padX},${padTop + plotH} ${line} ${W - padX},${padTop + plotH}`;
  const lastX = values.length === 1 ? W / 2 : W - padX;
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
          <line
            key={i}
            x1={0}
            x2={W}
            y1={gy}
            y2={gy}
            stroke="var(--line)"
            strokeWidth="1"
            opacity="0.5"
          />
        );
      })}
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
