# Scope and Release Diary

This file does two jobs: it states what each release will and will not include, and it records what actually shipped. Scope is written *before* building; the diary section is filled in *after*.

**Principle:** a finished, polished v1 beats a sprawling half-built one. Anything not listed under a release is out of scope for it.

---

## v0.1: Solo, local, useful on day one

**Goal:** replace markdown-file memory with a graph that costs fewer tokens, and prove it with numbers.

**In scope**
- TypeScript core with async `GraphStore` interface; SQLite implementation
- Numbered-SQL migration runner
- MCP tools named for intent (ADR 0008): `orient`, `search`, `get`, `upsert`, `annotate`, `link`, `supersede`, `verify`, `delete` (soft), `list_types`, `recent`, `feedback`. Count follows distinct intents; descriptions stay short. Contracts are in `docs/tools.md`.
- Render levels (`title` / `summary` / `snippet` / `full`) on all read tools
- Full-text search (SQLite FTS5)
- Type registry with normalization, and a hint when a type is new (ADR 0018)
- Configurable `orient` (presets: `minimal`, `standard`, `verbose`)
- Stable keys, namespaces, source, author, versioning, soft delete
- Late-bound edges (namespace + key references with nullable resolved ids), so multi-dataset support needs no schema change later (ADR 0007)
- JSONL export (import is v0.2)
- Benchmark: same tasks using markdown files vs. the graph; result goes in the README headline (ADR 0023)
- Unit and integration tests, CI, README, license, security notes (including prompt injection)

**Out of scope for v0.1**
- Auth, permissions, multi-user
- Postgres, Docker, HTTP transport
- Embeddings / vector search
- Import and merge

## v0.2: Cleanup and packs

- Graph checks and backups: the `maintain` tool, warnings as nodes (ADR 0028). Done in 0.2.0: `orphans`, `dangling-links`, `sectioned-bodies`, backups
- Candidate finders (duplicate nodes, near-duplicate types), health reports
- Bulk operations with dry-run: `merge_nodes`, `rename_type`, `merge_types`
- Packaged MCP prompts: dedupe, audit stale nodes, standardize types, seed from a document or repo
- Pruner prompts start from recently edited nodes. Bodies to split are found by their structure, not their growth history (ADR 0028)
- JSONL import with conflict policies (skip / overwrite / keep both)
- Seed from file or remote URL at setup; load by namespace

## v0.3: Team mode

- Postgres adapter, shared test suite across both stores
- HTTP transport, Docker image, one-command quickstart
- Token-based auth, per-namespace permissions
- Documented AWS deployment path

## Later / ideas (unscheduled)

- Multi-dataset support: ghost references for edges into unloaded namespaces (collapsed by default), a namespace-to-pack catalog with load hints (ADR 0007)
- Embeddings as an optional search signal
- Markdown import/export
- Per-type validation from type definitions

---

## Release diary

Newest first. Each entry: what shipped, what changed from the plan, what we learned.

### v0.2.0 (not yet published)
- Settings from the command line (2026-12-04): `mcpdia settings` lists every setting with the value in effect and where it was set, and `mcpdia settings set <key> <json>` changes one, refusing unknown keys and wrong shapes. Until now only the built-in values applied, since nothing could write the settings table. First new setting: `check.sectioned-bodies` (ADR 0028).
- Removing links (2026-12-03): `link` with `remove: true` removes a link; the edge is soft-deleted and stays in history. Found missing during cleanup, where a dangling link that was simply wrong had no fix (ADR 0031).
- Graph warnings and backups (2026-12-03): a `maintain` tool. `check` runs the `orphans`, `dangling-links` and `sectioned-bodies` checks and writes one `graph-warning` node per problem, linked to the node it's about and filed under one top-level `graph-warnings` node; reruns close fixed ones and remember dismissals. `search` and `get` mark a node that has open warnings, and `upsert` adds a one-line hint when a write grows a body into many sections or list items. Warnings and starter-set conflicts are now housekeeping nodes, left out of `search`, `recent` and `orient` unless a type filter names them, and out of the default export; the viewer hides them behind a **Show warnings** switch and marks nodes that have warnings with a sign. `backup`, also `mcpdia backup`, copies the whole graph, history included, into a `backups` folder next to the database: SQLite's online backup, or `pg_dump` on Postgres, now in the Docker image (ADR 0028).
- Viewer Tree view (2026-12-02): the hierarchy as a family tree you open in place, from the top left, and now the view the viewer opens on. Shift+click keeps branches open, older branches fade and close as the screen fills, and the path to the selection stays (ADR 0030). A viewer served live (local or Docker) shows its build commit and age in the top bar, so a stale one is easy to spot.
- Viewer redesign (2026-11-30): one renderer, Sigma.js; Cytoscape.js is gone (ADR 0029). The page around the canvas is Preact, with design tokens in light and dark, a reading pane that renders node bodies as sanitized markdown, deep links (`#node=namespace:key`) with Back support, an Outline view of the hierarchy in place of Lists, a search combobox on `/` and Ctrl/Cmd+K, and arrow keys that walk the tree.

