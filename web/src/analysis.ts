// Results that follow the model: every change is estimated again in the background worker.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Data, Model, Options, Project } from '../../core/model.ts';
import type { Result } from '../../core/results.ts';
import type { Invariance } from '../../core/invariance.ts';
import type { PathComparison } from '../../core/groups.ts';
import type { ProcessResult, ProcessSpec } from '../../core/process.ts';
import type { Reply, Request } from './worker.ts';

type Done = Extract<Reply, { ok: true }>;
type Waiting = { ok: (r: Done) => void; fail: (e: { message: string; zh?: string }) => void; progress?: (n: number, of: number) => void };

/** One worker with its own copy of the data. A long job is stopped by restarting it. */
export class Engine {
  private w: Worker | null = null;
  private seq = 0;
  private waiting = new Map<number, Waiting>();
  private data: Data | null | undefined = undefined;

  private start(data: Data | null) {
    if (!this.w) {
      this.w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.w.onmessage = (e: MessageEvent<Reply>) => {
        const r = e.data;
        const x = this.waiting.get(r.id);
        if (!x) return;
        if ('progress' in r) return x.progress?.(r.progress, r.of);
        this.waiting.delete(r.id);
        if (r.ok) x.ok(r);
        else x.fail({ message: r.en, zh: r.zh });
      };
      this.w.onerror = (e) => {
        for (const x of this.waiting.values()) x.fail({ message: `The calculation stopped unexpectedly.${e.message ? ` (${e.message})` : ''}`, zh: `计算意外停止。${e.message ? `（${e.message}）` : ''}` });
        this.stop();
      };
      this.data = undefined;
    }
    if (this.data !== data) {
      this.w.postMessage({ type: 'data', data } satisfies Request);
      this.data = data;
    }
  }
  stop() {
    this.w?.terminate();
    this.w = null;
    this.waiting.clear();
  }
  get busy() {
    return this.waiting.size > 0;
  }
  private send(data: Data | null, q: (id: number) => Request, progress?: Waiting['progress']): Promise<Done> {
    this.start(data);
    const id = ++this.seq;
    return new Promise((ok, fail) => {
      this.waiting.set(id, { ok, fail, progress });
      this.w!.postMessage(q(id));
    });
  }
  fit(data: Data | null, model: Model, options: Options, progress?: Waiting['progress']): Promise<Result> {
    return this.send(data, (id) => ({ type: 'fit', id, model, options }), progress).then((r) => r.result!);
  }
  paths(data: Data | null, model: Model, options: Options, group: string): Promise<PathComparison> {
    return this.send(data, (id) => ({ type: 'paths', id, model, options, group })).then((r) => r.paths!);
  }
  process(data: Data | null, spec: ProcessSpec, options: Options): Promise<ProcessResult> {
    return this.send(data, (id) => ({ type: 'process', id, spec, options })).then((r) => r.process!);
  }
  invariance(data: Data | null, model: Model, options: Options, group: string): Promise<Invariance> {
    return this.send(data, (id) => ({ type: 'invariance', id, model, options, group })).then((r) => r.invariance!);
  }
}

export interface Fitted {
  result: Result | null;
  error: { message: string; zh?: string } | null;
  running: boolean;
  /** Bootstrap progress 0–1 */
  progress: number | null;
  /** The result belongs to an older version of the model or options */
  stale: boolean;
}

/** What estimation depends on; positions and notes do not matter. */
export function modelKey(m: Model): string {
  return JSON.stringify([m.nodes.map((n) => [n.id, n.name, n.kind, n.varFixed, n.varLabel]), m.edges, m.defined, m.autoCov]);
}

/** The result of the current model, updated as the model, data or options change. */
export function useFit(p: Project, m: Model | undefined): Fitted {
  const engine = useRef<Engine | null>(null);
  const [st, setSt] = useState<{ key: string; result: Result | null; error: Fitted['error']; done: boolean } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const mk = m ? modelKey(m) : '';
  const ok = JSON.stringify(p.options);
  const key = useMemo(() => `${m?.id}|${mk}|${ok}`, [m?.id, mk, ok]);
  // Finished results of this data set, so that going back to a model is instant
  const seen = useRef<{ data: Data | null; done: Map<string, Result> }>({ data: null, done: new Map() });
  const latest = useRef(key);
  latest.current = key;
  useEffect(() => () => engine.current?.stop(), []);
  useEffect(() => {
    if (!m || !m.nodes.length || !p.data) {
      engine.current?.stop();
      setSt(null);
      setRunning(false);
      setProgress(null);
      return;
    }
    if (seen.current.data !== p.data) seen.current = { data: p.data, done: new Map() };
    const { done } = seen.current;
    const old = done.get(key);
    if (old) {
      if (engine.current?.busy) engine.current.stop();
      setSt({ key, result: { ...old, model: { id: m.id, name: m.name } }, error: null, done: true });
      setRunning(false);
      setProgress(null);
      return;
    }
    const keep = (r: Result) => {
      done.set(key, r);
      if (done.size > 12) done.delete(done.keys().next().value!);
    };
    const e = (engine.current ??= new Engine());
    // A running bootstrap for an older model is not worth waiting for
    if (e.busy) e.stop();
    setRunning(true);
    setProgress(null);
    const wait = setTimeout(async () => {
      const live = () => latest.current === key;
      try {
        // First the estimates, which take milliseconds; then the bootstrap
        const r = await e.fit(p.data, m, { ...p.options, bootstrap: 0 });
        if (!live()) return;
        const more = p.options.bootstrap > 0 && r.converged && p.data!.kind === 'raw';
        setSt({ key, result: r, error: null, done: !more });
        if (!more) keep(r);
        if (more) {
          setProgress(0);
          const b = await e.fit(p.data, m, p.options, (n, of) => live() && setProgress(n / of));
          if (live()) {
            keep(b);
            setSt({ key, result: b, error: null, done: true });
          }
        }
      } catch (err) {
        if (live()) setSt({ key, result: null, error: err as { message: string; zh?: string }, done: true });
      } finally {
        if (live()) {
          setRunning(false);
          setProgress(null);
        }
      }
    }, 150);
    return () => clearTimeout(wait);
    // The key stands for everything in the model and options that matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, p.data]);
  return { result: st?.result ?? null, error: st?.error ?? null, running, progress, stale: !!st && st.key !== key };
}
