import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupNow, formatBytes, pgDumpBackup, sqliteBackup, type Backup } from '../src/backup.js';
import { UserError } from '../src/core/errors.js';
import { SqliteStore } from '../src/store/sqlite/SqliteStore.js';

const tempDir = () => mkdtempSync(join(tmpdir(), 'mcpdia-backup-'));

describe('backupNow', () => {
  it('copies a SQLite graph, history included, into the backups folder', async () => {
    const dir = tempDir();
    const store = new SqliteStore(join(dir, 'mcpdia.db'));
    const node = await store.createNode({
      namespace: 'default',
      key: 'concept/a',
      type: 'concept',
      title: 'A',
      summary: null,
      body: null,
      properties: {},
      aliases: [],
      tags: [],
      source: 'test',
      author: 'test',
    });
    await store.updateNode(node.id, { title: 'A, edited' }, 'test');

    const { path, bytes } = await backupNow(
      sqliteBackup(store, join(dir, 'backups')),
      new Date('2026-12-03T10:15:00Z'),
    );
    await store.close();

    expect(path).toBe(join(dir, 'backups', 'mcpdia-2026-12-03T10-15-00-000Z.db'));
    expect(bytes).toBeGreaterThan(0);
    expect(readdirSync(join(dir, 'backups'))).toEqual(['mcpdia-2026-12-03T10-15-00-000Z.db']);
    const copy = new SqliteStore(path);
    const restored = await copy.getNode('default', 'concept/a');
    expect(restored?.title).toBe('A, edited');
    expect(restored?.version).toBe(2);
    await copy.close();
  });

  it('leaves nothing behind when the copy fails', async () => {
    const dir = tempDir();
    const failing: Backup = {
      dir,
      ext: '.db',
      write: async (file) => {
        writeFileSync(file, 'half');
        throw new Error('disk full');
      },
    };
    await expect(backupNow(failing)).rejects.toThrow('disk full');
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('pgDumpBackup', () => {
  // A stand-in for pg_dump that records how it was called.
  function fakePgDump(script: string) {
    const dir = tempDir();
    const bin = join(dir, 'pg_dump');
    writeFileSync(bin, `#!/usr/bin/env node\n${script}\n`);
    chmodSync(bin, 0o755);
    return { dir, bin };
  }

  it.skipIf(process.platform === 'win32')('passes the password in the environment, not the arguments', async () => {
    const { dir, bin } = fakePgDump(`
      const fs = require('node:fs');
      const file = process.argv.find((a) => a.startsWith('--file=')).slice(7);
      fs.writeFileSync(file, JSON.stringify({ args: process.argv.slice(2), password: process.env.PGPASSWORD }));`);
    const backup = pgDumpBackup('postgres://mcpdia:s%40cret@db:5432/mcpdia', join(dir, 'backups'), bin);
    const { path } = await backupNow(backup);

    expect(path.endsWith('.sql')).toBe(true);
    const seen = JSON.parse(readFileSync(path, 'utf8'));
    expect(seen.password).toBe('s@cret');
    expect(seen.args.join(' ')).not.toContain('cret');
    expect(seen.args).toContain('--dbname=postgres://mcpdia@db:5432/mcpdia');
  });

  it.skipIf(process.platform === 'win32')('reports what pg_dump said when it fails', async () => {
    const { dir, bin } = fakePgDump(`
      console.error('pg_dump: error: aborting because of server version mismatch');
      process.exit(1);`);
    const backup = pgDumpBackup('postgres://mcpdia@db/mcpdia', join(dir, 'backups'), bin);
    const err = await backupNow(backup).catch((e) => e);
    expect(err).toBeInstanceOf(UserError);
    expect(err.message).toBe('pg_dump failed: pg_dump: error: aborting because of server version mismatch');
    expect(readdirSync(join(dir, 'backups'))).toEqual([]);
  });

  it('says so when pg_dump is not installed', async () => {
    const dir = tempDir();
    const backup = pgDumpBackup('postgres://mcpdia@db/mcpdia', dir, join(dir, 'no-such-pg_dump'));
    const err = await backupNow(backup).catch((e) => e);
    expect(err).toBeInstanceOf(UserError);
    expect(err.message).toContain("isn't installed here");
    expect(existsSync(join(dir, 'no-such-pg_dump'))).toBe(false);
  });
});

describe('formatBytes', () => {
  it('rounds to KB or MB', () => {
    expect(formatBytes(120)).toBe('1 KB');
    expect(formatBytes(340_000)).toBe('340 KB');
    expect(formatBytes(2_100_000)).toBe('2.1 MB');
  });
});
