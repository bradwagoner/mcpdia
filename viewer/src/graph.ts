// The graph in memory (graphology) and the questions the panels ask of it: hierarchy, siblings,
// connections and search. Nothing here draws.
import { MultiDirectedGraph } from 'graphology';
import type { ExportedGraph, ExportedNode } from './data';
import { describeType } from './descriptions';
import { UNDER_EDGES, type FamilyGraph } from './family';
import { colorFor, GHOST_TYPE } from './palette';
import { HOUSEKEEPING_TYPES, showWarnings, typeHidden } from './store';

export const graph = new MultiDirectedGraph();

const typeDefs = new Map<string, string | null>();
// Pinned "start here" nodes (the `pinned` setting); always on the graph.
export let pinned = new Set<string>();
// How many nodes sit under each node (see weight()); cleared when the data changes.
let weights = new Map<string, number>();

// Box labels are cut short so they fit; the full title is in the panel. ADR numbers already say
// "ADR 0014: …" in the title, which is what readers scan for, so that prefix stays.
export const shortLabel = (text: string, max = 28) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export const displayId = (id: string) => id.replace(/^default:/, '');
export const describe = (kind: 'node' | 'edge', name: string) =>
  typeDefs.get(`${kind}:${name}`) ?? describeType(kind, name);

export const title = (id: string) => graph.getNodeAttribute(id, 'title') as string;
export const nodeType = (id: string) => graph.getNodeAttribute(id, 'nodeType') as string;
export const raw = (id: string) => graph.getNodeAttribute(id, 'raw') as ExportedNode | null;

/** Open graph warnings about a node (ADR 0028): the warning nodes linking to it with warns_about. */
export const warningsOn = (id: string) =>
  graph
    .inEdges(id)
    .filter((e) => graph.getEdgeAttribute(e, 'edgeType') === 'warns_about')
    .map((e) => graph.source(e))
    .filter((w) => nodeType(w) === 'graph-warning' && (raw(w)?.status ?? 'active') === 'active');
export const isUnder = (edge: string) => UNDER_EDGES.has(graph.getEdgeAttribute(edge, 'edgeType') as string);

/** Loads data into the graph, keeping every node that already exists where it is. Returns the new node ids. */
export function applyData(data: ExportedGraph) {
  typeDefs.clear();
  for (const t of data.typeDefs) typeDefs.set(`${t.kind}:${t.name}`, t.description);
  [...countBy(data.nodes.map((n) => n.type)).keys()].forEach(colorFor);

  const added: string[] = [];
  const keep = new Set<string>();
  const upsert = (id: string, attrs: Record<string, unknown>) => {
    keep.add(id);
    if (graph.hasNode(id)) graph.mergeNodeAttributes(id, attrs);
    else {
      // Placeholder position; the canvas sets the real one.
      graph.addNode(id, { x: 0, y: 0, size: 5, ...attrs });
      added.push(id);
    }
  };
  for (const n of data.nodes) {
    const name = n.title || n.key;
    upsert(n.id, { label: shortLabel(name), title: name, nodeType: n.type, raw: n });
  }
  graph.clearEdges();
  for (const e of data.edges) {
    // Edges are late-bound (ADR 0007): the target may not be loaded yet. It shows as a ghost node.
    for (const end of [e.from, e.to]) {
      if (!keep.has(end)) {
        const key = displayId(end);
        upsert(end, { label: shortLabel(key), title: key, nodeType: GHOST_TYPE, raw: null });
      }
    }
    graph.addEdge(e.from, e.to, { edgeType: e.type, note: e.note ?? null });
  }
  const dropped: string[] = [];
  graph.forEachNode((id) => {
    if (!keep.has(id)) dropped.push(id);
  });
  dropped.forEach((id) => graph.dropNode(id));
  pinned = new Set(data.pinned ?? []);
  weights = new Map();
  return { added, dropped };
}

export const parents = (id: string) =>
  graph
    .outEdges(id)
    .filter(isUnder)
    .map((e) => graph.target(e));
export const children = (id: string) =>
  graph
    .inEdges(id)
    .filter(isUnder)
    .map((e) => graph.source(e));

/** Not under anything that is loaded: no part_of, comments_on or candidate_for to a real node. */
export function isTopLevel(id: string) {
  if (nodeType(id) === GHOST_TYPE) return false;
  return !graph.someOutEdge(
    id,
    (_e, a, _s, target) => UNDER_EDGES.has(a.edgeType as string) && nodeType(target) !== GHOST_TYPE,
  );
}

/** How many nodes sit under a node, at any depth. */
export function weight(id: string) {
  let w = weights.get(id);
  if (w !== undefined) return w;
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length) {
    for (const child of children(queue.pop()!)) {
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
    }
  }
  w = seen.size - 1;
  weights.set(id, w);
  return w;
}

