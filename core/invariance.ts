// Measurement invariance across groups: configural → metric → scalar → strict.
import { UserError, type Model, type Project } from './model.ts';
import { compile } from './spec.ts';
import { groupLevels, makeSample, rowFilter } from './sample.ts';
import { fit } from './estimate.ts';
import { adjustedFit, filterLabel, fitIndices, ordinalNames, type FitIndices } from './results.ts';
import { fitGroups, groupDifference, groupMoments, type GroupFit, type GroupMoments, type OrdinalLevel } from './ordinalGroups.ts';
import type { Sample } from './sample.ts';
import type { Spec } from './spec.ts';
import { pchisqUpper } from './dist.ts';

/** The step for thresholds is there for ordinal items only */
export type Level = 'configural' | 'thresholds' | 'metric' | 'scalar' | 'strict';
export interface InvarianceStep {
  level: Level;
  converged: boolean;
  identified: boolean;
  fit: FitIndices;
  /** Compared with the previous level */
  dChisq?: number;
  dDf?: number;
  dP?: number | null;
  dCfi?: number;
  dRmsea?: number;
  /** ΔCFI ≥ −.01 and ΔRMSEA ≤ .015 (Cheung & Rensvold 2002; Chen 2007) */
  holds?: boolean;
}
/** Items whose equality costs the most fit at the first level that does not hold. */
export interface NonInvariant {
  level: 'thresholds' | 'metric' | 'scalar';
  items: { item: string; dChisq: number; dDf: number; p: number | null }[];
}
export interface Invariance {
  /** Items that differ most between the groups, when metric or scalar invariance fails */
  differs?: NonInvariant;
  /** Paths between factors were left out: invariance is about measurement */
  pathsIgnored?: boolean;
  /** WLSMV was chosen, but groups are compared with maximum likelihood */
  asContinuous?: boolean;
  /** … for this reason */
  because?: { en: string; zh: string };
  /** The items were compared as ordinal ones (WLSMV) */
  ordinal?: { categories: [number, number]; yesNo: boolean };
  group: string;
  groups: { value: string; n: number }[];
  steps: InvarianceStep[];
  dropped: number;
  /** Factor means of the other groups relative to the first, from the scalar model */
  latentMeans: { factor: string; group: string; est: number; se: number | null; z: number | null; p: number | null }[];
}

/** Factor means may be compared when every step up to equal intercepts holds */
export const meansComparable = (v: Invariance) => v.steps.every((s) => s.level === 'configural' || s.level === 'strict' || !!s.holds);

/** The measurement part of a model: factors with their items, all factors free to covary. */
export function measurementPart(m: Model): Model {
  if (!m.edges.some((e) => e.kind === 'reg')) return m;
  const loads = m.edges.filter((e) => e.kind === 'load');
  const keep = new Set(loads.flatMap((e) => [e.from, e.to]));
  const measured = new Set(loads.map((e) => e.to));
  return { ...m, nodes: m.nodes.filter((n) => keep.has(n.id)), edges: [...loads, ...m.edges.filter((e) => e.kind === 'cov' && measured.has(e.from) && measured.has(e.to))], defined: [], autoCov: true };
}

