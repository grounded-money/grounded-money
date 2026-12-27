import { Plaid } from 'plaid';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  DeleteParameterCommand,
  GetParameterCommand,
  PutParameterCommand,
} from '@aws-sdk/client-ssm';
import { plaid } from './plaid.js';
import { ddb, ssm, TABLE_NAME } from './aws.js';
import {
  getItem,
  putItem,
  queryAll,
  updateItem,
} from './db.js';

const ITEM_PK = 'ITEM';
const COUNTER_SK = '#count';
const REDIRECT_URI = 'https://grounded-money.github.io/grounded-money/';

function now() {
  return new Date().toISOString();
}

function todayNY() {
  // YYYY-MM-DD in America/New_York
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export async function getConnectionCount(): Promise<number> {
  const rec = await getItem(ITEM_PK, COUNTER_SK);
  return (rec?.count as number) ?? 0;
}

async function incrementConnectionCount() {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: ITEM_PK, SK: COUNTER_SK },
      UpdateExpression: 'ADD #c :one SET updatedAt = :now',
      ExpressionAttributeNames: { '#c': 'count' },
      ExpressionAttributeValues: { ':one': 1, ':now': now() },
    }),
  );
}

async function storeAccessToken(itemId: string, accessToken: string) {
  await ssm.send(
    new PutParameterCommand({
      Name: `/budget/items/${itemId}/token`,
      Value: accessToken,
      Type: 'SecureString',
      Overwrite: true,
    }),
  );
}

export async function getAccessToken(itemId: string): Promise<string | null> {
  try {
    const res = await ssm.send(
      new GetParameterCommand({
        Name: `/budget/items/${itemId}/token`,
        WithDecryption: true,
      }),
    );
    return res.Parameter?.Value ?? null;
  } catch {
    return null;
  }
}

async function deleteAccessToken(itemId: string) {
  try {
    await ssm.send(
      new DeleteParameterCommand({ Name: `/budget/items/${itemId}/token` }),
    );
  } catch {
    // already gone
  }
}

export async function createLinkToken(
  clientUserId: string,
  mode: 'create' | 'update',
  itemId?: string,
) {
  const api = await plaid();
  const user = { client_user_id: clientUserId };
  const countryCodes = [Plaid.CountryCode.Us];
  const connectionsUsed = await getConnectionCount();

  if (mode === 'update') {
    if (!itemId) throw new Error('itemId required for update mode');
    const accessToken = await getAccessToken(itemId);
    if (!accessToken) throw new Error('Connection not found');
    const res = await api.link.createToken({
      user,
      client_name: 'Grounded Money',
      country_codes: countryCodes,
      language: 'en',
      access_token: accessToken,
      update: { account_selection_enabled: false },
    });
    return { link_token: res.link_token, connectionsUsed };
  }

  const res = await api.link.createToken({
    user,
    client_name: 'Grounded Money',
    products: [Plaid.Products.Transactions],
    transactions: { days_requested: 180 },
    additional_consented_products: [Plaid.Products.Liabilities],
    country_codes: countryCodes,
    language: 'en',
    redirect_uri: REDIRECT_URI,
    webhook: process.env.PLAID_WEBHOOK_URL,
  });
  return { link_token: res.link_token, connectionsUsed };
}

async function fetchInstitutionLogo(institutionId: string): Promise<{
  name?: string;
  logo?: string;
} | null> {
  try {
    const api = await plaid();
    const res = await api.institutions.getById({
      institution_id: institutionId,
      country_codes: [Plaid.CountryCode.Us],
    });
    const inst = res.institution;
    return { name: inst.name, logo: inst.logo ?? undefined };
  } catch {
    return null;
  }
}

function mapAccount(a: Plaid.AccountBase, itemId: string) {
  return {
    PK: 'ACCT',
    SK: a.account_id,
    itemId,
    mask: a.mask ?? null,
    name: a.name,
    officialName: a.official_name ?? null,
    type: a.type,
    subtype: a.subtype ?? null,
    current: a.balances.current ?? null,
    available: a.balances.available ?? null,
    limit: a.balances.limit ?? null,
    currency: a.balances.iso_currency_code ?? a.balances.unofficial_currency_code ?? 'USD',
    hidden: false,
    manual: false,
    inNetWorth: true,
    nickname: a.official_name ?? a.name,
    nicknameCustom: false,
    updatedAt: now(),
  };
}

export async function exchangePublicToken(
  publicToken: string,
  institutionId: string | undefined,
  authSub: string,
) {
  const api = await plaid();
  const exchange = await api.item.exchangePublicToken({
    public_token: publicToken,
  });
  const accessToken = exchange.access_token;
  const itemId = exchange.item_id;

  await storeAccessToken(itemId, accessToken);

  let institutionName = 'Bank';
  let logo: string | undefined;
  if (institutionId) {
    const inst = await fetchInstitutionLogo(institutionId);
    institutionName = inst?.name ?? institutionName;
    logo = inst?.logo;
  }

  await putItem({
    PK: ITEM_PK,
    SK: itemId,
    institution: institutionName,
    institutionId: institutionId ?? null,
    logo: logo ?? null,
    status: 'ok',
    cursor: null,
    lastSync: now(),
    createdAt: now(),
    owner: authSub,
  });
  await incrementConnectionCount();

  await refreshItemBalances(itemId);
  await writeSnapshot();
  return { itemId };
}

