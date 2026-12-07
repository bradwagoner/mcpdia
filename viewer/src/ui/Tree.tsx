// The Tree view: the hierarchy as a family tree you open in place (rules in tree.ts, layout in
// treeLayout.ts). Click opens a node, Shift+click keeps it open, drag pans, Ctrl+scroll zooms.
// Plain HTML and SVG, so boxes, lines and shuffles animate with CSS (ADR 0030).
import { useSignal } from '@preact/signals';
import { Maximize, Minus, Pin, Plus, X } from 'lucide-preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { selectNode } from '../canvas';
import { graph, nodeType, title, weight } from '../graph';
import { colorFor } from '../palette';
import { revision, selected } from '../store';
import {
  actionTick,
  clearKept,
  close,
  isRevealed,
  kept,
  MIN_ZOOM,
  model,
  MORE,
  open,
  opened,
  pruneMissing,
  refit,
  setMeasure,
  toggleKeep,
  unkeep,
  widen,
  type TreeModel,
} from '../tree';
import { UNDER_EDGES } from '../family';
import { Dot, Kbd, WarningMark } from './bits';

const PAD = 24;
type Camera = { x: number; y: number; k: number };

export function TreeView() {
  revision.value;
  const host = useRef<HTMLDivElement>(null);
  const cam = useSignal<Camera>({ x: PAD, y: PAD + 40, k: 1 });
  const smooth = useSignal(true); // camera moves animate, except while you drag or scroll
  const hovered = useSignal<string | null>(null);
  const shift = useSignal(false);
  const last = useRef<TreeModel | null>(null);

  const m = model();
  last.current = m;

  // Room for the tree: the view, minus the reading pane when it is open.
  const room = () => {
    const el = host.current;
    if (!el) return { width: 1200, height: 800 };
    const panel = selected.peek() ? Math.min(400, el.clientWidth - 24) + 24 : 0;
    return { width: Math.max(240, el.clientWidth - panel), height: el.clientHeight };
  };

  useLayoutEffect(() => {
    setMeasure(room);
    pruneMissing();
    refit();
    const ro = new ResizeObserver(() => refit());
    ro.observe(host.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => pruneMissing(), [revision.value]);

  // Opening a node anywhere else (search, the reading pane, arrow keys, a link) opens it here too.
  useEffect(() => {
    const node = selected.value;
    if (node && graph.hasNode(node) && !isRevealed(node)) open(node);
    else refit(); // the reading pane opened or closed, so the room changed
  }, [selected.value]);

  // After each action, bring the selection and what opened under it into view.
  useEffect(() => {
    const tree = last.current;
    if (!tree) return;
    const r = room();
    const k = clamp(Math.min(r.width / (tree.width + 2 * PAD), r.height / (tree.height + 2 * PAD + 40)), MIN_ZOOM, 1);
    let x = PAD;
    let y = PAD + 40; // under the kept tray
    const sel = selected.peek();
    const focus = sel ? subtreeBounds(tree, sel) : null;
    if (focus) {
      if (x + focus.right * k > r.width - PAD) x = r.width - PAD - focus.right * k;
      if (x + focus.left * k < PAD) x = PAD - focus.left * k;
      if (y + focus.bottom * k > r.height - PAD) y = r.height - PAD - focus.bottom * k;
      if (y + focus.top * k < PAD + 40) y = PAD + 40 - focus.top * k;
    }
    smooth.value = true;
    cam.value = { x, y, k };
  }, [actionTick.value]);

  // Shift held: the kept tray lights up, since that's where kept nodes are let go.
  useEffect(() => {
    const on = (e: KeyboardEvent) => (shift.value = e.shiftKey);
    const off = () => (shift.value = false);
    addEventListener('keydown', on);
    addEventListener('keyup', on);
    addEventListener('blur', off);
    return () => {
      removeEventListener('keydown', on);
      removeEventListener('keyup', on);
      removeEventListener('blur', off);
    };
  }, []);

  // ---------- Pan and zoom ----------
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.kept-tray, .canvas-controls')) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) host.current!.setPointerCapture(e.pointerId);
    d.moved = true;
    d.x = e.clientX;
    d.y = e.clientY;
    smooth.value = false;
    cam.value = { ...cam.value, x: cam.value.x + dx, y: cam.value.y + dy };
  };
  const onPointerUp = () => {
    // Let the click that ends a drag see that it was a drag.
    setTimeout(() => (drag.current = null));
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    smooth.value = false;
    const c = cam.value;
    if (e.ctrlKey || e.metaKey) {
      const rect = host.current!.getBoundingClientRect();
      // A wheel notch reports ~100px (or a line or page); a trackpad pinch sends small steps.
      // Capping each event keeps a notch to about 15% while pinches stay smooth.
      const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1);
      zoomAt(Math.exp(-clamp(px, -50, 50) * ZOOM_RATE), e.clientX - rect.left, e.clientY - rect.top);
    } else cam.value = { ...c, x: c.x - e.deltaX, y: c.y - e.deltaY };
  };
  const zoomAt = (factor: number, px: number, py: number) => {
    const c = cam.value;
    const k = clamp(c.k * factor, 0.2, 2.5);
    cam.value = { k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k };
  };
  const zoomButton = (factor: number) => {
    smooth.value = true;
    const r = room();
    zoomAt(factor, r.width / 2, r.height / 2);
  };
  const fitAll = () => {
    const r = room();
    const k = clamp(Math.min(r.width / (m.width + 2 * PAD), r.height / (m.height + 2 * PAD + 40)), 0.2, 1);
    smooth.value = true;
    cam.value = { x: PAD, y: PAD + 40, k };
  };

  // ---------- Clicks ----------
  const onBoxClick = (id: string, e: MouseEvent) => {
    if (drag.current?.moved) return;
    if (id.startsWith(MORE)) return widen(id.slice(MORE.length));
    if (e.shiftKey) {
      toggleKeep(id);
      if (selected.peek() !== id) selectNode(id);
      return;
    }
    const isOpen = opened.peek().has(id);
    if (selected.peek() === id && isOpen && !kept.peek().has(id)) close(id);
    else open(id);
    if (selected.peek() !== id) selectNode(id);
  };

  const sel = selected.value;
  const keptIds = [...kept.value].filter((id) => graph.hasNode(id));
  const byId = new Map(m.boxes.map((b) => [b.id, b]));
  const linkFocus = hovered.value ?? sel;
  const cross = linkFocus && byId.has(linkFocus) ? crossLinks(linkFocus, byId) : [];
  const c = cam.value;

  return (
    <div
      class={`tree${smooth.value ? ' smooth' : ''}`}
      ref={host}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
    >
      <div class="tree-world" style={{ transform: `translate(${c.x}px, ${c.y}px) scale(${c.k})` }}>
        <svg class="tree-lines" width={m.width + 1} height={m.height + 1} aria-hidden="true">
          {m.links.map((l) => {
            const d = `M${l.x1} ${l.y1}V${l.yMid}H${l.x2}V${l.y2}`;
            const strong = l.parent === sel || l.child === sel || l.parent === hovered.value;
            return (
              <path
                key={l.child}
                class={`tree-link${strong ? ' strong' : ''}`}
                d={d}
                style={{ d: `path("${d}")`, opacity: m.tier(l.child) === 2 ? 0.5 : 1 }}
              />
            );
          })}
          {cross.map((l) => (
            <path key={l.key} class="tree-cross" d={l.d} />
          ))}
        </svg>
        {m.boxes.map((b) =>
          b.id.startsWith(MORE) ? (
            <button
              key={b.id}
              type="button"
              class="tbox more"
              style={boxStyle(b, m.scale(b.id))}
              title="Show the rest again"
              onClick={(e) => onBoxClick(b.id, e)}
            >
              +{m.hiddenUnder(b.id.slice(MORE.length))} more
            </button>
          ) : (
            <TreeBoxView
              key={b.id}
              id={b.id}
              style={boxStyle(b, m.scale(b.id))}
              tier={m.tier(b.id)}
              isOpen={opened.value.has(b.id) && m.boxes.some((x) => x.parent === b.id)}
              isSelected={b.id === sel}
              isKept={kept.value.has(b.id)}
              otherParents={m.otherParents(b.id)}
              onClick={(e) => onBoxClick(b.id, e)}
              onHover={(on) => (hovered.value = on ? b.id : null)}
            />
          ),
        )}
      </div>

      {keptIds.length > 0 && (
        <div class={`kept-tray${shift.value ? ' lit' : ''}`} role="toolbar" aria-label="Kept open">
          <span class="kept-label">
            <Pin size={13} aria-hidden="true" /> Kept
          </span>
          {keptIds.map((id) => (
            <span class={`kept-chip${id === sel ? ' current' : ''}`} key={id}>
              <button type="button" class="kept-name" onClick={() => selectNode(id)} title={title(id)}>
                <Dot type={nodeType(id)} />
                {title(id)}
              </button>
              <button type="button" class="kept-x" aria-label={`Let ${title(id)} go`} onClick={() => unkeep(id)}>
                <X size={12} />
              </button>
            </span>
          ))}
          {keptIds.length > 1 && (
            <button type="button" class="kept-clear" onClick={clearKept}>
              Clear
            </button>
          )}
        </div>
      )}

      <div class="canvas-controls" role="toolbar" aria-label="Tree controls">
        <button type="button" class="icon-btn" aria-label="Zoom in" title="Zoom in" onClick={() => zoomButton(1.25)}>
          <Plus size={16} />
        </button>
        <button type="button" class="icon-btn" aria-label="Zoom out" title="Zoom out" onClick={() => zoomButton(0.8)}>
          <Minus size={16} />
        </button>
        <button type="button" class="icon-btn" aria-label="Fit to screen" title="Fit to screen" onClick={fitAll}>
          <Maximize size={16} />
        </button>
      </div>
      {!sel && !keptIds.length && (
        <p class="hint-bar">
          Click to open <span class="sep">·</span> <Kbd>Shift</Kbd>+click to keep open <span class="sep">·</span> drag
          to pan <span class="sep">·</span> <Kbd>Ctrl</Kbd>+scroll to zoom
        </p>
      )}
    </div>
  );
}

