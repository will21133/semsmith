// A path diagram compiled to matrices (reticular action model):
//   Σ = F (I − A)⁻¹ S (I − A)⁻ᵀ Fᵀ ,  μ = F (I − A)⁻¹ m
// Observed variables come first, so F simply keeps the first p rows.
import { UserError, endogenous, indicatorIds, type Model, type Options } from './model.ts';

export type Op = '=~' | '~' | '~~' | '~1';
export interface Element {
  mat: 'A' | 'S' | 'M';
  /** Row (the node the arrow points to) and column (where it starts) for A; i ≥ j for S. */
  i: number;
  j: number;
  group: number;
  /** Index into the free parameters, or −1 with a fixed value. */
  par: number;
  value: number;
  op: Op;
  lhs: string;
  rhs: string;
  label?: string;
  /** Diagram edge this element comes from ("" for variances, intercepts and automatic covariances). */
  edge: string;
  auto?: boolean;
}
export interface Spec {
  names: string[];
  nodeIds: string[];
  /** Observed variables (first), all variables. */
  p: number;
  t: number;
  elements: Element[];
  /** Number of free parameters and a readable name for each. */
  q: number;
  parNames: string[];
  parLabels: (string | undefined)[];
  means: boolean;
  nGroups: number;
  /** Node indexes with an incoming arrow; indicators; others are structural. */
  endo: Set<number>;
  indicators: Set<number>;
  latent: Set<number>;
  /** Ordinal variables (WLSMV): their residual variance is whatever makes the variance given the covariates 1 */
  unit?: number[];
  /** Covariates the moments are conditioned on (WLSMV) */
  given?: Set<number>;
}

export interface CompileOptions {
  scale?: Options['scale'];
  means?: boolean;
  groups?: string[];
  /** Parameters held equal across groups. */
  equal?: ('loadings' | 'intercepts' | 'residuals')[];
  /** Structural paths held equal across groups: all, or these edges */
  equalPaths?: true | string[];
  /** One path held equal between two groups only */
  equalPair?: { edge: string; groups: [number, number] };
  /** Items whose loading or intercept may still differ between groups (partial invariance) */
  exempt?: { loadings?: string[]; intercepts?: string[] };
}

const quote = (s: string) => s;

/** What sets each factor's scale: an arrow held at 1 (the first to an observed variable, else the first), or a variance of 1. */
export function scaling(m: Model, scale: Options['scale'] = 'marker'): { marker: Set<string>; unitVar: Set<string> } {
  const directed = m.edges.filter((e) => e.kind !== 'cov');
  const endo = endogenous(m);
  const observed = new Set(m.nodes.filter((n) => n.kind === 'observed').map((n) => n.id));
  const marker = new Set<string>();
  const unitVar = new Set<string>();
  for (const l of m.nodes) {
    if (l.kind !== 'latent' || l.varFixed !== undefined) continue;
    const out = directed.filter((e) => e.from === l.id);
    // A fixed path to an outcome is a constraint, not a scale, as long as the factor has loadings
    const loads = out.filter((e) => e.kind === 'load');
    const pool = loads.length ? loads : out;
    if (pool.some((e) => e.fixed !== undefined && e.fixed !== 0)) continue;
    if (scale === 'variance' && !endo.has(l.id)) unitVar.add(l.id);
    else {
      const e = pool.find((x) => x.fixed === undefined && observed.has(x.to)) ?? pool.find((x) => x.fixed === undefined);
      if (e) marker.add(e.id);
    }
  }
  return { marker, unitVar };
}

