# Schema (first pass)

Written in SQLite dialect; the live files are `src/store/sqlite/migrations/`. The Postgres store (`src/store/postgres/migrations/`, ADR 0025) keeps the same shape with three changes: JSON is `jsonb`, aliases and tags are sorted `text[]` columns on `nodes` instead of the `node_aliases` and `node_tags` tables, and a `seq` column keeps insertion order. Timestamps stay ISO text in both.

## Conventions

- **IDs:** ULID strings. Internal references only.
- **Timestamps:** ISO 8601 UTC text.
- **JSON:** stored as text, validated in core.
- **Defaults** for `namespace`, `source`, and `author` are `'default'`, `'local'`, and `'local'`, so solo mode needs no setup but team mode has somewhere to put real values.
- **Nothing is hard-deleted** in normal operation. See `status`.

## Tables

```sql
-- NODES -------------------------------------------------------------
CREATE TABLE nodes (
  id               TEXT PRIMARY KEY,                 -- ULID
  namespace        TEXT NOT NULL DEFAULT 'default',
  key              TEXT NOT NULL,                    -- stable, cross-graph identity
  type             TEXT NOT NULL,                    -- free-form, normalized on write
  title            TEXT NOT NULL,
  summary          TEXT,                             -- one line; what search/traversal return
  body             TEXT,                             -- long form; only returned at snippet/full
  properties       TEXT NOT NULL DEFAULT '{}',       -- JSON, free-form

  status           TEXT NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active','superseded','deleted')),
  superseded_by    TEXT REFERENCES nodes(id),
  version          INTEGER NOT NULL DEFAULT 1,       -- optimistic concurrency

  source           TEXT NOT NULL DEFAULT 'local',    -- pack/origin; enables clean removal
  author           TEXT NOT NULL DEFAULT 'local',    -- created by
  updated_by       TEXT NOT NULL DEFAULT 'local',
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  last_verified_at TEXT,                             -- staleness signal

  useful_count     INTEGER NOT NULL DEFAULT 0,       -- from feedback tool
  not_useful_count INTEGER NOT NULL DEFAULT 0,
  wrong_count      INTEGER NOT NULL DEFAULT 0,
  last_useful_at   TEXT,
  last_wrong_at    TEXT,                             -- set by feedback, cleared by the next edit or verify (migration 002)

  UNIQUE (namespace, key)
);
CREATE INDEX idx_nodes_type      ON nodes(namespace, type, status);
CREATE INDEX idx_nodes_updated   ON nodes(namespace, updated_at);
CREATE INDEX idx_nodes_verified  ON nodes(last_verified_at);

-- Aliases and tags are separate tables so they are indexable
-- (duplicate detection looks aliases up; filters look tags up).
CREATE TABLE node_aliases (
  node_id TEXT NOT NULL REFERENCES nodes(id),
  alias   TEXT NOT NULL,                             -- stored normalized
  PRIMARY KEY (node_id, alias)
);
CREATE INDEX idx_aliases_alias ON node_aliases(alias);

CREATE TABLE node_tags (
  node_id TEXT NOT NULL REFERENCES nodes(id),
  tag     TEXT NOT NULL,
  PRIMARY KEY (node_id, tag)
);
CREATE INDEX idx_tags_tag ON node_tags(tag);

-- EDGES -------------------------------------------------------------
CREATE TABLE edges (
  id         TEXT PRIMARY KEY,                       -- ULID
  -- Late-bound reference: the real identity of each end (ADR 0007)
  from_namespace TEXT NOT NULL,
  from_key       TEXT NOT NULL,
  to_namespace   TEXT NOT NULL,
  to_key         TEXT NOT NULL,
  -- Resolved shortcuts, filled in when the node is loaded. NULL = not loaded (a "ghost").
  from_id    TEXT REFERENCES nodes(id),
  to_id      TEXT REFERENCES nodes(id),
  type       TEXT NOT NULL,                          -- free-form, normalized
  note       TEXT,                                   -- short human/LLM explanation
  properties TEXT NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'active'
             CHECK (status IN ('active','deleted')),
  version    INTEGER NOT NULL DEFAULT 1,
  source     TEXT NOT NULL DEFAULT 'local',
  author     TEXT NOT NULL DEFAULT 'local',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- one active edge per (from, to, type); re-linking is an upsert
CREATE UNIQUE INDEX idx_edges_unique
  ON edges(from_namespace, from_key, to_namespace, to_key, type) WHERE status = 'active';
-- fast reads via resolved ids
CREATE INDEX idx_edges_from ON edges(from_id, type, status);
CREATE INDEX idx_edges_to   ON edges(to_id,   type, status);
-- used to resolve waiting edges when a node is created or imported
CREATE INDEX idx_edges_to_ref   ON edges(to_namespace,   to_key)   WHERE to_id IS NULL;
CREATE INDEX idx_edges_from_ref ON edges(from_namespace, from_key) WHERE from_id IS NULL;

-- HISTORY -----------------------------------------------------------
-- Snapshot of a node before each change. Makes cleanup passes reversible
-- and gives an audit trail. (Edges rely on soft delete only.)
CREATE TABLE node_versions (
  node_id     TEXT NOT NULL REFERENCES nodes(id),
  version     INTEGER NOT NULL,
  snapshot    TEXT NOT NULL,                         -- JSON of the full row
  body_len    INTEGER NOT NULL DEFAULT 0,            -- body size at this version; lets cleanup
                                                     -- measure growth without parsing JSON
  change_type TEXT NOT NULL,                         -- create|update|merge|supersede|delete|restore
  changed_by  TEXT NOT NULL,
  changed_at  TEXT NOT NULL,
  PRIMARY KEY (node_id, version)
);

-- TYPE DEFINITIONS (optional) ---------------------------------------
-- Usage counts are NOT stored here; they are computed from nodes/edges.
-- A type with no row here is perfectly valid.
CREATE TABLE type_defs (
  kind                TEXT NOT NULL CHECK (kind IN ('node','edge')),
  name                TEXT NOT NULL,
  namespace           TEXT NOT NULL DEFAULT 'default',
  description         TEXT,
  suggested_properties TEXT,                         -- JSON
  expected_edges      TEXT,                          -- JSON (node types only)
  source              TEXT NOT NULL DEFAULT 'local',
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (kind, name, namespace)
);

-- SETTINGS ----------------------------------------------------------
-- Orient recipe, house rules, pinned nodes, defaults.
-- Layering at read time: built-in -> pack -> team -> user.
CREATE TABLE settings (
  namespace  TEXT NOT NULL DEFAULT 'default',
  scope      TEXT NOT NULL,                          -- 'pack:<name>' | 'team' | 'user:<id>'
  key        TEXT NOT NULL,                          -- e.g. 'orient', 'house_rules'
  value      TEXT NOT NULL,                          -- JSON
  updated_at TEXT NOT NULL,
  PRIMARY KEY (namespace, scope, key)
);

-- MIGRATIONS --------------------------------------------------------
CREATE TABLE schema_migrations (
  version    INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
```

