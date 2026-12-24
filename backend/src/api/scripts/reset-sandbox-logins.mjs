#!/usr/bin/env node
// Force every linked Sandbox item into a login-required state so the app's
// Reconnect flow can be tested end to end.
//
// Usage (from backend/src/api, with AWS credentials for the dev account):
//   TABLE_NAME=<stack TableName output> node scripts/reset-sandbox-logins.mjs
// (TABLE_NAME is optional; without it only Plaid is reset, not the DB status.)
//
// Refuses to run when PLAID_ENV=production.

import {
  SSMClient,
  GetParameterCommand,
  GetParametersByPathCommand,
} from '@aws-sdk/client-ssm';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const env = process.env.PLAID_ENV ?? 'sandbox';
if (env === 'production') {
  console.error('Refusing to run against production.');
  process.exit(1);
}

const region = process.env.AWS_REGION ?? 'us-east-2';
const prefix = process.env.SSM_PREFIX ?? '/budget';
const base =
  env === 'development'
    ? 'https://development.plaid.com'
    : 'https://sandbox.plaid.com';

const ssm = new SSMClient({ region });

const getParam = async (name) => {
  const res = await ssm.send(
    new GetParameterCommand({
      Name: `${prefix}${name}`,
      WithDecryption: true,
    }),
  );
  return res.Parameter?.Value;
};

const [clientId, secret] = await Promise.all([
  getParam('/plaid/client-id'),
  getParam('/plaid/secret'),
]);
if (!clientId || !secret) {
  console.error('Missing /plaid/client-id or /plaid/secret in SSM.');
  process.exit(1);
}

const plaidPost = async (path, body) => {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, secret, ...body }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

const { Parameters = [] } = await ssm.send(
  new GetParametersByPathCommand({
    Path: `${prefix}/items/`,
    Recursive: true,
    WithDecryption: true,
  }),
);

const tokens = Parameters.filter((p) => p.Name?.endsWith('/token'));
if (tokens.length === 0) {
  console.log('No stored item tokens found.');
  process.exit(0);
}

const tableName = process.env.TABLE_NAME;
const ddb = tableName
  ? DynamoDBDocumentClient.from(new DynamoDBClient({ region }))
  : null;

for (const param of tokens) {
  const itemId = param.Name.split('/').at(-2);
  const { status, data } = await plaidPost('/sandbox/item/reset_login', {
    access_token: param.Value,
  });
  if (status === 200) {
    console.log(`reset login for item ${itemId}`);
    // Items linked before PLAID_WEBHOOK_URL was configured get no webhook, so
    // mark them broken locally too.
    if (ddb) {
      await ddb.send(
        new UpdateCommand({
          TableName: tableName,
          Key: { PK: 'ITEM', SK: itemId },
          UpdateExpression:
            'SET #s = :s, statusChangedAt = :now',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: {
            ':s': 'login_required',
            ':now': new Date().toISOString(),
          },
        }),
      );
    }
  } else {
    console.log(
      `item ${itemId}: ${data?.error_code ?? data?.error_message ?? status}`,
    );
  }
}
