import { api } from './client';

export interface BudgetRow {
  key: string;
  categoryId: string | null;
  name: string;
  group: 'bills' | 'spending' | 'income' | 'excluded';
  icon: string | null;
  color: string | null;
  limit: number | null; // cents
  spent: number; // cents, all spend
  budgetSpent: number; // cents, counts toward budget
  left: number | null; // cents
}

export interface FundBillRef {
  id: string;
  name: string;
  nextDate: string;
  amount: number; // cents
}

export interface FundRow {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  saved: number; // cents
  spent: number; // cents
  contributions: number; // cents
  monthlyContribution: number; // cents, computed for the viewed month
  suggestedMonthly: number | null; // cents, manual funds w/ one linked bill
  mode: 'manual' | 'auto';
  target: number | null; // cents
  fundStart: string | null; // YYYY-MM
  linkedBills: FundBillRef[];
  warning: string | null;
}

export interface BudgetsResponse {
  month: string;
  income: number | null;
  incomeActual: number;
  daysLeft: number;
  categories: BudgetRow[];
  funds: FundRow[];
  totals: {
    limit: number;
    spent: number;
    budgetSpent: number;
    left: number | null;
    income: number | null;
    leftForSavings: number | null;
    /** Sum of this month's fund contributions — part of the budget. */
    setAside: number;
    /** Fund-category spend during the previous month. */
    prevFundSpend: number;
    /** setAside − prevFundSpend; + = move to savings, − = move back. */
    netTransfer: number;
  };
  days: { date: string; cumulative: number }[];
  prevSpentMTD: number;
}

export function getBudgets(month: string) {
  return api<BudgetsResponse>(`/budgets/${encodeURIComponent(month)}`);
}

export function putBudgets(
  month: string,
  body: { income?: number | null; limits?: Record<string, number | null> },
) {
  return api<BudgetsResponse>(`/budgets/${encodeURIComponent(month)}`, {
    method: 'PUT',
    body,
  });
}
