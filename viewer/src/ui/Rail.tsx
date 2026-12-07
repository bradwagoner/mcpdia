// Left rail: node types (click to hide or show), edge types, and display options.
import { Eye, EyeOff } from 'lucide-preact';
import type { Signal } from '@preact/signals';
import { countBy, graph } from '../graph';
import {
  HOUSEKEEPING_TYPES,
  hiddenTypes,
  hideUnrelated,
  movable,
  revision,
  showAll,
  showWarnings,
  toggleType,
  view,
} from '../store';
import { Dot, InfoTip } from './bits';

export function Rail() {
  revision.value;
  const nodeTypes = countBy(graph.mapNodes((_id, a) => a.nodeType as string));
  const housekeeping = [...nodeTypes].filter(([type]) => HOUSEKEEPING_TYPES.has(type));
  const warnings = housekeeping.reduce((sum, [, count]) => sum + count, 0);
  const edgeTypes = countBy(graph.mapEdges((_e, a) => a.edgeType as string));
  return (
    <aside class="rail" id="legend" aria-label="Filters">
      <section>
        <h2 class="rail-heading">Node types</h2>
        <ul class="type-list">
          {[...nodeTypes]
            .filter(([type]) => showWarnings.value || !HOUSEKEEPING_TYPES.has(type))
            .map(([type, count]) => {
              const hidden = hiddenTypes.value.has(type);
              return (
                <li key={type} class={hidden ? 'off' : ''}>
                  <button
                    type="button"
                    class="type-row"
                    aria-pressed={!hidden}
                    title={hidden ? `Show ${type}` : `Hide ${type}`}
                    onClick={() => toggleType(type)}
                  >
                    <Dot type={type} />
                    <span class="type-name">{type}</span>
                    <span class="count">{count}</span>
                    <span class="eye" aria-hidden="true">
                      {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                    </span>
                  </button>
                  <InfoTip kind="node" name={type} />
                </li>
              );
            })}
        </ul>
      </section>
      <section>
        <h2 class="rail-heading">Edge types</h2>
        <ul class="type-list">
          {[...edgeTypes].map(([type, count]) => (
            <li key={type}>
              <span class="type-row static">
                <span class="edge-swatch" aria-hidden="true" />
                <span class="type-name mono">{type}</span>
                <span class="count">{count}</span>
              </span>
              <InfoTip kind="edge" name={type} />
            </li>
          ))}
        </ul>
      </section>
      {(view.value === 'graph' || warnings > 0) && (
        <section>
          <h2 class="rail-heading">Display</h2>
          {warnings > 0 && (
            <Toggle
              id="show-warnings"
              value={showWarnings}
              label={`Show warnings (${warnings})`}
              hint="Graph warnings and starter-set conflicts: housekeeping nodes from maintain check and starter reloads"
            />
          )}
          {view.value === 'graph' && (
            <>
              <Toggle
                id="show-all"
                value={showAll}
                label="Show all nodes"
                hint="Off: the top level and pinned nodes, plus what you open"
              />
              <Toggle
                id="hide-unrelated"
                value={hideUnrelated}
                label="Hide unrelated"
                hint="Hide everything outside the selection or search"
              />
              <Toggle id="movable" value={movable} label="Drag nodes" hint="Move nodes by dragging them" />
            </>
          )}
        </section>
      )}
    </aside>
  );
}

function Toggle({ id, value, label, hint }: { id: string; value: Signal<boolean>; label: string; hint: string }) {
  return (
    <label class="toggle" title={hint}>
      <span>{label}</span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={value.value}
        onChange={(e) => (value.value = (e.target as HTMLInputElement).checked)}
      />
      <span class="switch" aria-hidden="true" />
    </label>
  );
}
