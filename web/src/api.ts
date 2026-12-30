// Calls to the local service.
import type { Project, Change } from '../../core/model.ts';
import type { Result } from '../../core/results.ts';
import type { Invariance } from '../../core/invariance.ts';
import type { PathComparison } from '../../core/groups.ts';
import type { DiagramOptions } from '../../core/diagram.ts';
import type { Imported } from '../../app/importers.ts';

export class ApiError extends Error {
  zh?: string;
  status: number;
  constructor(message: string, status: number, zh?: string) {
    super(message);
    this.status = status;
    this.zh = zh;
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Semsmith\'s local service is not responding. Restart the app.', 0, 'Semsmith 的本地服务没有响应，请重新启动应用。');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error ?? `HTTP ${r.status}`, r.status, data.zh);
  return data as T;
}

export interface Info {
  version: string;
  dataDir: string;
  exportDir: string;
  desktop: boolean;
  platform: string;
  mcp: { command: string; args: string[]; env: Record<string, string> };
}

export interface ProjectInfo {
  id: string;
  name: string;
  modified: number;
  rows: number;
  variables: number;
  models: number;
  rev: number;
}

export interface Saved {
  path: string;
  name: string;
}

/** File contents as base64 (in chunks, so large files do not overflow the call stack). */
export async function fileBase64(f: File): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

export const api = {
  info: () => req<Info>('GET', '/api/info'),
  list: () => req<ProjectInfo[]>('GET', '/api/projects'),
  create: (b: { name?: string; lang?: string }) => req<{ id: string; rev: number }>('POST', '/api/projects', b),
  example: (lang: string) => req<{ id: string; rev: number }>('POST', '/api/projects-example', { lang }),
  importProject: (b: { data: string }) => req<{ id: string; rev: number }>('POST', '/api/projects-import', b),
  get: (id: string) => req<{ project: Project; rev: number }>('GET', `/api/projects/${id}`),
  rev: (id: string) => req<{ rev: number }>('GET', `/api/projects/${id}/rev`),
  change: (id: string, change: Change, baseRev: number) => req<{ rev: number; project?: Project }>('POST', `/api/projects/${id}/change`, { change, baseRev }),
  remove: (id: string) => req<{ ok: boolean }>('DELETE', `/api/projects/${id}`, {}),
  duplicate: (id: string, lang: string) => req<{ id: string }>('POST', `/api/projects/${id}/duplicate`, { lang }),
  readData: (name: string, data: string) => req<Imported>('POST', '/api/read-data', { name, data }),
  export: (id: string, b: { kind: string; lang: string; model: string; result?: Result; invariance?: Invariance; paths?: PathComparison; diagram?: DiagramOptions; png?: { data: string; w: number; h: number }; process?: unknown; plots?: { data: string; w: number; h: number }[] }) => req<Saved>('POST', `/api/projects/${id}/export`, b),
  saveImage: (b: { fileName: string; png?: string; svg?: string }) => req<Saved>('POST', '/api/save-image', b),
  reveal: (path: string) => req<{ ok: boolean }>('POST', '/api/reveal', { path }),
  openDataFolder: () => req<{ ok: boolean }>('POST', '/api/open-data-folder', {}),
  selftest: (b: unknown) => req<{ ok: boolean }>('POST', '/api/selftest', b),
};
