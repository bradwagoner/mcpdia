# 0029: Viewer: one renderer and a UI stack

- Status: Accepted (2026-12-07)
- Date: 2026-11-30
- Supersedes: the two-renderer part of ADR 0014. Sigma.js stays.
- Builds on: ADR 0014 (graph viewer library), ADR 0027 (live demo)

## Context
The viewer is how most people first see MCPdia: the live demo, the README recordings and the promo video all show it. It worked, but it looked like a debug panel: a header of native checkboxes and buttons, three controls that sounded alike (Collapse, Reset view, Reload data), a sidebar that always showed "How to use", node bodies as raw text, and no dark mode or keyboard support.

Two things made that hard to fix:

- **Two renderers.** ADR 0014 shipped Sigma.js and Cytoscape.js at parity, and said one would be dropped if keeping both in step cost too much. Every change was written twice: about 1,000 lines each.
- **Hand-built DOM.** The panel, legend and search were built with `createElement` inside a 1,200-line file that also held the layout and camera code.

The viewer has three jobs:

- A visitor to the demo understands what MCPdia stores within seconds.
- A teammate finds a node, reads it comfortably and sends someone a link to it.
- An owner sees what their agents wrote.

## Decision
- **Sigma.js v4 + graphology is the only renderer.** Cytoscape.js and its renderer picker are removed. Sigma is WebGL, built for big graphs, already the default, and the family-tree layout (`family.ts`) was already shared.
- **Preact + `@preact/signals` render everything around the canvas** (top bar, filters, reading pane, outline). The canvas stays imperative (`canvas.ts`), and both sides share view state through signals (`store.ts`). Preact is about 4 KB, has no build step beyond esbuild's JSX, and its components stay plain TypeScript.
- **Design tokens in one stylesheet** (`src/styles.css`): CSS custom properties for color, spacing, radius and shadow, in light and dark versions that follow the system setting. The WebGL canvas reads the same tokens at startup and again when the theme changes (`palette.ts`). There is no CSS framework or component kit.
- **Small, focused libraries**, all checked on 2026-11-30 (npm registry):

| Need | Package | Version | License |
|---|---|---|---|
| UI | preact, @preact/signals | 11.2.0, 2.11.4 | MIT |
| Markdown bodies | marked | 18.4.0 | MIT |
| Sanitizing them | dompurify | 3.5.0 | MPL-2.0 OR Apache-2.0 |
| Icons | lucide-preact | 1.84.0 | ISC |
| Font | @fontsource-variable/inter, self-hosted | 5.3.0 | OFL-1.1 |
| Node borders on the canvas | @sigma/node-border | 4.0.0 | MIT |

- **Node text is data.** Bodies are rendered as markdown and sanitized before they reach the page. Links open in a new tab, and images, forms and styles are dropped.
- **What the viewer offers now:**
  - **Reading pane:** breadcrumb, title, key, when it was updated, the body as markdown, properties (URLs are links), and connections grouped by edge type, folded past six.
  - **Deep links:** `#node=namespace:key` opens a node. Opening one adds a history entry, so Back returns to the previous node.
  - **Outline view:** the `part_of` hierarchy as a collapsible tree, with arrow-key navigation. It replaces the Lists view.
  - **Search** shows results with type and summary, highlights every match on the graph, and is reached with `/` or Ctrl/Cmd+K.
  - **Keyboard:** Esc closes a node. Arrow keys walk the hierarchy on the graph: up to a parent, down to a child, sideways through siblings.
  - **Controls:** zoom, fit, center and "tidy up" on the canvas. The rarely used actions move to a menu. Filters and display options sit in a left rail that can be closed.
  - **Canvas style:** tinted boxes with a colored border in the tree, edges shown only around what is selected or searched, and a hover highlight.

## Alternatives considered
- **Keep both renderers.** Parity already cost double, and the polish work would have doubled again.
- **Keep Cytoscape, drop Sigma.** Cytoscape has richer styling and compound nodes, but it draws to a 2D canvas and slows down sooner on big graphs, and the tree layout no longer needs compound nodes.
- **Vanilla TypeScript for the page.** It works, but a reading pane, a search combobox and a keyboard-driven tree in hand-built DOM are long and easy to get subtly wrong (focus, ARIA, re-rendering).
- **React.** It does the same job at about ten times the size.
- **Web Awesome / Shoelace components.** They are polished and framework-free, but they bring their own look and theming system and are heavier than a viewer this size needs.
- **Tailwind.** It adds a build step and a large vocabulary; one tokenized stylesheet is enough here.

## Consequences
- Each viewer feature is written once. `?renderer=cytoscape` links now open the Sigma view.
- The saved view moved to a new storage key (`mcpdia-viewer:v3:…`), so returning browsers start fresh once.
- The bundle is about 620 KB minified, mostly Sigma and graphology, plus about 50 KB of Inter for Latin text. Other scripts load only when a page uses them.
- Recordings and screenshots in the README need retaking (`scripts/record-demo.mjs` is updated for the new markup).
- Deferred: an activity view (recent writes, flagged-wrong nodes, ghosts). Markers for open graph warnings came with ADR 0028. The export doesn't carry feedback counts yet; that comes with the activity view.
