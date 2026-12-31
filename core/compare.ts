// Are two models nested? Decided from their arrows, and for factor models from how items are grouped.
import type { Model } from './model.ts';
import { chisqDifference } from './invariance.ts';
import type { Result } from './results.ts';

export type Nesting = 'same-variables' | 'nested' | 'different-variables' | 'unclear';

const observed = (m: Model) => m.nodes.filter((n) => n.kind === 'observed').map((n) => n.name).sort().join('|');

function freeEdges(m: Model): Set<string> {
  const nm = new Map(m.nodes.map((n) => [n.id, n.name]));
  return new Set(m.edges.filter((e) => e.fixed === undefined).map((e) => (e.kind === 'cov' ? `c:${[nm.get(e.from), nm.get(e.to)].sort().join('~')}` : `d:${nm.get(e.from)}>${nm.get(e.to)}`)));
}

/** Item groups of a pure measurement model with simple structure, or null. */
function grouping(m: Model): string[][] | null {
  if (m.edges.some((e) => e.kind === 'reg' || (e.kind === 'cov' && e.fixed !== undefined))) return null;
  const kind = new Map(m.nodes.map((n) => [n.id, n]));
  const by = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const e of m.edges) {
    if (e.kind !== 'load') continue;
    const item = kind.get(e.to)!;
    if (item.kind !== 'observed' || seen.has(item.name)) return null;
    seen.add(item.name);
    by.set(e.from, [...(by.get(e.from) ?? []), item.name]);
  }
  return by.size ? [...by.values()] : null;
}

export function nesting(a: Model, b: Model): Nesting {
  if (observed(a) !== observed(b)) return 'different-variables';
  const x = freeEdges(a);
  const y = freeEdges(b);
  const label = (m: Model) => m.edges.some((e) => e.label) || m.nodes.some((n) => n.varLabel);
  if ([...x].every((k) => y.has(k)) || [...y].every((k) => x.has(k))) return x.size === y.size && !label(a) && !label(b) ? 'same-variables' : 'nested';
  // Merging factors is the special case where their correlation is 1
  const g = grouping(a);
  const h = grouping(b);
  if (g && h && a.autoCov && b.autoCov) {
    const [few, many] = g.length <= h.length ? [g, h] : [h, g];
    if (few.length < many.length && many.every((s) => few.some((t) => s.every((i) => t.includes(i))))) return 'nested';
  }
  return 'unclear';
}

export interface Compared {
  model: Model;
  r: Result | null;
  /** Why it has no result */
  error?: { en: string; zh: string };
  /** Against the first model of the list */
  diff?: { dChisq: number; dDf: number; p: number | null };
  dCfi?: number;
  dAic?: number;
  /** Why a comparison is not possible */
  why?: 'variables' | 'rows';
  /** WLSMV: neither a χ² difference nor AIC, only the fit indices can be set side by side */
  indicesOnly?: boolean;
  /** The other model contains this one, so their χ² can be compared */
  nested?: boolean;
}
const usable = (r: Result | null) => !!r && r.converged && !r.notes.some((n) => n.level === 'error');
const cfi = (r: Result) => (r.fit.scaled ? r.fit.scaled.cfi : r.fit.cfi) ?? 1;
/** Every model against the first. */
export function compareModels(list: Pick<Compared, 'model' | 'r' | 'error'>[]): Compared[] {
  const b = list[0];
  return list.map((x, i) => {
    if (!i || !usable(x.r) || !usable(b.r)) return { ...x };
    const nest = nesting(b.model, x.model);
    if (nest === 'different-variables') return { ...x, why: 'variables' as const };
    if (x.r!.n !== b.r!.n) return { ...x, why: 'rows' as const };
    const d = nest === 'unclear' ? undefined : chisqDifference(b.r!.fit, x.r!.fit);
    const [aic, aic0] = [x.r!.fit.aic, b.r!.fit.aic];
    const only = aic === null || aic0 === null;
    return { ...x, nested: nest !== 'unclear', ...(only ? { indicesOnly: true } : {}), ...(d && d.dDf && !only ? { diff: d } : {}), dCfi: cfi(x.r!) - cfi(b.r!), ...(only ? {} : { dAic: aic - aic0 }) };
  });
}
export { usable as usableResult };
