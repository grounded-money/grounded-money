import { describe, expect, it } from 'vitest';
import { ruleMatches, ruleUpdatesFor } from './rules.js';

const txn = {
  name: 'Coffee Shop',
  merchantName: 'Coffee Shop',
  description: 'COFFEE SHOP #123',
  categoryId: 'uncategorized',
  tags: ['old'],
  ignore: 'none',
  userEdited: [] as string[],
};

describe('ruleMatches', () => {
  it('contains matches merchant text case-insensitively', () => {
    expect(
      ruleMatches({ match: 'contains', text: 'coffee' }, txn),
    ).toBe(true);
    expect(
      ruleMatches({ match: 'contains', text: 'bookstore' }, txn),
    ).toBe(false);
  });

  it('exact requires full-field equality', () => {
    expect(ruleMatches({ match: 'exact', text: 'Coffee Shop' }, txn)).toBe(
      true,
    );
    expect(ruleMatches({ match: 'exact', text: 'Coffee' }, txn)).toBe(false);
  });
});

describe('ruleUpdatesFor', () => {
  const rule = {
    match: 'contains' as const,
    text: 'coffee',
    enabled: true,
    actions: {
      categoryId: 'dining',
      customName: 'Coffee run',
      addTags: ['coffee', 'old'],
      ignore: 'budget' as const,
    },
  };

  it('applies all actions to an untouched transaction', () => {
    const u = ruleUpdatesFor(rule, txn);
    expect(u).toMatchObject({
      categoryId: 'dining',
      customName: 'Coffee run',
      ignore: 'budget',
    });
    expect(u?.tags).toEqual(['old', 'coffee']);
  });

  it('never overwrites user-edited fields', () => {
    const u = ruleUpdatesFor(rule, {
      ...txn,
      userEdited: ['categoryId', 'customName', 'tags', 'ignore'],
    });
    expect(u).toBeNull();
  });

  it('applies only the non-edited subset', () => {
    const u = ruleUpdatesFor(rule, {
      ...txn,
      userEdited: ['categoryId'],
    });
    expect(u).not.toHaveProperty('categoryId');
    expect(u?.customName).toBe('Coffee run');
  });

  it('ignores disabled rules and non-matches', () => {
    expect(ruleUpdatesFor({ ...rule, enabled: false }, txn)).toBeNull();
    expect(ruleUpdatesFor({ ...rule, text: 'nope' }, txn)).toBeNull();
  });
});
