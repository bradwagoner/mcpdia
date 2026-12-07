// The graph canvas: Sigma.js v4 (WebGL) draws what graph.ts holds. Layout, the family tree around a
// selection, camera and drag live here. Everything around the canvas is Preact (ui/).
import { effect, signal } from '@preact/signals';
import { layerBorder } from '@sigma/node-border';
import circular from 'graphology-layout/circular';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import FA2Layout from 'graphology-layout-forceatlas2/worker';
import Sigma from 'sigma';
import type { EdgeDisplayData, NodeDisplayData } from 'sigma/types';
import { sdfCircle, sdfRectangle } from 'sigma/rendering';
import { animateNodes } from 'sigma/utils';
import { family, SIZES } from './family';
import {
  children,
  familyGraph,
  graph,
  isTopLevel,
  nodeType,
  parents,
  pinned,
  search,
  shortLabel,
  title,
  weight,
} from './graph';
import { colorFor, mix, theme, watchTheme } from './palette';
import {
  hiddenTypes,
  hideUnrelated,
  movable,
  query,
  selected,
  showAll,
  showWarnings,
  typeHidden,
  view,
  type View,
} from './store';

/** How many nodes are on the canvas right now (the rest wait behind "Show all" or a selection). */
export const shownCount = signal(0);

const GROUP = SIZES;
const BOX_ASPECT = 8;
const MIN_CIRCLE = 7;
const PANEL_WIDTH = 400; // --panel-w in styles.css
const LABEL_FONT = '"Inter Variable", Inter, system-ui, sans-serif';
const LABEL_CHAR_PX = 6.6; // average width of a 12px label character
const labelWidth = (label: string) => label.length * LABEL_CHAR_PX;

let renderer: Sigma | undefined;
let layout: FA2Layout | undefined;
let defaultZoomToSize: ((ratio: number) => number) | undefined;
let focus: Set<string> | null = null; // nodes to keep bright: the selection and its family, or search matches
let hovered: string | null = null;
let resetting = false;

// Tidy groups around a selection: where moved nodes came from, and the headers over each group.
const moved = new Map<string, { x: number; y: number; size: number; aspectRatio: number }>();
let cancelAnimation: (() => void) | null = null;
let treeAnchor = null as { x: number; y: number } | null; // where the selected node sits in the tree
let groupHeaders: { text: string; color: string; x: number; y: number }[] = [];
let headerBox: HTMLElement;

// A box in the tree says how many nodes sit under it: "MCPdia tools · 13". The title is cut to fit.
const boxLabel = (id: string, wide: boolean) => {
  const max = wide ? 34 : 28;
  const n = weight(id);
  const suffix = n ? ` · ${n}` : '';
  return shortLabel(title(id), max - suffix.length) + suffix;
};
// A circle grows with its connections.
const circleSize = (id: string) => 5 + Math.sqrt(graph.degree(id)) * 2.5;
const radiusPx = (size: number) => (renderer ? renderer.scaleSize(size) : size);
const labelFits = (label: string, size: number) => 2 * radiusPx(size) >= labelWidth(label) + 10;
// Dark text on light fills, white on dark ones.
const textOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#111418' : '#ffffff';
};

// What is on the canvas. By default: top-level nodes and pinned nodes. A selection or search adds
// what it involves; "Show all" shows everything.
const onGraph = (id: string) => showAll.value || pinned.has(id) || focus?.has(id) || isTopLevel(id);

// ---------- Startup ----------

export interface SavedState {
  positions: Record<string, [number, number]>;
  selected: string | null;
  hideUnrelated: boolean;
  hiddenTypes: string[];
  showWarnings?: boolean;
  showAll: boolean;
  movable: boolean;
  view: View;
  camera: { x: number; y: number; ratio: number; angle: number };
}
const stateKey = (source: string) => `mcpdia-viewer:v3:${source}`;
let storageKey = '';

export function loadState(source: string): SavedState | null {
  storageKey = stateKey(source);
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  } catch {
    return null;
  }
}

