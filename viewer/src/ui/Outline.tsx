// The outline: the graph's hierarchy (part_of, comments_on, candidate_for) as a collapsible tree.
// Roots are the top-level and pinned nodes, biggest first. A search narrows it to the matches and
// the path down to them.
import { useSignal } from '@preact/signals';
import { ChevronRight } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { selectNode } from '../canvas';
import { ancestors, byTitle, children, graph, isTopLevel, nodeType, pinned, search, title, weight } from '../graph';
import { query, revision, selected, typeHidden } from '../store';
import { Dot, WarningMark } from './bits';

export function Outline() {
  revision.value;
  const expanded = useSignal<ReadonlySet<string>>(new Set());
  const tree = useRef<HTMLDivElement>(null);
  const q = query.value.trim();
  const visible = (id: string) => !typeHidden(nodeType(id));

  // With a search: only the matches and their ancestors, opened up.
  let keep: Set<string> | null = null;
  if (q) {
    keep = new Set();
    for (const id of search(q)) {
      keep.add(id);
      ancestors(id).forEach((a) => keep!.add(a));
    }
  }
  const isOpen = (id: string) => (keep ? true : expanded.value.has(id));
  const kids = (id: string) =>
    children(id)
      .filter((c, i, all) => all.indexOf(c) === i && visible(c) && (!keep || keep.has(c)))
      .sort(byTitle);

  // Opening a node elsewhere opens its branch here and scrolls to it.
  useEffect(() => {
    const node = selected.value;
    if (!node || !graph.hasNode(node)) return;
    const path = ancestors(node);
    if (path.some((a) => !expanded.value.has(a))) expanded.value = new Set([...expanded.value, ...path]);
    requestAnimationFrame(() =>
      tree.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }),
    );
  }, [selected.value]);

  const roots = graph
    .filterNodes((id) => (isTopLevel(id) || pinned.has(id)) && visible(id) && (!keep || keep.has(id)))
    .sort((a, b) => weight(b) - weight(a) || byTitle(a, b));

  const toggle = (id: string) => {
    const next = new Set(expanded.value);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expanded.value = next;
  };

  const row = (id: string, depth: number, path: Set<string>): preact.VNode => {
    const sub = path.has(id) ? [] : kids(id); // a cycle stops here
    const open = sub.length > 0 && isOpen(id);
    const inner = new Set(path).add(id);
    return (
      <li key={id} role="treeitem" aria-expanded={sub.length ? open : undefined} aria-level={depth + 1}>
        <div
          class={`outline-row${selected.value === id ? ' current' : ''}`}
          style={{ '--depth': depth }}
          aria-current={selected.value === id ? 'true' : undefined}
        >
          {sub.length ? (
            <button
              type="button"
              class={`twisty${open ? ' open' : ''}`}
              aria-label={open ? 'Collapse' : 'Expand'}
              tabIndex={-1}
              onClick={() => toggle(id)}
            >
              <ChevronRight size={14} />
            </button>
          ) : (
            <span class="twisty" />
          )}
          <button
            type="button"
            class="outline-title"
            data-id={id}
            onClick={() => selectNode(id)}
            onKeyDown={(e) => onKey(e, id, sub.length > 0, open)}
          >
            <Dot type={nodeType(id)} />
            <span class="node-link-title">{title(id)}</span>
            <WarningMark id={id} />
            <span class="node-link-type">{nodeType(id)}</span>
            {weight(id) > 0 && <span class="count">{weight(id)}</span>}
          </button>
        </div>
        {open && <ul role="group">{sub.map((c) => row(c, depth + 1, inner))}</ul>}
      </li>
    );
  };

  // Up and down move between rows; right opens or goes in, left closes or goes up.
  const onKey = (e: KeyboardEvent, id: string, hasKids: boolean, open: boolean) => {
    const rows = [...(tree.current?.querySelectorAll<HTMLButtonElement>('.outline-title') ?? [])];
    const i = rows.indexOf(e.currentTarget as HTMLButtonElement);
    const focusRow = (j: number) => rows[Math.max(0, Math.min(rows.length - 1, j))]?.focus();
    if (e.key === 'ArrowDown') focusRow(i + 1);
    else if (e.key === 'ArrowUp') focusRow(i - 1);
    else if (e.key === 'ArrowRight') hasKids && !open ? toggle(id) : focusRow(i + 1);
    else if (e.key === 'ArrowLeft') {
      if (open) toggle(id);
      else {
        const li = (e.currentTarget as HTMLElement).closest('li')?.parentElement?.closest('li');
        li?.querySelector<HTMLButtonElement>('.outline-title')?.focus();
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div class="outline" ref={tree}>
      <div class="outline-inner">
        {roots.length ? (
          <ul role="tree" aria-label="Outline">
            {roots.map((id) => row(id, 0, new Set()))}
          </ul>
        ) : (
          <p class="empty-state">{q ? `Nothing matches “${q}”.` : 'No nodes to show.'}</p>
        )}
      </div>
    </div>
  );
}
