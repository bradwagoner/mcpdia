# 0031: Removing a link: `remove` on `link`

- Status: Accepted (2026-12-07)
- Date: 2026-12-03
- Builds on: ADR 0007 (late-bound edges), ADR 0008 (intent-named tools), ADR 0028 (graph warnings)

## Context
Links could be added and their notes updated, but never removed. That didn't come up until cleanup: the `dangling-links` check (ADR 0028) finds links to keys that don't exist, and when such a link is simply wrong, nothing could fix it. The only way out was to dismiss the warning and leave the bad link in place.

## Decision
**`link` takes `remove: true`, which removes the link with that source, target and type.**

- The edge is soft-deleted (status `deleted`), so it stays in history like everything else. Linking the same pair again later writes a new edge.
- The target may be missing or deleted, since that is often why a link goes.
- When no such link exists, the error names the links that do exist between the two nodes, so a wrong type is easy to correct.
- The result is one line: `Unlinked: concept/a → references → concept/b.`

## Alternatives considered
- **A separate `unlink` tool.** Clearer by name, but every tool description is loaded each session, and adding a link and removing one are the same intent seen from two sides.
- **Remove by edge id.** Ids aren't shown anywhere a model reads, so it would need a lookup first.

## Consequences
- The `dangling-links` fix can now say "remove it" for a link that is no longer wanted.
- `link`'s description grows by about 50 characters.
- A starter-set reload (ADR 0026) writes the set's links again, so removing a link that came from a starter set lasts only until the next reload that changes the set. Reloads track node edits, not edge removals.