export function saveState() {
  if (!renderer || resetting) return;
  const positions: SavedState['positions'] = {};
  graph.forEachNode((id, a) => {
    const home = moved.get(id);
    positions[id] = [home?.x ?? a.x, home?.y ?? a.y];
  });
  const state: SavedState = {
    positions,
    selected: selected.value,
    hideUnrelated: hideUnrelated.value,
    hiddenTypes: [...hiddenTypes.value],
    showWarnings: showWarnings.value,
    showAll: showAll.value,
    movable: movable.value,
    view: view.value,
    camera: renderer.getCamera().getState(),
  };
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the view just won't be remembered.
  }
}

/** Forgets the remembered view (selection, filters, moved nodes, camera) and reloads. The data is untouched. */
export function resetView() {
  resetting = true;
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Nothing saved to forget.
  }
  location.hash = '';
  location.reload();
}

export function mountCanvas(container: HTMLElement, headers: HTMLElement, saved: SavedState | null) {
  headerBox = headers;
  // Without a saved layout, start on a circle and let the force layout spread things out.
  // Small graphs are laid out right away; big ones settle in a background worker.
  const needsLayout = graph.someNode((id) => !saved?.positions[id]);
  const layoutNow = needsLayout && graph.order <= 3000;
  if (needsLayout) {
    circular.assign(graph);
    if (layoutNow) forceAtlas2.assign(graph, { iterations: 500, settings: forceAtlas2.inferSettings(graph) });
    if (layoutNow) tidyLayout();
  }
  // Positions the user had go back over a fresh layout, so a few new nodes don't reshuffle everything.
  for (const [id, [x, y]] of Object.entries(saved?.positions ?? {}))
    if (graph.hasNode(id)) graph.mergeNodeAttributes(id, { x, y });
  graph.forEachNode((id) => graph.mergeNodeAttributes(id, { size: circleSize(id), aspectRatio: 2.2 }));

  layout = new FA2Layout(graph, {
    settings: { ...forceAtlas2.inferSettings(graph), barnesHutOptimize: graph.order > 2000 },
  });
  renderer = new Sigma(graph, container, {
    primitives: {
      nodes: {
        shapes: [
          sdfRectangle({ aspectRatio: { attribute: 'aspectRatio', default: 2.2 }, cornerRadius: 0.3 }),
          sdfCircle(),
        ],
        layers: [
          layerBorder({
            borders: [
              { size: { attribute: 'borderSize', default: 0 }, color: { attribute: 'borderColor' }, mode: 'pixels' },
              { size: 0, color: { attribute: 'color' }, fill: true },
            ],
          }),
        ],
        label: { font: { family: LABEL_FONT, size: 12, weight: '500' }, margin: 6 },
      },
    },
    settings: {
      renderEdgeLabels: false,
      labelRenderedSizeThreshold: 8,
      labelDensity: 1,
      itemSizesReference: 'screen',
      stagePadding: 40,
    },
    nodeReducer,
    edgeReducer,
  });
  defaultZoomToSize = renderer.getSetting('zoomToSizeRatioFunction');
  renderer.on('afterRender', drawHeaders);
  wireEvents(container);

  if (needsLayout && !layoutNow) {
    // Big graph: let the worker settle it, then stop so the CPU goes quiet.
    layout.start();
    setTimeout(
      () => {
        layout!.stop();
        saveState();
      },
      Math.min(4000 + graph.order / 5, 20000),
    );
  }
  frameShown();
  if (saved?.camera) renderer.getCamera().setState(saved.camera);

  // React to the view state.
  effect(() => {
    hiddenTypes.value;
    showWarnings.value;
    hideUnrelated.value;
    refresh();
    updateCount();
  });
  effect(() => {
    showAll.value;
    frameShown();
    refresh();
    updateCount();
  });
  let lastQuery = query.peek();
  effect(() => {
    const q = query.value;
    if (q === lastQuery) return;
    lastQuery = q;
    applySearch();
  });
  effect(() => {
    // The outline covers the canvas; coming back, sigma needs to measure its container again.
    if (view.value === 'graph') requestAnimationFrame(() => renderer?.resize());
  });
  watchTheme(() => refresh());
  addEventListener('pagehide', saveState);
  updateCount();
  // Exposed for the demo recorder and for poking around in devtools.
  Object.assign(window, { graph, renderer, select: selectNode, tidyLayout });
}

// ---------- Drawing ----------

