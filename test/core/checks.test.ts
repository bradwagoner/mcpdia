import { beforeEach, describe, expect, it } from 'vitest';
import { soloContext, type Context } from '../../src/context.js';
import { runChecks, type CheckOutput } from '../../src/core/checks.js';
import { UserError } from '../../src/core/errors.js';
import { exportJsonl } from '../../src/core/export.js';
import { get } from '../../src/core/get.js';
import { renderStub } from '../../src/core/render.js';
import { softDelete } from '../../src/core/lifecycle.js';
import { link } from '../../src/core/link.js';
import { orient } from '../../src/core/orient.js';
import { recent } from '../../src/core/recent.js';
import { search } from '../../src/core/search.js';
import { setSetting } from '../../src/core/settings.js';
import { upsert } from '../../src/core/upsert.js';
import type { GraphStore } from '../../src/store/GraphStore.js';
import { SqliteStore } from '../../src/store/sqlite/SqliteStore.js';

const ctx = soloContext();
let store: GraphStore;

beforeEach(() => {
  store = new SqliteStore(':memory:');
});

const node = (key: string, links: { type: string; to: string }[] = []) =>
  upsert(ctx, store, { key, type: key.split('/')[0]!, title: key, links });

/** A root, a child under it, and a note on the child. */
async function seed() {
  await node('plan/root');
  await node('task/child', [{ type: 'part_of', to: 'plan/root' }]);
  await node('note/remark', [{ type: 'comments_on', to: 'task/child' }]);
}

const count = (out: CheckOutput, check: string) => out.counts.find((c) => c.check === check);
const warning = (key: string) => store.getNode('default', key);

describe('orphans', () => {
  it('warns about a loose node and leaves top-level nodes and their children alone', async () => {
    await seed();
    await node('task/loose', [{ type: 'related_to', to: 'plan/root' }]);
    const out = await runChecks(ctx, store, { checks: ['orphans'] });
    expect(count(out, 'orphans')).toEqual({ check: 'orphans', open: 1, new: 1, fixed: 0, dismissed: 0 });

    const w = await warning('graph-warning/orphans/task/loose');
    expect(w).toMatchObject({ type: 'graph-warning', status: 'active' });
    expect(w!.summary).toBe('Graph warning: task/loose has no parent and nothing under it.');
    expect(w!.properties).toMatchObject({ check: 'orphans', node_key: 'task/loose', safe: false });
    expect(w!.properties.evidence_hash).toEqual(expect.any(String));
    const links = await store.neighbors(w!.id);
    expect(links.map((l) => [l.edge.type, l.otherKey]).sort()).toEqual([
      ['part_of', 'graph-warning/orphans'],
      ['warns_about', 'task/loose'],
    ]);
    expect(await warning('graph-warning/orphans/plan/root')).toBeNull();
  });

  it('counts a top-level node whose children were all deleted as loose', async () => {
    await node('plan/root');
    await node('task/child', [{ type: 'part_of', to: 'plan/root' }]);
    await softDelete(ctx, store, ['task/child']);
    await runChecks(ctx, store, { checks: ['orphans'] });
    expect((await warning('graph-warning/orphans/plan/root'))?.status).toBe('active');
  });

  it('does not edit the node it warns about', async () => {
    await node('plan/root');
    const before = await store.getNode('default', 'plan/root');
    await runChecks(ctx, store, {});
    const after = await store.getNode('default', 'plan/root');
    expect(after).toEqual(before);
  });

  it('counts a parent that was deleted as no parent', async () => {
    await node('plan/root');
    await node('task/child', [{ type: 'part_of', to: 'plan/root' }]);
    await softDelete(ctx, store, ['plan/root']);
    await runChecks(ctx, store, { checks: ['orphans'] });
    expect((await warning('graph-warning/orphans/task/child'))?.status).toBe('active');
  });

  it('skips housekeeping nodes, so warnings get no warnings', async () => {
    await node('plan/root');
    await runChecks(ctx, store, {});
    const out = await runChecks(ctx, store, {});
    expect(count(out, 'orphans')).toMatchObject({ open: 1, new: 0 });
    expect(await warning('graph-warning/orphans/graph-warning/orphans/plan/root')).toBeNull();
  });
});

