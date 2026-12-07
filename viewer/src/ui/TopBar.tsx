import { useComputed, useSignal } from '@preact/signals';
import build from 'build-info';
import {
  Ellipsis,
  Keyboard,
  ListTree,
  Network,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Search,
  Workflow,
  X,
} from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { resetView, selectNode, shownCount } from '../canvas';
import { isLive } from '../data';
import { graph, nodeType, raw, search, title } from '../graph';
import { lastLoaded, query, railOpen, revision, view, type View } from '../store';
import { Dot, Kbd, relativeTime } from './bits';

export function TopBar({ onReload }: { onReload: () => void }) {
  return (
    <header class="topbar">
      <button
        type="button"
        class="icon-btn"
        aria-label={railOpen.value ? 'Hide filters' : 'Show filters'}
        aria-pressed={railOpen.value}
        onClick={() => (railOpen.value = !railOpen.value)}
      >
        <PanelLeft size={18} />
      </button>
      <a class="brand" href="https://github.com/bradwagoner/mcpdia" target="_blank" rel="noopener noreferrer">
        <Logo />
        <span>MCPdia</span>
      </a>
      <SearchBox />
      <ViewSwitch />
      <div class="spacer" />
      <Status />
      <ShortcutsButton />
      <Menu onReload={onReload} />
    </header>
  );
}

function Logo() {
  return (
    <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="5" r="2.6" />
      <circle cx="5" cy="18" r="2.6" />
      <circle cx="19" cy="18" r="2.6" />
      <path d="M12 7.6 6.3 15.8M12 7.6l5.7 8.2M7.6 18h8.8" />
    </svg>
  );
}

// ---------- Search ----------

function SearchBox() {
  const input = useRef<HTMLInputElement>(null);
  const open = useSignal(false);
  const active = useSignal(0);
  const results = useComputed(() => {
    revision.value;
    return search(query.value).slice(0, 12);
  });
  const total = useComputed(() => search(query.value).length);

  // "/" and Ctrl/Cmd+K jump here from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea, [contenteditable]');
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const pick = (id: string | undefined) => {
    if (!id) return;
    open.value = false;
    input.current?.blur();
    selectNode(id);
  };
  const listOpen = open.value && query.value.trim() !== '';

  return (
    <div class="search" role="combobox" aria-expanded={listOpen} aria-haspopup="listbox">
      <Search size={16} class="search-icon" aria-hidden="true" />
      <input
        id="search"
        ref={input}
        type="search"
        placeholder="Search nodes"
        autocomplete="off"
        spellcheck={false}
        aria-label="Search nodes"
        aria-controls="results"
        aria-activedescendant={listOpen && results.value.length ? `result-${active.value}` : undefined}
        value={query.value}
        onInput={(e) => {
          query.value = (e.target as HTMLInputElement).value;
          active.value = 0;
          open.value = true;
        }}
        onFocus={() => (open.value = true)}
        onBlur={() => setTimeout(() => (open.value = false), 120)}
        onKeyDown={(e) => {
          const n = results.value.length;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            active.value = n ? (active.value + 1) % n : 0;
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            active.value = n ? (active.value - 1 + n) % n : 0;
          } else if (e.key === 'Enter') pick(results.value[active.value]);
          else if (e.key === 'Escape') {
            if (query.value) query.value = '';
            else input.current?.blur();
          }
        }}
      />
      {query.value ? (
        <button
          type="button"
          class="icon-btn tiny search-clear"
          aria-label="Clear search"
          onClick={() => (query.value = '')}
        >
          <X size={14} />
        </button>
      ) : (
        <Kbd>/</Kbd>
      )}
      {listOpen && (
        <ul id="results" class="results" role="listbox">
          {results.value.map((id, i) => (
            <li
              key={id}
              id={`result-${i}`}
              role="option"
              aria-selected={i === active.value}
              class={i === active.value ? 'active' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => (active.value = i)}
              onClick={() => pick(id)}
            >
              <Dot type={nodeType(id)} />
              <span class="result-text">
                <span class="result-title">{title(id)}</span>
                {raw(id)?.summary && <span class="result-summary">{raw(id)!.summary}</span>}
              </span>
              <span class="result-type">{nodeType(id)}</span>
            </li>
          ))}
          {!results.value.length && <li class="empty">No matches</li>}
          {total.value > results.value.length && (
            <li class="more">{total.value - results.value.length} more highlighted on the graph</li>
          )}
        </ul>
      )}
    </div>
  );
}

// ---------- View switch ----------