export function compile(m: Model, o: CompileOptions = {}): Spec {
  const obs = m.nodes.filter((n) => n.kind === 'observed');
  const lat = m.nodes.filter((n) => n.kind === 'latent');
  if (!m.nodes.length) throw new UserError('The model is empty. Add variables and arrows first.', '模型是空的，请先添加变量和箭头。');
  const names = [...obs, ...lat].map((n) => n.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new UserError(`Two variables are both named “${dup}”. Each name must be unique.`, `有两个变量都叫“${dup}”，名称不能重复。`);
  const nodes = [...obs, ...lat];
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const p = obs.length;
  const t = nodes.length;
  const directed = m.edges.filter((e) => e.kind !== 'cov');
  const seen = new Set<string>();
  for (const e of directed) {
    const k = `${e.from}>${e.to}`;
    if (seen.has(k)) throw new UserError(`There are two arrows from ${names[idx.get(e.from)!]} to ${names[idx.get(e.to)!]}. Delete one.`, `从 ${names[idx.get(e.from)!]} 到 ${names[idx.get(e.to)!]} 有两个箭头，请删除一个。`);
    seen.add(k);
  }
  for (const l of lat)
    if (!directed.some((e) => e.from === l.id))
      throw new UserError(`The factor “${l.name}” has no indicators. Draw arrows from it to the variables that measure it.`, `潜变量“${l.name}”没有测量指标。请从它画箭头指向测量它的变量。`);
  for (const v of obs) if (!m.edges.some((e) => e.from === v.id || e.to === v.id)) throw new UserError(`“${v.name}” is not connected to anything. Connect it or remove it from the diagram.`, `“${v.name}”没有连接到任何变量。请连接它，或从图中移除。`);

  const endoIds = endogenous(m);
  const indIds = indicatorIds(m);
  const G = Math.max(1, o.groups?.length ?? 1);
  const equal = new Set(o.equal ?? []);
  const elements: Element[] = [];
  const parNames: string[] = [];
  const parLabels: (string | undefined)[] = [];
  const byKey = new Map<string, number>();
  const param = (key: string, name: string, label?: string): number => {
    const k = byKey.get(key);
    if (k !== undefined) return k;
    byKey.set(key, parNames.length);
    parNames.push(name);
    parLabels.push(label);
    return parNames.length - 1;
  };

  const { marker, unitVar } = scaling(m, o.scale);
  // Arrows with one label are one parameter: a constraint on one of them holds for all
  const same = (id: string, e: { id: string; label?: string }) => id === e.id || (!!e.label && m.edges.some((x) => x.id === id && x.label === e.label));

  for (let g = 0; g < G; g++) {
    const suffix = G > 1 ? ` [${o.groups![g]}]` : '';
    const add = (mt: Element['mat'], i: number, j: number, op: Op, lhs: string, rhs: string, x: { fixed?: number; label?: string; edge?: string; auto?: boolean; eq?: boolean }) => {
      const base = `${lhs} ${op}${op === '~1' ? '' : ' '}${rhs}`;
      const el: Element = { mat: mt, i, j, group: g, par: -1, value: x.fixed ?? 0, op, lhs, rhs, edge: x.edge ?? '', ...(x.label ? { label: x.label } : {}), ...(x.auto ? { auto: true } : {}) };
      if (x.fixed === undefined) el.par = x.label ? param(`L:${x.label}${o.equalPaths && !x.eq ? `,${g}` : ''}`, x.label, x.label) : x.eq ? param(`E:${mt}${i},${j}`, base) : param(`P:${mt}${i},${j},${g}`, base + suffix);
      elements.push(el);
    };
    for (const e of directed) {
      const a = idx.get(e.from)!;
      const b = idx.get(e.to)!;
      const isLoad = e.kind === 'load' && nodes[a].kind === 'latent';
      const fixed = e.fixed ?? (marker.has(e.id) ? 1 : undefined);
      add('A', b, a, isLoad ? '=~' : '~', isLoad ? names[a] : names[b], isLoad ? names[b] : names[a], { fixed, label: fixed === undefined ? e.label : undefined, edge: e.id, eq: isLoad ? equal.has('loadings') && !o.exempt?.loadings?.includes(names[b]) : o.equalPaths === true || !!o.equalPaths?.some((x) => same(x, e)) || (!!o.equalPair && same(o.equalPair.edge, e) && o.equalPair.groups.includes(g)) });
    }
    nodes.forEach((n, i) => {
      const fixed = n.varFixed ?? (unitVar.has(n.id) && !(g > 0 && equal.has('loadings')) ? 1 : undefined);
      add('S', i, i, '~~', names[i], names[i], { fixed, label: fixed === undefined ? n.varLabel : undefined, eq: equal.has('residuals') && i < p && endoIds.has(n.id) });
    });
    const covered = new Set<string>();
    for (const e of m.edges) {
      if (e.kind !== 'cov') continue;
      const a = idx.get(e.from)!;
      const b = idx.get(e.to)!;
      const k = `${Math.max(a, b)},${Math.min(a, b)}`;
      if (covered.has(k)) throw new UserError(`${names[a]} and ${names[b]} have two covariances. Delete one.`, `${names[a]} 和 ${names[b]} 之间有两条协方差，请删除一条。`);
      covered.add(k);
      add('S', Math.max(a, b), Math.min(a, b), '~~', names[a], names[b], { fixed: e.fixed, label: e.label, edge: e.id });
    }
    if (m.autoCov) {
      const exo = nodes.map((_, i) => i).filter((i) => !endoIds.has(nodes[i].id));
      for (let a = 0; a < exo.length; a++)
        for (let b = 0; b < a; b++) {
          const [hi, lo] = [Math.max(exo[a], exo[b]), Math.min(exo[a], exo[b])];
          if (covered.has(`${hi},${lo}`)) continue;
          add('S', hi, lo, '~~', names[lo], names[hi], { auto: true });
        }
    }
    if (o.means) {
      nodes.forEach((n, i) => {
        if (i < p) add('M', i, 0, '~1', names[i], '', { eq: equal.has('intercepts') && !o.exempt?.intercepts?.includes(names[i]) });
        else if (g > 0 && equal.has('intercepts')) add('M', i, 0, '~1', names[i], '', {});
        else add('M', i, 0, '~1', names[i], '', { fixed: 0 });
      });
    }
  }
  const set = (s: Set<string>) => new Set([...s].map((x) => idx.get(x)!));
  return { names: names.map(quote), nodeIds: nodes.map((n) => n.id), p, t, elements, q: parNames.length, parNames, parLabels, means: !!o.means, nGroups: G, endo: set(endoIds), indicators: set(indIds), latent: new Set(lat.map((l) => idx.get(l.id)!)) };
}

/** Automatic covariances shown as curves in the diagram: pairs of exogenous nodes without their own edge. */
export function autoCovariances(m: Model): [string, string][] {
  if (!m.autoCov) return [];
  const endo = endogenous(m);
  const linked = new Set(m.edges.flatMap((e) => [e.from, e.to]));
  const exo = m.nodes.filter((n) => !endo.has(n.id) && linked.has(n.id));
  const has = new Set(m.edges.filter((e) => e.kind === 'cov').flatMap((e) => [`${e.from}|${e.to}`, `${e.to}|${e.from}`]));
  const out: [string, string][] = [];
  for (let i = 0; i < exo.length; i++) for (let j = i + 1; j < exo.length; j++) if (!has.has(`${exo[i].id}|${exo[j].id}`)) out.push([exo[i].id, exo[j].id]);
  return out;
}
