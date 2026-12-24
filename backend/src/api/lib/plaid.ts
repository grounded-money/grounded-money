import { PlaidClient, PlaidEnvironment } from 'plaid';
import { getSecret } from './aws.js';

let client: PlaidClient | null = null;

export function plaidBaseUrl(): string {
  const env = process.env.PLAID_ENV ?? 'sandbox';
  if (env === 'production') return 'https://production.plaid.com';
  if (env === 'development') return 'https://development.plaid.com';
  return 'https://sandbox.plaid.com';
}

export async function plaid(): Promise<PlaidClient> {
  if (client) return client;
  const [clientId, secret] = await Promise.all([
    getSecret('/plaid/client-id'),
    getSecret('/plaid/secret'),
  ]);
  const env = process.env.PLAID_ENV ?? 'sandbox';
  client = new PlaidClient({
    clientId,
    environment:
      env === 'production'
        ? PlaidEnvironment.Production
        : env === 'development'
          ? 'https://development.plaid.com'
          : PlaidEnvironment.Sandbox,
    auth: { secret },
  });
  return client;
}
