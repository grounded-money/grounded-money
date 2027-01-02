// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { Spending } from './Spending';
import { getSpending } from '../api/spending';
import { getBudgets } from '../api/budgets';
import { getCategories } from '../api/transactions';

vi.mock('../api/spending', () => ({
  getSpending: vi.fn(),
  getCategoryDetail: vi.fn(),
  getWatchlists: vi.fn(),
  createWatchlist: vi.fn(),
  deleteWatchlist: vi.fn(),
  getWatchlistTransactions: vi.fn(),
}));
vi.mock('../api/budgets', () => ({
  getBudgets: vi.fn(),
  putBudgets: vi.fn(),
}));
vi.mock('../api/transactions', () => ({
  getTransactions: vi.fn(),
  getCategories: vi.fn(),
  updateTransaction: vi.fn(),
  createTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
  putSplits: vi.fn(),
  createRuleForMerchant: vi.fn(),
}));
vi.mock('../api/organize', () => ({
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  getRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  deleteRule: vi.fn(),
  applyRule: vi.fn(),
  previewRule: vi.fn(),
  getTags: vi.fn(),
  createTag: vi.fn(),
  deleteTag: vi.fn(),
}));
vi.mock('../api/recurring', () => ({
  getRecurring: vi.fn(),
  getRecurringMatches: vi.fn(),
  createRecurring: vi.fn(),
  updateRecurring: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

function monthResponse(month: string, spent: number) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const isCurrent = month === '2027-01';
  const label = isCurrent
    ? 'This month'
    : new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
  const periods = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(2027, 0 - i, 1));
    const mk = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const [py, pm] = mk.split('-').map(Number);
    const plast = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    periods.push({
      key: mk,
      label:
        mk === '2027-01'
          ? 'This month'
          : new Date(Date.UTC(py, pm - 1, 1)).toLocaleDateString('en-US', {
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            }),
      start: `${mk}-01`,
      end: mk === '2027-01' ? '2027-01-01' : `${mk}-${String(plast).padStart(2, '0')}`,
      current: mk === '2027-01',
      income: 300000,
      spend: mk === month ? spent : 10000,
    });
  }
  const start = `${month}-01`;
  const end = isCurrent ? '2027-01-01' : `${month}-${String(last).padStart(2, '0')}`;
  return {
    range: 'month' as const,
    includeBills: true,
    period: { key: month, label, start, end, current: isCurrent },
    periods,
    summary: {
      income: 300000,
      totalSpent: spent,
      billsSpent: 0,
      otherSpent: spent,
      net: 300000 - spent,
    },
    breakdown: {
      total: spent,
      byCategory: [
        {
          categoryId: 'c1',
          name: 'Groceries',
          icon: 'cart',
          color: '#f00',
          group: 'spending' as const,
          amount: spent,
          count: 2,
          hasRefunds: false,
        },
      ],
      byTag: [],
    },
    trends: [],
    frequent: [],
    largest: [],
    uncategorized: { count: 0, items: [] },
    excluded: [],
  };
}

function yearResponse(year: string, spent: number) {
  const isCurrent = year === '2027';
  const periods = [];
  for (let i = 5; i >= 0; i--) {
    const y = 2027 - i;
    periods.push({
      key: String(y),
      label: y === 2027 ? 'This year' : String(y),
      start: `${y}-01-01`,
      end: y === 2027 ? '2027-01-01' : `${y}-12-31`,
      current: y === 2027,
      income: 3000000,
      spend: String(y) === year ? spent : 500000,
    });
  }
  return {
    range: 'year' as const,
    includeBills: true,
    period: {
      key: year,
      label: isCurrent ? 'This year' : year,
      start: `${year}-01-01`,
      end: isCurrent ? '2027-01-01' : `${year}-12-31`,
      current: isCurrent,
    },
    periods,
    summary: {
      income: 3000000,
      totalSpent: spent,
      billsSpent: 0,
      otherSpent: spent,
      net: 3000000 - spent,
    },
    breakdown: {
      total: spent,
      byCategory: [
        {
          categoryId: 'c1',
          name: 'Groceries',
          icon: 'cart',
          color: '#f00',
          group: 'spending' as const,
          amount: spent,
          count: 2,
          hasRefunds: false,
        },
      ],
      byTag: [],
    },
    trends: [],
    frequent: [],
    largest: [],
    uncategorized: { count: 0, items: [] },
    excluded: [],
  };
}

