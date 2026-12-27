import { useMemo } from 'react';
import { CategoryIcon } from './CategoryIcon';

export interface DonutSegment {
  label: string;
  amount: number; // cents; only positive amounts get a segment
  color: string;
  icon?: string;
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
  const gap = 0.035; // fraction of circumference between segments

  const arcs = useMemo(() => {
    const positive = segments.filter((s) => s.amount > 0);
    const total = positive.reduce((t, s) => t + s.amount, 0);
    if (total <= 0) return { arcs: [] as JSX.Element[], icons: [] as JSX.Element[], total: 0 };
    let offset = 0;
    const els: JSX.Element[] = [];
    const icons: JSX.Element[] = [];
    positive.forEach((s, i) => {
      const frac = s.amount / total;
      const len = Math.max(0, frac * c - gap * c);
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
      // Category icon on large segments, at the segment's mid-angle.
      if (s.icon && frac >= 0.09) {
        const mid = offset + (frac * c) / 2;
        const angle = (mid / c) * 2 * Math.PI - Math.PI / 2;
        const cx = size / 2 + r * Math.cos(angle);
        const cy = size / 2 + r * Math.sin(angle);
        icons.push(
          <span
            key={`icon-${i}`}
            style={{
              position: 'absolute',
              left: cx - 11,
              top: cy - 11,
              width: 22,
              height: 22,
              borderRadius: 6,
              background: 'var(--surface)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CategoryIcon icon={s.icon} color={s.color} size={16} />
          </span>,
        );
      }
      offset += frac * c;
    });
    return { arcs: els, icons, total };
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
      {arcs.icons}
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
  colors,
  height = 96,
}: {
  values: number[];
  labels?: string[];
  colors?: string[];
  height?: number;
}) {
  const max = Math.max(...values.map(Math.abs), 1);
  const W = 100;
  const H = height;
  const slot = W / Math.max(values.length, 1);
  const barW = Math.min(14, slot * 0.6);
  return (
    <svg
      viewBox={`0 0 ${W} ${H + 14}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: H + 14, display: 'block' }}
      role="img"
      aria-label="Monthly totals"
    >
      {values.map((v, i) => {
        const h = Math.max(2, (Math.abs(v) / max) * H);
        const x = i * slot + (slot - barW) / 2;
        const y = H - h;
        const color = colors?.[i] ?? (i === values.length - 1 ? 'var(--accent)' : 'var(--prior)');
        return (
          <g key={i}>
            <rect x={x} y={y} width={barW} height={h} rx={1.5} fill={color} />
            <text
              x={x + barW / 2}
              y={y - 2}
              textAnchor="middle"
              fontSize={5}
              fill="var(--muted)"
            >
              {v === 0 ? '' : Math.round(v / 100).toLocaleString()}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Tiny bar strip for watch-list sparklines. */
export function SparkBars({ values, color = 'var(--accent)' }: { values: number[]; color?: string }) {
  const max = Math.max(...values.map(Math.abs), 1);
  return (
    <div
      style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 28 }}
      aria-hidden
    >
      {values.map((v, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            height: `${Math.max(6, (Math.abs(v) / max) * 100)}%`,
            background: v === 0 ? 'var(--line)' : color,
            borderRadius: 2,
          }}
        />
      ))}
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
