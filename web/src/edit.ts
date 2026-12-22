// Edits of a path diagram, as new versions of the model.
import { indicatorIds, newId, type Edge, type Model, type Node } from '../../core/model.ts';
import { layout, nodeSize } from '../../core/layout.ts';

export const uniqueName = (m: Model, base: string, taken: string[] = []): string => {
  const has = (s: string) => m.nodes.some((n) => n.name === s) || taken.includes(s);
  if (!has(base)) return base;
  for (let k = 2; ; k++) if (!has(`${base}${k}`)) return `${base}${k}`;
};

export function addObserved(m: Model, name: string, x: number, y: number): { m: Model; id: string } {
  const old = m.nodes.find((n) => n.kind === 'observed' && n.name === name);
  if (old) return { m, id: old.id };
  const n: Node = { id: newId(), name, kind: 'observed', x: Math.round(x), y: Math.round(y) };
  return { m: { ...m, nodes: [...m.nodes, n] }, id: n.id };
}

/** Whether an arrow from a factor to an observed variable measures it, or predicts it as an outcome. */
function kindOf(m: Model, from: string, to: string): 'load' | 'reg' {
  const a = m.nodes.find((n) => n.id === from)!;
  const b = m.nodes.find((n) => n.id === to)!;
  if (a.kind !== 'latent' || b.kind !== 'observed') return 'reg';
  const structural = m.edges.some((e) => e.kind === 'reg' && (e.to === to || e.from === to));
  return structural ? 'reg' : 'load';
}

/** Whether the diagram still stands exactly as arranged automatically (shifted as a whole at most). */
export function isArranged(m: Model): boolean {
  if (m.nodes.length < 3) return false;
  const a = layout(m);
  const dx = a[0].x - m.nodes[0].x;
  const dy = a[0].y - m.nodes[0].y;
  return a.every((n, i) => Math.abs(n.x - m.nodes[i].x - dx) < 2 && Math.abs(n.y - m.nodes[i].y - dy) < 2);
}

export function connect(m: Model, from: string, to: string, kind: 'path' | 'cov'): Model | null {
  if (from === to) return null;
  if (kind === 'cov') {
    if (m.edges.some((e) => e.kind === 'cov' && ((e.from === from && e.to === to) || (e.from === to && e.to === from)))) return null;
    return { ...m, edges: [...m.edges, { id: newId(), kind: 'cov', from, to }] };
  }
  if (m.edges.some((e) => e.kind !== 'cov' && e.from === from && e.to === to)) return null;
  const k = kindOf(m, from, to);
  let edges = m.edges;
  // An indicator that starts to predict or be predicted keeps its factor arrow, but as an ordinary path
  if (k === 'reg') edges = edges.map((e) => (e.kind === 'load' && e.to === from && m.nodes.find((n) => n.id === from)?.kind === 'observed' ? { ...e, kind: 'reg' as const } : e));
  const next = { ...m, edges: [...edges, { id: newId(), kind: k, from, to }] };
  // Factors listed in a column would hide the paths between them. While nothing was moved by hand, keep the arrangement automatic
  return k === 'reg' && isArranged(m) ? { ...next, nodes: layout(next) } : next;
}

/** Add variables as indicators of a factor, placed next to its other indicators. */
export function addIndicators(m: Model, factor: string, names: string[]): Model {
  let next = m;
  const f = m.nodes.find((n) => n.id === factor)!;
  const have = m.edges.filter((e) => e.kind === 'load' && e.from === factor).map((e) => m.nodes.find((n) => n.id === e.to)!).filter((n) => n.kind === 'observed');
  const w = Math.max(88, ...names.map((x) => nodeSize({ name: x, kind: 'observed' }).w));
  // Follow the row or column the existing indicators form
  const row = have.length > 1 && Math.abs(have[0].y - have[1].y) < Math.abs(have[0].x - have[1].x);
  const last = have[have.length - 1];
  names.forEach((name, i) => {
    const x = last ? (row ? last.x + (i + 1) * (w + 10) : last.x) : f.x - 230;
    const y = last ? (row ? last.y : last.y + (i + 1) * 46) : f.y + (i - (names.length - 1) / 2) * 46;
    const r = addObserved(next, name, x, y);
    next = connect(r.m, factor, r.id, 'path') ?? r.m;
  });
  return next;
}

/** A new factor measured by the given variables. */
export function addFactor(m: Model, name: string, items: string[]): { m: Model; id: string } {
  const empty = !m.nodes.length;
  const id = newId();
  const bottom = Math.max(0, ...m.nodes.map((n) => n.y + 60));
  const half = Math.max(46, (items.length * 46) / 2);
  const factors = m.nodes.filter((n) => n.kind === 'latent');
  const x = factors[0]?.x ?? 300;
  let next: Model = { ...m, nodes: [...m.nodes, { id, name, kind: 'latent', x, y: Math.round((empty ? 20 : bottom) + half) }] };
  next = addIndicators(next, id, items);
  // Keep the automatic arrangement while the diagram is still only a list of factors
  if (!m.edges.some((e) => e.kind === 'reg')) next = { ...next, nodes: layout(next) };
  return { m: next, id };
}

export function removeItems(m: Model, ids: Set<string>): Model {
  const nodes = m.nodes.filter((n) => !ids.has(n.id));
  const keep = new Set(nodes.map((n) => n.id));
  let edges = m.edges.filter((e) => !ids.has(e.id) && keep.has(e.from) && keep.has(e.to));
  // Deleting an automatic covariance means fixing it at 0
  for (const k of ids) {
    if (!k.startsWith('auto:')) continue;
    const [from, to] = k.slice(5).split('|');
    if (keep.has(from) && keep.has(to)) edges = [...edges, { id: newId(), kind: 'cov', from, to, fixed: 0 }];
  }
  return { ...m, nodes, edges };
}

/** Give an automatic covariance its own edge, so that it can be labelled or fixed. */
export function materialise(m: Model, key: string, patch: Partial<Edge> = {}): { m: Model; id: string } {
  const [from, to] = key.slice(5).split('|');
  const id = newId();
  return { m: { ...m, edges: [...m.edges, { id, kind: 'cov', from, to, ...patch }] }, id };
}

export const updateNode = (m: Model, id: string, f: (n: Node) => Node): Model => ({ ...m, nodes: m.nodes.map((n) => (n.id === id ? f(n) : n)) });
export const updateEdge = (m: Model, id: string, f: (e: Edge) => Edge): Model => ({ ...m, edges: m.edges.map((e) => (e.id === id ? f(e) : e)) });
export const arrange = (m: Model): Model => ({ ...m, nodes: layout(m) });
export const isIndicator = (m: Model, id: string) => indicatorIds(m).has(id);