describe('dangling-links', () => {
  it('warns on the node a link comes from, naming each missing or deleted target', async () => {
    await seed();
    await node('concept/gone');
    await link(ctx, store, { from: 'task/child', to: 'concept/never-written', type: 'references' });
    await link(ctx, store, { from: 'task/child', to: 'concept/gone', type: 'related_to' });
    await softDelete(ctx, store, ['concept/gone']);

    const out = await runChecks(ctx, store, { checks: ['dangling-links'] });
    expect(count(out, 'dangling-links')).toMatchObject({ open: 1, new: 1 });
    const w = await warning('graph-warning/dangling-links/task/child');
    expect(w!.summary).toBe(
      "Graph warning: task/child links to 2 nodes that don't exist: references → concept/never-written (missing); related_to → concept/gone (deleted).",
    );
  });

  it('leaves links into namespaces it cannot read alone', async () => {
    await seed();
    await store.upsertEdge({
      fromNamespace: 'default',
      fromKey: 'task/child',
      toNamespace: 'elsewhere',
      toKey: 'concept/x',
      type: 'references',
      note: null,
      source: 'test',
      author: 'test',
    });
    const out = await runChecks(ctx, store, { checks: ['dangling-links'] });
    expect(count(out, 'dangling-links')?.open).toBe(0);
  });
});

describe('where warnings sit', () => {
  it('files each warning under its check, and the checks under one top-level node', async () => {
    await node('task/loose');
    await runChecks(ctx, store, {});
    const parentOf = async (key: string) =>
      (await store.neighbors((await store.getNode('default', key))!.id))
        .filter((n) => n.direction === 'out' && n.edge.type === 'part_of')
        .map((n) => n.otherKey);
    expect(await parentOf('graph-warning/orphans/task/loose')).toEqual(['graph-warning/orphans']);
    expect(await parentOf('graph-warning/orphans')).toEqual(['graph-warnings']);
    expect(await store.getNode('default', 'graph-warnings')).toMatchObject({
      type: 'graph-warning',
      title: 'Graph warnings',
    });
    // No findings, no folder: dangling-links found nothing.
    expect(await store.getNode('default', 'graph-warning/dangling-links')).toBeNull();
  });

  it('leaves the folders alone on a rerun', async () => {
    await node('task/loose');
    await runChecks(ctx, store, {});
    const before = await store.getNode('default', 'graph-warning/orphans');
    await upsert(ctx, store, {
      key: 'task/loose',
      type: 'task',
      title: 'Loose',
      links: [{ type: 'related_to', to: 'x' }],
    });
    await runChecks(ctx, store, {});
    expect(await store.getNode('default', 'graph-warning/orphans')).toEqual(before);
  });

  it('marks a node with open warnings in search and get', async () => {
    await node('task/loose');
    await link(ctx, store, { from: 'task/loose', to: 'concept/missing', type: 'references' });
    await runChecks(ctx, store, {});

    const { hits } = await search(ctx, store, { query: 'loose', level: 'title', limit: 5 });
    expect(renderStub(ctx, hits[0]!.node, 'title', { warnings: hits[0]!.warnings })).toBe(
      'task/loose [task] task/loose (warnings: orphans, dangling-links)',
    );
    const [item] = await get(ctx, store, { keys: ['task/loose'], neighbors: false });
    if (!item?.node) throw new Error('task/loose not found');
    const full = renderStub(ctx, item.node, 'full', { warnings: item.warnings });
    expect(full).toContain(
      'Open graph warnings: graph-warning/orphans/task/loose, graph-warning/dangling-links/task/loose.',
    );

    await softDelete(ctx, store, ['graph-warning/orphans/task/loose', 'graph-warning/dangling-links/task/loose']);
    const after = await search(ctx, store, { query: 'loose', level: 'title', limit: 5 });
    expect(after.hits[0]!.warnings).toBeUndefined();
  });
});