Settings in use, with their built-in values: `orient` (`{"preset":"standard"}`), `house_rules` (`[]`), `pinned` (`[]`), `get.max_keys` (`10`) and `check.sectioned-bodies` (`{"min_chars":1500,"min_sections":3,"min_items":10}`, ADR 0028). `mcpdia settings` lists them with the value in effect and the layer that set it; `mcpdia settings set <key> <json>` writes the `team` layer of the write namespace, refusing unknown keys and values of the wrong shape. Object values merge key by key over the built-in one, so a stored object can set just the keys it changes. A stored value stays until it is set again, even if the built-in value changes.

### Full-text search

Search is a method on `GraphStore`, so its implementation is private to each adapter. In SQLite it is an FTS5 virtual table over title, summary, body, aliases, and tags, kept in sync by triggers. In Postgres it is a weighted `tsvector` column on `nodes`, kept by a trigger, with a GIN index and English stemming without stop words. Nothing above the store layer depends on either.

### JSONL export format

`mcpdia export [--namespace ns]... [--tag tag]... [--all-status] [--out file]` writes the graph as JSON Lines (stdout when `--out` is omitted). With no `--namespace` it exports the write namespace only: your own graph, not the starter sets or other namespaces you read. The HTTP server serves the same at `GET /export?namespace=…&tag=…`. It is store-agnostic: the core builds it from `GraphStore.listNodes` and `listEdges`. Starter sets and `mcpdia seed` read it back (ADR 0026), and v0.2 merge import will too.

