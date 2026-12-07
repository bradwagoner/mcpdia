import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { soloContext } from '../../src/context.js';
import { createServer } from '../../src/server.js';
import { SqliteStore } from '../../src/store/sqlite/SqliteStore.js';

/**
 * What every session pays before it asks anything, in characters. A change to a tool
 * description, the server instructions or a prompt (or an SDK upgrade) moves these.
 */
const PINNED_TOOLS_CHARS = 7418;
const PINNED_INSTRUCTIONS_CHARS = 201;
const PINNED_PROMPTS_CHARS = 103;

/** End to end over MCP: the tools as a client sees them. */
describe('MCP server', () => {
  let client: Client;
  let store: SqliteStore;

  beforeEach(async () => {
    store = new SqliteStore(':memory:');
    const server = createServer(store, soloContext());
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    await store.close();
  });

  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    return { text: content.map((c) => c.text).join('\n'), isError: result.isError === true };
  }

  it('lists the v0.1 tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'annotate',
      'delete',
      'feedback',
      'get',
      'link',
      'list_types',
      'maintain',
      'orient',
      'recent',
      'search',
      'supersede',
      'upsert',
      'verify',
    ]);
  });

  it('says backups are not set up when the server has none', async () => {
    expect(await call('maintain', { operation: 'backup' })).toEqual({
      text: "Backups aren't set up for this server.",
      isError: true,
    });
  });

  it('removes a link with link remove', async () => {
    await call('upsert', { key: 'concept/a', type: 'concept', title: 'A' });
    await call('link', { from: 'concept/a', to: 'concept/b', type: 'references' });
    expect((await call('link', { from: 'concept/a', to: 'concept/b', type: 'references', remove: true })).text).toBe(
      'Unlinked: concept/a → references → concept/b.',
    );
  });

  it('runs the graph checks and reports counts', async () => {
    await call('upsert', { type: 'plan', title: 'Root' });
    expect((await call('maintain', { operation: 'check' })).text).toBe(
      'Checked default.\norphans: 1 open (1 new)\ndangling-links: 0 open\nsectioned-bodies: 0 open\n' +
        'List them: search "graph warning" with type graph-warning. Fix the node, or delete a warning to dismiss it.',
    );
    expect(await call('maintain', { operation: 'check', checks: ['nope'] })).toEqual({
      text: 'Unknown check: nope. Checks: orphans, dangling-links, sectioned-bodies.',
      isError: true,
    });
  });

  it('offers the resolve-conflicts prompt', async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['resolve-conflicts']);
    const { messages } = await client.getPrompt({ name: 'resolve-conflicts' });
    expect((messages[0]!.content as { text: string }).text).toContain('delete the conflict node');
  });

  it('keeps the fixed per-session cost where it was', async () => {
    const pin = (name: string, size: number, pinned: number) =>
      expect(
        size,
        `${name} is now ${size} chars (${size >= pinned ? '+' : ''}${size - pinned}). Update the pin here; if it grew, the README cost figures may need a fresh bench run.`,
      ).toBe(pinned);
    pin('tools/list', JSON.stringify((await client.listTools()).tools).length, PINNED_TOOLS_CHARS);
    pin('server instructions', client.getInstructions()?.length ?? 0, PINNED_INSTRUCTIONS_CHARS);
    pin('prompts/list', JSON.stringify((await client.listPrompts()).prompts).length, PINNED_PROMPTS_CHARS);
  });

  it('keeps every tool description short', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) expect(tool.description?.length, tool.name).toBeLessThanOrEqual(160);
  });

  it('writes links with upsert and points out a missing parent', async () => {
    expect(
      (
        await call('upsert', {
          type: 'task',
          title: 'Ship it',
          summary: 'Release v1.',
          links: [{ type: 'part_of', to: 'plan/launch' }],
        })
      ).text,
    ).toBe(
      'Created task/ship-it (v1).\n' +
        'Type "task" is new here. list_types shows the types in use.\n' +
        'Linked: task/ship-it → part_of → plan/launch.\n' +
        'plan/launch does not exist yet; the link resolves when it is created.',
    );
    expect((await call('upsert', { type: 'task', title: 'Loose end', summary: 'Tidy up.' })).text).toBe(
      'Created task/loose-end (v1).\n' +
        'task/loose-end has no parent. Most nodes sit under something, so this is probably not right; link it with part_of unless it starts something new.',
    );
  });

  it('runs the note, feedback and lifecycle tools', async () => {
    await call('upsert', { key: 'concept/permissions', type: 'concept', title: 'Permission system' });
    expect((await call('annotate', { on: 'concept/permissions', text: 'Permissions cache is 5 min' })).text).toBe(
      'Noted note/permissions-cache-is-5-min on concept/permissions.',
    );
    expect((await call('feedback', { keys: ['concept/permissions', 'concept/nope'], verdict: 'useful' })).text).toBe(
      'Marked useful: concept/permissions.\nNot found: concept/nope.',
    );
    expect((await call('verify', { keys: ['concept/permissions'] })).text).toBe('Verified concept/permissions.');
    expect((await call('list_types')).text).toBe(
      'Node types: concept 1, note 1\n' +
        'Edge types: comments_on 1\n' +
        'Also available: decision, how-to, related_to, part_of, depends_on, supersedes, example_of, references',
    );
    const latest = (await call('recent')).text;
    expect(latest).toContain('- concept/permissions [concept] Permission system · marked useful ');
    expect(latest).toContain('- note/permissions-cache-is-5-min [note] Permissions cache is 5 min · created ');

    expect((await call('supersede', { old: 'concept/permissions', title: 'Access model' })).text).toBe(
      'concept/access-model (new) supersedes concept/permissions. Moved 1 link.',
    );
    expect((await call('get', { keys: ['concept/permissions'], level: 'title' })).text).toBe(
      'concept/permissions [concept] Permission system (superseded by concept/access-model)',
    );
    expect((await call('get', { keys: ['concept/permissions'] })).text).toContain('Superseded by concept/access-model');

    expect((await call('delete', { keys: ['concept/access-model'] })).text).toBe('Deleted concept/access-model.');
    expect((await call('search', { query: 'access' })).text).toContain('No results');
  });

  it('runs the write-then-read loop as compact text', async () => {
    expect((await call('orient')).text).toContain('The graph is empty.');

    expect(
      (
        await call('upsert', {
          key: 'concept/permissions',
          type: 'concept',
          title: 'Permission system',
          summary: 'Roles grant actions; groups hold roles.',
          body: 'Effective permissions are the union of roles.',
          tags: ['auth'],
        })
      ).text,
    ).toBe(
      'Created concept/permissions (v1).\n' +
        'concept/permissions has no parent. Most nodes sit under something, so this is probably not right; link it with part_of unless it starts something new.',
    );
    await call('upsert', { key: 'concept/roles', type: 'concept', title: 'Roles' });
    expect((await call('link', { from: 'concept/permissions', to: 'concept/roles', type: 'depends_on' })).text).toBe(
      'Linked: concept/permissions → depends_on → concept/roles.',
    );
    expect(
      (await call('link', { from: 'concept/permissions', to: 'concept/audit-log', type: 'references' })).text,
    ).toBe(
      'Linked: concept/permissions → references → concept/audit-log.\n' +
        'concept/audit-log does not exist yet; the link resolves when it is created.',
    );

    expect((await call('search', { query: 'permission' })).text).toBe(
      '1 result for "permission":\n' +
        '- concept/permissions [concept] Permission system\n' +
        '  Roles grant actions; groups hold roles. · 2 links',
    );
    expect((await call('search', { query: 'permission billing', level: 'title' })).text).toBe(
      'No node matched all words of "permission billing". 1 partial match; check it before relying on it:\n' +
        '- concept/permissions [concept] Permission system (matched: permission)',
    );

    const got = (await call('get', { keys: ['concept/permissions'], neighbors: true })).text;
    expect(got).toMatch(/^concept\/permissions \[concept\] Permission system {3}v1 · updated \d{4}-\d{2}-\d{2}\n/);
    expect(got).toContain('Tags: auth');
    expect(got).toContain('\n\nEffective permissions are the union of roles.');
    expect(got).toContain('Links:\n→ depends_on: concept/roles Roles\n→ references: concept/audit-log (missing)');

    const oriented = (await call('orient', { focus: 'roles' })).text;
    expect(oriented).toContain('Graph: 2 nodes · 1 node type · 2 edge types');
    expect(oriented).toContain('Possibly relevant to "roles":\n- concept/roles [concept] Roles');

    await call('verify', { keys: ['concept/permissions'] });
    expect((await call('search', { query: 'permission' })).text).toMatch(
      /^ {2}Roles grant actions; groups hold roles\. · 2 links · verified \d{4}-\d{2}-\d{2}$/m,
    );
  });

  it('reports problems as one line with the error flag', async () => {
    const missing = await call('get', { keys: ['concept/nope'] });
    expect(missing).toEqual({ text: 'Not found: concept/nope. search finds nodes by their words.', isError: false });

    const bad = await call('link', { from: 'concept/nope', to: 'concept/x', type: 'part_of' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toBe('Not found: concept/nope. Create it with upsert first, or search for its key.');

    expect((await call('search', { query: 'nothing here' })).text).toBe(
      'No results for "nothing here". Try fewer or different words.',
    );
  });

  it('shows a searched word that sits past the snippet cut', async () => {
    // The bench miss behind ADR 0020: the answer started 21 characters past the old cut.
    await call('upsert', {
      key: 'concept/api-key-scopes',
      type: 'concept',
      title: 'API key scopes',
      summary: 'API keys carry a subset of their creator’s actions and stop working if the creator loses them.',
      body:
        "Workspace API keys are created by a user and choose scopes from that user's own actions; a key can never do more than its creator. The check runs against both: the key's scopes and the creator's current permissions. If the creator leaves the workspace or loses a role, their keys lose those actions too.\n\n" +
        'Keys start with `kst_live_` or `kst_test_`. Only a hash is stored; the full key is shown once at creation.',
    });
    const found = (await call('search', { query: 'live API key prefix', level: 'snippet' })).text;
    expect(found).toContain('Keys start with `kst_live_` or `kst_test_`.');
    expect(found).toMatch(/ \(\+\d+ chars\)$/);
  });
});
