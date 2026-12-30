import { describe, expect, it } from 'vitest';
import {
  avgDaysFor,
  inferRecurringFrequency,
  monthlyEquivalent,
  priceIncrease,
  rollForward,
  stepDate,
  yearlyTotal,
} from './recurring.js';

describe('stepDate', () => {
  it('steps weeks and clamps month ends', () => {
    expect(stepDate('2026-01-05', 'weekly')).toBe('2026-01-12');
    expect(stepDate('2026-01-05', 'biweekly')).toBe('2026-01-19');
    expect(stepDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(stepDate('2026-02-28', 'monthly')).toBe('2026-03-28');
    expect(stepDate('2026-12-15', 'monthly')).toBe('2027-01-15');
    expect(stepDate('2024-02-29', 'yearly')).toBe('2025-02-28');
    expect(stepDate('2026-01-10', 'semimonthly')).toBe('2026-01-25');
    expect(stepDate('2026-01-31', 'biannual', null, 31)).toBe('2026-07-31');
    expect(stepDate('2026-08-31', 'biannual', null, 31)).toBe('2027-02-28');
    expect(stepDate('2026-02-28', 'biannual', null, 31)).toBe('2026-08-31');
    expect(stepDate('2026-01-31', 'bimonthly', null, 31)).toBe('2026-03-31');
    expect(stepDate('2026-11-30', 'bimonthly', null, 30)).toBe('2027-01-30');
    expect(stepDate('2026-01-31', 'quarterly', null, 31)).toBe('2026-04-30');
    expect(stepDate('2026-10-31', 'quarterly', null, 31)).toBe('2027-01-31');
  });

  it('uses avgDays for unknown frequency', () => {
    expect(stepDate('2026-01-01', 'unknown', 10)).toBe('2026-01-11');
    expect(stepDate('2026-01-01', 'unknown', null)).toBe('2026-01-31');
  });
});

describe('rollForward', () => {
  it('advances past dates until on/after the floor', () => {
    expect(rollForward('2026-01-05', 'monthly', null, '2026-03-10')).toBe(
      '2026-04-05',
    );
    expect(rollForward('2026-03-15', 'monthly', null, '2026-03-10')).toBe(
      '2026-03-15',
    );
    // Without an anchor the clamped day drifts (Feb has no 31st)…
    expect(rollForward('2026-01-31', 'monthly', null, '2026-03-01')).toBe(
      '2026-03-28',
    );
    // …with anchorDay=31 it returns to the 31st.
    expect(
      rollForward('2026-01-31', 'monthly', null, '2026-03-01', 31),
    ).toBe('2026-03-31');
    expect(stepDate('2026-02-28', 'monthly', null, 31)).toBe('2026-03-31');
  });
});

describe('equivalents', () => {
  it('converts frequencies to monthly and yearly totals', () => {
    expect(monthlyEquivalent(10000, 'monthly')).toBe(10000);
    expect(monthlyEquivalent(10000, 'weekly')).toBe(Math.round((10000 * 52) / 12));
    expect(monthlyEquivalent(10000, 'biweekly')).toBe(Math.round((10000 * 26) / 12));
    expect(monthlyEquivalent(10000, 'semimonthly')).toBe(20000);
    expect(monthlyEquivalent(10000, 'bimonthly')).toBe(5000);
    expect(monthlyEquivalent(10000, 'quarterly')).toBe(3333);
    expect(monthlyEquivalent(10000, 'biannual')).toBe(1667);
    expect(monthlyEquivalent(120000, 'yearly')).toBe(10000);
    expect(yearlyTotal(10000, 'monthly')).toBe(120000);
    expect(yearlyTotal(10000, 'bimonthly')).toBe(60000);
    expect(yearlyTotal(10000, 'quarterly')).toBe(40000);
    expect(yearlyTotal(10000, 'biannual')).toBe(20000);
    expect(yearlyTotal(10000, 'weekly')).toBe(520000);
    expect(yearlyTotal(120000, 'yearly')).toBe(120000);
  });

  it('uses avgDays for unknown frequency', () => {
    // ~every 10 days → 30.44/10 ≈ 3.04 charges a month
    expect(monthlyEquivalent(1000, 'unknown', 10)).toBe(3044);
    expect(avgDaysFor('weekly')).toBe(7);
    expect(avgDaysFor('unknown', 20)).toBe(20);
  });
});

describe('inferRecurringFrequency', () => {
  it('detects monthly, bimonthly, quarterly, biannual and semimonthly charge patterns', () => {
    expect(
      inferRecurringFrequency([
        '2026-01-15',
        '2026-02-15',
        '2026-03-15',
        '2026-04-15',
      ])?.frequency,
    ).toBe('monthly');
    expect(
      inferRecurringFrequency([
        '2026-01-15',
        '2026-03-15',
        '2026-05-15',
        '2026-07-15',
      ])?.frequency,
    ).toBe('bimonthly');
    expect(
      inferRecurringFrequency([
        '2026-01-15',
        '2026-04-15',
        '2026-07-15',
        '2026-10-15',
      ])?.frequency,
    ).toBe('quarterly');
    expect(
      inferRecurringFrequency([
        '2025-08-15',
        '2026-02-15',
        '2026-08-15',
      ])?.frequency,
    ).toBe('biannual');
    expect(
      inferRecurringFrequency([
        '2026-01-01',
        '2026-01-15',
        '2026-02-01',
        '2026-02-15',
      ])?.frequency,
    ).toBe('semimonthly');
    expect(
      inferRecurringFrequency([
        '2026-02-01',
        '2026-02-15',
        '2026-03-01',
        '2026-03-15',
      ])?.frequency,
    ).toBe('biweekly');
  });

  it('returns null without a repeated interval', () => {
    expect(inferRecurringFrequency(['2026-01-01', '2026-02-15'])).toBeNull();
    expect(inferRecurringFrequency(['2026-01-01'])).toBeNull();
  });
});

describe('priceIncrease', () => {
  it('flags increases of $0.50 or more only', () => {
    expect(priceIncrease(1000, 1050)).toEqual({ from: 1000, to: 1050, diff: 50 });
    expect(priceIncrease(1000, 1049)).toBeNull();
    expect(priceIncrease(1000, 900)).toBeNull();
    expect(priceIncrease(null, 1000)).toBeNull();
    expect(priceIncrease(1000, null)).toBeNull();
  });
});
