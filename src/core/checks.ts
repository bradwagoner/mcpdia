import type { Context } from '../context.js';
import type { EdgeRecord, GraphStore, NodeRecord } from '../store/GraphStore.js';
import { UserError } from './errors.js';
import { closeFixed, isHousekeeping, raiseFlag, stableHash, WARNING_TYPE, WARNS_ABOUT } from './housekeeping.js';
import { displayKey } from './keys.js';
import { bodyShape, describeShape, isSectioned } from './sections.js';
import { BUILT_IN, getSetting, type Settings } from './settings.js';
import { PARENT_EDGE_TYPES } from './vocabulary.js';

/**
 * Graph checks (ADR 0028). A check reads the graph and reports findings; the runner
 * turns each finding into one `graph-warning` node linked to the node it is about,
 * closes warnings whose problem is gone, and leaves dismissed ones closed.
 */

/** What a check sees. */
export interface CheckGraph {
  /** Active nodes in scope, without housekeeping nodes: the ones a check may warn about. */
  nodes: NodeRecord[];
  /** Active edges leaving a node. */
  edgesFrom(node: NodeRecord): EdgeRecord[];
  /** Active edges from readable namespaces arriving at a node. */
  edgesInto(node: NodeRecord): EdgeRecord[];
  /** A node in a readable namespace, any status. Undefined when there is none. */
  find(namespace: string, key: string): NodeRecord | undefined;
  /** Whether a namespace is readable, so a link into one that isn't can't be judged. */
  readable(namespace: string): boolean;
  /** Settings in effect for this caller, for thresholds. */
  settings: Settings;
}

export interface Finding {
  node: NodeRecord;
  /** The fact, one line. Becomes the warning's summary. */
  summary: string;
  /** The proposed fix. Becomes the warning's body. */
  fix: string;
  /** What was found, hashed: a dismissed warning stays closed until this changes. */
  evidence: unknown;
  /** Whether the fix can be applied without asking the user. */
  safe: boolean;
}

export interface Check {
  name: string;
  /** What it looks for, one line. The summary of the node its warnings sit under. */
  about: string;
  run(graph: CheckGraph): Finding[];
}

const at = (namespace: string, key: string) => `${namespace}\u0000${key}`;

/**
 * An active node with no parent and nothing under it, so it hangs loose in the graph.
 * A top-level node has no parent either, but it has children, so it isn't an orphan.
 */
const orphans: Check = {
  name: 'orphans',
  about: 'Nodes with no parent and nothing under them.',
  run: (g) =>
    g.nodes.flatMap((node) => {
      const live = (n: NodeRecord | undefined) => n?.status === 'active' && !isHousekeeping(n);
      const parents = g.edgesFrom(node).filter((e) => PARENT_EDGE_TYPES.includes(e.type));
      if (parents.some((e) => live(g.find(e.toNamespace, e.toKey)))) return [];
      const children = g.edgesInto(node).filter((e) => PARENT_EDGE_TYPES.includes(e.type));
      if (children.some((e) => live(g.find(e.fromNamespace, e.fromKey)))) return [];
      return [
        {
          node,
          summary: `Graph warning: ${node.key} has no parent and nothing under it.`,
          fix:
            `Link ${node.key} under the node it belongs to: link from it with part_of (or comments_on for a note). ` +
            `If it is meant to stand alone, delete this warning; it stays dismissed.`,
          evidence: parents.map((e) => `${e.type} ${e.toNamespace}:${e.toKey}`).sort(),
          safe: false,
        },
      ];
    }),
};

/** A link to a key that doesn't exist, or to a deleted node. The warning sits on the node the link comes from. */
const danglingLinks: Check = {
  name: 'dangling-links',
  about: "Links to keys that don't exist or were deleted.",
  run: (g) =>
    g.nodes.flatMap((node) => {
      const broken = g
        .edgesFrom(node)
        .filter((e) => g.readable(e.toNamespace))
        .map((e) => ({ e, target: g.find(e.toNamespace, e.toKey) }))
        .filter(({ target }) => !target || target.status === 'deleted')
        .map(
          ({ e, target }) =>
            `${e.type} → ${e.toNamespace === node.namespace ? '' : `${e.toNamespace}:`}${e.toKey} (${target ? 'deleted' : 'missing'})`,
        )
        .sort();
      if (!broken.length) return [];
      return [
        {
          node,
          summary: `Graph warning: ${node.key} links to ${broken.length === 1 ? 'a node' : `${broken.length} nodes`} that ${broken.length === 1 ? "doesn't" : "don't"} exist: ${broken.join('; ')}.`,
          fix:
            'For each link: if the target should exist, write it with upsert (a deleted one comes back the same way). ' +
            'If it points at the wrong key, link to the right one and remove this one with link remove: true. ' +
            'If it is no longer wanted, just remove it.',
          evidence: broken,
          safe: false,
        },
      ];
    }),
};

