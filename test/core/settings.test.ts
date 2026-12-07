import { beforeEach, describe, expect, it } from 'vitest';
import { settingLines } from '../../src/cli.js';
import { soloContext } from '../../src/context.js';
import { UserError } from '../../src/core/errors.js';
import { BUILT_IN, getSetting, listSettings, setSetting } from '../../src/core/settings.js';
import type { GraphStore } from '../../src/store/GraphStore.js';
import { SqliteStore } from '../../src/store/sqlite/SqliteStore.js';

const ctx = soloContext();
let store: GraphStore;

beforeEach(() => {
  store = new SqliteStore(':memory:');
});

const fails = (key: string, json: string): Promise<UserError> =>
  setSetting(store, ctx, key, json).then(
    () => {
      throw new Error('expected a refusal');
    },
    (e: unknown) => e as UserError,
  );

describe('setSetting', () => {
  it('stores a value in the team layer and returns what is now in effect', async () => {
    expect(await setSetting(store, ctx, 'get.max_keys', '20')).toBe(20);
    expect(await getSetting(store, ctx, 'get.max_keys')).toBe(20);
    expect(await store.getSettings(['default'], 'get.max_keys')).toEqual([
      { namespace: 'default', scope: 'team', value: 20 },
    ]);
  });

  it('merges part of an object over the default', async () => {
    expect(await setSetting(store, ctx, 'check.sectioned-bodies', '{"min_items": 15}')).toEqual({
      ...BUILT_IN['check.sectioned-bodies'],
      min_items: 15,
    });
  });

  it('replaces a value set before', async () => {
    await setSetting(store, ctx, 'get.max_keys', '20');
    await setSetting(store, ctx, 'get.max_keys', '15');
    expect(await getSetting(store, ctx, 'get.max_keys')).toBe(15);
  });

  it('refuses an unknown key, naming the known ones', async () => {
    const err = await fails('get.maxkeys', '20');
    expect(err).toBeInstanceOf(UserError);
    expect(err.message).toBe('Unknown setting: get.maxkeys.');
    expect(err.hint).toContain('get.max_keys');
  });

  it('refuses text that is not JSON', async () => {
    expect((await fails('house_rules', 'be nice')).message).toBe("The value for house_rules isn't JSON.");
  });

  it('refuses a value of the wrong shape, and a misspelled key inside an object', async () => {
    expect((await fails('get.max_keys', '"ten"')).message).toBe(
      'Bad value for get.max_keys: expected a whole number, 1 or more.',
    );
    expect((await fails('check.sectioned-bodies', '{"min_itmes": 15}')).message).toBe(
      'Bad value for check.sectioned-bodies: unknown key min_itmes (keys: min_chars, min_sections, min_items).',
    );
    expect((await fails('check.sectioned-bodies', '{"min_chars": -1}')).message).toBe(
      'Bad value for check.sectioned-bodies: expected a whole number, 0 or more at min_chars.',
    );
    expect((await fails('orient', '{"preset": "loud"}')).message).toBe(
      'Bad value for orient: expected one of minimal, standard, verbose at preset.',
    );
    expect(await store.getSettings(['default'], 'check.sectioned-bodies')).toEqual([]);
  });
});

describe('listSettings', () => {
  it('lists every setting with its value and where a change came from', async () => {
    await setSetting(store, ctx, 'get.max_keys', '20');
    const lines = settingLines(await listSettings(store, ctx));
    expect(lines).toContain('get.max_keys = 20   (set in default:team)');
    expect(lines).toContain('pinned = []');
    expect(lines).toContain('check.sectioned-bodies = {"min_chars":1500,"min_sections":3,"min_items":10}');
    expect(lines).toHaveLength(Object.keys(BUILT_IN).length);
  });
});
