# Graph viewer

An optional, read-only browser view of an MCPdia graph. It is separate from the MCP server: its own folder, its own dependencies, and nothing the server needs. [Sigma.js](https://www.sigmajs.org) v4 with [graphology](https://graphology.github.io) draws the graph, and [Preact](https://preactjs.com) renders the page around it (all MIT). The choices are ADR 0014 and ADR 0029.

- **Starts small:** the graph opens with the top-level nodes (not `part_of`, `comments_on` or `candidate_for` anything) and the pinned "start here" nodes, on rings. The ones with the most underneath them are biggest and sit in the middle. **Show all nodes** in the left rail shows the whole graph.
- **Click a node:** its family tree gathers around it. Ancestors sit above it, siblings beside it, descendants below, and other neighbors in groups at the sides, one per type and relationship. Clicking a node that is already in the tree reshapes it in place. Clicking empty space puts everything back.
- **Reading pane:** where the node sits, its summary, its body as formatted markdown, properties, and every connection grouped by edge type. Every entry is a link, and a `key` in the body that names another node is too.
- **Link to a node:** the address bar holds the open node (`#node=namespace:key`), so a copied link opens on it. Back goes to the node you had open before.
- **Tree** (the view it opens on): the hierarchy as a family tree you open in place. Click a node to open it; Shift+click keeps it open (kept nodes are listed top left, each with an ×). Older branches fade, and close as the screen fills, but the path to what you selected stays. Drag to pan, Ctrl+scroll to zoom.
- **Outline:** the hierarchy as a tree you can fold, one row per node with how many sit under it. Arrow keys move through it.
- **Search** with `/` or Ctrl/Cmd+K. Results show each node's type and summary, every match lights up on the graph, and in the outline the tree narrows to the matches.
- **Keyboard:** Esc closes the node. On the graph, arrow keys walk the tree: up to a parent, down to a child, sideways through siblings. The keyboard button in the top bar lists them all.
- **Filters:** click a node type in the left rail to hide or show it. Each (i) explains a type, from `type_defs.description` when set, otherwise a built-in default. **Hide unrelated** hides everything outside the selection. Graph warnings and starter-set conflicts (ADR 0028) stay out of every view and out of search until **Show warnings** is on; the switch appears in the left rail when there are any. Either way, a node with open warnings shows a warning sign in the Tree and Outline, and its reading pane lists each warning with the proposed fix.
- **Ghost nodes:** edges whose target is not in the graph show as grey ghost nodes (ADR 0007).
- **Drag nodes:** turn it on in the left rail to move nodes around. The tree around a selection is laid out for you, so its boxes stay put.
- **Live updates:** with `npm start`, the page notices when the graph changes and merges the changes in place. New nodes appear next to their neighbors; your selection, search, filters and camera stay put. A snapshot can be reloaded from the menu.
- **Remembers your view:** layout, selection, filters, view and camera survive a browser reload (stored in this browser's localStorage). **Tidy up** (bottom left) clears the selection and search and lays out the starting view again; **Reset view** in the menu forgets everything.
- **Light and dark** follow your system setting.

## Run it

```
cd viewer
npm install
npm start                   # http://localhost:8000, live from ~/.mcpdia/mcpdia.db (or $MCPDIA_DB)
```

`npm start` opens the database read-only and only listens on localhost. To point it at another graph, run `npm start -- path/to/graph.db`, or `npm start -- postgres://…` for a Postgres graph (it also reads `MCPDIA_DATABASE_URL`).

Running MCPdia with Docker Compose? The viewer comes with it, live from the Postgres graph at http://localhost:7412 ([docs/docker.md](../docs/docker.md)).

Want it on your phone or another computer? `npm start -- --lan` (or `npm run dev -- --lan`) also listens on your local network and prints the address to open. There's no login, so anyone on that network can read the graph; use it on networks you trust. On Windows, allow Node through the firewall for **Private networks** when asked.

Working on the viewer itself? `npm run dev` does the same as `npm start`, and also rebuilds on save and reloads the page, keeping your view. The code: `src/graph.ts` holds the data and answers questions about it, `src/canvas.ts` draws it, `src/ui/` is the page around it, and `src/styles.css` has the design tokens everything uses.

For a snapshot instead, `npm run export` writes `www/data/mcpdia.json`. Serve `www/` from any static host and the page reads that file; under `npm start` or `npm run dev`, open it with `?data=data/mcpdia.json`. Add `-- --select=namespace:key` to the export to choose the node a first visit opens on. The [live demo](https://bradwagoner.github.io/mcpdia/) is built this way from `starters/mcpdia-starter.jsonl` ([ADR 0027](../docs/decisions/0027-live-demo-on-github-pages.md)).

For a scale test, `npm run generate -- 10000` writes fake data; open `http://localhost:8000/?data=data/generated-10000.json`.

Exports land in `www/data/`, which is git-ignored because a real graph can hold private notes.