describe('sectioned-bodies', () => {
  const sectioned = (sections: number, items = 0, pad = 1500) =>
    [
      ...Array.from({ length: sections }, (_, i) => `## Part ${i + 1}\nSome text about part ${i + 1}.`),
      ...Array.from({ length: items }, (_, i) => `- item ${i + 1}`),
      'x'.repeat(pad),
    ].join('\n\n');

  const write = (key: string, body: string) =>
    upsert(ctx, store, { key, type: 'note', title: key, body, links: [{ type: 'part_of', to: 'plan/root' }] });

  beforeEach(async () => {
    await node('plan/root');
  });

  it('flags a big body with many section titles or list items, and nothing else', async () => {
    await write('note/sections', sectioned(3));
    await write('note/items', sectioned(0, 10));
    await write('note/short', sectioned(5, 12, 0));
    await write('note/story', Array.from({ length: 12 }, () => 'A paragraph of story. '.repeat(8)).join('\n\n'));
    const out = await runChecks(ctx, store, { checks: ['sectioned-bodies'] });
    expect(count(out, 'sectioned-bodies')?.open).toBe(2);
    expect((await warning('graph-warning/sectioned-bodies/note/sections'))!.summary).toMatch(
      /^Graph warning: note\/sections has 3 section titles in 1,[0-9]{3} characters\.$/,
    );
    expect((await warning('graph-warning/sectioned-bodies/note/items'))!.summary).toMatch(/has 10 list items in/);
  });

  it('gives the two choices rather than a place to cut', async () => {
    await write('note/sections', sectioned(4));
    await runChecks(ctx, store, {});
    const body = (await warning('graph-warning/sectioned-bodies/note/sections'))!.body!;
    expect(body).toContain('- Split it if');
    expect(body).toContain('- Keep it whole if');
  });

  it('reads its thresholds from settings', async () => {
    await write('note/sections', sectioned(3));
    await setSetting(store, ctx, 'check.sectioned-bodies', '{"min_sections": 4}');
    const out = await runChecks(ctx, store, { checks: ['sectioned-bodies'] });
    expect(count(out, 'sectioned-bodies')?.open).toBe(0);
  });

  it('refreshes an open warning as the body grows, and stays dismissed for good once deleted', async () => {
    await write('note/sections', sectioned(3));
    await runChecks(ctx, store, {});
    await write('note/sections', sectioned(5));
    let out = await runChecks(ctx, store, { checks: ['sectioned-bodies'] });
    expect(count(out, 'sectioned-bodies')).toMatchObject({ open: 1, new: 0 });
    expect((await warning('graph-warning/sectioned-bodies/note/sections'))!.summary).toMatch(/has 5 section titles/);

    await softDelete(ctx, store, ['graph-warning/sectioned-bodies/note/sections']);
    await write('note/sections', sectioned(12, 30));
    out = await runChecks(ctx, store, { checks: ['sectioned-bodies'] });
    expect(count(out, 'sectioned-bodies')).toMatchObject({ open: 0, dismissed: 1 });
  });
});

describe('growth hint on upsert', () => {
  const sections = (n: number, extra = '') =>
    Array.from({ length: n }, (_, i) => `## Part ${i + 1}\n${'Some text. '.repeat(50)}`).join('\n\n') + extra;
  const write = (body: string) => upsert(ctx, store, { key: 'note/big', type: 'note', title: 'Big', body });

  it('speaks up when a write grows a body into many sections', async () => {
    expect((await write(sections(2))).growthHint).toBeUndefined();
    expect((await write(sections(3))).growthHint).toBe(
      'note/big now has 3 section titles in 1,684 characters. If a part stands on its own, make it a child node (upsert with links part_of) rather than growing this one.',
    );
  });

  it('speaks up when a node is created already sectioned', async () => {
    expect((await write(sections(4))).growthHint).toMatch(/^note\/big now has 4 section titles/);
  });

  it('stays quiet on an edit that adds no section or item, or passes no body', async () => {
    await write(sections(4));
    expect((await write(sections(4, ' A typo fixed.'))).growthHint).toBeUndefined();
    expect((await upsert(ctx, store, { key: 'note/big', type: 'note', title: 'Renamed' })).growthHint).toBeUndefined();
  });

  it('stays quiet once the warning for the node was dismissed', async () => {
    await node('plan/root');
    await upsert(ctx, store, {
      key: 'note/big',
      type: 'note',
      title: 'Big',
      body: sections(3),
      links: [{ type: 'part_of', to: 'plan/root' }],
    });
    await runChecks(ctx, store, { checks: ['sectioned-bodies'] });
    await softDelete(ctx, store, ['graph-warning/sectioned-bodies/note/big']);
    expect((await write(sections(5))).growthHint).toBeUndefined();
  });

  it('uses the same thresholds as the check', async () => {
    await setSetting(store, ctx, 'check.sectioned-bodies', '{"min_sections": 5}');
    expect((await write(sections(4))).growthHint).toBeUndefined();
  });
});

