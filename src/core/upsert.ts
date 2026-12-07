import type { Context } from '../context.js';
import { VersionConflictError, type GraphStore, type NodePatch, type NodeRecord } from '../store/GraphStore.js';
import { warningKey } from './checks.js';
import { UserError } from './errors.js';
import { cleanKey, displayKey, parseRef, suggestKey, uniqueKey } from './keys.js';
import { link, linkTarget, type LinkOutput } from './link.js';
import { findNode, supersededByKey, writableNamespace } from './nodes.js';
import { bodyShape, describeShape, isSectioned } from './sections.js';
import { getSetting } from './settings.js';
import {
  normalizeAlias,
  normalizeEdgeType,
  normalizeNodeType,
  normalizeTag,
  PARENT_EDGE_TYPES,
  STARTER_NODE_TYPES,
} from './vocabulary.js';

export interface UpsertInput {
  /** Omit to create a new node with a key built from type and title. */
  key?: string;
  type: string;
  title: string;
  summary?: string;
  body?: string;
  tags?: string[];
  aliases?: string[];
  properties?: Record<string, unknown>;
  /** Apply only if the node is still at this version (optimistic concurrency). */
  version?: number;
  /** Edges from this node, written in the same call. Only ever added, never replaced. */
  links?: { type: string; to: string; note?: string }[];
}

export interface UpsertOutput {
  node: NodeRecord;
  created: boolean;
  /** Set when the type is new to this graph. */
  typeHint?: string;
  links: LinkOutput[];
  /** Set when a node was created with nothing above it. */
  parentHint?: string;
  /** Set when a node was created without a summary, which is what search shows. */
  summaryHint?: string;
  /** The key belonged to a deleted node, which this call brought back. */
  restored?: boolean;
  /** Property names an update dropped, since passing properties replaces them all. */
  removedProperties?: string[];
  /** Set when the body grew into many sections or list items (ADR 0028). */
  growthHint?: string;
  /** The body before an update, to tell whether it grew. Absent on create. */
  previousBody?: string | null;
}

/** Writes the node, then its links, the same as calling upsert and then link for each. */
export async function upsert(ctx: Context, store: GraphStore, input: UpsertInput): Promise<UpsertOutput> {
  const links = input.links ?? [];
  // Check the links before writing anything, so a bad one doesn't leave a half-done write.
  for (const l of links) {
    if (!normalizeEdgeType(l.type)) throw new UserError('A link type is empty.');
    if (!l.to.trim()) throw new UserError('A link target is empty.');
    await linkTarget(ctx, store, l.to);
  }
  const out = await writeNode(ctx, store, input);
  // Link from the saved node's id: a displayed key can read back as a different namespace or as an id.
  const written: LinkOutput[] = [];
  for (const l of links)
    written.push(await link(ctx, store, { from: out.node.id, to: l.to, type: l.type, note: l.note }));
  const hasParent = written.some((l) => PARENT_EDGE_TYPES.includes(l.edge.type));
  const parentHint = out.created && !hasParent ? parentHintFor(ctx, out.node) : undefined;
  const summaryHint =
    out.created && !out.node.summary
      ? 'No summary: search shows only the title, so add a one-line summary if you can.'
      : undefined;
  const growthHint = input.body !== undefined ? await growthHintFor(ctx, store, out) : undefined;
  return { ...out, links: written, parentHint, summaryHint, growthHint };
}

/**
 * Points out a body that grew into many sections or list items (ADR 0028), at the moment
 * it happens, so the next part goes in a child node instead. Only growth counts: a write
 * that adds no section or item stays quiet, and so does a node whose sectioned-bodies
 * warning was dismissed, since that means it is meant to stay whole.
 */
async function growthHintFor(ctx: Context, store: GraphStore, out: NodeWrite): Promise<string | undefined> {
  const shape = bodyShape(out.node.body);
  if (!isSectioned(shape, await getSetting(store, ctx, 'check.sectioned-bodies'))) return undefined;
  if (!out.created) {
    const before = bodyShape(out.previousBody ?? null);
    if (shape.sections <= before.sections && shape.items <= before.items) return undefined;
  }
  const warning = await store.getNode(ctx.writeNamespace, warningKey(ctx, 'sectioned-bodies', out.node));
  if (warning?.status === 'deleted' && warning.properties.resolution !== 'fixed') return undefined;
  const shown = displayKey(ctx, out.node.namespace, out.node.key);
  return `${shown} now has ${describeShape(shape)}. If a part stands on its own, make it a child node (upsert with links part_of) rather than growing this one.`;
}

/**
 * Points out a missing parent. It names no candidate: a guess from recent
 * writes is often wrong, and the model can search if it needs to.
 */
