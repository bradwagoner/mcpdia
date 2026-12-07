import type { Context } from '../context.js';
import type { GraphStore, SettingRow } from '../store/GraphStore.js';
import { UserError } from './errors.js';

/**
 * Settings are layered at read time: built-in, then pack, then team, then the
 * caller's own (schema.md). Object values merge key by key; anything else is
 * replaced by the most specific layer.
 */

export type OrientPreset = 'minimal' | 'standard' | 'verbose';

export interface OrientSettings {
  preset: OrientPreset;
  /** Replaces the built-in two-line intro when set. */
  intro?: string;
  /** Overrides the preset's number of top node types (0 hides the line). */
  topTypes?: number;
  /** Overrides whether `focus` words add "possibly relevant" results. */
  focus?: boolean;
}

/** Thresholds for the sectioned-bodies check (ADR 0028). */
export interface SectionedBodiesSettings {
  /** Body length, in characters, below which a node is never flagged. */
  min_chars: number;
  /** Section titles (`#` headings or all-bold lines) that make a body sectioned. */
  min_sections: number;
  /** List items that make a body sectioned. */
  min_items: number;
}

export interface Settings {
  orient: OrientSettings;
  house_rules: string[];
  /** Keys of the "start here" nodes. */
  pinned: string[];
  /** Cap on keys per `get` call. A setting so it can be raised without code changes. */
  'get.max_keys': number;
  'check.sectioned-bodies': SectionedBodiesSettings;
}

export const BUILT_IN: Settings = {
  orient: { preset: 'standard' },
  house_rules: [],
  pinned: [],
  'get.max_keys': 10,
  'check.sectioned-bodies': { min_chars: 1500, min_sections: 3, min_items: 10 },
};

/** What a stored value may look like. An object shape lists its keys; a stored object may set any of them. */
type Shape = 'count' | 'positive' | 'string' | 'boolean' | 'strings' | { oneOf: string[] } | { [key: string]: Shape };

const SHAPES: { [K in keyof Settings]: Shape } = {
  orient: {
    preset: { oneOf: ['minimal', 'standard', 'verbose'] },
    intro: 'string',
    topTypes: 'count',
    focus: 'boolean',
  },
  house_rules: 'strings',
  pinned: 'strings',
  'get.max_keys': 'positive',
  'check.sectioned-bodies': { min_chars: 'count', min_sections: 'count', min_items: 'count' },
};

/** Why `value` doesn't fit `shape`, or null when it does. */
function misfit(value: unknown, shape: Shape, path: string): string | null {
  const at = path ? ` at ${path}` : '';
  const whole = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  if (shape === 'count')
    return whole(value) && (value as number) >= 0 ? null : `expected a whole number, 0 or more${at}`;
  if (shape === 'positive')
    return whole(value) && (value as number) >= 1 ? null : `expected a whole number, 1 or more${at}`;
  if (shape === 'string') return typeof value === 'string' ? null : `expected text${at}`;
  if (shape === 'boolean') return typeof value === 'boolean' ? null : `expected true or false${at}`;
  if (shape === 'strings') {
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? null : `expected a list of text${at}`;
  }
  if ('oneOf' in shape && Array.isArray(shape.oneOf)) {
    return shape.oneOf.includes(value as string) ? null : `expected one of ${shape.oneOf.join(', ')}${at}`;
  }
  if (!isPlainObject(value)) return `expected an object${at}`;
  const fields = shape as { [key: string]: Shape };
  for (const [k, v] of Object.entries(value)) {
    const sub = path ? `${path}.${k}` : k;
    if (!Object.hasOwn(fields, k)) return `unknown key ${sub} (keys: ${Object.keys(fields).join(', ')})`;
    const why = misfit(v, fields[k]!, sub);
    if (why) return why;
  }
  return null;
}

/** Where `mcpdia settings set` writes: the shared layer of the write namespace. */
export const SET_SCOPE = 'team';

export function isSettingKey(key: string): key is keyof Settings {
  return Object.hasOwn(BUILT_IN, key);
}

/** Checks a value for a key and stores it in the team layer. Returns the value now in effect. */
export async function setSetting(store: GraphStore, ctx: Context, key: string, json: string): Promise<unknown> {
  if (!isSettingKey(key)) {
    throw new UserError(`Unknown setting: ${key}.`, `Settings: ${Object.keys(BUILT_IN).join(', ')}.`);
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new UserError(
      `The value for ${key} isn't JSON.`,
      `Quote strings: '"text"'. Default: ${JSON.stringify(BUILT_IN[key])}.`,
    );
  }
  const why = misfit(value, SHAPES[key], '');
  if (why) throw new UserError(`Bad value for ${key}: ${why}.`, `Default: ${JSON.stringify(BUILT_IN[key])}.`);
  await store.putSetting(ctx.writeNamespace, SET_SCOPE, key, value);
  return getSetting(store, ctx, key);
}

export interface SettingView {
  key: keyof Settings;
  value: unknown;
  /** The layers that changed it from the built-in value, in order; empty when it is the default. */
  from: string[];
}

/** Every setting with the value in effect for this caller and where it came from. */
export async function listSettings(store: GraphStore, ctx: Context): Promise<SettingView[]> {
  const out: SettingView[] = [];
  for (const key of Object.keys(BUILT_IN) as (keyof Settings)[]) {
    const rows = (await store.getSettings(ctx.namespaces, key)).filter((row) => scopeRank(row, ctx) > 0);
    out.push({ key, value: await getSetting(store, ctx, key), from: rows.map((r) => `${r.namespace}:${r.scope}`) });
  }
  return out;
}

export async function getSetting<K extends keyof Settings>(
  store: GraphStore,
  ctx: Context,
  key: K,
): Promise<Settings[K]> {
  const rows = (await store.getSettings(ctx.namespaces, key))
    .map((row) => ({ row, rank: scopeRank(row, ctx) }))
    .filter((r) => r.rank > 0)
    .sort((a, b) => a.rank - b.rank);

  let value: unknown = BUILT_IN[key];
  for (const { row } of rows) {
    value = isPlainObject(value) && isPlainObject(row.value) ? { ...value, ...row.value } : row.value;
  }
  return value as Settings[K];
}

/** 0 means "not for this caller". */
function scopeRank(row: SettingRow, ctx: Context): number {
  if (row.scope.startsWith('pack:')) return 1;
  if (row.scope === 'team') return 2;
  if (row.scope === `user:${ctx.caller}`) return 3;
  return 0;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
