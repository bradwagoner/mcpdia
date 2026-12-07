# 0028: Graph warnings and the `maintain` tool

- Status: Accepted (2026-12-07). Built in 0.2.0 except the parts marked planned.
- Date: 2026-11-19
- Builds on: ADR 0008 (fix by detection and cleanup), ADR 0016 (tools say what happened), ADR 0017 (deleted nodes), ADR 0026 (conflict nodes and packaged prompts)

## Context
ADR 0008 chose to fix mistakes by detection and cleanup instead of blocking writes, and left the cleanup for v0.2. A working graph shows what that cleanup has to find: tasks with no parent, links to keys that don't exist, nodes marked "dropped" in a property while still active, and bodies that grew section by section.

A cleanup pass has three parts: find the problems, show them to the user, and fix them. The question is where a found problem lives between those parts.

- **Returned to the model.** A check hands back a list and the model works through it. Nothing is kept, so the next run finds the same problems again, including the ones the user said to leave alone.
- **Tagged on the node.** Simple to list, but a tag is an edit: it adds a version, moves `updated_at` and clears the outdated-or-wrong flag, which hides the signs a stale-node check looks for. A tag also can't say what is wrong or what to do about it.
- **Written as a linked node.** The problem node is untouched, the detail has somewhere to go, and deleting the node records "handled".

Starter-set conflicts (ADR 0026) already work the third way: one `conflict` node per key, a link to the node it is about, and deletion as the way to resolve it.

## Decision
**A check writes one `graph-warning` node per problem, linked to the node it is about. The `maintain` tool runs the checks and backs up the database, and a `tidy-graph` prompt (planned) walks a model through the open warnings.**

- **Warning nodes.** A warning has type `graph-warning` and the key `graph-warning/<check>/<node key>`, for example `graph-warning/orphans/task/fix-login`. Its summary states the fact, its body gives the proposed fix, and a `warns_about` link points at the node. Properties hold the check name, a hash of the evidence, and whether the fix is safe to apply without asking. The node it warns about is not edited.
- **Where they sit.** Each warning is `part_of` a node for its check, `graph-warning/<check>`, which is `part_of` one top-level `graph-warnings` node. Warnings then make one branch instead of crowding the top level of a tree view. These folder nodes are written once and never updated: the counts come from the check run, so a rerun adds no versions.
- **One mechanism.** The parts conflicts and warnings share (a fixed key per problem, the evidence hash, delete to resolve) move into one helper that both use. The `conflict` type and the `resolve-conflicts` prompt stay as they are.
- **Reruns.** A check reports what it found to a shared runner, which compares it with the warnings already there:
  - Found and new: a warning is written.
  - Found and open: the warning is left alone, or its text is updated if the facts in it changed (a body grew).
  - No longer found: the warning is deleted with `resolution: fixed` in its properties.
  - Deleted by the user: that is a dismissal, and it stays closed until the evidence changes.
  - Deleted as fixed, then found again: reopened.
- **Hidden by default.** `graph-warning` and `conflict` are housekeeping types. `search`, `recent` and `orient` skip them unless a type filter names one. This works like a hidden folder: `search` with `type: graph-warning` lists them, and `get` by key always works. `list_types` counts them like any other type. The checks skip them too.
- **Open or closed.** A warning has two states, and they are the node's own status: active is open, deleted is closed. A closed warning was either fixed (`resolution: fixed`) or dismissed. Only open warnings are shown anywhere.
- **Seeing them.** `search` and `get` mark a node that has open warnings with the checks that raised them, `(warnings: orphans, dangling-links)`, so a reader knows a hit may be dropped work or a body due for a split. `get` at `full` adds a line naming the warning nodes. A node with no open warning gets no mark, so a clean graph pays nothing. The viewer hides housekeeping nodes behind a toggle.
- **Export.** The default export leaves warnings out: a rerun writes the open ones again, and they would otherwise travel into someone else's graph. An export of every status includes them, because a dismissed warning is a decision a rerun can't recover.
- **Scope.** Checks read the write namespace unless asked for every readable namespace (`all: true`, or `--all` on the command line), since problems in a starter set usually belong to its source. Warnings are always written to the write namespace, where a starter reload won't touch them. A warning about a node in another namespace carries that namespace in its key: `graph-warning/orphans/mcpdia/concept/stubs-first`.
- **The `maintain` tool.** One tool with two operations:
  - `check` runs every check, or the ones named, over the write namespace or all of them, and returns counts only: open, new, fixed and dismissed, per check.
  - `backup` copies the whole database into a `backups` folder next to the database, named for the time, and returns the path. The caller can't choose the path. SQLite uses its online backup, which is safe while the server is running. Postgres runs `pg_dump`, which must be at least as new as the server; the Docker image installs the client from the PostgreSQL apt repository, since Debian's is older than Postgres 17. Without `pg_dump` the tool says so and writes nothing.
