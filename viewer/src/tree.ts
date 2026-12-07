// The Tree view's state and rules: which nodes are open, which are kept, and what gives way when the
// screen fills up. treeLayout.ts places the boxes; ui/Tree.tsx draws them.
//
// - Opening a node shows its children. Every open node remembers when it was opened.
// - Shift+click keeps a node: it stays open until you let it go. A plain click never clears kept nodes.
// - When the tree no longer fits the screen at a readable zoom, the oldest open node closes, then the
//   next oldest. The selection, kept nodes and the paths down to them never close on their own.
// - If it still doesn't fit, the path's ancestors narrow to just the branch you are on (top level
//   first), with a "+N more" box standing in for the rest.
// - A node with several parents shows once, under the open parent opened most recently.
import { signal } from '@preact/signals';
import { byTitle, children, graph, isTopLevel, nodeType, parents, title, weight } from './graph';
import { GHOST_TYPE } from './palette';
import { selected, typeHidden } from './store';
import { layoutTree, TREE, type TreeLayout } from './treeLayout';

/** The tree must fit the screen at this zoom; past it, older branches close. */
export const MIN_ZOOM = 0.8;
/** Ids of the "+N more" boxes start with this, followed by the parent's id ('' for the top level). */
export const MORE = 'more:';
// Background nodes shrink, so the branch you are on gets the room.
const SCALES = [1, 0.9, 0.78];

let clock = 0;
export const opened = signal<ReadonlyMap<string, number>>(new Map());
export const kept = signal<ReadonlySet<string>>(new Set());
// Ancestors narrowed to the branch you are on, and ones you widened again with "+N more".
export const narrowed = signal<ReadonlySet<string>>(new Set());
const widened = new Set<string>();
/** Ticks after every action, so the view can bring what changed into sight. */
export const actionTick = signal(0);

let measure = () => ({ width: 1200, height: 800 });
/** The view tells the rules how much room it has (screen pixels, left of the reading pane). */
export function setMeasure(fn: typeof measure) {
  measure = fn;
}

type State = { opened: Map<string, number>; narrowed: Set<string>; kept: ReadonlySet<string>; selected: string | null };

export type TreeModel = TreeLayout & {
  tier: (id: string) => number;
  scale: (id: string) => number;
  hiddenUnder: (parent: string) => number; // how many a "+N more" box stands for
  otherParents: (id: string) => string[]; // parents it isn't drawn under
};

const visible = (id: string) => nodeType(id) !== GHOST_TYPE && !typeHidden(nodeType(id));
const unique = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) === i);
// Numbered titles ("ADR 0014: …") in number order; otherwise the ones with the most under them first.
const NUMBERED = /^(\S+\s)?\d/;
function order(ids: string[]) {
  const numbered = ids.filter((id) => NUMBERED.test(title(id))).length * 2 >= ids.length;
  return ids.sort((a, b) =>
    numbered ? title(a).localeCompare(title(b), undefined, { numeric: true }) : weight(b) - weight(a) || byTitle(a, b),
  );
}

function compute(st: State, maxWidth: number) {
  const isOpen = (id: string) => st.opened.has(id);
  const roots = order(graph.filterNodes((id) => isTopLevel(id) && visible(id)));

  // What is reachable through open nodes.
  const shown = new Set(roots);
  const queue = roots.filter(isOpen);
  while (queue.length) {
    for (const c of children(queue.pop()!)) {
      if (shown.has(c) || !visible(c)) continue;
      shown.add(c);
      if (isOpen(c)) queue.push(c);
    }
  }
  // Each shown node hangs under one parent: the open one opened most recently.
  const hang = new Map<string, string>();
  for (const id of shown) {
    const p = parents(id)
      .filter((p) => shown.has(p) && isOpen(p) && p !== id)
      .sort((a, b) => st.opened.get(b)! - st.opened.get(a)!)[0];
    if (p) hang.set(id, p);
  }
  // Paths up from the selection and kept nodes. These never close or narrow away.
  const anchors = [st.selected, ...st.kept].filter((id): id is string => !!id && shown.has(id));
  const path = new Set<string>();
  const pathTopDown: string[] = [];
  for (const a of anchors) {
    const chain: string[] = [];
    for (let at: string | undefined = a; at && !path.has(at); at = hang.get(at)) {
      path.add(at);
      chain.unshift(at);
    }
    pathTopDown.push(...chain.filter((id) => !anchors.includes(id)));
  }

  const hidden = new Map<string, number>();
  const kidsOf = (p: string) => {
    let ids = p === '' ? roots : order(unique(children(p).filter((c) => shown.has(c) && hang.get(c) === p)));
    if (st.narrowed.has(p)) {
      const stay = ids.filter((c) => path.has(c));
      if (stay.length < ids.length) {
        hidden.set(p, ids.length - stay.length);
        ids = [MORE + p, ...stay];
      }
    }
    return ids;
  };

  // How far back a node sits: 0 for the branch you are on, 1 for recently opened ones, 2 for the rest.
  const recent = [...st.opened.keys()]
    .filter((id) => shown.has(id))
    .sort((a, b) => st.opened.get(b)! - st.opened.get(a)!);
  const front = new Set([...path, ...anchors.flatMap((a) => (isOpen(a) ? children(a) : []))]);
  const tier = (id: string) => {
    if (!st.opened.size || front.has(id)) return 0;
    if (id.startsWith(MORE)) return 2;
    const p = hang.get(id);
    const rank = p ? recent.indexOf(p) : -1;
    return rank >= 0 && rank <= 1 ? 1 : 2;
  };
  const scale = (id: string) => SCALES[tier(id)];

  const layout = layoutTree({
    roots: kidsOf(''),
    kids: (id) => (id.startsWith(MORE) || !isOpen(id) ? [] : kidsOf(id)),
    scale,
    maxWidth,
  });
  return {
    ...layout,
    tier,
    scale,
    hiddenUnder: (p: string) => hidden.get(p) ?? 0,
    otherParents: (id: string) => parents(id).filter((p) => p !== hang.get(id) && visible(p)),
    shown,
    path,
    pathTopDown,
  };
}

