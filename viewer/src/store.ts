// View state shared by the graph canvas and the panels around it. The graph data itself lives in
// the graphology instance in graph.ts; `revision` ticks whenever it changes so the panels re-read it.
import { signal } from '@preact/signals';

export type View = 'graph' | 'tree' | 'outline';
export type LoadState = { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string };

export const revision = signal(0);
export const load = signal<LoadState>({ kind: 'loading' });
export const lastLoaded = signal<Date | null>(null);

export const selected = signal<string | null>(null);
export const query = signal('');
export const view = signal<View>('tree');
export const hiddenTypes = signal<ReadonlySet<string>>(new Set());
/** Graph warnings and starter-set conflicts (ADR 0028): housekeeping, hidden unless asked for. */
export const HOUSEKEEPING_TYPES: ReadonlySet<string> = new Set(['graph-warning', 'conflict']);
export const showWarnings = signal(false);
/** Is this node type out of sight, by its own toggle or as housekeeping? Reads the signals. */
export const typeHidden = (type: string) =>
  hiddenTypes.value.has(type) || (!showWarnings.value && HOUSEKEEPING_TYPES.has(type));
export const hideUnrelated = signal(false);
export const showAll = signal(false);
export const movable = signal(false);
// Small screens start with the filters tucked away, so the graph gets the room.
export const railOpen = signal(innerWidth > 700);

export function toggleType(type: string) {
  const next = new Set(hiddenTypes.value);
  if (next.has(type)) next.delete(type);
  else next.add(type);
  hiddenTypes.value = next;
}