function TreeBoxView(props: {
  id: string;
  style: Record<string, string | number>;
  tier: number;
  isOpen: boolean;
  isSelected: boolean;
  isKept: boolean;
  otherParents: string[];
  onClick: (e: MouseEvent) => void;
  onHover: (on: boolean) => void;
}) {
  const { id, tier, isOpen, isSelected, isKept, otherParents } = props;
  const n = weight(id);
  const cls = ['tbox', `tier-${tier}`, isSelected && 'selected', isKept && 'kept', isOpen && 'open']
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type="button"
      class={cls}
      data-id={id}
      style={{ ...props.style, '--c': colorFor(nodeType(id)) }}
      title={title(id)}
      aria-expanded={n ? isOpen : undefined}
      aria-current={isSelected ? 'true' : undefined}
      onClick={props.onClick}
      onMouseEnter={() => props.onHover(true)}
      onMouseLeave={() => props.onHover(false)}
    >
      {isKept && <Pin size={11} class="tbox-pin" aria-hidden="true" />}
      <span class="tbox-title">{title(id)}</span>
      <WarningMark id={id} />
      {otherParents.length > 0 && (
        <span class="tbox-also" title={`Also under: ${otherParents.map(title).join(', ')}`}>
          +{otherParents.length}
        </span>
      )}
      {n > 0 && !isOpen && <span class="tbox-count">{n}</span>}
    </button>
  );
}