/**
 * A big body with many section titles or list items: often several nodes kept in one.
 * The warning gives the facts and the two good choices; it doesn't say where to cut.
 * Dismissing it is for good: the evidence doesn't change as the body grows.
 */
const sectionedBodies: Check = {
  name: 'sectioned-bodies',
  about: 'Big bodies with many sections or list items, which may be several nodes in one.',
  run: (g) =>
    g.nodes.flatMap((node) => {
      const shape = bodyShape(node.body);
      if (!isSectioned(shape, g.settings['check.sectioned-bodies'])) return [];
      return [
        {
          node,
          summary: `Graph warning: ${node.key} has ${describeShape(shape)}.`,
          fix: SPLIT_OR_KEEP,
          evidence: 'sectioned',
          safe: false,
        },
      ];
    }),
};

/** The fix text for sectioned-bodies: the two choices and what decides between them. */
export const SPLIT_OR_KEEP = [
  'This node may be several nodes kept in one. There are two good choices:',
  '- Split it if some parts are things you would look up on their own, or that could change or go out of date on their own. ' +
    'Each becomes its own node under this one (upsert with links part_of), and this one keeps a short overview.',
  '- Keep it whole if it is always read in one go, only makes sense in order, or its parts are just a line or two each. ' +
    'Then delete this warning; it stays dismissed.',
].join('\n');

export const CHECKS: Check[] = [orphans, danglingLinks, sectionedBodies];

export interface CheckInput {
  /** Check names; every check when empty or absent. */
  checks?: string[];
  /** Check every readable namespace, not only the write namespace. */
  all?: boolean;
}

export interface CheckCount {
  check: string;
  /** Open after this run. */
  open: number;
  /** Written or reopened by this run. */
  new: number;
  /** Closed by this run because the problem is gone. */
  fixed: number;
  /** Closed by the user, and still found with the same evidence. */
  dismissed: number;
}

export interface CheckOutput {
  namespaces: string[];
  counts: CheckCount[];
}

/** Runs the checks and brings the warnings in the write namespace up to date. */
export async function runChecks(
  ctx: Context,
  store: GraphStore,
  input: CheckInput,
  checks: Check[] = CHECKS,
): Promise<CheckOutput> {
  const picked = pickChecks(input.checks, checks);
  const scope = input.all ? ctx.namespaces : [ctx.writeNamespace];
  const all = await store.listNodes(ctx.namespaces);
  const byKey = new Map(all.map((n) => [at(n.namespace, n.key), n]));
  const out = new Map<string, EdgeRecord[]>();
  const into = new Map<string, EdgeRecord[]>();
  const add = (map: Map<string, EdgeRecord[]>, key: string, e: EdgeRecord) =>
    map.set(key, [...(map.get(key) ?? []), e]);
  for (const e of await store.listEdges(ctx.namespaces)) {
    add(out, at(e.fromNamespace, e.fromKey), e);
    add(into, at(e.toNamespace, e.toKey), e);
  }
  const graph: CheckGraph = {
    nodes: all.filter((n) => scope.includes(n.namespace) && n.status === 'active' && !isHousekeeping(n)),
    edgesFrom: (n) => out.get(at(n.namespace, n.key)) ?? [],
    edgesInto: (n) => into.get(at(n.namespace, n.key)) ?? [],
    find: (namespace, key) => byKey.get(at(namespace, key)),
    readable: (namespace) => ctx.namespaces.includes(namespace),
    settings: await loadSettings(ctx, store),
  };
  const warnings = all.filter((n) => n.namespace === ctx.writeNamespace && n.type === WARNING_TYPE);

  const counts: CheckCount[] = [];
  for (const check of picked) {
    const count: CheckCount = { check: check.name, open: 0, new: 0, fixed: 0, dismissed: 0 };
    const found = new Set<string>();
    const findings = check.run(graph);
    const parent = findings.length ? await fileUnder(ctx, store, check) : undefined;
    for (const finding of findings) {
      const key = warningKey(ctx, check.name, finding.node);
      found.add(key);
      const state = await raiseFlag(store, {
        namespace: ctx.writeNamespace,
        key,
        fields: warningFields(ctx, check.name, finding),
        hashProperty: 'evidence_hash',
        about: { namespace: finding.node.namespace, key: finding.node.key },
        linkType: WARNS_ABOUT,
        parent,
        by: ctx.caller,
      });
      if (state === undefined) count.dismissed++;
      else count.open++;
      if (state === 'new' || state === 'reopened') count.new++;
    }
    // Open warnings this check no longer finds, among the nodes it looked at, are fixed.
    for (const w of warnings) {
      if (w.status !== 'active' || w.properties.check !== check.name || found.has(w.key)) continue;
      if (!scope.includes(String(w.properties.node_namespace))) continue;
      await closeFixed(store, w, ctx.caller);
      count.fixed++;
    }
    counts.push(count);
  }
  return { namespaces: scope, counts };
}