function nodeReducer(node: string, display: NodeDisplayData, attrs: Record<string, unknown>): Partial<NodeDisplayData> {
  if (typeHidden(attrs.nodeType as string) || !onGraph(node)) return HIDDEN;
  const color = colorFor(attrs.nodeType as string);
  const inTree = moved.has(node);
  const isSelected = node === selected.value;
  const out: Record<string, unknown> = {
    color,
    labelSize: 12,
    labelColor: theme.fg,
    borderSize: 0,
    borderColor: color,
  };

  if (inTree) {
    // Boxes in the tree: a tint of the type color with a crisp edge, readable dark-on-light text.
    Object.assign(out, {
      shape: 'rectangle',
      label: boxLabel(node, isSelected),
      labelPosition: 'over',
      color: isSelected ? color : mix(color, theme.surface, 0.16),
      labelColor: isSelected ? textOn(color) : theme.fg,
      borderSize: 1.5,
      labelVisibility: 'visible',
    });
  } else {
    // Network: circles sized by how much sits under them, labels beside.
    Object.assign(out, { shape: 'circle', labelPosition: 'right' });
    if (!showAll.value && (pinned.has(node) || isTopLevel(node))) {
      out.size = 4 + Math.sqrt(weight(node)) * 3;
      out.labelVisibility = 'visible';
    }
    const size = Math.max(MIN_CIRCLE, (out.size as number | undefined) ?? (display.size as number));
    out.size = isSelected ? size * 1.3 : size;
    // Once a circle is wide enough for its label, the label goes inside.
    if (labelFits(attrs.label as string, out.size as number))
      Object.assign(out, { labelPosition: 'over', labelColor: textOn(color) });
    out.borderSize = 2;
    out.borderColor = theme.surface;
  }

  if (focus && !focus.has(node)) {
    if (hideUnrelated.value) return HIDDEN;
    Object.assign(out, { color: theme.dimNode, borderColor: theme.dimNode, labelColor: theme.dimLabel, zIndex: 0 });
    if (selected.value) out.label = null; // keep the background quiet around a selection
  } else if (focus) {
    out.zIndex = 1;
    out.labelVisibility = 'visible';
  }
  if (isSelected) Object.assign(out, { borderSize: inTree ? 2 : 3, borderColor: theme.fg, zIndex: 2 });
  if (node === hovered && !isSelected) Object.assign(out, { borderSize: 2.5, borderColor: theme.fg, zIndex: 2 });
  return out as Partial<NodeDisplayData>;
}

function edgeReducer(edge: string): Partial<EdgeDisplayData> {
  const [source, target] = graph.extremities(edge);
  if (typeHidden(nodeType(source)) || typeHidden(nodeType(target)) || !onGraph(source) || !onGraph(target))
    return HIDDEN;
  if (!focus) return { color: theme.edge, size: 1 };
  const sel = selected.value;
  if (sel !== null && (source === sel || target === sel)) return { color: theme.edgeStrong, size: 1.5, zIndex: 1 };
  if (hovered !== null && (source === hovered || target === hovered))
    return { color: theme.edgeStrong, size: 1.2, zIndex: 1 };
  if (hideUnrelated.value || !(focus.has(source) && focus.has(target))) return HIDDEN;
  return { color: theme.edge, size: 0.8 };
}

const HIDDEN = { visibility: 'hidden' } as const;
const refresh = () => renderer?.refresh({ skipIndexation: true });

// Headers over each group of the tree, kept in place over the canvas as the camera moves.
function drawHeaders() {
  if (!renderer) return;
  headerBox.replaceChildren(
    ...groupHeaders.map((g) => {
      const { x, y } = renderer!.graphToViewport(g);
      const h = document.createElement('div');
      h.className = 'group-header';
      h.textContent = g.text;
      h.style.transform = `translate(${x}px, ${y}px) translate(0, -100%)`;
      h.style.setProperty('--group-color', g.color);
      return h;
    }),
  );
}

function updateCount() {
  shownCount.value = graph.filterNodes((id) => onGraph(id) && !typeHidden(nodeType(id))).length;
}

// ---------- Selection ----------

