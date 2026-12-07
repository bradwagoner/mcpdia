import { z } from 'zod';
import { backupNow, formatBytes } from '../backup.js';
import { runChecks, type CheckOutput } from '../core/checks.js';
import { UserError } from '../core/errors.js';
import { WARNING_TYPE } from '../core/housekeeping.js';
import type { Deps } from './deps.js';
import { respond } from './respond.js';

/** Graph upkeep (ADR 0028): run the checks, or back the database up. */
export function registerMaintain({ server, store, ctx, backup }: Deps): void {
  server.registerTool(
    'maintain',
    {
      description:
        'Graph upkeep. check: find problems, one graph-warning node each; returns counts. backup: copy the database first.',
      inputSchema: {
        operation: z.enum(['check', 'backup']),
        checks: z.array(z.string()).optional().describe('Check names; all when omitted.'),
        all: z.boolean().default(false).describe('Check every readable namespace, not just yours.'),
      },
    },
    ({ operation, checks, all }) =>
      respond(async () => {
        if (operation === 'check') return checkText(await runChecks(ctx, store, { checks, all }));
        if (!backup) throw new UserError("Backups aren't set up for this server.");
        const { path, bytes } = await backupNow(backup);
        return `Backed up to ${path} (${formatBytes(bytes)}).`;
      }),
  );
}

/** One line per check, then where to see them. */
export function checkText(out: CheckOutput): string {
  const lines = out.counts.map((c) => {
    const extra = [c.fixed && `${c.fixed} fixed`, c.dismissed && `${c.dismissed} dismissed`].filter(Boolean);
    return `${c.check}: ${c.open} open${c.new ? ` (${c.new} new)` : ''}${extra.length ? `, ${extra.join(', ')}` : ''}`;
  });
  const open = out.counts.reduce((sum, c) => sum + c.open, 0);
  const tail = open
    ? `List them: search "graph warning" with type ${WARNING_TYPE}. Fix the node, or delete a warning to dismiss it.`
    : 'Nothing open.';
  return [`Checked ${out.namespaces.join(', ')}.`, ...lines, tail].join('\n');
}
