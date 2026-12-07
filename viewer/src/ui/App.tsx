import { LocateFixed, Maximize, Minus, Plus, Shrink } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { fitView, selectNode, step, tidy, zoomIn, zoomOut } from '../canvas';
import { load, query, railOpen, selected, view } from '../store';
import { Kbd, Toast } from './bits';
import { Outline } from './Outline';
import { Panel } from './Panel';
import { Rail } from './Rail';
import { TreeView } from './Tree';
import { TopBar } from './TopBar';

export function App({
  onCanvas,
  onReload,
}: {
  onCanvas: (graph: HTMLElement, headers: HTMLElement) => void;
  onReload: () => void;
}) {
  const graphEl = useRef<HTMLDivElement>(null);
  const headersEl = useRef<HTMLDivElement>(null);
  const ready = load.value.kind === 'ready';

  useEffect(() => {
    if (ready) onCanvas(graphEl.current!, headersEl.current!);
  }, [ready]);

  // Esc closes the node; arrows walk the hierarchy on the graph.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, [contenteditable], .outline, [role="menu"], [role="dialog"]')) return;
      if (e.key === 'Escape' && selected.value) selectNode(null);
      const arrows: Record<string, 'up' | 'down' | 'left' | 'right'> = {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
      };
      if (arrows[e.key] && selected.value && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        step(arrows[e.key]);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <div class={`app${railOpen.value ? '' : ' rail-closed'}`}>
      <TopBar onReload={onReload} />
      {ready && <Rail />}
      <main class="stage">
        <div id="graph" ref={graphEl} />
        <div id="group-headers" ref={headersEl} aria-hidden="true" />
        {ready && view.value === 'outline' && <Outline />}
        {ready && view.value === 'tree' && <TreeView />}
        {ready && view.value === 'graph' && <CanvasControls />}
        {ready && view.value === 'graph' && !selected.value && !query.value && <Hint />}
        {ready && <Panel />}
        <LoadState />
        <Toast />
      </main>
    </div>
  );
}

function CanvasControls() {
  return (
    <div class="canvas-controls" role="toolbar" aria-label="Graph controls">
      <button type="button" class="icon-btn" aria-label="Zoom in" title="Zoom in" onClick={zoomIn}>
        <Plus size={16} />
      </button>
      <button type="button" class="icon-btn" aria-label="Zoom out" title="Zoom out" onClick={zoomOut}>
        <Minus size={16} />
      </button>
      <button type="button" class="icon-btn" aria-label="Fit to screen" title="Fit to screen" onClick={fitView}>
        <Maximize size={16} />
      </button>
      {selected.value && (
        <button
          type="button"
          class="icon-btn"
          aria-label="Center on the selection"
          title="Center on the selection"
          onClick={() => selectNode(selected.value)}
        >
          <LocateFixed size={16} />
        </button>
      )}
      <span class="divider" />
      <button
        type="button"
        id="collapse"
        class="icon-btn"
        aria-label="Tidy up"
        title="Tidy up: clear the selection and search, and lay out the starting view again"
        onClick={tidy}
      >
        <Shrink size={16} />
      </button>
    </div>
  );
}

function Hint() {
  return (
    <p class="hint-bar">
      Click a node to read it <span class="sep">·</span> <Kbd>/</Kbd> to search <span class="sep">·</span> arrows walk
      the tree
    </p>
  );
}

function LoadState() {
  const state = load.value;
  if (state.kind === 'ready') return null;
  if (state.kind === 'loading')
    return (
      <div class="load-state" role="status">
        <span class="spinner" aria-hidden="true" />
        Loading graph…
      </div>
    );
  return (
    <div class="load-state error" role="alert">
      <h2>Couldn't load the graph</h2>
      <p>{state.message}</p>
    </div>
  );
}