export async function refreshItemBalances(itemId: string) {
  const accessToken = await getAccessToken(itemId);
  if (!accessToken) throw new Error('Connection not found');
  const api = await plaid();
  const res = await api.accounts.get({ access_token: accessToken });
  for (const a of res.accounts) {
    const mapped = mapAccount(a, itemId);
    // Keep a user-set nickname across syncs.
    const existing = await getItem('ACCT', a.account_id);
    if (existing?.nicknameCustom === true && existing.nickname) {
      mapped.nickname = existing.nickname;
      mapped.nicknameCustom = true;
    }
    await putItem(mapped);
  }
  await updateItem(ITEM_PK, itemId, { lastSync: now() });
}

/**
 * Pull /liabilities/get for one item and store credit-card payment details
 * (statement balance, minimum payment, next due date) on the ACCT records.
 * Amounts stay in dollars, matching `current`.
 */
export async function refreshItemLiabilities(itemId: string) {
  const accessToken = await getAccessToken(itemId);
  if (!accessToken) return;
  const api = await plaid();
  const res = await api.liabilities.get({ access_token: accessToken });
  const credit = new Map(
    (res.liabilities?.credit ?? []).map((c) => [c.account_id, c] as const),
  );
  for (const a of res.accounts) {
    const liab = credit.get(a.account_id);
    if (!liab) continue;
    await updateItem('ACCT', a.account_id, {
      statementBalance: liab.last_statement_balance ?? null,
      minimumPayment: liab.minimum_payment_amount ?? null,
      nextPaymentDueDate: liab.next_payment_due_date ?? null,
      lastPaymentAmount: liab.last_payment_amount ?? null,
      lastPaymentDate: liab.last_payment_date ?? null,
      liabilityUpdatedAt: now(),
    });
  }
}

export async function writeSnapshot() {
  const accounts = await listAccountsRaw();
  const date = todayNY();
  const year = date.slice(0, 4);
  const balances: Record<string, unknown> = {};
  for (const a of accounts) {
    balances[a.SK as string] = {
      current: a.current ?? null,
      available: a.available ?? null,
      type: a.type,
      itemId: a.itemId,
    };
  }
  await putItem({
    PK: `SNAP#${year}`,
    SK: date,
    balances,
    writtenAt: now(),
  });
}

export async function listAccountsRaw() {
  const all = await queryAll('ACCT');
  return all.filter((i) => i.hidden !== true) as Record<
    string,
    unknown
  >[];
}

export async function listAccounts() {
  const [accounts, items, connectionsUsed] = await Promise.all([
    listAccountsRaw(),
    listItems(),
    getConnectionCount(),
  ]);
  return { accounts, items, connectionsUsed };
}

export async function renameAccount(accountId: string, nickname: string) {
  const existing = await getItem('ACCT', accountId);
  if (!existing) throw new Error('Account not found');
  const trimmed = nickname.trim();
  if (trimmed) {
    await updateItem('ACCT', accountId, {
      nickname: trimmed,
      nicknameCustom: true,
    });
    return { nickname: trimmed };
  }
  const fallback =
    (existing.officialName as string) ?? (existing.name as string) ?? '';
  await updateItem('ACCT', accountId, {
    nickname: fallback,
    nicknameCustom: false,
  });
  return { nickname: fallback };
}

export async function listItems() {
  const recs = await queryAll(ITEM_PK);
  return recs.filter((r) => r.SK !== COUNTER_SK);
}

export async function unlinkItem(itemId: string) {
  const accessToken = await getAccessToken(itemId);
  if (accessToken) {
    try {
      const api = await plaid();
      await api.item.remove({ access_token: accessToken });
    } catch {
      // token may already be invalid; still mark unlinked locally
    }
  }
  await deleteAccessToken(itemId);
  await updateItem(ITEM_PK, itemId, { status: 'unlinked', unlinkedAt: now() });
  // Hide the item's accounts but keep the rows for history.
  const accounts = await listAccountsRaw();
  for (const a of accounts) {
    if (a.itemId === itemId) {
      await ddb.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { PK: 'ACCT', SK: a.SK },
          UpdateExpression: 'SET hidden = :h',
          ExpressionAttributeValues: { ':h': true },
        }),
      );
    }
  }
}

export async function refreshAllBalances() {
  const items = await listItems();
  const results: { itemId: string; ok: boolean; error?: string }[] = [];
  for (const item of items) {
    if (item.status !== 'ok') continue;
    try {
      await refreshItemBalances(item.SK as string);
      results.push({ itemId: item.SK as string, ok: true });
    } catch (e) {
      results.push({
        itemId: item.SK as string,
        ok: false,
        error: e instanceof Error ? e.message : 'failed',
      });
    }
  }
  await writeSnapshot();
  return results;
}
