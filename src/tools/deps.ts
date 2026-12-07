import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Backup } from '../backup.js';
import type { Context } from '../context.js';
import type { GraphStore } from '../store/GraphStore.js';

/** What every tool registration needs. */
export interface Deps {
  server: McpServer;
  store: GraphStore;
  ctx: Context;
  /** How `maintain` copies the database; unset in tests that don't need it. */
  backup?: Backup;
}