/** Selects a node (or clears with null) and gathers its family tree around it. */
export function selectNode(node: string | null, opts: { zoom?: boolean; keepCamera?: boolean } = {}) {
  if (node !== null && !graph.hasNode(node)) node = null;
  // Clicking a node already in the tree reshapes the tree in place. Switching to a node outside it
  // snaps the old tree home; clearing animates it home.
  const inPlace = node !== null && moved.has(node) && !opts.zoom;
  if (!inPlace) restoreGroups(node === null);
  selected.value = node;
  if (node === null) {
    focus = null;
    if (query.value.trim()) applySearch();
  } else {
    focus = new Set([node, ...graph.neighbors(node), ...family(node, familyGraph, GROUP).ids]);
    if (opts.zoom) zoomTo(node);
    if (inPlace) gatherNeighbors(node, true, false, true);
    else gatherNeighbors(node, !opts.keepCamera, !opts.zoom && !opts.keepCamera);
  }
  refresh();
  updateCount();
}

// Typing a search replaces the selection; every match lights up. Clearing the selection later
// brings the matches back.
function applySearch() {
  if (!renderer) return;
  const q = query.value.trim();
  if (!q) {
    focus = selected.value ? focus : null;
    if (!selected.value) refresh();
    updateCount();
    return;
  }
  if (selected.value !== null) {
    restoreGroups(true);
    selected.value = null;
  }
  focus = new Set(search(q));
  refresh();
  updateCount();
}

/** Arrow keys walk the hierarchy: up to a parent, down to a child, sideways through siblings. */
export function step(direction: 'up' | 'down' | 'left' | 'right') {
  const node = selected.value;
  if (!node) return;
  const sort = (ids: string[]) =>
    ids.filter((id) => familyGraph.visible(id)).sort((a, b) => title(a).localeCompare(title(b)));
  if (direction === 'up') return void (sort(parents(node))[0] && selectNode(sort(parents(node))[0]));
  if (direction === 'down') return void (sort(children(node))[0] && selectNode(sort(children(node))[0]));
  const parent = sort(parents(node))[0];
  if (!parent) return;
  const row = sort(children(parent));
  const i = row.indexOf(node);
  const next = row[(i + (direction === 'right' ? 1 : -1) + row.length) % row.length];
  if (next && next !== node) selectNode(next);
}

// ---------- The family tree around a selection ----------
// When a node is selected, its family moves around it (see family.ts): ancestors above, siblings
// beside, descendants below, other neighbors on the far sides. It is laid out in screen pixels at
// the zoom it was opened at, then zooms like a picture. Clearing the selection puts every node back.