- **The first checks.** Starting rules, each settled in its own tests:
  - `orphans`: an active node with no parent link and nothing under it. A top-level node has children, so it isn't an orphan; checking which nodes belong at the top level is a separate question for another check.
  - `dangling-links`: a link whose target doesn't exist or is deleted. The warning sits on the node the link comes from.
  - `status-synonyms` (planned): an active node whose properties or tags say dropped, done, obsolete, archived or similar. The fix names the built-in status that matches.
  - `sectioned-bodies`: a body of at least `min_chars` (1,500) with at least `min_sections` (3) section titles, counting `#` headings and all-bold lines, or at least `min_items` (10) list items. Text in code blocks and plain paragraphs don't count. The thresholds are the `check.sectioned-bodies` setting. Its warning gives the two good choices, split it or keep it whole, and what decides between them; it doesn't say where to cut, since a fixed rule would make odd splits. Dismissing it is for good. Growth history was tried as the signal and dropped: on a real graph most growth came as lines slipped into the middle or bodies rewritten bigger, many of the biggest multi-section bodies were written in one go, and the node that grew most often was one meant to stay whole. Structure matched what the graph's owner would split.
- **A hint when a body grows.** The checks find sectioned bodies after the fact; the hint catches the habit as it happens. When an `upsert` grows a body past the `sectioned-bodies` thresholds (adding sections or list items, or creating it that way), the result says so in one line and points at child nodes. It writes nothing and never blocks. A node whose `sectioned-bodies` warning was dismissed is meant to stay whole, so it gets no hint. This replaces ADR 0008's "no growth warnings on writes": the cleanup pass alone leaves the habit in place, and existing big nodes teach the next session to write more of them.
- **The `tidy-graph` prompt (planned).** One packaged prompt with an optional `check` argument, so it runs the whole pass or one check. It backs up, runs the checks, lists the open warnings, applies the fixes marked safe, asks about the rest in small batches, then runs the checks again and reports what was fixed. Fixes go through the ordinary tools (`link`, `supersede`, `delete`, `upsert`).
- **Checking a run (planned).** `mcpdia diff <backup>` compares the database with a backup and lists the nodes and links that were added, changed or removed, marking the ones that had no warning. Undoing one fix goes through node history; the backup is for a run that went wrong as a whole.
- **Command line.** `mcpdia backup` runs the same core function as the tool, without a model; `mcpdia check` and `mcpdia diff` are planned.
- **Tests.** Each check is tested on a small seeded graph with known problems, for both misses and false alarms. How well a model-driven pass fixes things is measured by running `tidy-graph` against a backup copy and reading the check counts and the diff. That run is a bench, not part of CI.

## Alternatives considered
- **Return findings to the model.** No new node type, but nothing remembers a dismissal and nothing shows what a run fixed.
- **Tags on the problem node.** Covered above: the tag is itself an edit, and it carries no detail.
- **Reuse `annotate`.** It has the right shape, a separate node with a link, but note keys are built from their text, so a rerun would add a second note, and notes carry no properties for the evidence hash.
- **A namespace for warnings.** Search would skip them with no new code, but namespaces say whose graph a node is in, not what kind of node it is, and the line on `get` only appears when the warning's namespace is readable.
- **A separate tool per operation.** Every tool description is loaded each session, so backup and checks share one.
- **A separate prompt per check.** One prompt with an argument does the same with one entry in the client's list.
- **Tag every change a run makes.** It would mark the run in the graph, but it adds an edit to every fixed node. The diff and node history answer the same question.
- **A warning count stored on the node row.** The mark would come back with each hit and need no query, but it takes a migration on both stores and has to be kept in step whenever a warning is written, fixed or deleted by hand.
- **Export as the backup.** Exports leave out version history, which is what makes a fix reversible.
- **On Postgres, say to run `pg_dump` and do nothing.** No new dependency, but a cleanup on Postgres could never back up on its own. Installing the client adds about 75 MB to the image, mostly the Perl that Debian's client package depends on.
- **Copy into a sibling database (`CREATE DATABASE … TEMPLATE`).** No extra tools, but Postgres refuses while anything is connected to the source, and the server always is. The copy would also sit in the same volume as the original.

## Consequences
- A cleanup pass can be stopped and picked up later, by another session or another model, because the open warnings are in the graph.
- A dismissal is remembered, so each rerun asks only about what is new.
- Conflict nodes stop appearing in plain searches. The node they are about still says a conflict is open.
- A user type named `graph-warning` or `conflict` would be hidden from search. The names are unusual enough that this is left as a documented rule, not a blocked name.
- A thirteenth tool adds its description to every session.
- Each `search` call runs one more database query, for open warnings on its hits, alongside the ones it already runs for link counts and conflicts. The model makes no extra call, and only a marked hit costs more tokens.
- Backup and the checks work on both stores. Diff, once built, starts SQLite only.
- Built in this order: backup first, so a run can always start from a copy, then the warnings and the first checks. Shipped in 0.2.0: `maintain` (`check` and `backup`), `mcpdia backup`, the `orphans`, `dangling-links` and `sectioned-bodies` checks, the marks on `search` and `get`, and the growth hint on `upsert`. Still planned: `status-synonyms`, the `tidy-graph` prompt, and `mcpdia check` and `mcpdia diff`.
- Deferred: checks for duplicate and stale nodes, the bulk operations (`merge_nodes`, `rename_type`, `merge_types`), checks loaded from outside the package, and a readout of warnings in `orient`.
