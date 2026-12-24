export interface Account {
  SK: string;
  itemId: string;
  mask: string | null;
  name: string;
  officialName: string | null;
  nickname: string;
  type: string;
  subtype: string | null;
  current: number | null;
  available: number | null;
  limit: number | null;
  currency: string;
  hidden: boolean;
  manual: boolean;
  inNetWorth: boolean;
  updatedAt: string;
}

export interface BankItem {
  SK: string;
  institution: string;
  institutionId: string | null;
  logo: string | null;
  status: string;
  lastSync: string | null;
  createdAt: string;
}

export interface AccountsResponse {
  accounts: Account[];
  items: BankItem[];
  connectionsUsed: number;
}

export interface LinkTokenResponse {
  link_token: string;
  connectionsUsed: number;
}

export type IgnoreState = 'none' | 'budget' | 'everything';

export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  accountId: string | null;
  amount: number; // integer cents, positive = money out
  name: string;
  customName?: string | null;
  merchantName?: string | null;
  description?: string | null;
  categoryId: string;
  plaidCategory?: string | null;
  note?: string | null;
  tags?: string[];
  ignore?: IgnoreState;
  taxDeductible?: boolean;
  reviewed?: boolean;
  pending?: boolean;
  source?: 'plaid' | 'manual';
  splits?: { categoryId: string; amount: number }[];
}

export interface Category {
  id: string;
  name: string;
  group: 'bills' | 'spending' | 'income' | 'excluded';
  icon: string;
  color: string;
}

export interface TransactionsResponse {
  transactions: Transaction[];
  total: number;
  reviewCount: number;
}

export interface TransactionPatch {
  name?: string;
  categoryId?: string;
  note?: string | null;
  tags?: string[];
  ignore?: IgnoreState;
  taxDeductible?: boolean;
  reviewed?: boolean;
}

export interface ManualTransactionBody {
  name: string;
  amount?: number; // dollars
  amountCents?: number;
  date?: string;
  categoryId?: string;
  accountId?: string | null;
  note?: string;
}
