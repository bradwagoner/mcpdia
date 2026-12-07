// The reading pane for the selected node: where it sits, what it says, and what it connects to.
import { useSignal } from '@preact/signals';
import { Check, ChevronRight, Copy, Ghost, Link as LinkIcon, TriangleAlert, X } from 'lucide-preact';
import { Fragment } from 'preact';
import { useMemo } from 'preact/hooks';
import { selectNode } from '../canvas';
import { connections, displayId, graph, nodeType, pathUp, raw, siblings, title, warningsOn } from '../graph';
import { isUrl, renderMarkdown } from '../markdown';
import { revision, selected, showWarnings } from '../store';
import { InfoTip, NodeLink, relativeTime, showToast, TypeChip } from './bits';

const COLLAPSED = 6;

export function Panel() {
  revision.value;
  const node = selected.value;
  if (!node || !graph.hasNode(node)) return null;
  return (
    <section id="panel" class="panel" aria-label="Node details">
      <NodeArticle key={node} node={node} />
    </section>
  );
}

function NodeArticle({ node }: { node: string }) {
  const data = raw(node);
  const type = nodeType(node);
  const path = pathUp(node);
  const body = useMemo(() => (data?.body ? renderMarkdown(data.body) : ''), [data?.body]);
  const props = Object.entries(data?.properties ?? {});

  return (
    <article>
      <div class="panel-bar">
        <TypeChip type={type} />
        {data?.status && data.status !== 'active' && <span class={`status-badge ${data.status}`}>{data.status}</span>}
        <div class="spacer" />
        <CopyButton label="Copy link" icon={<LinkIcon size={16} />} text={() => location.href} done="Link copied" />
        <button type="button" class="icon-btn" aria-label="Close" title="Close (Esc)" onClick={() => selectNode(null)}>
          <X size={18} />
        </button>
      </div>

      {path.length > 0 && (
        <nav class="crumbs" aria-label="Where this sits">
          {path.map((id) => (
            <Fragment key={id}>
              <button type="button" class="crumb" onClick={() => selectNode(id)}>
                {title(id)}
              </button>
              <ChevronRight size={12} aria-hidden="true" />
            </Fragment>
          ))}
        </nav>
      )}

      <h1 class="panel-title">{title(node)}</h1>
      <div class="meta">
        <code class="key">{displayId(node)}</code>
        <CopyButton label="Copy key" icon={<Copy size={13} />} text={() => displayId(node)} done="Key copied" tiny />
        {data?.updated_at && (
          <span class="updated" title={data.updated_at}>
            Updated {relativeTime(data.updated_at)}
          </span>
        )}
      </div>

      {!data && (
        <div class="callout">
          <Ghost size={16} aria-hidden="true" />
          <p>
            A link points here, but this node isn't in the graph: it isn't loaded, or hasn't been written yet. Links can
            arrive before what they point to.
          </p>
        </div>
      )}
      <Warnings node={node} />
      {data?.summary && <p class="lead">{data.summary}</p>}
      {body && (
        <div
          class="prose"
          // Sanitized in renderMarkdown.
          dangerouslySetInnerHTML={{ __html: body }}
          onClick={(e) => {
            const code = (e.target as HTMLElement).closest('code');
            const target = code && keyTarget(node, code.textContent ?? '');
            if (target) selectNode(target);
          }}
        />
      )}

      {props.length > 0 && (
        <dl class="props">
          {props.map(([k, v]) => {
            const text = typeof v === 'string' ? v : JSON.stringify(v);
            return (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd>
                  {isUrl(text) ? (
                    <a href={text} target="_blank" rel="noopener noreferrer">
                      {text.replace(/^https?:\/\//, '')}
                    </a>
                  ) : (
                    text
                  )}
                </dd>
              </Fragment>
            );
          })}
        </dl>
      )}

      <Connections node={node} />
    </article>
  );
}

/** Open graph warnings about this node, each with its proposed fix. Shown whether or not warning nodes are. */
function Warnings({ node }: { node: string }) {
  const ws = warningsOn(node);
  if (!ws.length) return null;
  return (
    <div class="callout warn">
      <TriangleAlert size={16} aria-hidden="true" />
      <div>
        {ws.map((w) => {
          const r = raw(w);
          const fix = r?.body?.replace(/^About [^\n]*\n\n/, '');
          return (
            <div class="warn-item" key={w}>
              <p class="warn-fact">
                {showWarnings.value ? (
                  <button type="button" class="link-btn" onClick={() => selectNode(w)}>
                    {r?.summary ?? title(w)}
                  </button>
                ) : (
                  (r?.summary ?? title(w))
                )}
              </p>
              {fix && <p>{fix}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// A `key` in a body that names a node in the same namespace (or a full namespace:key) is clickable.
function keyTarget(node: string, text: string) {
  const ns = node.slice(0, node.indexOf(':'));
  for (const id of [text, `${ns}:${text}`]) if (id !== node && graph.hasNode(id)) return id;
  return null;
}

function Connections({ node }: { node: string }) {
  const groups = connections(node);
  const sibs = siblings(node).filter((s) => s.members.length);
  if (!groups.length && !sibs.length) return null;
  return (
    <div class="connections">
      <h2 class="section-heading">
        Connections <span class="count">{graph.degree(node)}</span>
      </h2>
      {groups.map((g) => (
        <Group
          key={`${g.out}:${g.edgeType}`}
          heading={
            <>
              {!g.out && <span class="arrow">←</span>}
              <span class="mono">{g.edgeType}</span>
              {g.out && <span class="arrow">→</span>}
              <InfoTip kind="edge" name={g.edgeType} />
            </>
          }
          ids={g.ids}
        />
      ))}
      {sibs.map((s) => (
        <Group
          key={`sib:${s.parent}`}
          heading={
            <>
              Siblings in
              <button type="button" class="inline-link" onClick={() => selectNode(s.parent)}>
                {title(s.parent)}
              </button>
            </>
          }
          ids={s.members}
        />
      ))}
    </div>
  );
}

function Group({ heading, ids }: { heading: preact.ComponentChildren; ids: string[] }) {
  const expanded = useSignal(false);
  const shown = expanded.value ? ids : ids.slice(0, COLLAPSED);
  return (
    <div class="group">
      <h3 class="group-heading">
        {heading}
        <span class="count">{ids.length}</span>
      </h3>
      <ul>
        {shown.map((id) => (
          <li key={id}>
            <NodeLink id={id} />
          </li>
        ))}
      </ul>
      {ids.length > COLLAPSED && (
        <button type="button" class="show-more" onClick={() => (expanded.value = !expanded.value)}>
          {expanded.value ? 'Show fewer' : `Show all ${ids.length}`}
        </button>
      )}
    </div>
  );
}

function CopyButton({
  label,
  icon,
  text,
  done,
  tiny = false,
}: {
  label: string;
  icon: preact.ComponentChildren;
  text: () => string;
  done: string;
  tiny?: boolean;
}) {
  const copied = useSignal(false);
  return (
    <button
      type="button"
      class={tiny ? 'icon-btn tiny' : 'icon-btn'}
      aria-label={label}
      title={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text());
          copied.value = true;
          showToast(done);
          setTimeout(() => (copied.value = false), 1500);
        } catch {
          showToast('Copy is blocked in this browser');
        }
      }}
    >
      {copied.value ? <Check size={tiny ? 13 : 16} /> : icon}
    </button>
  );
}