const boxStyle = (b: { x: number; y: number; w: number; h: number }, scale: number) => ({
  transform: `translate(${b.x}px, ${b.y}px)`,
  width: `${b.w}px`,
  height: `${b.h}px`,
  '--s': scale,
});

// A node and everything drawn under it, as a box around them.
function subtreeBounds(tree: TreeModel, id: string) {
  const under = new Set([id]);
  for (const b of tree.boxes) if (b.parent && under.has(b.parent)) under.add(b.id); // boxes come parent-first
  const boxes = tree.boxes.filter((b) => under.has(b.id));
  if (!boxes.length) return null;
  return {
    left: Math.min(...boxes.map((b) => b.x)),
    top: Math.min(...boxes.map((b) => b.y)),
    right: Math.max(...boxes.map((b) => b.x + b.w)),
    bottom: Math.max(...boxes.map((b) => b.y + b.h)),
  };
}

// Links outside the hierarchy (references, related_to, ...) from one node to others on screen.
function crossLinks(node: string, byId: Map<string, { x: number; y: number; w: number; h: number }>) {
  const from = byId.get(node)!;
  const out: { key: string; d: string }[] = [];
  const seen = new Set<string>();
  graph.forEachEdge(node, (_e, a, source, target) => {
    if (UNDER_EDGES.has(a.edgeType as string)) return;
    const other = source === node ? target : source;
    const to = byId.get(other);
    if (!to || other === node || seen.has(other)) return;
    seen.add(other);
    const right = to.x > from.x + from.w / 2;
    const x1 = right ? from.x + from.w : from.x;
    const x2 = right ? to.x : to.x + to.w;
    const y1 = from.y + from.h / 2;
    const y2 = to.y + to.h / 2;
    const bend = Math.max(40, Math.abs(x2 - x1) / 2) * (right ? 1 : -1);
    out.push({ key: other, d: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` });
  });
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Zoom per pixel of wheel scroll, capped at 50px an event: about 15% a notch. Raise for faster zoom. */
const ZOOM_RATE = 0.003;
