// Everything the user sees after fitting: estimates, fit indices, effects, modification indices, reliability, warnings.
import { UserError, type Model, type Options, type Project } from './model.ts';
import { verdicts } from './verdict.ts';
import { compile, type Element, type Op, type Spec } from './spec.ts';
import { makeSample, groupFromRows, suspectCodes, type GroupSample, type Sample } from './sample.ts';
import { fit, refit, evaluate, information, candidateScores, caseScores, implied, valueOf, weight, type FitResult, type GroupState } from './estimate.ts';
import { canBeOrdinal, categoriesOf, fitOrdinal, looksOrdinal, ordinalCandidates, prepare, testOrdinal, type OrdinalFit, type OrdinalModel, type OrdinalTest } from './wlsmv.ts';
import { kernel, type Freer } from './difference.ts';
import { mat, mul, transpose, inverse, chol, cholLogdet, spdInverse, pick, eigenSym, matVec, type Mat } from './linalg.ts';
import { pnorm, qnorm, pchisqUpper, pnchisqUpper } from './dist.ts';
import { evalExpr, parseExpr, exprNames } from './expr.ts';

export interface Note {
  level: 'error' | 'warn' | 'info';
  code: string;
  en: string;
  zh: string;
}
export interface Interval {
  lo: number;
  hi: number;
  /** Two-sided bootstrap p value (from the percentile distribution). */
  p?: number;
}
export interface Estimate {
  key: string;
  op: Op;
  lhs: string;
  rhs: string;
  edge: string;
  group: number;
  label?: string;
  free: boolean;
  auto?: boolean;
  est: number;
  se: number | null;
  z: number | null;
  p: number | null;
  lo: number | null;
  hi: number | null;
  std: number | null;
  stdSe: number | null;
  boot?: Interval;
  stdBoot?: Interval;
  /** Correlation (for covariances) is the standardised value. */
  role: 'loading' | 'regression' | 'covariance' | 'residualCov' | 'variance' | 'residual' | 'intercept' | 'mean';
}
export interface Effect {
  key: string;
  kind: 'direct' | 'indirect' | 'total' | 'specific' | 'defined';
  from: string;
  to: string;
  /** Variables along a specific indirect path, or the name of a defined parameter. */
  path?: string[];
  expr?: string;
  est: number;
  se: number | null;
  z: number | null;
  p: number | null;
  lo: number | null;
  hi: number | null;
  std: number | null;
  boot?: Interval;
  stdBoot?: Interval;
}
export interface FitIndices {
  chisq: number;
  df: number;
  p: number | null;
  chisqDf: number | null;
  baselineChisq: number;
  baselineDf: number;
  cfi: number | null;
  tli: number | null;
  nfi: number | null;
  ifi: number | null;
  rmsea: number | null;
  rmseaLo: number | null;
  rmseaHi: number | null;
  pclose: number | null;
  srmr: number;
  gfi: number | null;
  agfi: number | null;
  /** Not defined for WLSMV, which has no likelihood */
  logl: number | null;
  aic: number | null;
  bic: number | null;
  q: number;
  n: number;
  /** Satorra–Bentler versions; with a shift, the mean- and variance-adjusted ones of WLSMV */
  scaled?: { factor: number; shift?: number; chisq: number; p: number | null; cfi: number | null; tli: number | null; rmsea: number | null; rmseaLo: number | null; rmseaHi: number | null };
}
export interface ModIndex {
  op: Op;
  lhs: string;
  rhs: string;
  mi: number;
  epc: number;
  stdEpc: number;
}
export interface Reliability {
  factor: string;
  /** Items that load against the others; α, CR and AVE are calculated as if they had been reversed */
  reversed: string[];
  items: { name: string; std: number }[];
  alpha: number | null;
  cr: number | null;
  ave: number | null;
}
export interface Result {
  model: { id: string; name: string };
  estimator: Options['estimator'];
  likelihood: Options['likelihood'];
  ciLevel: number;
  n: number;
  total: number;
  dropped: number;
  /** Rows left out by hand */
  omitted?: number;
  missingCells: number;
  /** Rows used, when the analysis is limited to some of them: "gender = Female" */
  filter?: string;
  converged: boolean;
  iterations: number;
  notes: Note[];
  fit: FitIndices;
  estimates: Estimate[];
  r2: { name: string; r2: number }[];
  effects: Effect[];
  mi: ModIndex[];
  residuals: { names: string[]; cor: number[][] };
  reliability: Reliability[];
  /** Correlations among factors; √AVE on the diagonal */
  latentCor: { names: string[]; cor: number[][]; htmt: (number | null)[][] } | null;
  bootstrap?: { requested: number; used: number; seed: number };
  /** WLSMV: the ordinal variables with their thresholds, the correlations of the latent responses, and what was treated how */
  ordinal?: {
    variables: { name: string; categories: number[]; counts: number[]; thresholds: { est: number; se: number }[] }[];
    continuous: string[];
    covariates: string[];
    correlations: { names: string[]; cor: number[][] };
  };
  /** WLSMV: for the difference test against a nested model; left out of files */
  nest?: Freer & { moments: string[] };
}

const symGet = (m: Mat, i: number, j: number) => m.a[i * m.c + j];

// ---------- Saturated and independence models ----------

/** Maximum likelihood means and covariances from incomplete rows (EM algorithm). */
export function emMoments(gs: GroupSample, p: number): { mean: Float64Array; S: Mat; value: number } {
  let mean = gs.mean.slice();
  let S = mat(p, p);
  for (let i = 0; i < p; i++) S.a[i * p + i] = gs.S.a[i * p + i];
  const value = (mu: Float64Array, C: Mat) => {
    let v = 0;
    for (const pt of gs.patterns!) {
      const s = spdInverse(pick(C, pt.obs));
      if (!s) return NaN;
      const k = pt.obs.length;
      const d = pt.obs.map((o, i) => pt.mean[i] - mu[o]);
      let tr = 0;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) tr += s.inv.a[i * k + j] * (pt.S.a[j * k + i] + d[i] * d[j]);
      v += 0.5 * pt.n * (s.logdet + tr);
    }
    return v;
  };
  let last = value(mean, S);
  for (let it = 0; it < 5000; it++) {
    const T1 = new Float64Array(p);
    const T2 = mat(p, p);
    for (const pt of gs.patterns!) {
      const o = pt.obs;
      const k = o.length;
      const mis = Array.from({ length: p }, (_, i) => i).filter((i) => !o.includes(i));
      const inv = spdInverse(pick(S, o))!.inv;
      // Regression of everything on what was observed
      const R = mul(pick(S, Array.from({ length: p }, (_, i) => i), o), inv);
      const d = o.map((c, i) => pt.mean[i] - mean[c]);
      const e = matVec(R, d);
      for (let i = 0; i < p; i++) e[i] += mean[i];
      const RS = mul(R, pt.S);
      const C = mul(RS, transpose(R));
      for (let i = 0; i < p; i++) {
        T1[i] += pt.n * e[i];
        for (let j = 0; j < p; j++) T2.a[i * p + j] += pt.n * (C.a[i * p + j] + e[i] * e[j]);
      }
      if (mis.length) {
        const Smo = pick(S, mis, o);
        const adj = mul(mul(Smo, inv), transpose(Smo));
        for (let a = 0; a < mis.length; a++) for (let b = 0; b < mis.length; b++) T2.a[mis[a] * p + mis[b]] += pt.n * (S.a[mis[a] * p + mis[b]] - adj.a[a * mis.length + b]);
      }
      void k;
    }
    const n = gs.n;
    const mu = T1.map((v) => v / n);
    const C = mat(p, p);
    for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) C.a[i * p + j] = T2.a[i * p + j] / n - mu[i] * mu[j];
    for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) C.a[i * p + j] = C.a[j * p + i] = (C.a[i * p + j] + C.a[j * p + i]) / 2;
    const v = value(mu, C);
    mean = mu;
    S = C;
    if (Math.abs(last - v) < 1e-10 * Math.abs(v)) {
      last = v;
      break;
    }
    last = v;
  }
  return { mean, S, value: last };
}

function saturated(sample: Sample, wishart: boolean): { value: number; moments: { mean: Float64Array; S: Mat }[] } {
  let value = 0;
  const moments = sample.groups.map((g) => {
    if (g.patterns) {
      const e = emMoments(g, sample.p);
      value += e.value;
      return { mean: e.mean, S: e.S };
    }
    const l = chol(g.S, 1e-10);
    if (!l) throw new UserError('Some variables are exact combinations of others (for example a total score together with its items, or a duplicated column). Remove one of them from the model.', '有的变量是其他变量的精确组合（例如总分和它的各题同时出现，或有重复列）。请从模型中移除其中一个。');
    const k = wishart ? sample.p * Math.log(g.n / (g.n - 1)) : 0;
    value += 0.5 * weight(g, wishart) * (cholLogdet(l) + k + sample.p);
    return { mean: g.mean, S: g.S };
  });
  return { value, moments };
}