// inPlace: the node is already in the tree, so keep what can stay put. The new tree is lined up on
// the node's first parent if that is on screen, or else on the node itself, and the camera stays put.
function gatherNeighbors(node: string, animate: boolean, center = false, inPlace = false) {
  if (!renderer) return;
  layout?.stop();
  const r = renderer;
  // Freeze the framing while nodes move, so the view doesn't jump when the groups widen the graph.
  if (!moved.size) {
    r.setSetting('autoRescale', 'once');
    r.refresh();
  }
  const origin = r.viewportToGraph({ x: 0, y: 0 });
  const perPxX = (r.viewportToGraph({ x: 100, y: 0 }).x - origin.x) / 100;
  const perPxY = (r.viewportToGraph({ x: 0, y: 100 }).y - origin.y) / 100;
  const sizeFor = (halfWidthPx: number) => halfWidthPx / r.scaleSize(1);
  // While the tree is up, boxes scale with the zoom like everything else, so zooming in magnifies it.
  r.setSetting('zoomToSizeRatioFunction', (ratio) => ratio);

  const { clusters } = family(node, familyGraph, GROUP);
  cancelAnimation?.();
  if (inPlace) {
    const at = (id: string) => graph.getNodeAttributes(id) as { x: number; y: number };
    const pivot = parents(node).find((p) => moved.has(p));
    const offset = pivot && clusters.flatMap((c) => c.members).find((m) => m.id === pivot);
    treeAnchor =
      pivot && offset
        ? { x: at(pivot).x - offset.x * perPxX, y: at(pivot).y - offset.y * perPxY }
        : { x: at(node).x, y: at(node).y };
  } else if (!treeAnchor) {
    const home = moved.get(node) ?? graph.getNodeAttributes(node);
    treeAnchor = { x: home.x, y: home.y };
  }
  const base = treeAnchor;
  const toGraph = (dx: number, dy: number) => ({ x: base.x + dx * perPxX, y: base.y + dy * perPxY });
  const targets: Record<string, { x: number; y: number }> = {};
  groupHeaders = [];
  for (const c of clusters) {
    groupHeaders.push({ text: c.label, color: c.type ? colorFor(c.type) : theme.muted, ...toGraph(c.left, c.top - 6) });
    for (const m of c.members) {
      targets[m.id] = toGraph(m.x, m.y);
      moveNode(m.id, sizeFor(GROUP.boxWidth / 2));
    }
  }
  moveNode(node, sizeFor(GROUP.selectedWidth / 2));
  targets[node] = { x: base.x, y: base.y };
  // Nodes that were in the old tree but not the new one go home.
  for (const [id, home] of [...moved]) {
    if (targets[id]) continue;
    graph.mergeNodeAttributes(id, { size: home.size, aspectRatio: home.aspectRatio });
    targets[id] = { x: home.x, y: home.y };
    moved.delete(id);
  }

  if (center) {
    // Center the whole tree, not just the selected node.
    const boxes = [
      {
        left: -GROUP.selectedWidth / 2,
        top: -GROUP.boxHeight / 2,
        width: GROUP.selectedWidth,
        height: GROUP.boxHeight,
      },
      ...clusters.map((c) => ({ ...c, top: c.top - 20, height: c.height + 20 })),
    ];
    const minX = Math.min(...boxes.map((b) => b.left));
    const maxX = Math.max(...boxes.map((b) => b.left + b.width));
    const minY = Math.min(...boxes.map((b) => b.top));
    const maxY = Math.max(...boxes.map((b) => b.top + b.height));
    centerOn(node, (minX + maxX) / 2, (minY + maxY) / 2);
  }
  if (animate) cancelAnimation = animateNodes(graph, targets, { duration: 400 });
  else for (const [id, pos] of Object.entries(targets)) graph.mergeNodeAttributes(id, pos);
}

// Remember where a node lived before it joined a group, then give it a label-sized box.
function moveNode(id: string, size: number) {
  const a = graph.getNodeAttributes(id);
  if (!moved.has(id)) moved.set(id, { x: a.x, y: a.y, size: a.size, aspectRatio: a.aspectRatio });
  graph.mergeNodeAttributes(id, { size, aspectRatio: BOX_ASPECT * (GROUP.boxWidth / 200) });
}

function restoreGroups(animate: boolean) {
  if (!moved.size) return;
  cancelAnimation?.();
  const targets: Record<string, { x: number; y: number }> = {};
  for (const [id, home] of moved) {
    graph.mergeNodeAttributes(id, { size: home.size, aspectRatio: home.aspectRatio });
    targets[id] = { x: home.x, y: home.y };
  }
  moved.clear();
  treeAnchor = null;
  if (defaultZoomToSize) renderer?.setSetting('zoomToSizeRatioFunction', defaultZoomToSize);
  groupHeaders = [];
  const unfreeze = () => renderer?.setSetting('autoRescale', true);
  if (animate) cancelAnimation = animateNodes(graph, targets, { duration: 300 }, unfreeze);
  else {
    for (const [id, pos] of Object.entries(targets)) graph.mergeNodeAttributes(id, pos);
    unfreeze();
  }
}

// ---------- Camera ----------

// Center the selection and its groups in the space left of the detail panel.
// offsetPx / offsetYPx: where the middle of its groups is, relative to the node.
function centerOn(node: string, offsetPx: number, offsetYPx = 0) {
  const r = renderer!;
  // The panel may not be on the page yet the first time a node opens; it will be, at its CSS width.
  const panel = document.getElementById('panel');
  const panelWidth = (panel?.offsetWidth ?? Math.min(PANEL_WIDTH, r.getContainer().offsetWidth - 24)) + 16;
  const vp = r.framedGraphToViewport(r.getNodeDisplayData(node)!);
  const target = r.viewportToFramedGraph({ x: vp.x + offsetPx + panelWidth / 2, y: vp.y + offsetYPx });
  r.getCamera().animate({ x: target.x, y: target.y }, { duration: 400 });
}

