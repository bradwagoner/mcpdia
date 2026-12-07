// The graph as the viewer's server (or an exported snapshot) hands it over.

export interface ExportedNode {
  id: string;
  key: string;
  namespace?: string;
  type: string;
  title: string;
  summary: string | null;
  body: string | null;
  properties: Record<string, unknown>;
  status: string;
  updated_at?: string;
}
export interface ExportedEdge {
  from: string;
  to: string;
  type: string;
  note?: string | null;
}
export interface ExportedGraph {
  source: string;
  typeDefs: { kind: string; name: string; description: string | null }[];
  nodes: ExportedNode[];
  edges: ExportedEdge[];
  pinned?: string[];
  version?: string; // the database version, from the live server
  selected?: string; // the node a snapshot opens on, until this browser has a saved view
}

// Data comes from the live server (`npm start`, which reads the database and marks the page live),
// from a file (`?data=...`), or from the exported snapshot when the page is hosted as plain files.
export const fileParam = new URLSearchParams(location.search).get('data');
const liveServer = document.querySelector('meta[name="mcpdia-live"]') !== null;
export const dataUrl = fileParam ?? (liveServer ? 'api/graph' : 'data/mcpdia.json');
export const isLive = dataUrl === 'api/graph';

export async function fetchGraph(): Promise<ExportedGraph> {
  const r = await fetch(dataUrl, { cache: 'no-store' });
  if (r.ok) return r.json();
  throw new Error(`Could not load ${dataUrl} (${r.status}). Run "npm start", or "npm run export" then "npm run dev".`);
}

export async function fetchVersion(fallback: string) {
  return fetch('api/version', { cache: 'no-store' })
    .then((r) => r.text())
    .catch(() => fallback);
}
