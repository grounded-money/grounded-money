import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { json } from './lib/http.js';
import { verifyPlaidWebhook } from './lib/plaidwebhook.js';
import { syncItemTransactions } from './lib/transactions.js';
import { syncItemRecurring } from './lib/recurring.js';
import { markItemStatus } from './lib/sync.js';
import { refreshItemBalances } from './lib/plaiddata.js';

const SYNC_CODES = new Set([
  'SYNC_UPDATES_AVAILABLE',
  'INITIAL_UPDATE',
  'HISTORICAL_UPDATE',
  'DEFAULT_UPDATE',
]);

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const jwt =
    event.headers['plaid-verification'] ?? event.headers['Plaid-Verification'];
  if (!jwt) return json(401, { errors: ['Missing verification'] });

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
    : (event.body ?? '');

  const payload = await verifyPlaidWebhook(jwt, rawBody);
  if (!payload) return json(401, { errors: ['Invalid webhook'] });

  const type = payload.webhook_type as string | undefined;
  const code = payload.webhook_code as string | undefined;
  const itemId = payload.item_id as string | undefined;
  if (!itemId) return json(200, { ok: true });

  if (type === 'ITEM') {
    if (code === 'ERROR') {
      const errorCode = (payload.error as { error_code?: string } | undefined)
        ?.error_code;
      if (errorCode === 'ITEM_LOGIN_REQUIRED') {
        await markItemStatus(itemId, 'login_required');
      }
    } else if (code === 'LOGIN_REPAIRED' || code === 'PENDING_EXPIRATION') {
      await markItemStatus(itemId, 'ok');
    }
    return json(200, { ok: true });
  }

  if (type === 'TRANSACTIONS' && code === 'RECURRING_TRANSACTIONS_UPDATE') {
    await syncItemRecurring(itemId).catch(() => {});
    return json(200, { ok: true });
  }

  if (type === 'TRANSACTIONS' && code && SYNC_CODES.has(code)) {
    const res = await syncItemTransactions(itemId);
    if (!res.ok) return json(500, { errors: [res.error ?? 'sync failed'] });
    // New transactions usually mean moved money — refresh balances too so the
    // UI doesn't show stale numbers until the next scheduled sync.
    await Promise.all([
      syncItemRecurring(itemId).catch(() => {}),
      refreshItemBalances(itemId).catch(() => {}),
    ]);
    return json(200, { ok: true });
  }

  return json(200, { ok: true });
}
