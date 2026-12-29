import { describe, expect, it } from 'vitest';
import { buildDigestMessage, fmtMoney } from './alerts.js';

describe('fmtMoney', () => {
  it('formats cents with commas and two decimals', () => {
    expect(fmtMoney(123456)).toBe('$1,234.56');
    expect(fmtMoney(50)).toBe('$0.50');
    expect(fmtMoney(0)).toBe('$0.00');
    expect(fmtMoney(-2500)).toBe('-$25.00');
  });
});

describe('buildDigestMessage', () => {
  const base = {
    monthLabel: 'December 2026',
    spent: 512345,
    left: 87755,
    over: [],
    next7: { count: 0, total: 0, items: [] },
  };

  it('summarizes spend, budget left, overs and upcoming bills', () => {
    const text = buildDigestMessage({
      ...base,
      over: [{ name: 'Groceries', overBy: 4231 }],
      next7: { count: 2, total: 115000, items: ['Rent', 'Internet'] },
    });
    expect(text).toContain('Weekly summary — December 2026');
    expect(text).toContain('$5,123.45');
    expect(text).toContain('$877.55 left');
    expect(text).toContain('Groceries by $42.31');
    expect(text).toContain('2 bills in the next 7 days ($1,150.00)');
    expect(text).toContain('Rent, Internet');
  });

  it('handles no budget and no bills', () => {
    const text = buildDigestMessage({
      ...base,
      left: null,
      spent: 1000,
    });
    expect(text).toContain('$10.00 so far.');
    expect(text).toContain('No bills due in the next 7 days.');
  });
});
