import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';

export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const ssm = new SSMClient({});

export const TABLE_NAME = process.env.TABLE_NAME!;
export const SSM_PREFIX = process.env.SSM_PREFIX ?? '/budget';

const paramCache = new Map<string, string>();

export async function getSecret(name: string): Promise<string> {
  const cached = paramCache.get(name);
  if (cached) return cached;
  const res = await ssm.send(
    new GetParameterCommand({
      Name: `${SSM_PREFIX}${name}`,
      WithDecryption: true,
    }),
  );
  const value = res.Parameter?.Value;
  if (!value) throw new Error(`Missing SSM parameter ${SSM_PREFIX}${name}`);
  paramCache.set(name, value);
  return value;
}