/** Independence model. lavaan lets observed predictors covary in it; Amos does not. */
function independence(sample: Sample, exo: number[], wishart: boolean): { value: number; df: number } {
  const p = sample.p;
  const free = wishart ? [] : exo;
  let value = 0;
  for (const g of sample.groups) {
    const rest = Array.from({ length: p }, (_, i) => i).filter((i) => !free.includes(i));
    if (!g.patterns) {
      const n = weight(g, wishart);
      const k = wishart ? Math.log(g.n / (g.n - 1)) : 0;
      for (const i of rest) value += 0.5 * n * (Math.log(g.S.a[i * p + i]) + k + 1);
      if (free.length) value += 0.5 * n * (cholLogdet(chol(pick(g.S, free))!) + free.length);
    } else {
      const col = (c: number[]) => {
        const rows = new Float64Array(g.rows!.length / p * c.length);
        const n = g.rows!.length / p;
        for (let r = 0; r < n; r++) c.forEach((x, j) => (rows[r * c.length + j] = g.rows![r * p + x]));
        return groupFromRows('', rows, n, c.length, true);
      };
      for (const i of rest) {
        const s = col([i]);
        value += 0.5 * s.n * (Math.log(s.S.a[0]) + 1);
      }
      if (free.length) value += emMoments(col(free), free.length).value;
    }
  }
  const df = (p * (p - 1)) / 2 - (free.length * (free.length - 1)) / 2;
  return { value, df: df * sample.groups.length };
}

// ---------- Fit indices ----------