function ViewSwitch() {
  const options: { value: View; label: string; icon: typeof Network }[] = [
    { value: 'tree', label: 'Tree', icon: Workflow },
    { value: 'graph', label: 'Graph', icon: Network },
    { value: 'outline', label: 'Outline', icon: ListTree },
  ];
  return (
    <div class="segmented" role="tablist" aria-label="View">
      {options.map(({ value, label, icon: Icon }) => (
        <button
          type="button"
          role="tab"
          aria-selected={view.value === value}
          class={view.value === value ? 'on' : ''}
          onClick={() => (view.value = value)}
        >
          <Icon size={15} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

// ---------- Status ----------

function Status() {
  revision.value;
  const total = graph.order;
  const shown = shownCount.value;
  const time = lastLoaded.value?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <div class="status" id="stats">
      <span>
        {view.value === 'graph' && shown < total ? `${shown.toLocaleString()} of ` : ''}
        {total.toLocaleString()} nodes
      </span>
      {isLive ? (
        <>
          <span class="live" title={time ? `Following the database. Last change loaded at ${time}.` : undefined}>
            <span class="live-dot" aria-hidden="true" />
            Live
          </span>
          <BuildStamp />
        </>
      ) : (
        <span class="snapshot" title="A saved export of the graph">
          Snapshot
        </span>
      )}
    </div>
  );
}

// When this viewer was built, so a stale one is easy to spot. Only on a viewer served live by
// serve.mjs (local or Docker); the public demo doesn't show it.
function BuildStamp() {
  const when = new Date(build.time);
  const detail = [
    `Viewer built ${when.toLocaleString()}`,
    build.commit ? `from commit ${build.commit}${build.dirty ? ' plus uncommitted changes' : ''}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span class="build-stamp" title={detail}>
      {build.commit ? `${build.commit}${build.dirty ? '*' : ''} · ` : ''}
      {relativeTime(build.time)}
    </span>
  );
}

// ---------- Shortcuts and menu ----------

function ShortcutsButton() {
  const open = useSignal(false);
  return (
    <Popover open={open} label="Keyboard shortcuts" icon={<Keyboard size={18} />}>
      <h3>Keyboard</h3>
      <dl class="shortcuts">
        <dt>
          <Kbd>/</Kbd> <Kbd>Ctrl K</Kbd>
        </dt>
        <dd>Search</dd>
        <dt>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd>
        </dt>
        <dd>Up to the parent, down to a child</dd>
        <dt>
          <Kbd>←</Kbd> <Kbd>→</Kbd>
        </dt>
        <dd>Previous or next sibling</dd>
        <dt>
          <Kbd>Esc</Kbd>
        </dt>
        <dd>Close the node</dd>
      </dl>
      <h3>Mouse</h3>
      <p>Click a node to read it. Double-click to zoom in. Click empty space to go back.</p>
    </Popover>
  );
}

function Menu({ onReload }: { onReload: () => void }) {
  const open = useSignal(false);
  const run = (fn: () => void) => () => {
    open.value = false;
    fn();
  };
  return (
    <Popover open={open} label="More" icon={<Ellipsis size={18} />} menu>
      {!isLive && (
        <button type="button" role="menuitem" onClick={run(onReload)}>
          <RefreshCw size={15} aria-hidden="true" /> Reload data
          <span class="hint">Your view stays as it is</span>
        </button>
      )}
      <button type="button" role="menuitem" onClick={run(resetView)}>
        <RotateCcw size={15} aria-hidden="true" /> Reset view
        <span class="hint">Forget the layout, filters and selection</span>
      </button>
    </Popover>
  );
}

function Popover({
  open,
  label,
  icon,
  menu = false,
  children,
}: {
  open: { value: boolean };
  label: string;
  icon: preact.ComponentChildren;
  menu?: boolean;
  children: preact.ComponentChildren;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open.value) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node))
        open.value = false;
    };
    addEventListener('pointerdown', close);
    addEventListener('keydown', close);
    return () => {
      removeEventListener('pointerdown', close);
      removeEventListener('keydown', close);
    };
  }, [open.value]);
  return (
    <div class="popover-anchor" ref={box}>
      <button
        type="button"
        class="icon-btn"
        aria-label={label}
        aria-expanded={open.value}
        aria-haspopup={menu ? 'menu' : 'dialog'}
        onClick={() => (open.value = !open.value)}
      >
        {icon}
      </button>
      {open.value && (
        <div class={menu ? 'popover menu' : 'popover'} role={menu ? 'menu' : 'dialog'} aria-label={label}>
          {children}
        </div>
      )}
    </div>
  );
}
