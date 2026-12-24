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