### v0.1.0 (2026-11-16)
- Published (2026-11-16): `@bradwagoner/mcpdia` 0.1.0 on npm, so `npx -y @bradwagoner/mcpdia` is the whole install. The package builds itself before packing, and a test keeps the version the server reports equal to `package.json`.
- Live demo (2026-11-16): the graph viewer is published to GitHub Pages on every push to `main`, showing the MCPdia starter set, now committed as `starters/mcpdia-starter.jsonl`. The viewer's server marks its page live, so a copy hosted as plain files reads the exported snapshot and makes no `api/` requests, and a snapshot can name the node it opens on (`export-graph.mjs --select`). ADRs 0024 and 0025 are accepted. The README install is `npx -y @bradwagoner/mcpdia`, with the clone steps kept for running from source (ADR 0027).
- Starter sets (2026-10-26): `MCPDIA_STARTERS=name=source,...` loads exports into namespaces of their own when the server starts, from a file or another MCPdia's `GET /export`. One search covers your graph and the sets, your notes can link into them, and your writes stay in your namespace (`MCPDIA_WRITE_NAMESPACE`, plus `MCPDIA_NAMESPACES` for other read namespaces). Starter nodes are editable: each reload is a three-way check per key, so untouched nodes follow the source, your edits stay, and a node changed on both sides gets one `conflict` node to review, listed at load and marked in `get` and `search`, with a `resolve-conflicts` prompt (the first packaged prompt). Unchanged sets are skipped; an unreachable one keeps its last copy. `mcpdia export --tag` cuts a set from a graph and `mcpdia seed` loads one by hand. Keys in the write namespace now always show bare, and export with no `--namespace` covers the write namespace only, so loaded sets aren't re-exported. Changed from the plan: this is a mirror-one-source load pulled ahead of v0.2's merge import (ADR 0026).
- New name (2026-10-20): the project is MCPdia, "Model Context Protocol: Distilled, Indexed Answers", replacing MCPedia to avoid an unrelated project with that name. The package is `@bradwagoner/mcpdia` and the command `mcpdia`; runtime names follow with no fallback: `MCPDIA_DB`, `MCPDIA_METRICS`, `~/.mcpdia/mcpdia.db`, `mcpdia-metrics.jsonl` and the `mcpdia-jsonl` export format (ADR 0022).
- Headline (2026-10-20, #8): the README result comes from live Claude sessions in `bench/sessions`, not the scripted benchmark. On Claude Haiku 5.5, ten read and write tasks, two repeats: MCPdia passed 20/20 at $0.0027 per session, one big `CLAUDE.md` 20/20 at $0.0049, and an index with split topic files 19/20 at $0.0022 (ADR 0023, superseding the never-accepted ADR 0013). README rewritten around it, with a CI badge (#7).
- Lookup tests (2026-10-22): free, model-free checks against the real server: retrieval on the 40 questions as written, reworded and unanswerable; tokens per render level; stale facts after supersede, delete and feedback; scaling to 100,000 nodes; and tokens per answer as memory grows. Floors run in `npm test`; `npm run bench:lookups` and `npm run bench:growth` write the full numbers (ADR 0024).
- Memory fix (2026-10-22): the SQLite store now prepares each statement once. better-sqlite3 never frees a statement, so preparing one per call grew a server's memory by about 10 KB per database call; loading 10,000 nodes dropped from 1.2 GB to 0.15 GB.
- Team mode, first cut (2026-10-22): a Postgres store behind the same `GraphStore` interface, passing the shared suite on PGlite in `npm test` and on a real server; `mcpdia --http` serves MCP over Streamable HTTP, answering localhost only; and a Docker image with a Compose file that runs it on Postgres 17 (`docker compose up -d`). `MCPDIA_DATABASE_URL` picks Postgres; metrics log to a volume with `MCPDIA_METRICS=1`. Changed from the plan: this was v0.3 work, pulled ahead of v0.2; auth and permissions stay in v0.3 (ADR 0025).
- Search top-up (2026-10-19): when fewer nodes match every word than the limit, `search` fills the rest with partial matches, labelled with the words they matched, after the full ones. Before, one weak node that matched every word hid better partial matches; bench step 6 missed the EU region and the API SLO that way (ADR 0021).
- Snippets show the match (2026-10-19): when a searched word only appears past the 300-character cut, a `search` snippet shows about 100 characters of intro, then the text around that word, cut at whole words, with `(+N chars)` for what was left out. Found by the bench: a question about the live API key prefix missed because the answer started 21 characters past the cut (ADR 0020).
- Graph viewer (2026-10-15 to 2026-10-19): an optional, read-only browser view of a graph in `viewer/`, with its own dependencies and two renderers kept at parity, Sigma.js and Cytoscape.js (ADR 0014). `--lan` opts in to serving it on the local network. Changed from the plan: the viewer was out of scope for v0.1, but browsing what agents wrote proved too useful for testing to wait.
- Metrics log (2026-10-19, #23): `MCPDIA_METRICS=1` appends one JSON line per tool call to `mcpdia-metrics.jsonl` next to the database: tool, time, duration, ok, request and response size in characters, render level and a session id. Raw facts only; the bench joins it with Claude's usage reports (ADR 0019). Changed from the first cut: no database table and no `stats` command.
- Smaller session cost (2026-10-19, #15): `upsert.version` is a plain number, so its listing no longer carries the safe-integer bounds zod adds to integers; a few parameter hints that repeated their names are gone; and stubs no longer say "never verified". The fixed session cost went from about 1,790 to 1,740 estimated tokens (3% less), and the median search-then-get answer from 322 to 314. The `$schema` key the SDK adds to every tool (about 150 tokens) stays until the SDK can leave it out.
- Install check (2026-10-16, #5): confirmed `npm install` needs no build tools on Windows, since better-sqlite3 ships prebuilt binaries in the package (ADR 0010). A test fails if an upgrade brings node-gyp back.
- No guesses (2026-10-16): tools no longer answer with "did you mean". A new type, an unknown type filter or a missing key is stated as a fact with where to look (ADR 0018).
- Deleted nodes (2026-10-16, #31): `get` and `search` take `all_status` to read deleted and superseded nodes, and `upsert` on a deleted key restores the node instead of refusing (ADR 0017).
- Tool messages (2026-10-16, #10, #11): results now say what the server knows: partial search matches with the words they matched, nodes flagged outdated or wrong, deleted and superseded keys, dangling links after a delete, parent loops, dropped properties and missing summaries (ADR 0016). Question words like "what is" are dropped from queries. Migration 002 adds `last_wrong_at`.
- Links on create (2026-10-15, #30): `upsert` takes `links` and writes the node's edges in the same call, and its result points out a new node with no parent (ADR 0015).
- Repo cleanup (2026-10-13): removed the planning handoff document (its decisions live in the ADRs), untracked IntelliJ project files, and relabelled the README feature list so planned work is marked as planned.
- JSONL export (2026-10-13, KAN-6): `mcpdia export [--namespace ns]... [--all-status] [--out file]` writes a header, the active nodes (every status with `--all-status`), then the active edges. Format in `docs/schema.md`. Version history is not exported.
- Benchmark harness, first cut (2026-10-12): demo dataset (Kestrel, a fictional invoicing app: 82 nodes, 7 markdown topic files, 40 questions) in `bench/dataset/`, shared with demos through `npm run demo:seed`; scripted strategies and token counting per ADR 0013 (proposed); `npm run bench`. First estimate: MCPdia's retrieval is far cheaper per question, but its fixed session cost (mostly tool definitions, about 1,600 tokens) cancels the saving against well-split topic files at this corpus size. No headline published yet.
- Repo housekeeping (2026-10-12): MIT `LICENSE`, README status and license lines updated, placeholder "buy me a beer" link removed until there is a real one, and `.gitattributes` forcing LF so Prettier's check passes on Windows CI checkouts.
- Remaining v0.1 tools (2026-10-07): `annotate`, `supersede`, `verify`, soft `delete`, `feedback`, `recent`, `list_types`. `supersede` moves the old node's links and adds a `supersedes` edge for history. `verify` does not create a version. `maintain` waits for v0.2, when there are cleanup operations for it to run.
- Tooling: Prettier, CI on Linux, Windows and macOS with Node 22 and 24, and a test that enforces the ADR 0001 layer rules. Changed from the plan: no ESLint. typescript-eslint does not support TypeScript 7 yet, and the boundary test covers the rule ESLint was going to enforce.
- First vertical slice (2026-10-07): TypeScript core, async `GraphStore` with a better-sqlite3 implementation, numbered-SQL migrations, FTS5 search with stemming, and the tools `orient`, `search`, `get`, `upsert`, `link`. One store test suite ready to reuse for Postgres. Next: `annotate`, `feedback`, `recent`, `supersede`, `verify`, `delete`, `list_types`, `maintain`, then the benchmark.
- Decided: better-sqlite3 (ADR 0010), compact text responses and a `get` cap that is a setting (ADR 0011), word-built keys and the separator rules (ADR 0012). Tags normalize like node types (schema open question 4).
- Changed from the plan: migrations live in `src/store/sqlite/migrations/`, since each store owns its SQL dialect.
- Design phase complete: architecture, data model, and six decision records (see `docs/decisions/`).
- First-pass schema drafted (see `docs/schema.md`).
- Schema revised: edges are now late-bound (namespace + key, nullable resolved ids) and `node_versions` records `body_len` (ADR 0007, 0008).
- Tool surface reframed around caller intent (`annotate`, `supersede`, `verify`) rather than a fixed tool-count target (ADR 0008).
