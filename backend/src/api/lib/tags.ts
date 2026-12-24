import { randomBytes } from 'node:crypto';
import { deleteItem, putItem, queryAll, scanAll } from './db.js';

export class TagError extends Error {}

export async function listTags() {
  const records = await queryAll('TAG');
  // Also surface tags already used on transactions so the picker can suggest them.
  const all = await scanAll();
  const used = new Set<string>();
  for (const row of all) {
    if (typeof row.PK === 'string' && row.PK.startsWith('TXN#')) {
      for (const t of (row.tags as string[] | undefined) ?? []) used.add(t);
    }
  }
  return {
    tags: records,
    usedTags: [...used].sort(),
  };
}

export async function createTag(body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim();
  if (!name) throw new TagError('name is required');
  const id = `t-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomBytes(2).toString('hex')}`;
  const rec = {
    PK: 'TAG',
    SK: id,
    id,
    name,
    createdAt: new Date().toISOString(),
  };
  await putItem(rec);
  const { PK: _p, SK: _s, ...rest } = rec;
  return rest;
}

export async function deleteTag(id: string) {
  await deleteItem('TAG', id);
  return { ok: true };
}
