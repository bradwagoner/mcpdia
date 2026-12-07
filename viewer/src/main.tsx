// MCPdia graph viewer: Sigma.js v4 draws the graph (canvas.ts), graphology holds it (graph.ts),
// and Preact renders everything around it (ui/). Read-only.
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import { effect } from '@preact/signals';
import { render } from 'preact';
import { beforeNewData, loadState, mountCanvas, placeNewNodes, saveState, selectNode, type SavedState } from './canvas';
import { fetchGraph, fetchVersion, fileParam, isLive } from './data';
import { applyData, graph, indexSearch } from './graph';
import {
  hiddenTypes,
  hideUnrelated,
  lastLoaded,
  load,
  movable,
  revision,
  selected,
  showAll,
  showWarnings,
  view,
} from './store';
import { showToast } from './ui/bits';
import { App } from './ui/App';

let saved: SavedState | null = null;
let snapshotSelected: string | undefined;
let loadedVersion = '';
let refreshing = false;

render(<App onCanvas={startCanvas} onReload={() => refreshData(true)} />, document.getElementById('app')!);

try {
  const data = await fetchGraph();
  loadedVersion = data.version ?? '';
  snapshotSelected = data.selected;
  applyData(data);
  indexSearch();
  saved = loadState(fileParam ?? (isLive ? 'live' : 'snapshot'));
  if (saved) {
    hideUnrelated.value = saved.hideUnrelated;
    hiddenTypes.value = new Set(saved.hiddenTypes);
    showWarnings.value = saved.showWarnings ?? false;
    showAll.value = saved.showAll;
    movable.value = saved.movable;
    view.value = saved.view ?? 'tree';
  }
  lastLoaded.value = new Date();
  revision.value++;
  load.value = { kind: 'ready' };
} catch (err) {
  load.value = { kind: 'error', message: err instanceof Error ? err.message : String(err) };
}

function startCanvas(container: HTMLElement, headers: HTMLElement) {
  mountCanvas(container, headers, saved);
  // What opens first: a node named in the link, then the one this browser had open, then the snapshot's pick.
  const first = [nodeFromHash(), saved?.selected, saved ? undefined : snapshotSelected].find(
    (id) => id && graph.hasNode(id),
  );
  if (first) selectNode(first, { keepCamera: Boolean(saved) && first === saved?.selected });
  followHash();
  if (isLive) setInterval(pollVersion, 3000);
  view.subscribe(() => saveState());
}

// ---------- Deep links: #node=namespace:key ----------

function nodeFromHash() {
  const m = /^#node=(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}
function followHash() {
  let fromHistory = false;
  let first = true;
  // Opening a node adds a history entry, so Back returns to the previous one.
  effect(() => {
    const node = selected.value;
    const hash = node ? `#node=${encodeURIComponent(node)}` : '';
    const url = hash || location.pathname + location.search;
    if (!fromHistory && hash !== location.hash) {
      if (first) history.replaceState(null, '', url);
      else history.pushState(null, '', url);
    }
    first = false;
  });
  addEventListener('popstate', () => {
    const node = nodeFromHash();
    if (node === selected.value) return;
    fromHistory = true;
    selectNode(node && graph.hasNode(node) ? node : null);
    fromHistory = false;
  });
}

// ---------- Live updates ----------
// New data is merged into the graph in place: existing nodes keep their positions, new ones appear
// next to their neighbors, and the selection, search, filters and camera stay as they were.

async function pollVersion() {
  if (document.hidden || refreshing) return;
  const version = await fetchVersion(loadedVersion);
  if (version !== loadedVersion) await refreshData().catch((err) => console.warn('Refresh failed, retrying', err));
}

async function refreshData(announce = false) {
  if (refreshing) return;
  refreshing = true;
  try {
    const data = await fetchGraph();
    beforeNewData();
    const { added } = applyData(data);
    indexSearch();
    placeNewNodes(added);
    loadedVersion = data.version ?? loadedVersion;
    lastLoaded.value = new Date();
    revision.value++;
    if (announce) showToast(added.length ? `${added.length} new nodes` : 'Up to date');
  } catch (err) {
    if (announce) showToast('Reload failed');
    throw err;
  } finally {
    refreshing = false;
  }
}