1. One `header` line: `{"kind":"header","format":"mcpdia-jsonl","version":1,"exportedAt","namespaces","tags"?,"statuses","nodes","edges"}`. `tags` is there only when the export was filtered by tag.
2. One `node` line per node in the namespaces, oldest first. Active nodes only; with `--all-status`, superseded and deleted nodes too (the header's `statuses` says which). Fields are the node record in camelCase (`id`, `namespace`, `key`, `type`, `title`, `summary`, `body`, `properties`, `aliases`, `tags`, `status`, `supersededBy`, `version`, `source`, `author`, `updatedBy`, `createdAt`, `updatedAt`, `lastVerifiedAt`, feedback counters).
3. One `edge` line per **active** edge whose source is in the namespaces (with `--tag`, only edges whose two ends were both exported): `fromNamespace`, `fromKey`, `toNamespace`, `toKey`, the nullable resolved ids, `type`, `note`, `version`, `author`, timestamps.

Nodes come before edges so an importer can create them first. Importers should match on `(namespace, key)`, not on `id` (ADR 0003). An edge may point at a node that is not in the file; on import it becomes a ghost reference (ADR 0007). Version history is not exported; for a full backup, use `mcpdia backup` (ADR 0028).

### Starter sets

A starter set is an export loaded into a namespace of its own (ADR 0026). Node and edge ends in the export's `namespaces` move to that namespace; ends anywhere else keep theirs. Rows the load writes are stamped `source` and `updated_by` `starter:<name>`.

Each reload is a three-way check per key: base (the version last applied or acknowledged), yours and incoming, hashed on content fields and status. Untouched nodes take the incoming version; nodes you edited stay as they are; when both changed, the load writes a conflict node. Nodes gone from the export are marked `deleted` if untouched, and get a conflict otherwise. Edges the set wrote follow the export; edges you added stay. Nodes you add to a starter namespace yourself are never deleted or flagged by a reload, and a first load refuses a namespace that already holds nodes from elsewhere. An export that repeats a key (one spanning several namespaces) is refused.

A conflict is one node per key: type `conflict`, key `conflict/<node key>` (e.g. `conflict/concept/stubs-first`), in the starter namespace, with properties `starter`, `node_key` and `incoming_hash`, the incoming version in its body (`Removed upstream.` when the export dropped it), and a `conflicts_with` edge to your node. A newer incoming version updates it in place; deleting it marks that version handled, and a later one restores it.

The last load is kept in `settings` under scope `starter`, key `starter.loaded`: `hash` (the export without its `exportedAt`, so an unchanged source is skipped), `source`, `loadedAt`, `nodes` (base hash per key) and `edges` (the edges the set wrote).

### Graph warnings

A graph warning is one node per problem (ADR 0028): type `graph-warning`, key `graph-warning/<check>/<node key>` (with the node's namespace before its key when it isn't the write namespace, e.g. `graph-warning/orphans/mcpdia/concept/stubs-first`), always in the write namespace. Its summary states the fact and its body the proposed fix. Properties: `check`, `node_namespace`, `node_key`, `evidence_hash` (what the check found, hashed) and `safe` (whether the fix can be applied without asking). A `warns_about` edge points at the node, which is never edited, and a `part_of` edge files it under `graph-warning/<check>`, itself `part_of` the top-level `graph-warnings` (both type `graph-warning`, property `group: true`, written once and never updated). Status is the warning's state: active is open, deleted is closed. A warning closed because its problem went away also has `resolution: fixed` and reopens if the problem returns; one the user deleted is a dismissal and stays closed until `evidence_hash` changes. The default export leaves warnings out; an export with every status keeps them.

Conflicts and warnings share these rules (fixed key, evidence hash, delete to resolve) through one helper, `src/core/housekeeping.ts`.

### Reserved for later (not in `001_init`)

```sql
-- v0.4+: optional embeddings. Table may be empty; never required.
CREATE TABLE node_embeddings (
  node_id      TEXT NOT NULL REFERENCES nodes(id),
  model        TEXT NOT NULL,
  content_hash TEXT NOT NULL,   -- re-embed only when content changes
  vector       BLOB NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (node_id, model)
);
```

## Why these choices

| Choice | Reason |
|---|---|
| `key` separate from `id` | Merging and packs need identity that survives across graphs (ADR 0003). |
| `summary` vs `body` | Summary is what search and traversal return; body is only paid for on demand (ADR 0004). |
| Aliases/tags as tables | Duplicate detection and filtering need indexed lookups, which JSON arrays don't give. |
| `properties` as JSON | Keeps the schema fluid; users describe their data without migrations (ADR 0002). |
| `status` + `superseded_by` + `node_versions` | Reversible cleanup, undo, and audit; "supersede" beats "delete" in a shared graph. |
| `version` | Optimistic concurrency: an update says "apply only if still version N". |
| Feedback counters on the node | Cheap, soft signal; no event log to maintain (ADR 0005). |
| `type_defs` optional | Types exist because nodes use them; definitions are documentation, never enforcement. |
| `settings` table | One mechanism for orient recipe, house rules, and pins, with built-in/pack/team/user layering. |
| Edges store namespace + key for both ends; ids are nullable | Edges can exist before, or without, their target being loaded: partial loads, import ordering, and cross-namespace links all work (ADR 0007). |
| `body_len` on `node_versions` | Cleanup passes can flag recently edited nodes and weight those that grew sharply (ADR 0008). |

## Open questions

1. **Cross-namespace edges: resolved (ADR 0007).** Edges are late-bound, so an edge into an unloaded namespace is stored normally and the read handles it (phase 2: returns a "ghost" reference instead of failing).
2. **Edge identity in packs: resolved.** Edges match on `(from_namespace, from_key, to_namespace, to_key, type)`, which is exactly the unique index. No separate edge key needed.
3. **Pinned nodes.** Currently a `settings` value (list of keys). Should pins instead be a reserved edge type or tag so they are visible in the graph itself?
4. **Tag normalization: resolved.** Tags normalize with the same rules as node types.
5. **Body size.** Do we want a soft limit (and a hint to split long bodies into linked nodes)? Large bodies undercut the token-saving goal.