function parentHintFor(ctx: Context, node: NodeRecord): string {
  const shown = displayKey(ctx, node.namespace, node.key);
  return `${shown} has no parent. Most nodes sit under something, so this is probably not right; link it with part_of unless it starts something new.`;
}

export type NodeWrite = Omit<UpsertOutput, 'links' | 'parentHint' | 'summaryHint' | 'growthHint'>;

/** The node part of upsert, without links or hints. Also used by supersede. */
export async function writeNode(ctx: Context, store: GraphStore, input: UpsertInput): Promise<NodeWrite> {
  const type = normalizeNodeType(input.type);
  if (!type) throw new UserError('type is empty.');
  const title = input.title.trim();
  if (!title) throw new UserError('title is empty.');

  const fields = {
    type,
    title,
    summary: input.summary?.trim() || null,
    body: input.body ?? null,
    properties: input.properties ?? {},
    aliases: unique((input.aliases ?? []).map(normalizeAlias)),
    tags: unique((input.tags ?? []).map(normalizeTag)),
  };
  const typeHint = await typeSuggestion(ctx, store, type);

  if (input.key !== undefined) {
    const ref = parseRef(ctx, cleanKey(input.key));
    const existing = await findNode(ctx, store, ref);
    if (existing) {
      const node = await update(ctx, store, existing, input, fields);
      const removed = input.properties
        ? Object.keys(existing.properties).filter((k) => !Object.hasOwn(fields.properties, k))
        : [];
      return {
        node,
        created: false,
        // The node already had this type; it only looks new because the node was deleted.
        typeHint: existing.type === type ? undefined : typeHint,
        restored: existing.status === 'deleted' || undefined,
        removedProperties: removed.length ? removed : undefined,
        previousBody: existing.body,
      };
    }
    if (ref.kind === 'id') throw new UserError(`Not found: ${ref.id}.`, 'Pass a key to create a node.');
    const namespace = writableNamespace(ctx, ref);
    if (!ref.key) throw new UserError('key is empty.');
    const node = await store.createNode({ ...fields, namespace, key: ref.key, source: 'local', author: ctx.caller });
    return { node, created: true, typeHint };
  }

  // No key: build one from the title, and stop short of writing over a node that looks like the same thing.
  const namespace = ctx.writeNamespace;
  const base = suggestKey(type, title);
  const clash = await store.getNode(namespace, base);
  if (clash?.status === 'active') {
    throw new UserError(
      `${displayKey(ctx, namespace, base)} already exists: "${clash.title}".`,
      `To update it, pass key: ${displayKey(ctx, namespace, base)}. To add a separate node, pass a different key.`,
    );
  }
  const key = await uniqueKey(base, async (k) => (await store.getNode(namespace, k)) !== null);
  const node = await store.createNode({ ...fields, namespace, key, source: 'local', author: ctx.caller });
  return { node, created: true, typeHint };
}

async function update(
  ctx: Context,
  store: GraphStore,
  existing: NodeRecord,
  input: UpsertInput,
  fields: Required<NodePatch>,
): Promise<NodeRecord> {
  const shown = displayKey(ctx, existing.namespace, existing.key);
  if (existing.status === 'superseded') {
    const next = await supersededByKey(ctx, store, existing);
    throw new UserError(
      `${shown} is superseded${next ? ` by ${next}` : ''}.`,
      next ? `Update ${next} instead.` : undefined,
    );
  }

  // Only what the caller passed changes; type and title are always passed.
  const patch: NodePatch = { type: fields.type, title: fields.title };
  if (input.summary !== undefined) patch.summary = fields.summary;
  if (input.body !== undefined) patch.body = fields.body;
  if (input.properties !== undefined) patch.properties = fields.properties;
  if (input.aliases !== undefined) patch.aliases = fields.aliases;
  if (input.tags !== undefined) patch.tags = fields.tags;

  try {
    const node = await store.updateNode(existing.id, patch, ctx.caller, input.version);
    // Writing to a deleted key brings that node back, history and all, rather than starting a second one.
    return existing.status === 'deleted' ? await store.setStatus(existing.id, 'active', ctx.caller) : node;
  } catch (err) {
    if (err instanceof VersionConflictError) {
      throw new UserError(
        `${shown} changed: it is at v${err.current.version}, not v${input.version}.`,
        'get it again and re-apply your change.',
      );
    }
    throw err;
  }
}

async function typeSuggestion(ctx: Context, store: GraphStore, type: string): Promise<string | undefined> {
  const used = (await store.stats(ctx.namespaces)).nodeTypes.map((t) => t.name);
  if (used.includes(type) || STARTER_NODE_TYPES.includes(type)) return undefined;
  return `Type "${type}" is new here. list_types shows the types in use.`;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}
