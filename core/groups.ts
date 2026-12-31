// Do the paths of a model differ between groups? Loadings are held equal so that the factors mean the same thing;
// then the paths are held equal, all together and one at a time.
import { UserError, type Model, type Project } from './model.ts';
import { compile, type CompileOptions } from './spec.ts';
import { fit } from './estimate.ts';
import { groupSample } from './invariance.ts';
import { fitIndices, type FitIndices } from './results.ts';
import { pchisqUpper, pnorm } from './dist.ts';

export interface GroupPath {
  edge: string;
  from: string;
  to: string;
  /** One for each group, in the order of `groups` */
  est: { b: number; se: number | null; p: number | null; std: number }[];
  dChisq: number;
  dDf: number;
  p: number | null;
  /** With three or more groups: which of them differ (p adjusted after Holm) */
  pairs?: { a: number; b: number; dChisq: number; p: number }[];
}
export interface PathComparison {
  group: string;
  groups: { value: string; n: number }[];
  /** Paths free, loadings equal */
  base: FitIndices;
  /** All paths equal */
  equal: { fit: FitIndices; dChisq: number; dDf: number; p: number | null };
  paths: GroupPath[];
  /** For models with factors: do equal loadings hold (ΔCFI ≥ −.010, ΔRMSEA ≤ .015)? */
  /** WLSMV was chosen, but groups are compared with maximum likelihood */
  asContinuous?: boolean;
  metric?: { holds: boolean; dCfi: number; dRmsea: number };
  dropped: number;
}

export function comparePaths(p: Pick<Project, 'data' | 'options'>, m: Model, group: string, only?: string[]): PathComparison {
  const paths = m.edges.filter((e) => e.kind === 'reg' && e.fixed === undefined);
  if (!paths.length) throw new UserError('This model has no paths to compare. Draw the structural model first.', '这个模型没有可比较的路径，请先画出结构模型。');
  const { o, base, sample, labels } = groupSample(p, m, group, only);
  const run = (x: CompileOptions) => {
    const spec = compile(m, { scale: o.scale, means: true, groups: labels, ...x });
    const r = fit(spec, sample);
    if (!r || !r.converged) return null;
    return { spec, r, f: fitIndices(spec, sample, r, false).fit };
  };
  const factors = base.latent.size > 0;
  const equal = factors ? (['loadings'] as const).slice() : [];
  const free = run({ equal, equalPaths: [] });
  const tight = run({ equal, equalPaths: true });
  if (!free || !tight) throw new UserError('The model could not be estimated in every group. The groups may be too small, or the model too complex.', '无法在每一组里估计这个模型。可能是某组样本太小，或模型太复杂。');
  if (free.r.unidentified.length) throw new UserError('The model is not identified in every group.', '模型在某些组里不可识别。');
  const loose = factors ? run({ equal: [], equalPaths: [] }) : null;
  const { spec, r } = free;
  const diff = (f: FitIndices) => {
    const dChisq = Math.max(0, f.chisq - free.f.chisq);
    const dDf = f.df - free.f.df;
    return { dChisq, dDf, p: dDf > 0 ? pchisqUpper(dChisq, dDf) : null };
  };
  const list = paths.map((e): GroupPath => {
    const one = paths.length === 1 ? tight : run({ equal, equalPaths: [e.id] });
    const els = spec.elements.filter((x) => x.edge === e.id && x.mat === 'A');
    return {
      edge: e.id,
      from: els[0].rhs,
      to: els[0].lhs,
      est: labels.map((_, g) => {
        const x = els.find((y) => y.group === g)!;
        const b = x.par >= 0 ? r.theta[x.par] : x.value;
        const se = x.par >= 0 && r.vcov ? Math.sqrt(Math.max(0, r.vcov.a[x.par * spec.q + x.par])) : null;
        const full = r.states[g].full;
        return { b, se, p: se ? 2 * pnorm(-Math.abs(b / se)) : null, std: b * Math.sqrt(full.a[x.j * spec.t + x.j] / full.a[x.i * spec.t + x.i]) };
      }),
      ...(one ? diff(one.f) : { dChisq: NaN, dDf: 0, p: null }),
    };
  });
  if (labels.length > 2 && labels.length <= 6)
    for (const x of list) {
      if (x.p === null || x.p >= 0.05) continue;
      const pairs: { a: number; b: number; dChisq: number; p: number }[] = [];
      for (let a = 0; a < labels.length; a++)
        for (let b = a + 1; b < labels.length; b++) {
          const one = run({ equal, equalPaths: [], equalPair: { edge: x.edge, groups: [a, b] } });
          const d = one ? diff(one.f) : null;
          if (d?.p !== null && d) pairs.push({ a, b, dChisq: d.dChisq, p: d.p });
        }
      // Holm: the smallest p is multiplied by the number of tests, the next by one less …
      let top = 0;
      [...pairs].sort((q, r2) => q.p - r2.p).forEach((q, k) => (q.p = top = Math.min(1, Math.max(top, q.p * (pairs.length - k)))));
      x.pairs = pairs;
    }
  const metric = loose && { dCfi: (free.f.cfi ?? 1) - (loose.f.cfi ?? 1), dRmsea: (free.f.rmsea ?? 0) - (loose.f.rmsea ?? 0) };
  return {
    group,
    groups: sample.groups.map((g) => ({ value: g.label, n: g.n })),
    base: free.f,
    equal: { fit: tight.f, ...diff(tight.f) },
    paths: list,
    ...(metric ? { metric: { ...metric, holds: metric.dCfi >= -0.01 && metric.dRmsea <= 0.015 } } : {}),
    dropped: sample.dropped,
    ...(p.options.estimator === 'wlsmv' ? { asContinuous: true } : {}),
  };
}