function weekResponse(periodKey: string, spent: number) {
  const weeks = [
    { key: '2026-12-07', label: 'Dec 7 – Dec 13', end: '2026-12-13' },
    { key: '2026-12-14', label: 'Dec 14 – Dec 20', end: '2026-12-20' },
    { key: '2026-12-21', label: 'Dec 21 – Dec 27', end: '2026-12-27' },
    { key: '2026-12-28', label: 'This week', end: '2027-01-01' },
  ];
  const selected = weeks.find((week) => week.key === periodKey);
  if (!selected) throw new Error(`Unknown test week: ${periodKey}`);
  const current = selected.key === '2026-12-28';
  const total = current ? 12345 : spent;
  return {
    range: 'week' as const,
    includeBills: true,
    period: {
      key: selected.key,
      label: selected.label,
      start: selected.key,
      end: selected.end,
      current,
    },
    periods: weeks.map((week) => ({
      key: week.key,
      label: week.label,
      start: week.key,
      end: week.end,
      current: week.key === '2026-12-28',
      income: 30000,
      spend: week.key === periodKey ? total : 10000,
    })),
    summary: {
      income: 30000,
      totalSpent: total,
      billsSpent: 0,
      otherSpent: total,
      net: 30000 - total,
    },
    breakdown: {
      total,
      byCategory: [
        {
          categoryId: 'c1',
          name: 'Groceries',
          icon: 'cart',
          color: '#f00',
          group: 'spending' as const,
          amount: total,
          count: 2,
          hasRefunds: false,
        },
      ],
      byTag: [],
    },
    trends: [],
    frequent: [],
    largest: [],
    uncategorized: { count: 0, items: [] },
    excluded: [],
  };
}

function budgetResponse(month: string, limit: number, spent: number) {
  return {
    month,
    income: null,
    incomeActual: 0,
    daysLeft: month === '2027-01' ? 30 : 0,
    categories: [],
    funds: [],
    totals: {
      limit,
      spent,
      budgetSpent: spent,
      left: limit - spent,
      income: null,
      leftForSavings: null,
      setAside: 0,
      prevFundSpend: 0,
      netTransfer: 0,
    },
    days: [],
    prevSpentMTD: 0,
  };
}

