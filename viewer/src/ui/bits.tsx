// Small shared pieces: type chips, node links, the info tooltip and toasts.
import { signal } from '@preact/signals';
import { Info, TriangleAlert } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { selectNode } from '../canvas';
import { describe, nodeType, raw, title, warningsOn } from '../graph';
import { colorFor, GHOST_TYPE } from '../palette';

export function Dot({ type }: { type: string }) {
  return <span class={`dot${type === GHOST_TYPE ? ' ghost' : ''}`} style={{ '--c': colorFor(type) }} />;
}

export function TypeChip({ type }: { type: string }) {
  return (
    <span class="chip" style={{ '--c': colorFor(type) }}>
      <Dot type={type} />
      {type}
    </span>
  );
}

/** A node as a clickable row: color dot, title, and its type on the right. */
export function NodeLink({ id, showType = true, onPick }: { id: string; showType?: boolean; onPick?: () => void }) {
  const type = nodeType(id);
  return (
    <button
      type="button"
      class="node-link"
      onClick={() => {
        selectNode(id);
        onPick?.();
      }}
    >
      <Dot type={type} />
      <span class="node-link-title">{title(id)}</span>
      {showType && <span class="node-link-type">{type}</span>}
    </button>
  );
}

/** An (i) that explains a node or edge type on hover or keyboard focus. */
export function InfoTip({ kind, name }: { kind: 'node' | 'edge'; name: string }) {
  return (
    <span class="info-tip">
      <button type="button" class="icon-btn tiny" aria-label={`What is the ${name} ${kind} type?`}>
        <Info size={13} />
      </button>
      <span role="tooltip" class="tip">
        <strong>
          {name} <span class="muted">({kind} type)</span>
        </strong>
        {describe(kind, name)}
      </span>
    </span>
  );
}

export function Kbd({ children }: { children: ComponentChildren }) {
  return <kbd class="kbd">{children}</kbd>;
}

// ---------- Toasts ----------

export const toast = signal<string | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(message: string) {
  toast.value = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), 1800);
}
export function Toast() {
  return toast.value ? (
    <div class="toast" role="status">
      {toast.value}
    </div>
  ) : null;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
/** "3 days ago", "yesterday", "in 2 hours". */
export function relativeTime(iso: string) {
  const then = new Date(iso.includes('T') || iso.endsWith('Z') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(then.getTime())) return iso;
  const seconds = (then.getTime() - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  return 'just now';
}

/** A small warning sign on a node that has open graph warnings, naming them on hover. Nothing when it has none. */
export function WarningMark({ id }: { id: string }) {
  const ws = warningsOn(id);
  if (!ws.length) return null;
  const text = ws.map((w) => raw(w)?.summary?.replace(/^Graph warning: /, '') ?? title(w)).join('\n');
  return (
    <span class="warn-mark" title={text} aria-label={`${ws.length} graph warning${ws.length === 1 ? '' : 's'}`}>
      <TriangleAlert size={12} aria-hidden="true" />
    </span>
  );
}