/** Key of the node every check's warnings sit under, at the top level. */
export const WARNINGS_ROOT = 'graph-warnings';

/**
 * The node a check's warnings are filed under, `graph-warning/<check>`, itself under
 * `graph-warnings`, so warnings make one branch instead of crowding the top level.
 * Written once and never updated: counts come from the check run, so reruns add no versions.
 */
async function fileUnder(ctx: Context, store: GraphStore, check: Check): Promise<{ namespace: string; key: string }> {
  const ns = ctx.writeNamespace;
  const ensure = async (key: string, title: string, summary: string, under?: string) => {
    const node = await store.getNode(ns, key);
    if (!node) {
      await store.createNode({
        namespace: ns,
        key,
        type: WARNING_TYPE,
        title,
        summary,
        body: null,
        properties: { group: true },
        aliases: [],
        tags: [],
        source: ctx.caller,
        author: ctx.caller,
      });
    } else if (node.status !== 'active') {
      await store.setStatus(node.id, 'active', ctx.caller);
    }
    if (under) {
      await store.upsertEdge({
        fromNamespace: ns,
        fromKey: key,
        toNamespace: ns,
        toKey: under,
        type: 'part_of',
        note: null,
        source: ctx.caller,
        author: ctx.caller,
      });
    }
  };
  await ensure(
    WARNINGS_ROOT,
    'Graph warnings',
    'Problems found by maintain check, grouped by check. Fix the node, or delete a warning to dismiss it.',
  );
  const key = `${WARNING_TYPE}/${check.name}`;
  await ensure(key, `Warnings: ${check.name}`, check.about, WARNINGS_ROOT);
  return { namespace: ns, key };
}

async function loadSettings(ctx: Context, store: GraphStore): Promise<Settings> {
  const out = { ...BUILT_IN };
  for (const key of Object.keys(BUILT_IN) as (keyof Settings)[]) {
    (out as Record<string, unknown>)[key] = await getSetting(store, ctx, key);
  }
  return out;
}

function pickChecks(names: string[] | undefined, checks: Check[]): Check[] {
  if (!names?.length) return checks;
  const unknown = names.filter((n) => !checks.some((c) => c.name === n));
  if (unknown.length) {
    throw new UserError(`Unknown check: ${unknown.join(', ')}.`, `Checks: ${checks.map((c) => c.name).join(', ')}.`);
  }
  return checks.filter((c) => names.includes(c.name));
}

/** `graph-warning/<check>/<node key>`, with the node's namespace when it isn't the write namespace. */
export function warningKey(ctx: Context, check: string, node: { namespace: string; key: string }): string {
  const ns = node.namespace === ctx.writeNamespace ? '' : `${node.namespace}/`;
  return `${WARNING_TYPE}/${check}/${ns}${node.key}`;
}

function warningFields(ctx: Context, check: string, f: Finding) {
  return {
    type: WARNING_TYPE,
    title: `Warning (${check}): ${f.node.title}`,
    summary: f.summary,
    body: `About ${displayKey(ctx, f.node.namespace, f.node.key)}.\n\n${f.fix}`,
    properties: {
      check,
      node_namespace: f.node.namespace,
      node_key: f.node.key,
      evidence_hash: stableHash(f.evidence),
      safe: f.safe,
    },
    aliases: [],
    tags: [],
  };
}