describe('reruns', () => {
  it('keeps an open warning open without writing it again', async () => {
    await node('plan/root');
    await runChecks(ctx, store, {});
    const first = await warning('graph-warning/orphans/plan/root');
    const out = await runChecks(ctx, store, {});
    expect(count(out, 'orphans')).toMatchObject({ open: 1, new: 0, fixed: 0 });
    expect((await warning('graph-warning/orphans/plan/root'))!.version).toBe(first!.version);
  });

  it('closes a fixed problem, and reopens it when it comes back', async () => {
    await node('plan/root');
    await node('task/loose');
    await runChecks(ctx, store, {});

    const edge = await link(ctx, store, { from: 'task/loose', to: 'plan/root', type: 'part_of' });
    let out = await runChecks(ctx, store, { checks: ['orphans'] });
    expect(count(out, 'orphans')).toMatchObject({ open: 0, fixed: 2 });
    const closed = await warning('graph-warning/orphans/task/loose');
    expect(closed).toMatchObject({ status: 'deleted', properties: expect.objectContaining({ resolution: 'fixed' }) });

    await store.deleteEdge(edge.edge.id);
    out = await runChecks(ctx, store, { checks: ['orphans'] });
    expect(count(out, 'orphans')).toMatchObject({ open: 2, new: 2 });
    const reopened = await warning('graph-warning/orphans/task/loose');
    expect(reopened!.status).toBe('active');
    expect(reopened!.properties.resolution).toBeUndefined();
  });

  it('keeps a dismissed warning closed until the evidence changes', async () => {
    await seed();
    await node('task/loose');
    await link(ctx, store, { from: 'task/child', to: 'concept/missing', type: 'references' });
    await runChecks(ctx, store, {});
    await softDelete(ctx, store, ['graph-warning/orphans/task/loose', 'graph-warning/dangling-links/task/child']);

    let out = await runChecks(ctx, store, {});
    expect(count(out, 'orphans')).toEqual({ check: 'orphans', open: 0, new: 0, fixed: 0, dismissed: 1 });
    expect(count(out, 'dangling-links')).toMatchObject({ open: 0, dismissed: 1 });

    await link(ctx, store, { from: 'task/child', to: 'concept/also-missing', type: 'references' });
    out = await runChecks(ctx, store, {});
    expect(count(out, 'dangling-links')).toMatchObject({ open: 1, new: 1, dismissed: 0 });
    expect(count(out, 'orphans')).toMatchObject({ open: 0, dismissed: 1 });
  });

  it('names the checks it knows when given one it does not', async () => {
    const err = await runChecks(ctx, store, { checks: ['orphan'] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserError);
    expect((err as UserError).message).toBe('Unknown check: orphan.');
    expect((err as UserError).hint).toBe('Checks: orphans, dangling-links, sectioned-bodies.');
  });
});

describe('scope', () => {
  const withStarter: Context = { ...ctx, namespaces: ['default', 'starter'] };

  beforeEach(async () => {
    await seed();
    await upsert(withStarter, store, { key: 'starter:concept/loose', type: 'concept', title: 'Loose' });
  });

  it('checks only the write namespace unless asked for all', async () => {
    let out = await runChecks(withStarter, store, { checks: ['orphans'] });
    expect(out.namespaces).toEqual(['default']);
    expect(count(out, 'orphans')?.open).toBe(0);

    out = await runChecks(withStarter, store, { checks: ['orphans'], all: true });
    expect(count(out, 'orphans')?.open).toBe(1);
    const w = await warning('graph-warning/orphans/starter/concept/loose');
    expect(w).toMatchObject({ namespace: 'default', status: 'active' });
  });

  it('leaves warnings about other namespaces open on a write-namespace run', async () => {
    await runChecks(withStarter, store, { checks: ['orphans'], all: true });
    const out = await runChecks(withStarter, store, { checks: ['orphans'] });
    expect(count(out, 'orphans')?.fixed).toBe(0);
    expect((await warning('graph-warning/orphans/starter/concept/loose'))?.status).toBe('active');
  });
});

describe('hidden by default', () => {
  beforeEach(async () => {
    await node('plan/root');
    await runChecks(ctx, store, {});
  });

  it('leaves warnings out of search unless the type filter names them', async () => {
    const plain = await search(ctx, store, { query: 'graph warning root', level: 'title', limit: 10 });
    expect(plain.hits.map((h) => h.node.key)).toEqual(['plan/root']);
    const typed = await search(ctx, store, {
      query: 'graph warning',
      type: 'graph-warning',
      level: 'title',
      limit: 10,
    });
    // The folders they sit in come up too.
    expect(typed.hits.map((h) => h.node.key).sort()).toEqual([
      'graph-warning/orphans',
      'graph-warning/orphans/plan/root',
      'graph-warnings',
    ]);
  });

  it('leaves warnings out of recent and the orient counts', async () => {
    expect((await recent(ctx, store, { limit: 10 })).map((e) => e.node.key)).toEqual(['plan/root']);
    expect((await orient(ctx, store, {})).stats).toMatchObject({ nodes: 1, nodeTypes: 1, topTypes: ['plan'] });
  });

  it('leaves warnings out of the default export, and keeps them in an every-status export', async () => {
    const lines = async (allStatus: boolean) => {
      const out: string[] = [];
      await exportJsonl(ctx, store, { allStatus }, (l) => void out.push(l));
      return out.map((l) => JSON.parse(l) as { kind: string; key?: string; type?: string });
    };
    const plain = await lines(false);
    expect(plain.filter((l) => l.kind === 'node').map((l) => l.key)).toEqual(['plan/root']);
    expect(plain.filter((l) => l.kind === 'edge')).toEqual([]);
    const every = await lines(true);
    expect(every.filter((l) => l.kind === 'node').map((l) => l.key)).toContain('graph-warning/orphans/plan/root');
    expect(every.some((l) => l.kind === 'edge' && l.type === 'warns_about')).toBe(true);
  });
});
