import { describe, expect, it } from 'vitest';
import {
  formatCompactMoney,
  formatCompactMoneyForAxis,
  formatMoney,
  timeAgo,
} from './format';

describe('formatMoney', () => {
  it('formats whole dollars by default', () => {
    expect(formatMoney(3200)).toBe('$3,200');
    expect(formatMoney(-1100)).toBe('-$1,100');
  });

  it('formats cents when requested', () => {
    expect(formatMoney(2366, { cents: true })).toBe('$23.66');
    expect(formatMoney(10000, { cents: true })).toBe('$100');
  });

  it('handles null', () => {
    expect(formatMoney(null)).toBe('—');
  });
});

describe('formatCompactMoney', () => {
  it('uses compact currency labels for large values', () => {
    expect(formatCompactMoney(950)).toBe('$950');
    expect(formatCompactMoney(1250)).toBe('$1.3k');
    expect(formatCompactMoney(-2_500_000)).toBe('-$2.5M');
  });
});

describe('formatCompactMoneyForAxis', () => {
  it('adds precision for narrow ranges and reduces it as tick spacing grows', () => {
    expect(formatCompactMoneyForAxis(265_734.31, 1.44)).toBe('$265.734k');
    expect(formatCompactMoneyForAxis(265_734, 333)).toBe('$265.7k');
    expect(formatCompactMoneyForAxis(2_650_000, 1_000)).toBe('$2.650M');
  });
});

describe('timeAgo', () => {
  it('handles missing and recent times', () => {
    expect(timeAgo(null)).toBe('never');
    expect(timeAgo(new Date().toISOString())).toBe('just now');
    expect(timeAgo(new Date(Date.now() - 3 * 3600_000).toISOString())).toBe(
      '3h ago',
    );
  });
});
