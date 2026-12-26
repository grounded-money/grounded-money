import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { TABLE_NAME, ddb } from './aws.js';

export async function getItem(pk: string, sk: string) {
  const res = await ddb.send(
    new GetCommand({ TableName: TABLE_NAME, Key: { PK: pk, SK: sk } }),
  );
  return res.Item;
}

export async function putItem(item: Record<string, unknown>) {
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
}

export async function deleteItem(pk: string, sk: string) {
  await ddb.send(
    new DeleteCommand({ TableName: TABLE_NAME, Key: { PK: pk, SK: sk } }),
  );
}

export async function updateItem(
  pk: string,
  sk: string,
  updates: Record<string, unknown>,
) {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets: string[] = [];
  let i = 0;
  for (const [k, v] of Object.entries(updates)) {
    const nk = `#k${i}`;
    const vk = `:v${i}`;
    names[nk] = k;
    values[vk] = v;
    sets.push(`${nk} = ${vk}`);
    i++;
  }
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: pk, SK: sk },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }),
  );
}

export async function queryAll(
  pk: string,
  projection?: string[],
  sortKeyRange?: readonly [string, string],
) {
  const items: Record<string, unknown>[] = [];
  let lastKey: Record<string, unknown> | undefined;
  const values: Record<string, unknown> = { ':pk': pk };
  let keyCondition = 'PK = :pk';
  if (sortKeyRange) {
    keyCondition += ' AND SK BETWEEN :skStart AND :skEnd';
    values[':skStart'] = sortKeyRange[0];
    values[':skEnd'] = sortKeyRange[1];
  }
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        KeyConditionExpression: keyCondition,
        ExpressionAttributeValues: values,
        ExclusiveStartKey: lastKey,
        ...(projection?.length
          ? {
              ProjectionExpression: projection
                .map((_, i) => `#p${i}`)
                .join(', '),
              ExpressionAttributeNames: Object.fromEntries(
                projection.map((a, i) => [`#p${i}`, a]),
              ),
            }
          : {}),
      }),
    );
    items.push(...((res.Items ?? []) as Record<string, unknown>[]));
    lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey);
  return items;
}

export async function scanAll() {
  const items: Record<string, unknown>[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new ScanCommand({
        TableName: TABLE_NAME,
        ExclusiveStartKey: lastKey,
      }),
    );
    items.push(...((res.Items ?? []) as Record<string, unknown>[]));
    lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey);
  return items;
}
