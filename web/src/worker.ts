// Estimation runs here so that the interface stays responsive. The data is sent once and kept.
import { analyze, type Result } from '../../core/results.ts';
import { invariance, type Invariance } from '../../core/invariance.ts';
import { comparePaths, type PathComparison } from '../../core/groups.ts';
import { runProcess, type ProcessResult, type ProcessSpec } from '../../core/process.ts';
import type { Data, Model, Options } from '../../core/model.ts';

export type Request =
  | { type: 'data'; data: Data | null }
  | { type: 'fit'; id: number; model: Model; options: Options }
  | { type: 'paths'; id: number; model: Model; options: Options; group: string }
  | { type: 'process'; id: number; spec: ProcessSpec; options: Options }
  | { type: 'invariance'; id: number; model: Model; options: Options; group: string };
export type Reply = { id: number; ok: true; result?: Result; invariance?: Invariance; paths?: PathComparison; process?: ProcessResult } | { id: number; ok: false; en: string; zh?: string } | { id: number; progress: number; of: number };

let data: Data | null = null;
const post = (r: Reply) => (self as unknown as { postMessage: (x: Reply) => void }).postMessage(r);

self.onmessage = (e: MessageEvent<Request>) => {
  const q = e.data;
  if (q.type === 'data') {
    data = q.data;
    return;
  }
  try {
    if (q.type === 'fit') post({ id: q.id, ok: true, result: analyze({ data, options: q.options }, q.model, { onProgress: (progress, of) => post({ id: q.id, progress, of }) }) });
    else if (q.type === 'paths') post({ id: q.id, ok: true, paths: comparePaths({ data, options: q.options }, q.model, q.group) });
    else if (q.type === 'process') post({ id: q.id, ok: true, process: runProcess({ data, options: q.options }, q.spec) });
    else post({ id: q.id, ok: true, invariance: invariance({ data, options: q.options }, q.model, q.group) });
  } catch (err) {
    const x = err as { message?: string; zh?: string };
    post({ id: q.id, ok: false, en: x.message ?? String(err), zh: x.zh });
  }
};