function rmseaOf(chisq: number, df: number, n: number, G: number) {
  if (df <= 0) return { v: 0, lo: 0, hi: 0, pclose: null as number | null };
  const v = Math.sqrt(Math.max(chisq - df, 0) / (n * df)) * Math.sqrt(G);
  // Noncentrality at which the observed χ² sits at the given upper-tail probability
  const ncpAt = (target: number) => {
    if (pchisqUpper(chisq, df) >= target) return 0;
    let lo = 0;
    let hi = Math.max(chisq * 2, 10);
    while (pnchisqUpper(chisq, df, hi) < target && hi < 1e7) hi *= 2;
    for (let k = 0; k < 100; k++) {
      const m = (lo + hi) / 2;
      if (pnchisqUpper(chisq, df, m) < target) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  const f = (l: number) => Math.sqrt(l / (n * df)) * Math.sqrt(G);
  const pclose = pnchisqUpper(chisq, df, (n * df * 0.05 ** 2) / G);
  return { v, lo: f(ncpAt(0.05)), hi: f(ncpAt(0.95)), pclose };
}

function srmrOf(spec: Spec, states: GroupState[], sat: { mean: Float64Array; S: Mat }[], sample: Sample, wishart: boolean): number {
  const p = spec.p;
  let total = 0;
  sample.groups.forEach((g, gi) => {
    const S = sat[gi].S;
    const k = wishart ? g.n / (g.n - 1) : 1;
    let s = 0;
    for (let i = 0; i < p; i++)
      for (let j = 0; j <= i; j++) {
        const sc = Math.sqrt(S.a[i * p + i] * S.a[j * p + j]) * k;
        s += ((S.a[i * p + j] * k - states[gi].Sigma.a[i * p + j]) / sc) ** 2;
      }
    let e = (p * (p + 1)) / 2;
    if (spec.means) {
      for (let i = 0; i < p; i++) s += (sat[gi].mean[i] - states[gi].mu[i]) ** 2 / S.a[i * p + i];
      e += p;
    }
    total += (g.n / sample.n) * Math.sqrt(s / e);
  });
  return total;
}

export function fitIndices(spec: Spec, sample: Sample, r: FitResult, wishart: boolean): { fit: FitIndices; sat: { mean: Float64Array; S: Mat }[] } {
  const p = spec.p;
  const G = spec.nGroups;
  const sat = saturated(sample, wishart);
  const exo = Array.from({ length: p }, (_, i) => i).filter((i) => !spec.endo.has(i));
  const base = independence(sample, exo, wishart);
  const N = sample.groups.reduce((a, g) => a + weight(g, wishart), 0);
  const chisq = Math.max(0, 2 * (r.objective - sat.value));
  const mom = ((p * (p + 1)) / 2 + (spec.means ? p : 0)) * G;
  const df = mom - spec.q;
  const b = Math.max(0, 2 * (base.value - sat.value));
  const bdf = base.df;
  const test = df > 0;
  const d = Math.max(chisq - df, 0);
  const db = Math.max(b - bdf, 0);
  const cfi = db > 0 || d > 0 ? 1 - d / Math.max(db, d) : 1;
  const tli = bdf > 0 && df > 0 && b / bdf !== 1 ? (b / bdf - chisq / df) / (b / bdf - 1) : null;
  const rm = rmseaOf(chisq, df, N, G);
  let gfi: number | null = null;
  if (!sample.groups.some((g) => g.patterns)) {
    let num = 0;
    let den = 0;
    sample.groups.forEach((g, gi) => {
      const inv = spdInverse(r.states[gi].Sigma)!.inv;
      const k = wishart ? g.n / (g.n - 1) : 1;
      const M = mul(inv, g.S);
      const n = weight(g, wishart);
      let a = 0;
      let c = 0;
      for (let i = 0; i < p; i++)
        for (let j = 0; j < p; j++) {
          const x = M.a[i * p + j] * k;
          const y = M.a[j * p + i] * k;
          c += x * y;
          a += (x - (i === j ? 1 : 0)) * (y - (i === j ? 1 : 0));
        }
      num += n * a;
      den += n * c;
    });
    gfi = 1 - num / den;
  }
  const Nraw = sample.n;
  const cells = sample.groups.reduce((s, g) => s + (g.patterns ? g.patterns.reduce((x, pt) => x + pt.n * pt.obs.length, 0) : g.n * p), 0);
  // The log-likelihood always uses N, so AIC and BIC compare across the two χ² conventions
  let logl = -r.objective - (cells * Math.log(2 * Math.PI)) / 2;
  if (wishart) {
    logl = 0;
    sample.groups.forEach((g, gi) => {
      const s = spdInverse(r.states[gi].Sigma)!;
      const M = mul(s.inv, g.S);
      let tr = 0;
      for (let i = 0; i < p; i++) tr += M.a[i * p + i];
      logl -= 0.5 * g.n * (p * Math.log(2 * Math.PI) + s.logdet + tr);
    });
  }
  const f: FitIndices = {
    chisq,
    df,
    p: test ? pchisqUpper(chisq, df) : null,
    chisqDf: test ? chisq / df : null,
    baselineChisq: b,
    baselineDf: bdf,
    cfi: test ? cfi : null,
    tli: test ? tli : null,
    nfi: test && b > 0 ? 1 - chisq / b : null,
    ifi: test && b - df > 0 ? (b - chisq) / (b - df) : null,
    rmsea: test ? rm.v : null,
    rmseaLo: test ? rm.lo : null,
    rmseaHi: test ? rm.hi : null,
    pclose: test ? rm.pclose : null,
    srmr: srmrOf(spec, r.states, sat.moments, sample, wishart),
    gfi: test ? gfi : null,
    agfi: test && gfi !== null ? 1 - ((p * (p + 1)) / 2 / df) * G * (1 - gfi) : null,
    logl,
    aic: -2 * logl + 2 * spec.q,
    bic: -2 * logl + spec.q * Math.log(Nraw),
    q: spec.q,
    n: Nraw,
  };
  return { fit: f, sat: sat.moments };
}

/** Satorra–Bentler scaling factor, robust covariance of the estimates, and scaled indices. */
function robust(spec: Spec, sample: Sample, r: FitResult, f: FitIndices): { vcov: Mat; scaled: FitIndices['scaled'] } | null {
  if (!r.vcov) return null;
  const ev = evaluate(spec, sample, r.theta)!;
  const { J, trVG } = caseScores(spec, sample, ev);
  const V = r.vcov;
  const VJ = mul(V, J);
  let sub = 0;
  for (let i = 0; i < spec.q; i++) sub += VJ.a[i * spec.q + i];
  const vcov = mul(VJ, V);
  if (f.df <= 0) return { vcov, scaled: undefined };
  // tr(UΓ) = tr(VΓ) − tr(I⁻¹ Δ'VΓVΔ)
  const c = (trVG / sample.n - sub) / f.df;
  // Independence model: variances (and covariances of observed predictors) are free
  const exo = Array.from({ length: spec.p }, (_, i) => i).filter((i) => !spec.endo.has(i));
  const bs = baselineSpec(spec, exo);
  const br = fit(bs, sample)!;
  const bev = evaluate(bs, sample, br.theta)!;
  const bc = caseScores(bs, sample, bev);
  const BJ = mul(br.vcov!, bc.J);
  let bsub = 0;
  for (let i = 0; i < bs.q; i++) bsub += BJ.a[i * bs.q + i];
  const cb = (bc.trVG / sample.n - bsub) / f.baselineDf;
  const X = f.chisq;
  const Xs = X / c;
  const N = sample.n;
  const G = spec.nGroups;
  const d = Math.max(X - c * f.df, 0);
  const db = Math.max(f.baselineChisq - cb * f.baselineDf, 0);
  const s = rmseaOf(Xs, f.df, N, G);
  const rc = Math.sqrt(c);
  return {
    vcov,
    scaled: {
      factor: c,
      chisq: Xs,
      p: pchisqUpper(Xs, f.df),
      cfi: db > 0 || d > 0 ? 1 - d / Math.max(d, db) : 1,
      tli: 1 - ((X - c * f.df) * f.baselineDf) / ((f.baselineChisq - cb * f.baselineDf) * f.df),
      rmsea: s.v * rc,
      rmseaLo: s.lo * rc,
      rmseaHi: s.hi * rc,
    },
  };
}

function baselineSpec(spec: Spec, exo: number[]): Spec {
  const elements: Element[] = [];
  let q = 0;
  const parNames: string[] = [];
  for (let g = 0; g < spec.nGroups; g++) {
    for (let i = 0; i < spec.p; i++) {
      elements.push({ mat: 'S', i, j: i, group: g, par: q++, value: 0, op: '~~', lhs: spec.names[i], rhs: spec.names[i], edge: '' });
      parNames.push('');
    }
    for (let a = 0; a < exo.length; a++)
      for (let b = 0; b < a; b++) {
        elements.push({ mat: 'S', i: Math.max(exo[a], exo[b]), j: Math.min(exo[a], exo[b]), group: g, par: q++, value: 0, op: '~~', lhs: '', rhs: '', edge: '' });
        parNames.push('');
      }
  }
  return { ...spec, t: spec.p, names: spec.names.slice(0, spec.p), nodeIds: spec.nodeIds.slice(0, spec.p), elements, q, parNames, parLabels: [], means: false, endo: new Set(), latent: new Set(), indicators: new Set() };
}

// ---------- Derived quantities: standardised values, effects, defined parameters ----------

interface DerivedPlan {
  /** What each number in the vector is. */
  items: { type: 'std'; el: number }[];
  effects: Omit<Effect, 'est' | 'se' | 'z' | 'p' | 'lo' | 'hi' | 'std'>[];
  compute: (theta: ArrayLike<number>, states: GroupState[]) => Float64Array;
}

function structuralPaths(spec: Spec): { from: number; to: number; path: number[] }[] | null {
  const adj = new Map<number, number[]>();
  for (const e of spec.elements) {
    if (e.group || e.mat !== 'A' || spec.indicators.has(e.i)) continue;
    if (!adj.has(e.j)) adj.set(e.j, []);
    adj.get(e.j)!.push(e.i);
  }
  const out: { from: number; to: number; path: number[] }[] = [];
  let cyclic = false;
  const walk = (path: number[]) => {
    if (out.length > 400) return;
    for (const n of adj.get(path[path.length - 1]) ?? []) {
      if (path.includes(n)) {
        cyclic = true;
        continue;
      }
      const p2 = [...path, n];
      if (p2.length > 2) out.push({ from: p2[0], to: n, path: p2 });
      walk(p2);
    }
  };
  for (const s of adj.keys()) walk([s]);
  return cyclic ? null : out;
}

function planDerived(spec: Spec, m: Model): DerivedPlan {
  const { t } = spec;
  const G = spec.nGroups;
  const items = spec.elements.map((_, el) => ({ type: 'std' as const, el }));
  const effects: DerivedPlan['effects'] = [];
  const parts: ((A: Mat, st: GroupState, sd: number[]) => [number, number])[] = [];
  if (G === 1) {
    const secondOrder = new Set(spec.elements.filter((e) => e.mat === 'A' && e.op === '=~').map((e) => e.i));
    const nodes = Array.from({ length: t }, (_, i) => i).filter((i) => !spec.indicators.has(i));
    const paths = structuralPaths(spec);
    const reach = new Set<string>();
    // Reachability through at least one intermediate variable
    const adj = new Map<number, Set<number>>();
    for (const e of spec.elements) if (e.mat === 'A' && !spec.indicators.has(e.i)) (adj.get(e.j) ?? adj.set(e.j, new Set()).get(e.j)!).add(e.i);
    for (const s of nodes) {
      const seen = new Set<number>();
      const q = [...(adj.get(s) ?? [])];
      while (q.length) {
        const x = q.pop()!;
        for (const y of adj.get(x) ?? []) {
          if (y !== s || paths === null) reach.add(`${s}>${y}`);
          if (!seen.has(y)) (seen.add(y), q.push(y));
        }
      }
    }
    for (const a of nodes)
      for (const b of nodes) {
        if (a === b || !reach.has(`${a}>${b}`)) continue;
        // A second-order factor's effects on what its factors predict are of interest; on its own factors they are loadings
        void secondOrder;
        const direct = adj.get(a)?.has(b);
        const push = (kind: Effect['kind'], f: (A: Mat, st: GroupState) => number, path?: string[]) => {
          effects.push({ key: `${kind}:${a}>${b}${path ? ':' + path.join('>') : ''}`, kind, from: spec.names[a], to: spec.names[b], ...(path ? { path } : {}) });
          parts.push((A, st, sd) => {
            const v = f(A, st);
            return [v, (v * sd[a]) / sd[b]];
          });
        };
        if (direct) push('direct', (A) => symGet(A, b, a));
        push('indirect', (A, st) => symGet(st.B, b, a) - symGet(A, b, a));
        push('total', (_A, st) => symGet(st.B, b, a));
        const own = (paths ?? []).filter((x) => x.from === a && x.to === b);
        if (own.length > 1 || (own.length === 1 && own[0].path.length > 2))
          for (const o of own)
            push(
              'specific',
              (A) => {
                let v = 1;
                for (let k = 1; k < o.path.length; k++) v *= symGet(A, o.path[k], o.path[k - 1]);
                return v;
              },
              o.path.map((i) => spec.names[i]),
            );
      }
  }
  // Defined parameters
  const labels = new Map<string, number>();
  spec.parLabels.forEach((l, i) => l && labels.set(l, i));
  const fixedLabels = new Map<string, number>();
  // Also the arrow that sets a factor's scale, which is held at 1
  for (const e of m.edges) {
    const x = e.label && spec.elements.find((y) => y.edge === e.id && y.par < 0);
    if (x) fixedLabels.set(e.label!, x.value);
  }
  const defs = m.defined.map((d) => ({ d, e: parseExpr(d.expr) }));
  const known = new Set<string>([...labels.keys(), ...fixedLabels.keys()]);
  for (const { d, e } of defs) {
    for (const n of exprNames(e))
      if (!known.has(n))
        throw new UserError(
          `The defined parameter “${d.name}” uses “${n}”, which is not a label in the model. Labels: ${[...known].join(', ') || 'none'}. Give the arrow a label first.`,
          `自定义参数“${d.name}”用到了“${n}”，但模型里没有这个标签。现有标签：${[...known].join('、') || '无'}。请先给对应的箭头加标签。`,
        );
    known.add(d.name);
    effects.push({ key: `def:${d.id}`, kind: 'defined', from: '', to: '', path: [d.name], expr: d.expr });
  }
  const nEff = parts.length;
  const compute = (theta: ArrayLike<number>, states: GroupState[]) => {
    const out = new Float64Array(items.length + 2 * (nEff + defs.length));
    const sds = states.map((st) => Array.from({ length: t }, (_, i) => Math.sqrt(st.full.a[i * t + i])));
    const resid = states.map(() => new Float64Array(t).fill(NaN));
    for (const e of spec.elements) if (e.mat === 'S' && e.i === e.j) resid[e.group][e.i] = valueOf(spec, e, theta, states[e.group]);
    spec.elements.forEach((e, k) => {
      const v = valueOf(spec, e, theta, states[e.group]);
      const sd = sds[e.group];
      if (e.mat === 'A') out[k] = (v * sd[e.j]) / sd[e.i];
      else if (e.mat === 'M') out[k] = v / sd[e.i];
      else if (e.i === e.j) out[k] = v / sd[e.i] ** 2;
      else out[k] = v / Math.sqrt(resid[e.group][e.i] * resid[e.group][e.j]);
    });
    const A = mat(t, t);
    for (const e of spec.elements) if (e.group === 0 && e.mat === 'A') A.a[e.i * t + e.j] = e.par >= 0 ? theta[e.par] : e.value;
    let at = items.length;
    parts.forEach((f) => {
      const [v, s] = f(A, states[0], sds[0]);
      out[at++] = v;
      out[at++] = s;
    });
    // Standardised versions of defined parameters use the standardised value of every labelled path
    const vals = new Map<string, number>();
    const stds = new Map<string, number>();
    for (const [l, i] of labels) {
      vals.set(l, theta[i]);
      stds.set(l, out[spec.elements.findIndex((e) => e.par === i)]);
    }
    for (const [l, v] of fixedLabels) (vals.set(l, v), stds.set(l, out[spec.elements.findIndex((e) => e.edge && m.edges.find((x) => x.id === e.edge)?.label === l)]));
    for (const { d, e } of defs) {
      const v = evalExpr(e, (n) => vals.get(n)!);
      const s = evalExpr(e, (n) => stds.get(n)!);
      vals.set(d.name, v);
      stds.set(d.name, s);
      out[at++] = v;
      out[at++] = s;
    }
    return out;
  };
  return { items, effects, compute };
}

/** Standard errors of derived quantities by the delta method (numerical derivatives). */
function deltaSe(spec: Spec, theta: Float64Array, V: Mat, plan: DerivedPlan, k: number): Float64Array {
  const q = spec.q;
  const J = mat(k, q);
  for (let j = 0; j < q; j++) {
    const h = 1e-5 * Math.max(Math.abs(theta[j]), 0.1);
    const up = theta.slice();
    const dn = theta.slice();
    up[j] += h;
    dn[j] -= h;
    const su = Array.from({ length: spec.nGroups }, (_, g) => implied(spec, up, g)!);
    const sd = Array.from({ length: spec.nGroups }, (_, g) => implied(spec, dn, g)!);
    const a = plan.compute(up, su);
    const b = plan.compute(dn, sd);
    for (let i = 0; i < k; i++) J.a[i * q + j] = (a[i] - b[i]) / (2 * h);
  }
  const JV = mul(J, V);
  const out = new Float64Array(k);
  for (let i = 0; i < k; i++) {
    let s = 0;
    for (let j = 0; j < q; j++) s += JV.a[i * q + j] * J.a[i * q + j];
    out[i] = Math.sqrt(Math.max(0, s));
  }
  return out;
}

// ---------- Bootstrap ----------

/** Small fast generator (mulberry32): the same seed gives the same intervals. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quantile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  const h = (n - 1) * Math.min(1, Math.max(0, p));
  const i = Math.floor(h);
  return i + 1 < n ? sorted[i] + (h - i) * (sorted[i + 1] - sorted[i]) : sorted[n - 1];
}

/** Bias-corrected percentile interval, and a two-sided p value from the share of resamples beyond zero. */
function bcInterval(values: number[], est: number, level: number): Interval {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = v.length;
  if (n < 20) return { lo: NaN, hi: NaN };
  let below = 0;
  let neg = 0;
  let zero = 0;
  for (const x of v) {
    if (x < est) below++;
    if (x < 0) neg++;
    else if (x === 0) zero++;
  }
  const z0 = qnorm(Math.min(1 - 0.5 / n, Math.max(0.5 / n, below / n)));
  const a = (1 - level) / 2;
  const lo = quantile(v, pnorm(2 * z0 + qnorm(a)));
  const hi = quantile(v, pnorm(2 * z0 + qnorm(1 - a)));
  const share = (neg + zero / 2) / n;
  const p = Math.min(1, 2 * Math.max(1 / (n + 1), Math.min(share, 1 - share)));
  return { lo, hi, p };
}

/** One resample with WLSMV; null when it cannot be estimated (a category that nobody chose, for example). */
function again(om: OrdinalModel, sample: Sample, start: Float64Array) {
  try {
    const f = fitOrdinal(prepare(om.spec, sample, new Set(om.spec.unit), om), { start, light: true });
    return f?.converged ? f : null;
  } catch {
    return null;
  }
}

function bootstrap(spec: Spec, sample: Sample, r: FitResult, plan: DerivedPlan, o: Options, onProgress?: (done: number, of: number) => void, om?: OrdinalModel) {
  const k = spec.q + plan.compute(r.theta, r.states).length;
  const draws: number[][] = Array.from({ length: k }, () => []);
  const rand = rng(o.seed);
  // Each resample is refitted from the original solution and its curvature
  const H0 = r.vcov!;
  let used = 0;
  const p = sample.p;
  for (let b = 0; b < o.bootstrap; b++) {
    const groups = sample.groups.map((g) => {
      const n = g.rows!.length / p;
      const rows = new Float64Array(n * p);
      for (let i = 0; i < n; i++) {
        const s = Math.floor(rand() * n) * p;
        for (let j = 0; j < p; j++) rows[i * p + j] = g.rows![s + j];
      }
      return groupFromRows(g.label, rows, n, p, !!g.patterns);
    });
    const f = om ? again(om, { ...sample, groups }, r.theta) : refit(spec, { ...sample, groups }, r.theta, H0, o.likelihood === 'wishart' && o.estimator === 'ml');
    if (f) {
      used++;
      f.theta.forEach((v, i) => draws[i].push(v));
      plan.compute(f.theta, f.states).forEach((v, i) => draws[spec.q + i].push(v));
    }
    if (onProgress && (b + 1) % 50 === 0) onProgress(b + 1, o.bootstrap);
  }
  return { draws, used };
}

// ---------- Modification indices ----------

export function modIndices(spec: Spec, sample: Sample, r: FitResult, wishart: boolean, ord?: { om: OrdinalModel; fit: OrdinalFit }): ModIndex[] {
  if (!r.vcov || spec.nGroups > 1) return [];
  const { p, t } = spec;
  const has = new Set(spec.elements.map((e) => `${e.mat}${e.i},${e.j}`));
  const cands: Element[] = [];
  const n = spec.names;
  const base = { group: 0, par: -1, value: 0, edge: '' };
  // Zero covariances: among residuals, and among exogenous variables that were fixed
  for (let i = 0; i < t; i++)
    for (let j = 0; j < i; j++) {
      if (has.has(`S${i},${j}`)) continue;
      // Covariates are given; nothing about them is estimated
      if (spec.given?.has(i) || spec.given?.has(j)) continue;
      const ei = spec.endo.has(i);
      const ej = spec.endo.has(j);
      const ii = spec.indicators.has(i);
      const ij = spec.indicators.has(j);
      // Within the same role only: an indicator's residual with another indicator's, a structural residual with another
      if (ei !== ej || ii !== ij) continue;
      const link = has.has(`A${i},${j}`) || has.has(`A${j},${i}`);
      if (link) continue;
      cands.push({ ...base, mat: 'S', i, j, op: '~~', lhs: n[j], rhs: n[i] });
    }
  for (const l of spec.latent) for (const x of spec.indicators) if (!has.has(`A${x},${l}`)) cands.push({ ...base, mat: 'A', i: x, j: l, op: '=~', lhs: n[l], rhs: n[x] });
  // Missing arrows between structural variables
  const struct = Array.from({ length: t }, (_, i) => i).filter((i) => !spec.indicators.has(i));
  for (const b of struct) for (const a of struct) if (a !== b && spec.endo.has(b) && !has.has(`A${b},${a}`) && !has.has(`A${a},${b}`)) cands.push({ ...base, mat: 'A', i: b, j: a, op: '~', lhs: n[b], rhs: n[a] });
  if (!cands.length) return [];
  const ev = ord ? null : evaluate(spec, sample, r.theta, wishart)!;
  const sc = ord ? ordinalCandidates(ord.om, ord.fit, cands) : candidateScores(spec, ev!, 0, cands);
  const V = r.vcov;
  const st = r.states[0];
  const sdAll = Array.from({ length: t }, (_, i) => Math.sqrt(st.full.a[i * t + i]));
  const resid = new Float64Array(t).fill(NaN);
  for (const e of spec.elements) if (e.mat === 'S' && e.i === e.j) resid[e.i] = valueOf(spec, e, r.theta, st);
  void p;
  const out: ModIndex[] = [];
  // Score, own and cross information here are expected ones, so the free parameters need the expected inverse too
  const Vexp = ord ? { ...ord.fit.bread!, a: ord.fit.bread!.a.map((v) => v / (sample.n - 1)) } : sample.groups[0].patterns ? (inverse(information(spec, ev!)) ?? V) : V;
  cands.forEach((e, k) => {
    const Vx = matVec(Vexp, sc[k].cross);
    let red = 0;
    for (let i = 0; i < spec.q; i++) red += Vx[i] * sc[k].cross[i];
    const v = sc[k].own - red;
    if (!(v > 1e-8 * sc[k].own)) return;
    const mi = sc[k].score ** 2 / v;
    const epc = sc[k].score / v;
    const stdEpc = e.mat === 'A' ? (epc * sdAll[e.j]) / sdAll[e.i] : epc / Math.sqrt(resid[e.i] * resid[e.j]);
    if (Number.isFinite(mi)) out.push({ op: e.op, lhs: e.lhs, rhs: e.rhs, mi, epc, stdEpc });
  });
  return out.sort((a, b) => b.mi - a.mi);
}

// ---------- Reliability and validity ----------

function reliabilityOf(spec: Spec, sample: Sample, stdOf: (i: number, j: number) => number | null, S: Mat): Reliability[] {
  const out: Reliability[] = [];
  for (const l of spec.latent) {
    const items = spec.elements.filter((e) => e.group === 0 && e.mat === 'A' && e.j === l && e.op === '=~').map((e) => ({ i: e.i, std: stdOf(e.i, l)! }));
    if (!items.length) continue;
    const obs = items.every((x) => x.i < spec.p);
    const k = items.length;
    const L = items.reduce((s, x) => s + x.std, 0);
    const E = items.reduce((s, x) => s + (1 - x.std ** 2), 0);
    let alpha: number | null = null;
    if (obs && k > 1) {
      // Items that load negatively are reversed, as they would be in a scale score
      let v = 0;
      let tot = 0;
      for (const a of items)
        for (const b of items) {
          const c = S.a[a.i * spec.p + b.i] * Math.sign(a.std || 1) * Math.sign(b.std || 1);
          tot += c;
          if (a === b) v += c;
        }
      alpha = (k / (k - 1)) * (1 - v / tot);
    }
    const La = items.reduce((s, x) => s + Math.abs(x.std), 0);
    void L;
    const plus = items.filter((x) => x.std >= 0).length;
    const reversed = items.filter((x) => (plus * 2 >= k ? x.std < 0 : x.std >= 0)).map((x) => spec.names[x.i]);
    out.push({ factor: spec.names[l], reversed, items: items.map((x) => ({ name: spec.names[x.i], std: x.std })), alpha, cr: k > 1 && E > 0 ? La ** 2 / (La ** 2 + E) : null, ave: k > 1 ? items.reduce((s, x) => s + x.std ** 2, 0) / k : null });
  }
  void sample;
  return out;
}

function latentCorrelations(spec: Spec, st: GroupState, rel: Reliability[], S: Mat): Result['latentCor'] {
  const ids = rel.filter((r) => r.ave !== null).map((r) => spec.names.indexOf(r.factor));
  if (ids.length < 2) return null;
  const t = spec.t;
  const cor = ids.map((a) => ids.map((b) => (a === b ? Math.sqrt(rel.find((r) => r.factor === spec.names[a])!.ave!) : st.full.a[a * t + b] / Math.sqrt(st.full.a[a * t + a] * st.full.a[b * t + b]))));
  const p = spec.p;
  const r = (i: number, j: number) => Math.abs(S.a[i * p + j] / Math.sqrt(S.a[i * p + i] * S.a[j * p + j]));
  const items = ids.map((l) => spec.elements.filter((e) => e.group === 0 && e.mat === 'A' && e.j === l && e.op === '=~').map((e) => e.i));
  const within = (x: number[]) => {
    let s = 0;
    let c = 0;
    for (let i = 0; i < x.length; i++) for (let j = 0; j < i; j++) (s += r(x[i], x[j])), c++;
    return c ? s / c : NaN;
  };
  const htmt = ids.map((_, a) =>
    ids.map((_, b) => {
      if (a <= b || items[a].some((i) => i >= p) || items[b].some((i) => i >= p) || items[a].some((i) => items[b].includes(i))) return null;
      let s = 0;
      for (const i of items[a]) for (const j of items[b]) s += r(i, j);
      const v = s / (items[a].length * items[b].length) / Math.sqrt(within(items[a]) * within(items[b]));
      return Number.isFinite(v) ? v : null;
    }),
  );
  return { names: ids.map((i) => spec.names[i]), cor, htmt };
}

// ---------- Checks before fitting ----------

function precheck(spec: Spec, sample: Sample, moments?: number) {
  const p = spec.p;
  const mom = moments ?? ((p * (p + 1)) / 2 + (spec.means ? p : 0)) * spec.nGroups;
  if (spec.q > mom) {
    const en = `The model cannot be estimated: it has ${spec.q} free parameters but the data provide only ${mom} pieces of information (df = ${mom - spec.q}). Remove arrows or covariances, or fix some of them.`;
    const zh = `模型无法估计：有 ${spec.q} 个自由参数，但数据只提供 ${mom} 个信息（自由度 = ${mom - spec.q}）。请减少箭头或协方差，或把其中一些固定。`;
    throw new UserError(en, zh);
  }
  for (const l of spec.latent) {
    const out = spec.elements.filter((e) => e.group === 0 && e.mat === 'A' && e.j === l);
    const items = out.filter((e) => e.op === '=~');
    if (items.length === 1 && out.length === 1 && items[0].i < p) {
      const res = spec.elements.find((e) => e.group === 0 && e.mat === 'S' && e.i === items[0].i && e.j === items[0].i);
      if (spec.unit?.includes(items[0].i)) throw new UserError(`The factor “${spec.names[l]}” has a single indicator (${spec.names[items[0].i]}). Use that variable itself in the model instead of the factor, or add indicators.`, `潜变量“${spec.names[l]}”只有一个指标（${spec.names[items[0].i]}）。请在模型里直接使用这个变量，或增加指标。`);
      if (res && res.par >= 0) throw new UserError(`The factor “${spec.names[l]}” has a single indicator (${spec.names[items[0].i]}). Add indicators, or fix the indicator's residual variance (for example at 0).`, `潜变量“${spec.names[l]}”只有一个指标（${spec.names[items[0].i]}）。请增加指标，或把该指标的残差方差固定（例如固定为 0）。`);
    }
  }
  void sample;
}

// ---------- The analysis ----------

/** The value of a row filter, with its label from SPSS. */
export function filterLabel(d: Project['data'], f: NonNullable<Options['filter']>): string {
  return (d?.kind === 'raw' ? d.columns.find((c) => c.name === f.column)?.labels?.[String(f.value)] : undefined) ?? String(f.value);
}

function findLoop(spec: Spec): number[] | null {
  const next = new Map<number, number[]>();
  for (const e of spec.elements) if (e.mat === 'A' && e.group === 0) next.set(e.j, [...(next.get(e.j) ?? []), e.i]);
  const done = new Set<number>();
  const walk = (i: number, path: number[]): number[] | null => {
    if (path.includes(i)) return [...path.slice(path.indexOf(i)), i];
    if (done.has(i)) return null;
    for (const k of next.get(i) ?? []) {
      const l = walk(k, [...path, i]);
      if (l) return l;
    }
    done.add(i);
    return null;
  };
  for (let i = 0; i < spec.t; i++) {
    const l = walk(i, []);
    if (l) return l;
  }
  return null;
}

export interface AnalyzeOptions {
  onProgress?: (done: number, of: number) => void;
}

/** Which observed variables are ordinal: chosen by hand, or few whole numbers. Only variables with an incoming arrow can be. */
export function ordinalNames(p: Pick<Project, 'data' | 'options'>, m: Model): { name: string; ordinal: boolean; categories: number }[] {
  const d = p.data;
  if (d?.kind !== 'raw') return [];
  const endo = new Set(m.edges.filter((e) => e.kind !== 'cov').map((e) => e.to));
  return m.nodes.flatMap((n) => {
    const c = n.kind === 'observed' && endo.has(n.id) ? d.columns.find((x) => x.name === n.name) : undefined;
    if (!c) return [];
    const miss = new Set(d.missingCodes);
    const v = c.values.map((x) => (x === null || x === '' || Number.isNaN(Number(x)) || miss.has(Number(x)) ? NaN : Number(x)));
    const own = p.options.measure?.[n.name];
    return [{ name: n.name, ordinal: own ? own === 'ordinal' : looksOrdinal(v), categories: categoriesOf(v) }];
  });
}

/** Everything WLSMV needs before the shared part of the analysis. */
function ordinalAnalysis(p: Pick<Project, 'data' | 'options'>, m: Model, spec0: Spec, sample0: Sample) {
  const kinds = new Map(ordinalNames(p, m).map((x) => [x.name, x]));
  const ord = new Set(canBeOrdinal(spec0).filter((i) => kinds.get(spec0.names[i])?.ordinal));
  if (!ord.size) throw new UserError('None of the measured variables looks ordinal (few whole-number answers), so WLSMV has nothing to do. Use maximum likelihood, or mark the ordinal variables yourself.', '没有哪个被测变量像有序选项（取值是少数几个整数），用不上 WLSMV。请改用最大似然法，或自己指定哪些变量是有序的。');
  for (const i of ord) if (kinds.get(spec0.names[i])!.categories > 20) throw new UserError(`“${spec0.names[i]}” has more than 20 different values; treat it as continuous.`, `“${spec0.names[i]}”有 20 个以上不同取值，请把它当作连续变量。`);
  const om = prepare(spec0, sample0, ord);
  precheck(om.spec, om.sample, om.mom.items.length);
  const r = fitOrdinal(om);
  if (!r) throw new UserError('The model could not be started from these data. Check that the arrows make sense and that the answers vary enough.', '这个模型无法从当前数据开始估计。请检查箭头是否合理，以及回答是否有足够的差异。');
  const t = testOrdinal(om, r);
  return { om, r, t };
}

/** Fit indices of WLSMV. The uncorrected statistic is kept for reference; only the adjusted one follows a χ² distribution. */
function ordinalFit(om: OrdinalModel, t: OrdinalTest): FitIndices {
  // Thresholds and intercepts are parameters too, as lavaan and Mplus count them
  return adjustedFit(t, om.mom.n, 1, om.spec.q + om.mom.first.reduce((k, x) => k + x.length, 0));
}
export function adjustedFit(t: Omit<OrdinalTest, 'baselineFactor'>, N: number, G: number, q: number): FitIndices {
  const { df, baselineDf: bdf } = t;
  const test = df > 0;
  const idx = (X: number, B: number) => {
    const d = Math.max(X - df, 0);
    const db = Math.max(B - bdf, 0);
    return { cfi: db > 0 || d > 0 ? 1 - d / Math.max(db, d) : 1, tli: bdf > 0 && df > 0 && B !== bdf ? (B / bdf - X / df) / (B / bdf - 1) : null, rm: rmseaOf(X, df, N - G, G) };
  };
  const a = idx(t.chisq, t.baseline);
  const s = idx(t.scaled, t.baselineScaled);
  return {
    chisq: t.chisq, df, p: null, chisqDf: test ? t.chisq / df : null, baselineChisq: t.baseline, baselineDf: bdf,
    cfi: test ? a.cfi : null, tli: test ? a.tli : null, nfi: null, ifi: null,
    rmsea: test ? a.rm.v : null, rmseaLo: test ? a.rm.lo : null, rmseaHi: test ? a.rm.hi : null, pclose: null,
    srmr: t.srmr, gfi: null, agfi: null, logl: null, aic: null, bic: null,
    q, n: N,
    ...(test ? { scaled: { factor: t.factor, shift: t.shift, chisq: t.scaled, p: pchisqUpper(t.scaled, df), cfi: s.cfi, tli: s.tli, rmsea: s.rm.v, rmseaLo: s.rm.lo, rmseaHi: s.rm.hi } } : {}),
  };
}

export function analyze(p: Pick<Project, 'data' | 'options'>, m: Model, x: AnalyzeOptions = {}): Result {
  const o = p.options;
  const spec0 = compile(m, { scale: o.scale, means: o.estimator === 'fiml' });
  const sample0 = makeSample(p.data, spec0.names.slice(0, spec0.p), o);
  const ord = o.estimator === 'wlsmv' ? ordinalAnalysis(p, m, spec0, sample0) : null;
  const spec = ord ? ord.om.spec : spec0;
  const sample = ord ? ord.om.sample : sample0;
  const wishart = o.likelihood === 'wishart' && o.estimator === 'ml';
  if (!ord) {
    precheck(spec, sample);
    saturated(sample, wishart);
  }
  const r: FitResult | null = ord ? ord.r : fit(spec, sample, { wishart });
  if (!r) throw new UserError('The model could not be started from these data. Check that the variables are on similar scales and that the arrows make sense.', '这个模型无法从当前数据开始估计。请检查变量的量纲是否接近、箭头是否合理。');
  const notes: Note[] = [];
  const note = (level: Note['level'], code: string, en: string, zh: string) => notes.push({ level, code, en, zh });
  const { fit: f, sat } = ord ? { fit: ordinalFit(ord.om, ord.t), sat: [{ mean: sample.groups[0].mean, S: ord.om.S }] } : fitIndices(spec, sample, r, wishart);
  let V = r.vcov;
  if (r.unidentified.length) {
    const who = r.unidentified.slice(0, 6).map((i) => spec.parNames[i]);
    note('error', 'unidentified', `The model is not identified: the data cannot tell these parameters apart: ${who.join('; ')}. Standard errors are not available. Fix one of them, or simplify that part of the model.`, `模型不可识别：数据无法区分这些参数：${who.join('；')}。因此没有标准误。请固定其中一个，或简化模型的这一部分。`);
  }
  if (!r.converged) note('error', 'nonconverged', `Estimation did not converge after ${r.iterations} iterations. The numbers below are not usable. Common causes: too few cases, a misspecified model, or indicators that hardly correlate.`, `估计在 ${r.iterations} 次迭代后仍未收敛，下面的数字不能使用。常见原因：样本太小、模型设定有误，或指标之间几乎不相关。`);
  if (o.estimator === 'mlm') {
    const rb = robust(spec, sample, r, f);
    if (rb) {
      V = rb.vcov;
      f.scaled = rb.scaled;
    }
  }

  // Estimates
  const plan = planDerived(spec, m);
  const derived = plan.compute(r.theta, r.states);
  const dse = V && r.converged ? deltaSe(spec, r.theta, V, plan, derived.length) : null;
  const zc = qnorm(1 - (1 - o.ciLevel) / 2);
  const boot = o.bootstrap > 0 && r.converged && !r.unidentified.length && sample.groups.every((g) => g.rows) ? bootstrap(spec, sample, r, plan, o, x.onProgress, ord?.om) : null;
  if (o.bootstrap > 0 && !sample.groups.every((g) => g.rows)) note('warn', 'noboot', 'Bootstrap intervals need raw data; a covariance matrix is not enough.', '自助法（Bootstrap）区间需要原始数据，只有协方差矩阵不行。');
  const ci = (i: number, est: number) => (boot ? bcInterval(boot.draws[i], est, o.ciLevel) : undefined);
  const wald = (est: number, se: number | null) => {
    const ok = se !== null && se > 0 && Number.isFinite(se);
    const z = ok ? est / se! : null;
    return { est, se: ok ? se : null, z, p: z === null ? null : 2 * pnorm(-Math.abs(z)), lo: ok ? est - zc * se! : null, hi: ok ? est + zc * se! : null };
  };
  const estimates: Estimate[] = spec.elements.map((e, k) => {
    const est = valueOf(spec, e, r.theta, r.states[e.group]);
    const se = e.par >= 0 && V ? Math.sqrt(Math.max(0, V.a[e.par * spec.q + e.par])) : null;
    const std = derived[k];
    const endoI = spec.endo.has(e.i);
    const role: Estimate['role'] =
      e.mat === 'M' ? (e.i < spec.p ? 'intercept' : 'mean') : e.mat === 'A' ? (e.op === '=~' ? 'loading' : 'regression') : e.i === e.j ? (endoI ? 'residual' : 'variance') : endoI || spec.endo.has(e.j) ? 'residualCov' : 'covariance';
    return {
      key: `${e.mat}${e.i},${e.j}`,
      op: e.op,
      lhs: e.lhs,
      rhs: e.rhs,
      edge: e.edge,
      group: e.group,
      ...(e.label ? { label: e.label } : {}),
      ...(e.auto ? { auto: true } : {}),
      free: e.par >= 0,
      ...wald(est, se),
      std: Number.isFinite(std) ? std : null,
      stdSe: dse && Number.isFinite(dse[k]) ? dse[k] : null,
      ...(boot && e.par >= 0 ? { boot: ci(e.par, est) } : {}),
      ...(boot ? { stdBoot: ci(spec.q + k, std) } : {}),
      role,
    };
  });
  const E0 = spec.elements.length;
  const effects: Effect[] = plan.effects.map((e, k) => {
    const a = E0 + 2 * k;
    return {
      ...e,
      ...wald(derived[a], dse ? dse[a] : null),
      std: Number.isFinite(derived[a + 1]) ? derived[a + 1] : null,
      ...(boot ? { boot: ci(spec.q + a, derived[a]), stdBoot: ci(spec.q + a + 1, derived[a + 1]) } : {}),
    };
  });
  const st = r.states[0];
  const t = spec.t;
  const r2 = [...spec.endo].sort((a, b) => a - b).map((i) => {
    const s = estimates.find((e) => e.key === `S${i},${i}`)!;
    return { name: spec.names[i], r2: 1 - s.est / st.full.a[i * t + i] };
  });
  const S = sat[0].S;
  const pp = spec.p;
  const cor = Array.from({ length: pp }, (_, i) =>
    Array.from({ length: pp }, (_, j) => S.a[i * pp + j] / Math.sqrt(S.a[i * pp + i] * S.a[j * pp + j]) - st.Sigma.a[i * pp + j] / Math.sqrt(st.Sigma.a[i * pp + i] * st.Sigma.a[j * pp + j])),
  );
  const stdOf = (i: number, j: number) => estimates.find((e) => e.key === `A${i},${j}`)?.std ?? null;
  const reliability = reliabilityOf(spec, sample, stdOf, S);
  const mi = r.converged && f.df > 0 ? modIndices(spec, sample, r, wishart, ord ? { om: ord.om, fit: ord.r } : undefined) : [];

  // Warnings about the solution and the data
  const neg = estimates.filter((e) => (e.role === 'variance' || e.role === 'residual') && e.est < 0);
  if (neg.length) note('warn', 'heywood', `Negative variance for ${neg.map((e) => e.lhs).join(', ')} (a Heywood case). The solution is not admissible: often a sign of too few cases or indicators, or a misspecified model.`, `${neg.map((e) => e.lhs).join('、')} 的方差估计为负（Heywood 现象），这个解不可接受。常见原因是样本或指标太少，或模型设定有误。`);
  const lat = [...spec.latent];
  if (lat.length > 1 && !neg.length && r.converged) {
    const vals = eigenSym(pick(st.full, lat)).values;
    const high: string[] = [];
    for (let a = 0; a < lat.length; a++) for (let b = 0; b < a; b++) {
      const c = st.full.a[lat[a] * t + lat[b]] / Math.sqrt(st.full.a[lat[a] * t + lat[a]] * st.full.a[lat[b] * t + lat[b]]);
      if (Math.abs(c) >= 1) high.push(`${spec.names[lat[b]]} – ${spec.names[lat[a]]} (${c.toFixed(2)})`);
    }
    if (high.length || vals[vals.length - 1] < 0) note('warn', 'latentnpd', `The covariance matrix of the factors is not positive definite${high.length ? `; correlation of 1 or more: ${high.join(', ')}` : ''}. Some factors may not be distinct.`, `潜变量的协方差矩阵不是正定的${high.length ? `；相关达到或超过 1：${high.join('、')}` : ''}。某些潜变量可能无法区分。`);
  }
  const perPar = sample.n / Math.max(1, spec.q);
  if (sample.n < 100 || perPar < 5) note('warn', 'smalln', `Small sample: ${sample.n} cases for ${spec.q} parameters (${perPar.toFixed(1)} per parameter). χ², standard errors and fit indices may be unreliable; common advice is at least 5–10 cases per parameter and 200 or more in total.`, `样本偏小：${sample.n} 个案对 ${spec.q} 个参数（每个参数 ${perPar.toFixed(1)} 个）。χ²、标准误和拟合指标可能不可靠；常见建议是每个参数至少 5–10 个案，总数 200 以上。`);
  if (sample.dropped) {
    const pct = (100 * sample.dropped) / sample.total;
    note(pct > 5 ? 'warn' : 'info', 'dropped', `${sample.dropped} of ${sample.total} rows (${pct.toFixed(1)}%) were left out because of missing values.${ord ? '' : ' FIML would use them.'}`, `${sample.total} 行中有 ${sample.dropped} 行（${pct.toFixed(1)}%）因缺失值未使用。${ord ? '' : '选择 FIML 可以利用它们。'}`);
  }
  if (f.df === 0) note('info', 'saturated', 'The model has 0 degrees of freedom: it reproduces the data exactly, so its fit cannot be tested. Interpret the paths, not the fit indices.', '模型自由度为 0：它完全复现数据，因此无法检验拟合。请解读路径系数，不要报告拟合指标。');
  for (const x of reliability) {
    if (x.reversed.length && x.items.length > 2) note('warn', 'reversed', `${x.reversed.join(', ')} ${x.reversed.length > 1 ? 'load' : 'loads'} on ${x.factor} against the other items: probably reverse-worded and not yet reversed. Reverse-score ${x.reversed.length > 1 ? 'them' : 'it'} (Data page) before you compute scale scores; α, CR and AVE here already assume that.`, `${x.reversed.join('、')} 在 ${x.factor} 上的载荷方向与其他题目相反：很可能是反向题，还没有反向计分。计算量表得分之前请先反向计分（“数据”页）；这里的 α、CR、AVE 已按反向后计算。`);
    const weak = x.items.filter((i) => Math.abs(i.std) < 0.5);
    if (weak.length && r.converged) note('info', 'weak', `Weak on ${x.factor}: ${weak.map((i) => `${i.name} (${i.std.toFixed(2)})`).join(', ')}. Items below .50 share little with the factor; check their wording, and drop one only for a reason you can defend.`, `${x.factor} 上载荷偏低：${weak.map((i) => `${i.name}（${i.std.toFixed(2)}）`).join('、')}。低于 .50 的题目与潜变量关系较弱；请检查题目表述，只有理由充分时才删除。`);
  }
  if (p.data?.kind === 'raw') {
    const sus = suspectCodes(p.data, spec.names.slice(0, spec.p));
    if (sus.length) note('warn', 'codes', `Possible missing-value codes treated as real answers: ${sus.map((s) => `${s.code} in ${s.columns.map((c) => `${c.name} (${c.count})`).join(', ')}`).join('; ')}. Set them as missing-value codes (Data page), or the results are wrong.`, `疑似缺失值代码被当成了真实回答：${sus.map((s) => `${s.columns.map((c) => `${c.name}（${c.count} 个）`).join('、')} 中的 ${s.code}`).join('；')}。请在“数据”页设为缺失值代码，否则结果是错的。`);
  }
  const low = reliability.filter((x) => x.ave !== null && x.ave < 0.5);
  if (low.length && r.converged) note('info', 'ave', `AVE below .50: ${low.map((x) => `${x.factor} (${x.ave!.toFixed(2)})`).join(', ')}. By the usual rule these factors explain less than half of the variance of their items.`, `AVE 低于 .50：${low.map((x) => `${x.factor}（${x.ave!.toFixed(2)}）`).join('、')}。按常用标准，这些潜变量解释的题目方差不到一半。`);
  const poor = r.converged ? verdicts(f).filter((v) => v.level === 'poor' && v.key !== 'chisqDf') : [];
  if (poor.length) note('warn', 'poorfit', `The model does not fit well (${poor.map((v) => `${v.key.toUpperCase()} = ${v.value.toFixed(3)}`).join(', ')}). The modification indices and residual correlations show where. Do not interpret the paths as they stand.`, `模型拟合不好（${poor.map((v) => `${v.key.toUpperCase()} = ${v.value.toFixed(3)}`).join('，')}）。修正指数和残差相关会显示问题在哪里；目前不宜解读路径。`);
  // A variable that, through others, points back to itself
  const loop = findLoop(spec);
  if (loop) note('warn', 'loop', `There is a feedback loop: ${loop.map((i) => spec.names[i]).join(' → ')}. Such a model assumes a system in balance and is hard to identify with data from one time point; R² has no clear meaning. If you did not intend it, turn or delete an arrow.`, `模型里有回路：${loop.map((i) => spec.names[i]).join(' → ')}。这类模型假设系统处于平衡状态，用一个时间点的数据很难识别，R² 也没有明确含义。如果不是有意为之，请反转或删除其中一个箭头。`);
  const two = lat.filter((l) => spec.elements.filter((e) => e.mat === 'A' && e.j === l && e.op === '=~').length === 2);
  if (two.length) note('info', 'twoitems', `Only two indicators for ${two.map((l) => spec.names[l]).join(', ')}. Three or more make a factor more stable.`, `${two.map((l) => spec.names[l]).join('、')} 只有两个指标；三个以上的指标更稳定。`);
  if (sample.groups.every((g) => g.rows && !g.patterns) && o.estimator === 'ml') {
    const k = mardia(sample.groups[0].rows!, sample.groups[0].n, pp);
    if (k && k.cr > 5) note('info', 'nonnormal', `The data are not multivariate normal (Mardia's kurtosis: critical ratio ${k.cr.toFixed(1)}). Consider robust ML (Satorra–Bentler) or bootstrap intervals.`, `数据不符合多元正态（Mardia 峰度临界比 ${k.cr.toFixed(1)}）。建议改用稳健 ML（Satorra–Bentler）或自助法区间。`);
  }
  if (ord) {
    const { mom } = ord.om;
    const nm = (j: number) => spec.names[mom.y[j]];
    const thin = mom.y.flatMap((_, j) => { const n = mom.counts[j].filter((c) => c < 5).length; return n ? [`${nm(j)} (${mom.levels[j].filter((_, k) => mom.counts[j][k] < 5).join(', ')})`] : []; });
    if (thin.length) note('warn', 'thin', `Answer categories chosen by fewer than 5 people: ${thin.slice(0, 8).join('; ')}${thin.length > 8 ? '; …' : ''}. Thresholds and standard errors of these items are unstable; consider merging the category with its neighbour.`, `有的选项不到 5 个人选：${thin.slice(0, 8).map((x) => x.replace(' (', '（').replace(')', '）')).join('；')}${thin.length > 8 ? '；…' : ''}。这些题目的阈值和标准误不稳定，可以考虑与相邻选项合并。`);
    if (mom.perfect.length) note('warn', 'perfect', `Some pairs of variables agree (almost) perfectly, so their correlation is close to 1: ${mom.perfect.slice(0, 5).map(([a, b]) => `${nm(b)} – ${nm(a)}`).join(', ')}. They may ask the same thing; keep one of each pair.`, `有些变量几乎完全一致，相关接近 1：${mom.perfect.slice(0, 5).map(([a, b]) => `${nm(b)} – ${nm(a)}`).join('、')}。它们可能在问同一件事，每对保留一个即可。`);
    if (o.bootstrap > 0 && boot && mom.x.length === 0 && sample.n < 200) note('info', 'bootsmall', 'With fewer than 200 cases, bootstrap samples of ordinal items often lose an answer category; compare the intervals with those from the standard errors.', '不足 200 个案时，有序题目的自助样本常会缺少某个选项；请与由标准误得到的区间对照。');
  }
  // Few categories: maximum likelihood takes them for measurements
  if (o.estimator === 'ml' || o.estimator === 'mlm') {
    const few = ordinalNames(p, m).filter((x) => x.ordinal && x.categories <= 4 && p.options.measure?.[x.name] !== 'continuous');
    if (few.length) note('warn', 'fewcategories', `${few.length > 6 ? `${few.length} variables have` : `${few.map((x) => x.name).join(', ')} ${few.length > 1 ? 'have' : 'has'}`} only 2–4 answer categories. Maximum likelihood treats them as measurements and tends to underestimate their loadings; the method “Ordinal (WLSMV)” is made for them.`, `${few.length > 6 ? `有 ${few.length} 个变量` : few.map((x) => x.name).join('、')}只有 2～4 个选项。最大似然法把它们当成连续数值，容易低估载荷；“有序选项（WLSMV）”是专门为这类题目设计的。`);
  }
  // lavaan's sem() would correlate the residuals of final outcomes
  const outcomes = [...spec.endo].filter((i) => !spec.indicators.has(i) && !spec.elements.some((e) => e.mat === 'A' && e.j === i && !spec.indicators.has(e.i)) && spec.elements.some((e) => e.mat === 'A' && e.i === i && e.op === '~'));
  for (let a = 0; a < outcomes.length; a++)
    for (let b = 0; b < a; b++)
      if (!estimates.some((e) => e.key === `S${Math.max(outcomes[a], outcomes[b])},${Math.min(outcomes[a], outcomes[b])}`))
        note('info', 'outcomecov', `The residuals of the outcomes ${spec.names[outcomes[b]]} and ${spec.names[outcomes[a]]} are not correlated in this model (lavaan's sem() would add that covariance by default). Add it if they may share causes that are not in the model.`, `结果变量 ${spec.names[outcomes[b]]} 和 ${spec.names[outcomes[a]]} 的残差在这个模型里不相关（lavaan 的 sem() 默认会加上这条协方差）。如果它们可能有模型外的共同原因，请加上。`);
  if (boot && boot.used < o.bootstrap * 0.9) note('warn', 'bootfail', `Only ${boot.used} of ${o.bootstrap} bootstrap samples converged; the intervals may be unreliable.`, `${o.bootstrap} 个自助样本中只有 ${boot.used} 个收敛，区间可能不可靠。`);

  return {
    model: { id: m.id, name: m.name },
    estimator: o.estimator,
    likelihood: wishart ? 'wishart' : 'normal',
    ciLevel: o.ciLevel,
    n: sample.n,
    total: sample.total,
    dropped: sample.dropped,
    missingCells: sample.missingCells,
    ...(o.omit?.length && p.data?.kind === 'raw' ? { omitted: o.omit.length } : {}),
    ...(o.filter ? { filter: `${o.filter.column} = ${filterLabel(p.data, o.filter)}` } : {}),
    converged: r.converged,
    iterations: r.iterations,
    notes,
    fit: f,
    estimates,
    r2,
    effects,
    mi,
    residuals: { names: spec.names.slice(0, pp), cor },
    reliability,
    latentCor: latentCorrelations(spec, st, reliability, S),
    ...(boot ? { bootstrap: { requested: o.bootstrap, used: boot.used, seed: o.seed } } : {}),
    ...(ord ? { ordinal: ordinalOut(ord.om) } : {}),
    ...(ord && r.converged && !r.unidentified.length && ord.r.D.a.length < 600_000 ? { nest: nestOf(ord.om, ord.r) } : {}),
  };
}

function nestOf(om: OrdinalModel, r: OrdinalFit): Result['nest'] {
  const { mom, spec } = om;
  const nm = (j: number) => spec.names[mom.y[j]];
  const kind = (j: number) => (mom.ordinal[j] ? '' : '#');
  const moments = mom.items.map((it) => (it.kind === 'slope' ? `${nm(it.a)}${kind(it.a)} ~ ${spec.names[mom.x[it.b]]}` : [`${nm(it.a)}${kind(it.a)}`, `${nm(it.b)}${kind(it.b)}`].sort().join(' ~~ ')));
  return { D: r.D, w: r.w, B: kernel(r.D, r.w, mom.Z, mom.n), chisq: r.objective, moments };
}

function ordinalOut(om: OrdinalModel): Result['ordinal'] {
  const { mom, spec } = om;
  const names = mom.y.map((i) => spec.names[i]);
  const m = names.length;
  return {
    variables: names.flatMap((name, j) => (mom.ordinal[j] ? [{ name, categories: mom.levels[j], counts: mom.counts[j], thresholds: Array.from(mom.first[j], (est, k) => ({ est, se: mom.firstSe[j][k] })) }] : [])),
    continuous: names.filter((_, j) => !mom.ordinal[j]),
    covariates: mom.x.map((i) => spec.names[i]),
    correlations: { names, cor: names.map((_, i) => names.map((_, j) => mom.R.a[i * m + j])) },
  };
}

// ---------- Descriptives ----------

export interface Describe {
  name: string;
  n: number;
  missing: number;
  mean: number;
  sd: number;
  min: number;
  max: number;
  skew: number;
  kurtosis: number;
}
export function describe(name: string, v: Float64Array): Describe {
  const x = v.filter((a) => !Number.isNaN(a));
  const n = x.length;
  let mean = 0;
  for (const a of x) mean += a / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const a of x) {
    const d = a - mean;
    m2 += d * d;
    m3 += d ** 3;
    m4 += d ** 4;
    if (a < min) min = a;
    if (a > max) max = a;
  }
  m2 /= n;
  return { name, n, missing: v.length - n, mean, sd: Math.sqrt((m2 * n) / (n - 1)), min, max, skew: m3 / n / m2 ** 1.5, kurtosis: m4 / n / m2 ** 2 - 3 };
}

/** Mardia's multivariate kurtosis (excess) and its critical ratio. */
export function mardia(rows: Float64Array, n: number, p: number): { kurtosis: number; cr: number } | null {
  const g = groupFromRows('', rows, n, p, false);
  const inv = spdInverse(g.S)?.inv;
  if (!inv) return null;
  let s = 0;
  const d = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) d[j] = rows[i * p + j] - g.mean[j];
    const w = matVec(inv, d);
    let q = 0;
    for (let j = 0; j < p; j++) q += d[j] * w[j];
    s += q * q;
  }
  const k = s / n - p * (p + 2);
  return { kurtosis: k, cr: k / Math.sqrt((8 * p * (p + 2)) / n) };
}