/** Every ancestor, root first. */
export function ancestors(node: string) {
  const levels = new Map<string, number>();
  let frontier = [node];
  for (let level = 1; frontier.length; level++) {
    const next: string[] = [];
    for (const id of frontier)
      for (const p of parents(id))
        if (p !== node && !levels.has(p)) {
          levels.set(p, level);
          next.push(p);
        }
    frontier = next;
  }
  return [...levels].sort((a, b) => b[1] - a[1] || title(a[0]).localeCompare(title(b[0]))).map(([id]) => id);
}

/** The one path up to a root, following the first parent at each step. For breadcrumbs. */
export function pathUp(node: string) {
  const path: string[] = [];
  const seen = new Set([node]);
  let at = parents(node).sort(byTitle)[0];
  while (at && !seen.has(at)) {
    path.unshift(at);
    seen.add(at);
    at = parents(at).sort(byTitle)[0];
  }
  return path;
}

/** Other nodes under the same parent(s). */
export function siblings(node: string) {
  return parents(node).map((parent) => ({
    parent,
    members: children(parent)
      .filter((m, i, all) => m !== node && all.indexOf(m) === i)
      .sort(byTitle),
  }));
}

/** Connections grouped by edge type and direction, biggest group first. */
export function connections(node: string) {
  const groups = new Map<string, { edgeType: string; out: boolean; ids: string[] }>();
  const add = (edgeType: string, out: boolean, id: string) => {
    const key = `${out ? 'out' : 'in'}:${edgeType}`;
    const g = groups.get(key) ?? { edgeType, out, ids: [] };
    if (!g.ids.includes(id)) g.ids.push(id);
    groups.set(key, g);
  };
  graph.forEachOutEdge(node, (_e, a, _s, t) => add(a.edgeType as string, true, t));
  graph.forEachInEdge(node, (_e, a, s) => add(a.edgeType as string, false, s));
  return [...groups.values()]
    .map((g) => ({ ...g, ids: g.ids.sort(byTitle) }))
    .sort((a, b) => rankEdge(a) - rankEdge(b) || b.ids.length - a.ids.length);
}
// Up the hierarchy first, then down it, then everything else.
const rankEdge = (g: { edgeType: string; out: boolean }) => (UNDER_EDGES.has(g.edgeType) ? (g.out ? 0 : 1) : 2);

/** The relationship names between a node and others, with arrows for direction. */
export function edgeTypesBetween(node: string, ids: string[]) {
  const names = new Set<string>();
  for (const id of ids)
    graph.forEachEdge(node, id, (_e, a, source) => names.add(source === node ? `${a.edgeType} →` : `← ${a.edgeType}`));
  return [...names].join(', ');
}

/** The graph as the family tree sees it (see family.ts). */
export const familyGraph: FamilyGraph = {
  parents,
  children,
  neighbors: (id) => graph.neighbors(id).filter((n) => n !== id),
  title,
  type: nodeType,
  relation: (id, other) => edgeTypesBetween(id, [other]),
  visible: (id) => !typeHidden(nodeType(id)),
  underKind: (child, parent) =>
    (graph
      .edges(child, parent)
      .filter(isUnder)
      .map((e) => graph.getEdgeAttribute(e, 'edgeType'))[0] as string) ?? '',
  weight: (id) => weight(id),
};

// ---------- Search ----------

let index: { id: string; title: string; key: string; summary: string }[] = [];
export function indexSearch() {
  index = graph.mapNodes((id, a) => ({
    id,
    title: (a.title as string).toLowerCase(),
    key: displayId(id).toLowerCase(),
    summary: ((a.raw as ExportedNode | null)?.summary ?? '').toLowerCase(),
  }));
}

/** Nodes matching every word of the query, best first: title starts, title has, key has, summary has. */
export function search(q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: { id: string; score: number }[] = [];
  for (const n of index) {
    if (!showWarnings.value && HOUSEKEEPING_TYPES.has(nodeType(n.id))) continue;
    let score = 0;
    let all = true;
    for (const w of words) {
      const s = n.title.startsWith(w)
        ? 8
        : n.title.includes(` ${w}`)
          ? 6
          : n.title.includes(w)
            ? 4
            : n.key.includes(w)
              ? 2
              : n.summary.includes(w)
                ? 1
                : 0;
      if (!s) {
        all = false;
        break;
      }
      score += s;
    }
    if (all) scored.push({ id: n.id, score });
  }
  return scored.sort((a, b) => b.score - a.score || title(a.id).localeCompare(title(b.id))).map((s) => s.id);
}

// ---------- Helpers ----------

export const byTitle = (a: string, b: string) => title(a).localeCompare(title(b));

export function countBy(values: string[]) {
  const counts = new Map<string, number>();
  values.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1));
  // Ties are broken by name so colors and legend order stay the same from one load to the next.
  return new Map([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}
