// Are two models nested? Decided from their arrows, and for factor models from how items are grouped.
import type { Model } from './model.ts';
import { chisqDifference } from './invariance.ts';
import type { Result } from './results.ts';
import { differenceTest } from './difference.ts';
import { pchisqUpper } from './dist.ts';
import { mat } from './linalg.ts';

export type Nesting = 'same-variables' | 'nested' | 'different-variables' | 'unclear';

const observed = (m: Model) => m.nodes.filter((n) => n.kind === 'observed').map((n) => n.name).sort().join('|');

function freeEdges(m: Model): Set<string> {
  const nm = new Map(m.nodes.map((n) => [n.id, n.name]));
  return new Set(m.edges.filter((e) => e.fixed === undefined).map((e) => (e.kind === 'cov' ? `c:${[nm.get(e.from), nm.get(e.to)].sort().join('~')}` : `d:${nm.get(e.from)}>${nm.get(e.to)}`)));
}

/** Item groups of a pure measurement model with simple structure, or null. */
function grouping(m: Model): string[][] | null {
  const kind = new Map(m.nodes.map((n) => [n.id, n]));
  const factor = (id: string) => kind.get(id)?.kind === 'latent';
  if (m.edges.some((e) => e.kind !== 'load' && (e.fixed !== undefined || (e.kind === 'reg' && !(factor(e.from) && factor(e.to)))))) return null;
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

/** Paths between the factors that leave their correlations free: each pair is joined once, and nothing runs in a circle */
function unrestricted(m: Model): boolean {
  const f = m.nodes.filter((n) => n.kind === 'latent').map((n) => n.id);
  const links = m.edges.filter((e) => e.kind !== 'load' && f.includes(e.from) && f.includes(e.to));
  if (links.some((e) => e.fixed !== undefined || e.label)) return false;
  const hit = new Set(links.filter((e) => e.kind === 'reg').map((e) => e.to));
  for (let i = 0; i < f.length; i++) for (let j = 0; j < i; j++) {
    const n = links.filter((e) => (e.from === f[i] && e.to === f[j]) || (e.from === f[j] && e.to === f[i])).length;
    if (n > 1 || (!n && !(m.autoCov && !hit.has(f[i]) && !hit.has(f[j])))) return false;
  }
  // Take away factors without arrows into them until none is left
  let rest = [...f];
  for (let again = true; again && rest.length; ) { const top = rest.filter((x) => !links.some((e) => e.kind === 'reg' && e.to === x && rest.includes(e.from))); again = top.length > 0; rest = rest.filter((x) => !top.includes(x)); }
  return !rest.length;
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
  if (g && h) {
    const [few, many, freer] = g.length <= h.length ? [g, h, b] : [h, g, a];
    if (unrestricted(freer) && few.length < many.length && many.every((s) => few.some((t) => s.every((i) => t.includes(i))))) return 'nested';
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
  /** WLSMV: there is no AIC; models that are not nested can only be set side by side */
  indicesOnly?: boolean;
  /** The other model contains this one, so their χ² can be compared */
  nested?: boolean;
}
const usable = (r: Result | null) => !!r && r.converged && !r.notes.some((n) => n.level === 'error');
const cfi = (r: Result) => (r.fit.scaled ? r.fit.scaled.cfi : r.fit.cfi) ?? 1;
/** χ² difference of two nested models; for WLSMV by Satorra's method, because the adjusted χ² cannot be subtracted. */
export function difference(a: Result, b: Result): { dChisq: number; dDf: number; p: number | null } {
  if (!a.nest || !b.nest) return chisqDifference(a.fit, b.fit);
  const [free, tight] = a.fit.df <= b.fit.df ? [a, b] : [b, a];
  const none = { dChisq: NaN, dDf: tight.fit.df - free.fit.df, p: null };
  // The same variables, treated in the same way
  const at = new Map(tight.nest!.moments.map((k, i) => [k, i]));
  const order = free.nest!.moments.map((k) => at.get(k));
  if (order.length !== at.size || order.some((i) => i === undefined)) return none;
  const D = tight.nest!.D;
  const same = mat(D.r, D.c);
  order.forEach((i, r) => same.a.set(D.a.subarray(i! * D.c, (i! + 1) * D.c), r * D.c));
  const t = differenceTest(free.nest!, { D: same, chisq: tight.nest!.chisq });
  return t ? { dChisq: t.chisq, dDf: t.df, p: pchisqUpper(t.chisq, t.df) } : none;
}
/** Every model against the first. */
export function compareModels(list: Pick<Compared, 'model' | 'r' | 'error'>[]): Compared[] {
  const b = list[0];
  return list.map((x, i) => {
    if (!i || !usable(x.r) || !usable(b.r)) return { ...x };
    const nest = nesting(b.model, x.model);
    if (nest === 'different-variables') return { ...x, why: 'variables' as const };
    if (x.r!.n !== b.r!.n) return { ...x, why: 'rows' as const };
    const d = nest === 'unclear' ? undefined : difference(b.r!, x.r!);
    const [aic, aic0] = [x.r!.fit.aic, b.r!.fit.aic];
    const only = aic === null || aic0 === null;
    return { ...x, nested: nest !== 'unclear', ...(only ? { indicesOnly: true } : {}), ...(d && d.dDf && (!only || d.p !== null) ? { diff: d } : {}), dCfi: cfi(x.r!) - cfi(b.r!), ...(only ? {} : { dAic: aic - aic0 }) };
  });
}
export { usable as usableResult };