/** Checks shared by all group comparisons, and the data of every group. */
export function groupSample(p: Pick<Project, 'data' | 'options'>, m: Model, group: string, only?: string[]) {
  const o = { ...p.options, estimator: p.options.estimator === 'fiml' ? ('fiml' as const) : ('ml' as const) };
  let data = p.data;
  if (data?.kind === 'cov') throw new UserError('Comparing groups needs raw data, not a covariance matrix.', '多组比较需要原始数据，不能用协方差矩阵。');
  if (data && !data.columns.some((x) => x.name === group)) throw new UserError(`The data has no column “${group}”.`, `数据里没有“${group}”这一列。`);
  if (o.filter?.column === group) throw new UserError(`The analysis is limited to rows where ${group} = ${filterLabel(data, o.filter)}, so there is only one group. Remove that filter first.`, `当前分析只使用 ${group} = ${filterLabel(data, o.filter)} 的行，只剩一组。请先取消这个筛选。`);
  if (data) {
    const n = groupLevels(data, group, rowFilter(data, o)).filter((g) => !only || only.includes(g.value)).length;
    if (n > 10) throw new UserError(`“${group}” has ${n} different values. Choose a grouping variable with at most 10 groups, or name the groups to compare.`, `“${group}”有 ${n} 个不同取值。请选择最多 10 组的分组变量，或指定要比较的组。`);
  }
  if (only && data?.kind === 'raw') {
    const keep = new Set(only);
    const c = data.columns.find((x) => x.name === group);
    if (c) data = { ...data, columns: data.columns.map((x) => (x === c ? { ...x, values: x.values.map((v) => (v !== null && (keep.has(String(v)) || keep.has(c.labels?.[String(v)] ?? '')) ? v : null)) } : x)) };
  }
  const base = compile(m, { scale: o.scale });
  const sample = makeSample(data, base.names.slice(0, base.p), o, group);
  // The group the others are compared with comes first
  const ref = o.refGroup === undefined ? -1 : sample.groups.findIndex((g) => g.label === o.refGroup);
  if (ref > 0) sample.groups.unshift(...sample.groups.splice(ref, 1));
  if (sample.groups.length < 2) throw new UserError(`“${group}” has only one value among the rows used; at least two groups are needed.`, `在所用的行里，“${group}”只有一个取值，至少需要两组。`);
  return { o, base, sample, labels: sample.groups.map((g) => g.label) };
}

export function invariance(p: Pick<Project, 'data' | 'options'>, m0: Model, group: string, only?: string[]): Invariance {
  const m = measurementPart(m0);
  if (!m.edges.some((e) => e.kind === 'load')) throw new UserError('Measurement invariance needs a model with factors.', '测量不变性检验需要含有潜变量的模型。');
  const { o, base, sample, labels } = groupSample(p, m, group, only);
  const rest = { group, groups: sample.groups.map((g) => ({ value: g.label, n: g.n })), dropped: sample.dropped, ...(m !== m0 ? { pathsIgnored: true } : {}) };
  let because: Invariance['because'];
  if (p.options.estimator === 'wlsmv') {
    const r = ordinalInvariance(p, m, base, sample, labels);
    if (!('en' in r)) return { ...rest, ...r };
    because = r;
  }
  const levels: [Level, ('loadings' | 'intercepts' | 'residuals')[]][] = [
    ['configural', []],
    ['metric', ['loadings']],
    ['scalar', ['loadings', 'intercepts']],
    ['strict', ['loadings', 'intercepts', 'residuals']],
  ];
  const steps: InvarianceStep[] = [];
  const latentMeans: Invariance['latentMeans'] = [];
  for (const [level, equal] of levels) {
    const spec = compile(m, { scale: o.scale, means: true, groups: labels, equal });
    const r = fit(spec, sample);
    if (!r) throw new UserError(`The ${level} model could not be estimated.`, `无法估计 ${level} 模型。`);
    const f = fitIndices(spec, sample, r, false).fit;
    const prev = steps[steps.length - 1];
    const s: InvarianceStep = { level, converged: r.converged, identified: !r.unidentified.length, fit: f };
    if (prev) {
      s.dChisq = f.chisq - prev.fit.chisq;
      s.dDf = f.df - prev.fit.df;
      s.dP = s.dDf > 0 ? pchisqUpper(Math.max(0, s.dChisq), s.dDf) : null;
      s.dCfi = (f.cfi ?? 1) - (prev.fit.cfi ?? 1);
      s.dRmsea = (f.rmsea ?? 0) - (prev.fit.rmsea ?? 0);
      s.holds = s.converged && s.dCfi >= -0.01 && s.dRmsea <= 0.015;
    }
    steps.push(s);
    if (level === 'scalar' && r.converged)
      for (const e of spec.elements)
        if (e.mat === 'M' && e.i >= spec.p && e.group > 0) {
          const est = e.par >= 0 ? r.theta[e.par] : e.value;
          const se = e.par >= 0 && r.vcov ? Math.sqrt(Math.max(0, r.vcov.a[e.par * spec.q + e.par])) : null;
          const z = se ? est / se : null;
          latentMeans.push({ factor: spec.names[e.i], group: labels[e.group], est, se, z, p: z === null ? null : pchisqUpper(z * z, 1) });
        }
  }
  // Which items are to blame: free one at a time at the first level that fails
  let differs: NonInvariant | undefined;
  const bad = steps.find((s) => s.holds === false && s.converged && (s.level === 'metric' || s.level === 'scalar'));
  if (bad) {
    const level = bad.level as 'metric' | 'scalar';
    const key = level === 'metric' ? 'loadings' : 'intercepts';
    const equal: ('loadings' | 'intercepts')[] = level === 'metric' ? ['loadings'] : ['loadings', 'intercepts'];
    const items = [...base.indicators].map((i) => base.names[i]).slice(0, 40);
    const list = items.flatMap((item) => {
      const spec = compile(m, { scale: o.scale, means: true, groups: labels, equal, exempt: { [key]: [item] } });
      const r = fit(spec, sample);
      if (!r?.converged || r.unidentified.length) return [];
      const f = fitIndices(spec, sample, r, false).fit;
      const dDf = bad.fit.df - f.df;
      if (dDf <= 0) return [];
      const d = Math.max(0, bad.fit.chisq - f.chisq);
      return [{ item, dChisq: d, dDf, p: pchisqUpper(d, dDf) }];
    });
    differs = { level, items: list.sort((a, b) => b.dChisq - a.dChisq).filter((x) => x.p < 0.05).slice(0, 8) };
  }
  return { ...rest, steps, latentMeans, ...(differs ? { differs } : {}), ...(because ? { asContinuous: true, because } : {}) };
}

