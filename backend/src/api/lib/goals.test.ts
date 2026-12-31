import { describe, expect, it } from 'vitest';
import {
  goalMath,
  monthsLeft,
  plannedSaved,
  savedForGoal,
} from './goals.js';

const GOAL = {
  target: 120000, // $1,200 in cents
  startDate: '2026-12-27',
  targetDate: '2027-12-27',
};

describe('monthsLeft', () => {
  it('counts whole calendar months to the target month', () => {
    expect(monthsLeft('2026-12-27', '2027-12-27')).toBe(12);
    expect(monthsLeft('2026-12-27', '2027-01-15')).toBe(1);
    expect(monthsLeft('2026-12-27', '2026-12-27')).toBe(0);
    expect(monthsLeft('2026-12-27', '2026-11-01')).toBe(-1);
  });
});

describe('plannedSaved', () => {
  it('interpolates linearly from start to target', () => {
    expect(plannedSaved(120000, '2026-01-01', '2027-01-01', '2026-01-01')).toBe(0);
    // ~halfway through a 365-day span
    expect(plannedSaved(120000, '2026-01-01', '2027-01-01', '2026-07-02')).toBeCloseTo(59836, 0);
    expect(plannedSaved(120000, '2026-01-01', '2027-01-01', '2027-01-01')).toBe(120000);
    expect(plannedSaved(120000, '2026-01-01', '2027-01-01', '2025-12-01')).toBe(0);
  });
});

describe('goalMath', () => {
  it('$1,200 in 12 months with $0 saved needs $100 a month', () => {
    const m = goalMath(GOAL, 0, '2026-12-27');
    expect(m.toGo).toBe(120000);
    expect(m.neededPerMonth).toBe(10000);
    expect(m.onTrack).toBe(true); // planned is also 0 on day one
  });

  it('saved money drops "to go" and the monthly need', () => {
    const m = goalMath(GOAL, 60000, '2027-06-27');
    expect(m.toGo).toBe(60000);
    // 6 months left, half saved already
    expect(m.neededPerMonth).toBe(10000);
    expect(m.onTrack).toBe(true);
  });

  it('flags goals behind the planned path', () => {
    const m = goalMath(GOAL, 0, '2027-06-27');
    // planned at mid-point ~ $600
    expect(m.plannedSaved).toBeGreaterThan(50000);
    expect(m.onTrack).toBe(false);
    expect(m.behindBy).toBe(m.plannedSaved);
  });

  it('past-due goals need the whole remainder now', () => {
    const m = goalMath(GOAL, 30000, '2028-01-01');
    expect(m.neededPerMonth).toBe(90000);
    expect(m.onTrack).toBe(false);
  });
});

describe('savedForGoal', () => {
  const accounts = new Map([
    ['acct-1', { SK: 'acct-1', current: 1234.56 }],
  ]);

  it('manual source returns savedAmount', () => {
    expect(
      savedForGoal(
        { savedSource: 'manual', savedAmount: 5000, accountId: null },
        accounts,
      ),
    ).toBe(5000);
  });

  it('account source returns the account balance in cents', () => {
    expect(
      savedForGoal(
        { savedSource: 'account', savedAmount: null, accountId: 'acct-1' },
        accounts,
      ),
    ).toBe(123456);
  });

  it('missing account falls back to savedAmount or 0', () => {
    expect(
      savedForGoal(
        { savedSource: 'account', savedAmount: 700, accountId: 'nope' },
        accounts,
      ),
    ).toBe(700);
    expect(
      savedForGoal(
        { savedSource: 'account', savedAmount: null, accountId: 'nope' },
        accounts,
      ),
    ).toBe(0);
  });

  it('sums multiple linked accounts plus the manual amount', () => {
    const multi = new Map([
      ['acct-1', { SK: 'acct-1', current: 1000 }],
      ['acct-2', { SK: 'acct-2', current: 250.5 }],
      ['manual-9', { SK: 'manual-9', current: 40 }],
    ]);
    expect(
      savedForGoal(
        {
          savedSource: 'account',
          savedAmount: 1234,
          accountId: 'acct-1',
          accountIds: ['acct-1', 'acct-2', 'manual-9', 'acct-1'],
        },
        multi,
      ),
    ).toBe(1234 + 100000 + 25050 + 4000);
  });

  it('accountIds takes precedence over legacy accountId', () => {
    const multi = new Map([
      ['acct-1', { SK: 'acct-1', current: 1000 }],
      ['acct-2', { SK: 'acct-2', current: 10 }],
    ]);
    expect(
      savedForGoal(
        {
          savedSource: 'account',
          savedAmount: 0,
          accountId: 'acct-1',
          accountIds: ['acct-2'],
        },
        multi,
      ),
    ).toBe(1000);
  });
});
