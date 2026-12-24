import { describe, expect, it } from 'vitest';
import { formatMoney, timeAgo } from './format';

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

describe('timeAgo', () => {
  it('handles missing and recent times', () => {
    expect(timeAgo(null)).toBe('never');
    expect(timeAgo(new Date().toISOString())).toBe('just now');
    expect(timeAgo(new Date(Date.now() - 3 * 3600_000).toISOString())).toBe(
      '3h ago',
    );
  });
});
