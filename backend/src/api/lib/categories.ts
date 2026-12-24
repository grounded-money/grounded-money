export type CategoryGroup = 'bills' | 'spending' | 'income' | 'excluded';

export interface Category {
  id: string;
  name: string;
  group: CategoryGroup;
  icon: string;
  color: string;
}

const c = (
  id: string,
  name: string,
  group: CategoryGroup,
  icon: string,
  color: string,
): Category => ({ id, name, group, icon, color });

export const SEED_CATEGORIES: Category[] = [
  c('bills-utilities', 'Bills and utilities', 'bills', 'receipt', '#F0B54D'),
  c('auto-transport', 'Auto and transport', 'spending', 'car', '#5CC8B2'),
  c('car-maintenance', 'Car maintenance', 'spending', 'wrench', '#8FA8FF'),
  c('charitable', 'Charitable donations', 'spending', 'heart-handshake', '#93D177'),
  c('dining', 'Dining and drinks', 'spending', 'utensils', '#F28B82'),
  c('family-care', 'Family care', 'spending', 'baby', '#C9A7F5'),
  c('gifts', 'Gifts', 'spending', 'gift', '#F5C26B'),
  c('groceries', 'Groceries', 'spending', 'shopping-basket', '#93D177'),
  c('health-wellness', 'Health and wellness', 'spending', 'heart-pulse', '#F28B82'),
  c('home-garden', 'Home and garden', 'spending', 'home', '#A3B5AD'),
  c('house-supplies', 'House supplies', 'spending', 'package', '#8FA8FF'),
  c('loan-payment', 'Loan payment', 'spending', 'landmark', '#4A6B86'),
  c('medical', 'Medical', 'spending', 'stethoscope', '#F28B82'),
  c('prepping', 'Prepping', 'spending', 'tent', '#93D177'),
  c('shopping', 'Shopping', 'spending', 'shopping-bag', '#C9A7F5'),
  c('fun-money', 'Fun money', 'spending', 'gamepad-2', '#F5C26B'),
  c('fun-money-2', 'Fun money 2', 'spending', 'music', '#8FA8FF'),
  c('income', 'Income', 'income', 'banknote', '#93D177'),
  c('uncategorized', 'Uncategorized', 'spending', 'tag', '#A3B5AD'),
  c('transfers', 'Transfers', 'excluded', 'arrow-left-right', '#4A6B86'),
  c('card-payments', 'Card payments', 'excluded', 'credit-card', '#4A6B86'),
  c('reimbursements', 'Reimbursements', 'excluded', 'undo-2', '#4A6B86'),
];

const PFC_MAP: Record<string, string> = {
  FOOD_AND_DRINK: 'dining',
  TRANSPORTATION: 'auto-transport',
  TRAVEL: 'auto-transport',
  SHOPPING: 'shopping',
  ENTERTAINMENT: 'fun-money',
  PERSONAL_CARE: 'health-wellness',
  MEDICAL: 'medical',
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'home-garden',
  GOVERNMENT_AND_NON_PROFIT: 'charitable',
  INCOME: 'income',
  LOAN_PAYMENTS: 'loan-payment',
  BANK_FEES: 'bills-utilities',
  RENT_AND_UTILITIES: 'bills-utilities',
  TRANSFER_IN: 'transfers',
  TRANSFER_OUT: 'transfers',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'card-payments',
};

export function categoryIdForPfc(primary: string | null | undefined): string {
  if (!primary) return 'uncategorized';
  return PFC_MAP[primary] ?? 'uncategorized';
}