/** The same question for ordinal items; or the reason why they cannot be compared as such. */
function ordinalInvariance(p: Pick<Project, 'data' | 'options'>, m: Model, base: Spec, sample: Sample, labels: string[]): Pick<Invariance, 'steps' | 'latentMeans' | 'differs' | 'ordinal'> | { en: string; zh: string } {
  const names = base.names.slice(0, base.p);
  const other = ordinalNames(p, m).filter((x) => !x.ordinal).map((x) => x.name);
  if (other.length) return { en: `${other.slice(0, 5).join(', ')} ${other.length > 1 ? 'are' : 'is'} not ordinal`, zh: `${other.slice(0, 5).join('、')} 不是有序变量` };
  if ([...base.latent].some((l) => base.endo.has(l))) return { en: 'the model has factors of factors', zh: '模型里有二阶因子' };
  if (m.nodes.some((n) => n.kind === 'observed' && (n.varFixed !== undefined || n.varLabel))) return { en: 'residual variances are fixed in the model', zh: '模型里固定了残差方差' };
  let gm: GroupMoments;
  try {
    gm = groupMoments(sample, names, labels);
  } catch (e) {
    if (e instanceof UserError) return { en: e.message.replace(/\.$/, ''), zh: (e.zh ?? e.message).replace(/。$/, '') };
    throw e;
  }
  // With two answers there is one threshold, which says nothing on its own: everything is tested at once
  const yesNo = gm.cats.some((c) => c === 2);
  const levels: OrdinalLevel[] = yesNo ? ['configural', 'scalar', 'strict'] : ['configural', 'thresholds', 'metric', 'scalar', 'strict'];
  const G = labels.length;
  const specOf = (level: OrdinalLevel, item?: string) => compile(m, { scale: p.options.scale, groups: labels, equal: ['metric', 'scalar', 'strict'].includes(level) ? ['loadings'] : [], ...(item ? { exempt: { loadings: [item] } } : {}) });
  const steps: InvarianceStep[] = [];
  const latentMeans: Invariance['latentMeans'] = [];
  let before: GroupFit | null = null;
  const fits = new Map<OrdinalLevel, GroupFit>();
  for (const level of levels) {
    const r = fitGroups(specOf(level), sample, gm, level, before ? { near: before } : {});
    if (!r) return { en: `the ${level} model could not be estimated from the answer categories`, zh: '按有序选项无法估计其中一个模型' };
    fits.set(level, r);
    const s: InvarianceStep = { level, converged: r.converged, identified: r.identified, fit: adjustedFit(r, gm.n, G, r.q) };
    const last = steps[steps.length - 1];
    if (last && before) {
      const d = groupDifference(before, r, gm);
      s.dDf = r.df - before.df;
      s.dChisq = d?.chisq ?? (s.dDf ? NaN : 0);
      s.dP = d ? pchisqUpper(d.chisq, d.df) : null;
      const [x, y] = [s.fit.scaled ?? s.fit, last.fit.scaled ?? last.fit];
      s.dCfi = (x.cfi ?? 1) - (y.cfi ?? 1);
      s.dRmsea = (x.rmsea ?? 0) - (y.rmsea ?? 0);
      s.holds = s.converged && s.dCfi >= -0.01 && s.dRmsea <= 0.015;
    }
    steps.push(s);
    before = r;
    if (level === 'scalar' && r.converged)
      for (const x of r.means) {
        const z = x.se ? x.est / x.se : null;
        latentMeans.push({ factor: base.names[x.factor], group: labels[x.group], est: x.est, se: x.se, z, p: z === null ? null : pchisqUpper(z * z, 1) });
      }
  }
  let differs: NonInvariant | undefined;
  const bad = steps.find((s) => s.holds === false && s.converged && s.level !== 'strict');
  if (bad) {
    const level = bad.level as NonInvariant['level'];
    const tight = fits.get(level)!;
    const items = names.slice(0, 40).flatMap((item, i) => {
      const r = fitGroups(level === 'metric' ? specOf(level, item) : specOf(level), sample, gm, level, { free: level === 'metric' ? -1 : i, near: tight, light: true });
      const d = r?.converged && r.identified ? groupDifference(r, tight, gm) : null;
      return d ? [{ item, dChisq: d.chisq, dDf: d.df, p: pchisqUpper(d.chisq, d.df) }] : [];
    });
    differs = { level, items: items.sort((a, b) => b.dChisq - a.dChisq).filter((x) => x.p < 0.05).slice(0, 8) };
  }
  return { steps, latentMeans, ordinal: { categories: [Math.min(...gm.cats), Math.max(...gm.cats)], yesNo }, ...(differs ? { differs } : {}) };
}

/** χ² difference between two nested models fitted to the same rows. */
export function chisqDifference(a: FitIndices, b: FitIndices): { dChisq: number; dDf: number; p: number | null } {
  const [free, tight] = a.df <= b.df ? [a, b] : [b, a];
  const dDf = tight.df - free.df;
  // The difference of two adjusted χ² of WLSMV is not a χ² itself
  if (free.scaled?.shift !== undefined || tight.scaled?.shift !== undefined) return { dChisq: NaN, dDf, p: null };
  if (free.scaled && tight.scaled && dDf > 0) {
    // Satorra & Bentler (2001) scaled difference
    const cd = (tight.scaled.factor * tight.df - free.scaled.factor * free.df) / dDf;
    const d = (tight.chisq - free.chisq) / cd;
    return { dChisq: d, dDf, p: cd > 0 && d >= 0 ? pchisqUpper(d, dDf) : null };
  }
  const d = tight.chisq - free.chisq;
  return { dChisq: d, dDf, p: dDf > 0 && d >= 0 ? pchisqUpper(d, dDf) : null };
}