function zoomTo(node: string) {
  const pos = renderer!.getNodeDisplayData(node);
  if (pos) renderer!.getCamera().animate({ x: pos.x, y: pos.y, ratio: 0.3 }, { duration: 500 });
}

// Frames the camera on what is on the canvas, not on hidden nodes far away.
function frameShown() {
  if (!renderer) return;
  if (showAll.value) return renderer.setCustomBBox(null);
  const xs: number[] = [];
  const ys: number[] = [];
  graph.forEachNode((id, a) => {
    if (!onGraph(id) || moved.has(id)) return;
    xs.push(a.x);
    ys.push(a.y);
  });
  if (xs.length)
    renderer.setCustomBBox({ x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] });
}

export const zoomIn = () => renderer?.getCamera().zoomIn({ duration: 200 });
export const zoomOut = () => renderer?.getCamera().zoomOut({ duration: 200 });
export const fitView = () => renderer?.getCamera().reset({ duration: 300 });

/** Clears the selection and search, and pulls the starting view back together. */
export function tidy() {
  query.value = '';
  selectNode(null);
  layout?.stop();
  const before = new Map(graph.mapNodes((id, a) => [id, { x: a.x, y: a.y }]));
  tidyLayout();
  const targets = Object.fromEntries(graph.mapNodes((id, a) => [id, { x: a.x, y: a.y }]));
  for (const [id, pos] of before) graph.mergeNodeAttributes(id, pos);
  animateNodes(graph, targets, { duration: 400 }, () => {
    frameShown();
    fitView();
    saveState();
  });
}

// The starting view: the top level (and pins) on rings around the middle, biggest first, so the nodes
// with the most under them sit in the center. Everything else moves along with the ring node it sits under.
function tidyLayout() {
  if (showAll.peek()) return;
  const onRing = (id: string) => isTopLevel(id) || pinned.has(id);
  const ringNodeOver = (id: string, seen = new Set<string>()): string | null => {
    if (onRing(id)) return id;
    if (seen.has(id)) return null;
    seen.add(id);
    const parent = parents(id)[0];
    return parent ? ringNodeOver(parent, seen) : null;
  };
  const ring = graph
    .filterNodes((id) => onRing(id))
    .sort((a, b) => weight(b) - weight(a) || title(a).localeCompare(title(b)));
  // Ring k has room for about 2πk circles; labels sit to the right, so circles need room sideways.
  const RADIUS = 110;
  const SPACING = 150;
  const placed = new Map<string, { x: number; y: number }>();
  let i = 0;
  for (let k = 0; i < ring.length; k++) {
    const room = k === 0 ? 1 : Math.floor((2 * Math.PI * k * RADIUS) / SPACING);
    const count = Math.min(room, ring.length - i);
    for (let j = 0; j < count; j++, i++) {
      const angle = -Math.PI / 2 + (j * 2 * Math.PI) / count + (k % 2) * (Math.PI / count);
      placed.set(ring[i], { x: Math.cos(angle) * k * RADIUS, y: Math.sin(angle) * k * RADIUS });
    }
  }
  const moves = new Map<string, { dx: number; dy: number }>();
  for (const [id, pos] of placed) {
    const a = graph.getNodeAttributes(id);
    moves.set(id, { dx: pos.x - a.x, dy: pos.y - a.y });
  }
  graph.forEachNode((id, a) => {
    const anchor = ringNodeOver(id);
    const move = anchor && moves.get(anchor);
    if (move) graph.mergeNodeAttributes(id, { x: a.x + move.dx, y: a.y + move.dy });
  });
}

// ---------- New data ----------

// What the view looked like before new data, so it can be put back afterwards.
type CameraState = { x: number; y: number; ratio: number; angle: number };
let before: { camera: CameraState; selected: string | null; anchor: typeof treeAnchor } | null = null;

/** Call before new data is merged in: the tree goes home so nodes that disappear aren't left in it. */
export function beforeNewData() {
  if (!renderer) return;
  before = { camera: renderer.getCamera().getState(), selected: selected.value, anchor: treeAnchor };
  restoreGroups(false);
}