describe('Spending donut period label', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getBudgets).mockResolvedValue(null as never);
    vi.mocked(getCategories).mockResolvedValue({ categories: [] } as never);
    vi.mocked(getSpending).mockImplementation(async (_r, _b, period) =>
      period === '2026-12'
        ? monthResponse('2026-12', 54321)
        : monthResponse('2027-01', 12345),
    );
  });

  it('updates the donut center label when a different month is selected', async () => {
    render(<Spending />);
    await waitFor(() =>
      expect(screen.getByText(/Total spent in January 2027/)).toBeTruthy(),
    );
    const januaryDonut = screen.getByRole('img', { name: 'Spending breakdown' });
    const currentMonthChip = screen.getByRole('option', { name: 'This month' });
    const decemberChip = screen.getByRole('option', { name: 'Dec 2026' });
    fireEvent.click(decemberChip);
    await waitFor(() =>
      expect(screen.getByText(/Total spent in December 2026/)).toBeTruthy(),
    );
    expect(screen.getByRole('option', { name: 'Dec 2026' })).not.toBe(
      decemberChip,
    );
    expect(screen.getByRole('option', { name: 'This month' })).not.toBe(
      currentMonthChip,
    );
    expect(screen.getByRole('img', { name: 'Spending breakdown' })).not.toBe(
      januaryDonut,
    );
    expect(screen.getAllByText('$543.21').length).toBeGreaterThan(0);

    const categoriesDonut = screen.getByRole('img', { name: 'Spending breakdown' });
    fireEvent.click(screen.getByRole('tab', { name: 'Tags' }));
    expect(screen.getByRole('img', { name: 'Spending breakdown' })).not.toBe(
      categoriesDonut,
    );
  });

  it('uses a compact label for a selected past week', async () => {
    vi.mocked(getSpending).mockImplementation(async (range, _b, period) =>
      range === 'week'
        ? weekResponse(period ?? '2026-12-28', 101344)
        : monthResponse('2027-01', 12345),
    );
    render(<Spending />);
    fireEvent.click(screen.getByRole('tab', { name: 'Week' }));
    await waitFor(() =>
      expect(screen.getByText(/Total spent in this week/)).toBeTruthy(),
    );

    fireEvent.click(screen.getByText('Dec 14 – Dec 20'));
    await waitFor(() =>
      expect(screen.getByText('Week of Dec 14')).toBeTruthy(),
    );
    expect(screen.queryByText(/Total spent in Dec 14/)).toBeNull();
    expect(screen.getAllByText('$1,013.44').length).toBeGreaterThan(0);
  });

  it('does not offer period chips from a stale range while switching', async () => {
    // While a range switch is in flight, `data` still holds the previous
    // range's response — its period chips must not be clickable, or a chip
    // key that doesn't exist in the new range reaches the API and the
    // backend silently falls back to the current period.
    let resolveYear: ((v: unknown) => void) | undefined;
    const calls: { range?: string; period?: string }[] = [];
    vi.mocked(getSpending).mockImplementation(
      (range, _b, period) =>
        new Promise((resolve) => {
          calls.push({ range, period });
          const valid =
            range === 'year'
              ? ['2022', '2023', '2024', '2025', '2026', '2027']
              : ['2026-12', '2027-01'];
          // Backend falls back to the last (current) period on unknown keys.
          const effective = valid.includes(period ?? '') ? period : undefined;
          if (range === 'year' && effective === undefined) {
            resolveYear = resolve;
          } else {
            resolve(
              range === 'year'
                ? yearResponse(effective ?? '2027', 3000000)
                : monthResponse(
                    effective ?? '2027-01',
                    effective === '2026-12' ? 54321 : 12345,
                  ),
            );
          }
        }) as never,
    );
    render(<Spending />);
    await waitFor(() =>
      expect(screen.getByText(/Total spent in January 2027/)).toBeTruthy(),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Year' }));
    await waitFor(() => expect(calls.some((c) => c.range === 'year')).toBe(true));

    // The month chips must not be offered while year data is loading.
    expect(screen.queryByText('Dec 2026')).toBeNull();

    resolveYear?.(yearResponse('2027', 3000000));
    await waitFor(() =>
      expect(screen.getByText(/Total spent in this year/)).toBeTruthy(),
    );
    expect(screen.getByText('2026')).toBeTruthy();
    // No mismatched period key may reach the API.
    expect(
      calls.filter(
        (c) => c.range === 'year' && c.period && !/^\d{4}$/.test(c.period),
      ),
    ).toHaveLength(0);
  });

  it('shows the selected past month budget, not the current month', async () => {
    vi.mocked(getBudgets).mockImplementation(async (month: string) =>
      (month === '2026-12'
        ? budgetResponse('2026-12', 100000, 80000)
        : budgetResponse(month, 200000, 50000)) as never,
    );
    render(<Spending />);
    await waitFor(() =>
      expect(screen.getByText(/Total spent in January 2027/)).toBeTruthy(),
    );
    // Current month budget: $2,000 limit, $500 spent, $1,500 left.
    await waitFor(() => expect(screen.getByText('$1,500 left')).toBeTruthy());

    fireEvent.click(screen.getByText('Dec 2026'));
    // December budget: $1,000 limit, $800 spent → $200 under (past tense).
    await waitFor(() => expect(screen.getByText('$200 under')).toBeTruthy());
    expect(screen.getByText('Under budget')).toBeTruthy();
    expect(screen.queryByText('$1,500 left')).toBeNull();
    expect(vi.mocked(getBudgets)).toHaveBeenCalledWith('2026-12');
  });
});