/** The tree as it stands, for drawing. Reads the signals, so a component that calls it re-renders. */
export function model(): TreeModel {
  const st: State = {
    opened: opened.value as Map<string, number>,
    narrowed: narrowed.value as Set<string>,
    kept: kept.value,
    selected: selected.value,
  };
  return compute(st, maxWidth());
}

const maxWidth = () => Math.max(TREE.boxWidth * 2, measure().width / MIN_ZOOM - 48);

// Close and narrow until the tree fits. Narrowing is worked out fresh each time, so branches come back
// on their own once there is room again.
function fit() {
  const room = measure();
  const st: State = {
    opened: new Map(opened.peek()),
    narrowed: new Set(),
    kept: kept.peek(),
    selected: selected.peek(),
  };
  const fits = (m: ReturnType<typeof compute>) =>
    m.height <= room.height / MIN_ZOOM - 48 && m.width <= room.width / MIN_ZOOM - 48;
  for (let guard = 0; guard < 1000; guard++) {
    const m = compute(st, maxWidth());
    if (fits(m)) break;
    const oldest = [...st.opened]
      .filter(([id]) => m.shown.has(id) && !m.path.has(id) && children(id).some((c) => m.shown.has(c)))
      .sort((a, b) => a[1] - b[1])[0];
    if (oldest) {
      closeIn(st.opened, oldest[0]);
      continue;
    }
    const next = m.path.size ? ['', ...m.pathTopDown].find((p) => !st.narrowed.has(p) && !widened.has(p)) : undefined;
    if (next === undefined) break;
    st.narrowed.add(next);
  }
  opened.value = st.opened;
  narrowed.value = st.narrowed;
  actionTick.value++;
}

// Closing a node closes what is open under it too, so opening it again starts fresh.
function closeIn(map: Map<string, number>, id: string, seen = new Set<string>()) {
  if (seen.has(id)) return;
  seen.add(id);
  map.delete(id);
  for (const c of children(id)) if (map.has(c)) closeIn(map, c, seen);
}

// The way down to a node: through parents already open where there are some, else the first by title.
function pathTo(id: string) {
  const chain = [id];
  const seen = new Set(chain);
  let at = id;
  while (!isTopLevel(at)) {
    const ps = parents(at).filter((p) => visible(p) && !seen.has(p));
    if (!ps.length) break;
    at = ps.find((p) => opened.peek().has(p)) ?? ps.sort(byTitle)[0];
    chain.unshift(at);
    seen.add(at);
  }
  return chain;
}

/** Opens a node and the path down to it. The node becomes the newest open one. */
export function open(id: string) {
  if (!graph.hasNode(id) || !visible(id)) return;
  widened.clear();
  const next = new Map(opened.peek());
  for (const n of pathTo(id)) next.set(n, ++clock);
  opened.value = next;
  fit();
}

export function close(id: string) {
  const next = new Map(opened.peek());
  closeIn(next, id);
  opened.value = next;
  fit();
}

/** Is the node drawn right now, with its own children showing if it has any? */
export function isRevealed(id: string) {
  return opened.peek().has(id) && compute(currentState(), maxWidth()).shown.has(id);
}
const currentState = (): State => ({
  opened: opened.peek() as Map<string, number>,
  narrowed: narrowed.peek() as Set<string>,
  kept: kept.peek(),
  selected: selected.peek(),
});

/** Shift+click: keep a node open, or let a kept one go (it stays open until room runs out). */
export function toggleKeep(id: string) {
  const next = new Set(kept.peek());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  kept.value = next;
  if (next.has(id)) open(id);
  else fit();
}

export function unkeep(id: string) {
  if (kept.peek().has(id)) toggleKeep(id);
}

export function clearKept() {
  kept.value = new Set();
  fit();
}

/** "+N more": show every child of that node again, even when space is short. */
export function widen(parent: string) {
  widened.add(parent);
  fit();
}

/** Re-checks the room, e.g. after the window or the reading pane changed size. */
export function refit() {
  fit();
}

/** Drops nodes that are no longer in the data. */
export function pruneMissing() {
  const next = new Map([...opened.peek()].filter(([id]) => graph.hasNode(id)));
  if (next.size !== opened.peek().size) opened.value = next;
  const keep = new Set([...kept.peek()].filter((id) => graph.hasNode(id)));
  if (keep.size !== kept.peek().size) kept.value = keep;
}
