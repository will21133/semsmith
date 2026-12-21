// Measurement invariance across groups: configural → metric → scalar → strict.
import { UserError, type Model, type Project } from './model.ts';
import { compile } from './spec.ts';
import { makeSample } from './sample.ts';
import { fit } from './estimate.ts';
import { fitIndices, type FitIndices } from './results.ts';
import { pchisqUpper } from './dist.ts';

export type Level = 'configural' | 'metric' | 'scalar' | 'strict';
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
export interface Invariance {
  group: string;
  groups: { value: string; n: number }[];
  steps: InvarianceStep[];
  dropped: number;
  /** Factor means of the other groups relative to the first, from the scalar model */
  latentMeans: { factor: string; group: string; est: number; se: number | null; z: number | null; p: number | null }[];
}

export function invariance(p: Pick<Project, 'data' | 'options'>, m: Model, group: string, only?: string[]): Invariance {
  if (!m.edges.some((e) => e.kind === 'load')) throw new UserError('Measurement invariance needs a model with factors.', '测量不变性检验需要含有潜变量的模型。');
  const o = { ...p.options, estimator: p.options.estimator === 'fiml' ? ('fiml' as const) : ('ml' as const) };
  let data = p.data;
  if (only && data?.kind === 'raw') {
    const keep = new Set(only);
    const c = data.columns.find((x) => x.name === group);
    if (c) data = { ...data, columns: data.columns.map((x) => (x === c ? { ...x, values: x.values.map((v) => (v !== null && keep.has(String(v)) ? v : null)) } : x)) };
  }
  const base = compile(m, { scale: o.scale });
  const sample = makeSample(data, base.names.slice(0, base.p), o, group);
  if (sample.groups.length < 2) throw new UserError(`“${group}” has only one value among the rows used; at least two groups are needed.`, `在所用的行里，“${group}”只有一个取值，至少需要两组。`);
  if (sample.groups.length > 10) throw new UserError(`“${group}” has ${sample.groups.length} different values. Choose a grouping variable with at most 10 groups.`, `“${group}”有 ${sample.groups.length} 个不同取值。请选择最多 10 组的分组变量。`);
  const levels: [Level, ('loadings' | 'intercepts' | 'residuals')[]][] = [
    ['configural', []],
    ['metric', ['loadings']],
    ['scalar', ['loadings', 'intercepts']],
    ['strict', ['loadings', 'intercepts', 'residuals']],
  ];
  const labels = sample.groups.map((g) => g.label);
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
  return { group, groups: sample.groups.map((g) => ({ value: g.label, n: g.n })), steps, dropped: sample.dropped, latentMeans };
}

/** χ² difference between two nested models fitted to the same rows. */
export function chisqDifference(a: FitIndices, b: FitIndices): { dChisq: number; dDf: number; p: number | null } {
  const [free, tight] = a.df <= b.df ? [a, b] : [b, a];
  const dDf = tight.df - free.df;
  if (free.scaled && tight.scaled && dDf > 0) {
    // Satorra & Bentler (2001) scaled difference
    const cd = (tight.scaled.factor * tight.df - free.scaled.factor * free.df) / dDf;
    const d = (tight.chisq - free.chisq) / cd;
    return { dChisq: d, dDf, p: cd > 0 && d >= 0 ? pchisqUpper(d, dDf) : null };
  }
  const d = tight.chisq - free.chisq;
  return { dChisq: d, dDf, p: dDf > 0 && d >= 0 ? pchisqUpper(d, dDf) : null };
}