/** After new data is merged in: new nodes start next to their neighbors; the view stays as it was. */
export function placeNewNodes(added: string[]) {
  if (!renderer || !before) return;
  const fresh = new Set(added);
  for (const id of fresh) {
    const anchors = graph.neighbors(id).filter((n) => !fresh.has(n));
    const [x, y] = anchors.length
      ? [
          average(anchors.map((n) => graph.getNodeAttribute(n, 'x'))),
          average(anchors.map((n) => graph.getNodeAttribute(n, 'y'))),
        ]
      : [Math.random() * 100, Math.random() * 100];
    graph.mergeNodeAttributes(id, {
      x: x + Math.random() * 4 - 2,
      y: y + Math.random() * 4 - 2,
      size: circleSize(id),
      aspectRatio: 2.2,
    });
  }
  const { camera, selected: keep, anchor } = before;
  before = null;
  renderer.getCamera().setState(camera);
  if (keep && graph.hasNode(keep)) {
    treeAnchor = anchor;
    selectNode(keep, { keepCamera: true });
  } else if (keep) selectNode(null);
  if (!selected.value && query.value.trim()) applySearch();
  renderer.refresh();
  updateCount();
}

// ---------- Pointer ----------

function wireEvents(container: HTMLElement) {
  const r = renderer!;
  // With "Move nodes" on, drag a node to move it; it stays where you drop it. The tree around a
  // selection is laid out for you, so its boxes don't drag.
  let dragged: string | null = null;
  let dragMoved = false;
  r.on('downNode', ({ node }) => {
    dragMoved = false;
    if (!movable.value || moved.size) return;
    dragged = node;
    graph.setNodeAttribute(node, 'fixed', true); // the running layout leaves it alone
    // Hold the framing still, or the whole view rescales as the node leaves the graph's bounds.
    if (!r.getCustomBBox()) r.setCustomBBox(r.getBBox());
  });
  r.on('moveBody', ({ event, preventSigmaDefault }) => {
    if (!dragged) {
      container.style.cursor = hovered || labelAt(event) ? 'pointer' : '';
      return;
    }
    const pos = r.viewportToGraph(event);
    graph.mergeNodeAttributes(dragged, { x: pos.x, y: pos.y });
    dragMoved = true;
    preventSigmaDefault();
    event.original.preventDefault();
    event.original.stopPropagation();
  });
  const endDrag = () => {
    if (!dragged) return;
    graph.removeNodeAttribute(dragged, 'fixed');
    if (dragMoved) saveState();
    dragged = null;
  };
  r.on('downStage', () => (dragMoved = false));
  r.on('upNode', endDrag);
  r.on('upStage', endDrag);
  r.on('enterNode', ({ node }) => {
    hovered = node;
    refresh();
  });
  r.on('leaveNode', () => {
    hovered = null;
    refresh();
  });
  r.on('clickNode', ({ node }) => !dragMoved && selectNode(node));
  r.on('doubleClickNode', ({ node, preventSigmaDefault }) => {
    preventSigmaDefault();
    selectNode(node, { zoom: true });
  });
  r.on('clickStage', ({ event }) => {
    if (!dragMoved) selectNode(labelAt(event));
  });
  // Labels move inside circles as you zoom in, so redraw them when the zoom changes.
  let labelZoom = 1;
  r.getCamera().on('updated', ({ ratio }) => {
    if (Math.abs(ratio - labelZoom) / labelZoom < 0.05) return;
    labelZoom = ratio;
    refresh();
  });
}

// Labels beside a circle are clickable too, since small circles are hard to hit.
function labelAt(point: { x: number; y: number }) {
  if (!renderer) return null;
  let hit: string | null = null;
  graph.forEachNode((id, a) => {
    const d = renderer!.getNodeDisplayData(id);
    if (hit || !d || d.visibility === 'hidden' || !d.label || moved.has(id)) return;
    const shown = focus ? focus.has(id) : !showAll.value && (pinned.has(id) || isTopLevel(id));
    if (!shown || labelFits(a.label as string, d.size)) return;
    const c = renderer!.framedGraphToViewport(d);
    const left = c.x + radiusPx(d.size) + 2;
    if (point.x >= left && point.x <= left + labelWidth(a.label as string) && Math.abs(point.y - c.y) <= 9) hit = id;
  });
  return hit;
}

function average(values: number[]) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}
