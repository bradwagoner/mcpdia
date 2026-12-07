import { createHash } from 'node:crypto';
import type { GraphStore, NodeFields, NodeRecord } from '../store/GraphStore.js';

/**
 * Housekeeping nodes: starter-set conflicts (ADR 0026) and graph warnings (ADR 0028).
 * Each one is about another node, has a fixed key per problem, remembers the evidence it
 * was written for as a hash, and is resolved by deleting it. The node it is about is never
 * edited. search, recent and orient leave these types out unless a type filter names one.
 */

export const CONFLICT_TYPE = 'conflict';
export const CONFLICTS_WITH = 'conflicts_with';
export const WARNING_TYPE = 'graph-warning';
export const WARNS_ABOUT = 'warns_about';
export const HOUSEKEEPING_TYPES = [CONFLICT_TYPE, WARNING_TYPE];

export function isHousekeeping(node: { type: string }): boolean {
  return HOUSEKEEPING_TYPES.includes(node.type);
}

/** What happened to a flag when it was raised. */
export type FlagState = 'new' | 'updated' | 'reopened' | 'open';

export interface Flag {
  /** Where the flag node lives and its fixed key. */
  namespace: string;
  key: string;
  fields: NodeFields;
  /** The property holding the evidence hash; `fields.properties` must set it. */
  hashProperty: string;
  /** The node it is about, and the link type that points there. */
  about: { namespace: string; key: string };
  linkType: string;
  /** A node to file it under with part_of, so flags don't crowd the top level. */
  parent?: { namespace: string; key: string };
  by: string;
}

/**
 * Writes or refreshes the flag node. Returns undefined when the user deleted it for this
 * exact evidence: a dismissal, which stays until the evidence changes. A flag closed as
 * fixed (`resolution: fixed`) that comes back is reopened, whatever the evidence.
 */
export async function raiseFlag(store: GraphStore, flag: Flag): Promise<FlagState | undefined> {
  const hash = flag.fields.properties[flag.hashProperty];
  const current = await store.getNode(flag.namespace, flag.key);
  let state: FlagState;
  if (!current) {
    await store.createNode({
      ...flag.fields,
      namespace: flag.namespace,
      key: flag.key,
      source: flag.by,
      author: flag.by,
    });
    state = 'new';
  } else {
    const closed = current.status !== 'active';
    const fixed = current.properties.resolution === 'fixed';
    const same = current.properties[flag.hashProperty] === hash;
    const changed = (['title', 'summary', 'body'] as const).some((f) => current[f] !== flag.fields[f]);
    if (same && !closed && !changed) state = 'open';
    else if (same && !closed) {
      // Still open, but the facts in it moved (a body grew, a title changed): refresh the text.
      await store.updateNode(current.id, flag.fields, flag.by);
      state = 'updated';
    } else if (same && closed && !fixed) return undefined;
    else {
      await store.updateNode(current.id, flag.fields, flag.by);
      if (closed) await store.setStatus(current.id, 'active', flag.by);
      state = closed ? 'reopened' : 'updated';
    }
  }
  await store.upsertEdge({
    fromNamespace: flag.namespace,
    fromKey: flag.key,
    toNamespace: flag.about.namespace,
    toKey: flag.about.key,
    type: flag.linkType,
    note: null,
    source: flag.by,
    author: flag.by,
  });
  if (flag.parent) {
    await store.upsertEdge({
      fromNamespace: flag.namespace,
      fromKey: flag.key,
      toNamespace: flag.parent.namespace,
      toKey: flag.parent.key,
      type: 'part_of',
      note: null,
      source: flag.by,
      author: flag.by,
    });
  }
  return state;
}

/** Closes a flag whose problem is gone: deleted, with `resolution: fixed` so a return reopens it. */
export async function closeFixed(store: GraphStore, node: NodeRecord, by: string): Promise<void> {
  await store.updateNode(node.id, { properties: { ...node.properties, resolution: 'fixed' } }, by);
  await store.setStatus(node.id, 'deleted', by);
}

/** A short hash of a value, with object keys sorted so key order doesn't count as a change. */
export function stableHash(value: unknown): string {
  return createHash('sha256').update(stable(value)).digest('hex').slice(0, 16);
}

/** JSON with object keys sorted. */
export function stable(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}
