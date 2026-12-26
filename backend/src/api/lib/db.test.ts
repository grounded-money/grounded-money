import { beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('./aws.js', () => ({
  TABLE_NAME: 'test-table',
  ddb: { send },
}));

import { queryAll } from './db.js';

describe('queryAll', () => {
  beforeEach(() => {
    send.mockReset();
    send.mockResolvedValue({ Items: [] });
  });

  it('adds sort-key bounds when provided', async () => {
    await queryAll('TXN#2025-02', ['id'], [
      '2025-02-01#',
      '2025-02-28#\uffff',
    ]);

    const command = send.mock.calls[0][0] as {
      input: Record<string, unknown>;
    };
    expect(command.input.KeyConditionExpression).toBe(
      'PK = :pk AND SK BETWEEN :skStart AND :skEnd',
    );
    expect(command.input.ExpressionAttributeValues).toEqual({
      ':pk': 'TXN#2025-02',
      ':skStart': '2025-02-01#',
      ':skEnd': '2025-02-28#\uffff',
    });
  });

  it('keeps partition-only queries unchanged without bounds', async () => {
    await queryAll('ACCT');

    const command = send.mock.calls[0][0] as {
      input: Record<string, unknown>;
    };
    expect(command.input.KeyConditionExpression).toBe('PK = :pk');
    expect(command.input.ExpressionAttributeValues).toEqual({
      ':pk': 'ACCT',
    });
  });
});
