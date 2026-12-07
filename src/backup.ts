import { execFile } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { UserError } from './core/errors.js';
import type { SqliteStore } from './store/sqlite/SqliteStore.js';

/**
 * How to copy the database, set up where the store is opened (ADR 0028). The caller
 * of `maintain` or `mcpdia backup` can't pick the path: copies go into `dir`.
 */
export interface Backup {
  dir: string;
  /** File extension, with the dot. */
  ext: string;
  /** Writes a full copy of the database to `file`. */
  write(file: string): Promise<void>;
}

/** SQLite: the online backup API, safe while the server is running. */
export function sqliteBackup(store: SqliteStore, dir: string): Backup {
  return { dir, ext: '.db', write: (file) => store.backup(file) };
}

/**
 * Postgres: runs `pg_dump`, which must be on PATH and at least as new as the server.
 * The password goes in the environment, not the command line, so it doesn't show in `ps`.
 */
export function pgDumpBackup(url: string, dir: string, command = 'pg_dump'): Backup {
  return {
    dir,
    ext: '.sql',
    write: (file) => {
      const { dbname, password } = splitPassword(url);
      const env = password === undefined ? process.env : { ...process.env, PGPASSWORD: password };
      return new Promise((done, fail) =>
        execFile(command, ['--no-owner', `--file=${file}`, `--dbname=${dbname}`], { env }, (err, _out, stderr) => {
          if (!err) return done();
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            return fail(
              new UserError(
                `${command} isn't installed here, so a Postgres graph can't be backed up.`,
                'Install the PostgreSQL client at the same major version as the server or newer. The Docker image has it.',
              ),
            );
          }
          const reason = stderr.trim().split('\n')[0] || err.message;
          fail(new UserError(`pg_dump failed: ${reason}`));
        }),
      );
    },
  };
}

function splitPassword(url: string): { dbname: string; password?: string } {
  try {
    const u = new URL(url);
    const password = u.password ? decodeURIComponent(u.password) : undefined;
    u.password = '';
    return { dbname: u.toString(), password };
  } catch {
    return { dbname: url };
  }
}

/** Writes a copy to `<dir>/mcpdia-<time><ext>` through a temp file, and returns the path and size. */
export async function backupNow(backup: Backup, now = new Date()): Promise<{ path: string; bytes: number }> {
  mkdirSync(backup.dir, { recursive: true });
  const path = join(backup.dir, `mcpdia-${now.toISOString().replace(/[:.]/g, '-')}${backup.ext}`);
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    await backup.write(tmp);
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  return { path, bytes: statSync(path).size };
}

/** `2.1 MB`, `340 KB`. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}
