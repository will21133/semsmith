// Diagonally weighted least squares on the moments from ordinal.ts, with robust standard errors and the
// scaled-and-shifted test (Asparouhov & Muthén 2010). Checked against lavaan (estimator = "WLSMV").
import { UserError } from './model.ts';
import { implied, isHalf, singular, solveStep, startValues, type FitResult, type GroupState } from './estimate.ts';
import type { Element, Spec } from './spec.ts';
import type { Sample } from './sample.ts';
import { ordinalMoments, type OrdinalMoments } from './ordinal.ts';
import { inverse, mat, type Mat } from './linalg.ts';

/** More answer categories than this are treated as a measurement unless the user says otherwise. */
export const MAX_CATEGORIES = 10;

/** Observed variables with an incoming arrow: only these can be ordinal (predictors enter as numbers, as in any regression). */
export const canBeOrdinal = (spec: Spec) => Array.from({ length: spec.p }, (_, i) => i).filter((i) => spec.endo.has(i));

export const categoriesOf = (v: ArrayLike<number>): number => {
  const s = new Set<number>();
  for (let i = 0; i < v.length && s.size <= 50; i++) if (!Number.isNaN(v[i])) s.add(v[i]);
  return s.size;
};
/** Whole-number answers with few different values. */
export const looksOrdinal = (v: ArrayLike<number>): boolean => {
  const s = new Set<number>();
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) continue;
    if (!Number.isInteger(v[i])) return false;
    s.add(v[i]);
    if (s.size > MAX_CATEGORIES) return false;
  }
  return s.size > 1;
};

export interface OrdinalModel {
  spec: Spec;
  mom: OrdinalMoments;
  /** Covariances of all observed variables on the scale of the latent responses. */
  S: Mat;
  sample: Sample;
}

/** Covariates: observed variables without incoming arrows that covary with each other only. */
function covariates(spec: Spec): Set<number> {
  const x = new Set<number>();
  for (let i = 0; i < spec.p; i++) if (!spec.endo.has(i)) x.add(i);
  for (let again = true; again; ) {
    again = false;
    for (const e of spec.elements) {
      if (e.mat !== 'S') continue;
      const [a, b] = [x.has(e.i), x.has(e.j)];
      if (a !== b) { x.delete(a ? e.i : e.j); again = true; }
      // A variance or covariance the user fixed or labelled is a parameter, not a given
      else if (a && ((e.par < 0 && !e.auto) || e.label || (e.i !== e.j && !e.auto))) { x.delete(e.i); x.delete(e.j); again = true; }
    }
  }
  return x;
}

export function prepare(spec0: Spec, sample: Sample, ordinal: Set<number>, model?: OrdinalModel): OrdinalModel {
  const g = sample.groups[0];
  const { p } = spec0;
  const given = model?.spec.given ?? covariates(spec0);
  const y = Array.from({ length: p }, (_, i) => i).filter((i) => !given.has(i));
  const x = [...given];
  const mom = ordinalMoments(g.rows!, g.n, p, y, y.map((i) => ordinal.has(i)), x, spec0.names, model?.mom.R);
  let spec: Spec;
  if (model) spec = model.spec;
  else {
    const map = new Map<number, number>();
    const elements = spec0.elements.map((e): Element => {
      const isX = e.mat === 'S' && given.has(e.i);
      if (isX || (e.mat === 'S' && e.i === e.j && ordinal.has(e.i))) {
        if (!isX && e.par < 0) throw new UserError(`The residual variance of “${spec0.names[e.i]}” is fixed in the model, but an ordinal variable has no variance of its own to fix. Remove that setting, or treat the variable as continuous.`, `模型里固定了“${spec0.names[e.i]}”的残差方差，但有序变量没有可以固定的方差。请去掉这个设定，或把它当作连续变量。`);
        return { ...e, par: -1, value: isX ? mom.Sx.a[x.indexOf(e.i) * x.length + x.indexOf(e.j)] : 0, label: undefined };
      }
      if (e.par < 0) return e;
      if (!map.has(e.par)) map.set(e.par, map.size);
      return { ...e, par: map.get(e.par)! };
    });
    // Covariates covary as they do in the data, drawn or not
    x.forEach((i, a) => x.slice(0, a).forEach((j, b) => {
      if (!elements.some((e) => e.mat === 'S' && ((e.i === i && e.j === j) || (e.i === j && e.j === i)))) elements.push({ mat: 'S', i: Math.max(i, j), j: Math.min(i, j), group: 0, par: -1, value: mom.Sx.a[a * x.length + b], op: '~~', lhs: spec0.names[j], rhs: spec0.names[i], edge: '', auto: true });
    }));
    const back = [...map.keys()];
    spec = { ...spec0, elements, q: back.length, parNames: back.map((i) => spec0.parNames[i]), parLabels: back.map((i) => spec0.parLabels[i]), unit: [...ordinal].sort((a, b) => a - b), given };
  }
  // Correlations of the latent responses, together with the covariates
  const S = mat(p, p);
  const m = y.length;
  const nx = x.length;
  for (let a = 0; a < nx; a++) for (let b = 0; b < nx; b++) S.a[x[a] * p + x[b]] = mom.Sx.a[a * nx + b];
  const PS = (i: number, b: number) => { let v = 0; for (let a = 0; a < nx; a++) v += mom.slopes[i][a] * mom.Sx.a[a * nx + b]; return v; };
  for (let i = 0; i < m; i++) {
    for (let b = 0; b < nx; b++) S.a[y[i] * p + x[b]] = S.a[x[b] * p + y[i]] = PS(i, b);
    for (let j = 0; j < m; j++) { let v = mom.R.a[i * m + j] * mom.sd[i] * mom.sd[j]; for (let b = 0; b < nx; b++) v += PS(i, b) * mom.slopes[j][b]; S.a[y[i] * p + y[j]] = v; }
  }
  return { spec, mom, S, sample: { ...sample, groups: [{ ...g, S }] } };
}

/** What the model implies for every modelled moment. */
function sigma(om: OrdinalModel, st: GroupState): Float64Array {
  const { spec, mom } = om;
  const { t } = spec;
  const V = given(om, st);
  return Float64Array.from(mom.items, (it) => (it.kind === 'slope' ? st.B.a[mom.y[it.a] * t + mom.x[it.b]] : V.a[mom.y[it.a] * t + mom.y[it.b]]));
}
/** Covariances of all variables given the covariates. */
function given(om: OrdinalModel, st: GroupState): Mat {
  const { t } = om.spec;
  const { x, Sx } = om.mom;
  if (!x.length) return st.full;
  const V = { ...st.full, a: st.full.a.slice() };
  const nx = x.length;
  for (let a = 0; a < nx; a++) for (let b = 0; b < nx; b++) {
    const s = Sx.a[a * nx + b];
    if (s) for (let i = 0; i < t; i++) { const v = st.B.a[i * t + x[a]] * s; if (v) for (let j = 0; j < t; j++) V.a[i * t + j] -= v * st.B.a[j * t + x[b]]; }
  }
  return V;
}

/** Derivatives of the moments in a list of elements (moments × elements). */
function jacobian(om: OrdinalModel, st: GroupState, els: Element[]): Mat {
  const { spec, mom } = om;
  const { t } = spec;
  const V = given(om, st);
  const u = spec.unit!;
  const k = u.length;
  const Mi = mat(k, k);
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) Mi.a[a * k + b] = st.B.a[u[a] * t + u[b]] ** 2;
  const inv = inverse(Mi)!;
  const out = mat(mom.items.length, els.length);
  els.forEach((e, c) => {
    const h = isHalf(e);
    const U = (i: number) => st.B.a[i * t + e.i];
    const W = e.mat === 'S' ? (i: number) => st.B.a[i * t + e.j] : (i: number) => V.a[i * t + e.j];
    const dd = (i: number, j: number) => h * (U(i) * W(j) + U(j) * W(i));
    // The residual variances of the ordinal variables move so that their variances stay 1
    const diag = u.map((i) => dd(i, i));
    const dr = diag.some((v) => v !== 0) ? u.map((_, a) => { let s = 0; for (let b = 0; b < k; b++) s -= inv.a[a * k + b] * diag[b]; return s; }) : null;
    mom.items.forEach((it, r) => {
      let v: number;
      const i = mom.y[it.a];
      if (it.kind === 'slope') v = e.mat === 'A' ? U(i) * st.B.a[e.j * t + mom.x[it.b]] : 0;
      else {
        const j = mom.y[it.b];
        v = dd(i, j);
        if (dr) for (let a = 0; a < k; a++) { const b = st.B.a[i * t + u[a]]; if (b) v += dr[a] * b * st.B.a[j * t + u[a]]; }
      }
      out.a[r * els.length + c] = v;
    });
  });
  return out;
}

/** The same, for the free parameters. */
function delta(om: OrdinalModel, st: GroupState): Mat {
  const { spec } = om;
  const els = spec.elements.filter((e) => e.par >= 0);
  const J = jacobian(om, st, els);
  const D = mat(J.r, spec.q);
  for (let r = 0; r < J.r; r++) els.forEach((e, c) => (D.a[r * spec.q + e.par] += J.a[r * els.length + c]));
  return D;
}

const cross = (D: Mat, w: Float64Array): Mat => {
  const q = D.c;
  const out = mat(q, q);
  for (let r = 0; r < D.r; r++) for (let a = 0; a < q; a++) { const v = D.a[r * q + a] * w[r]; if (v) for (let b = 0; b <= a; b++) out.a[a * q + b] += v * D.a[r * q + b]; }
  for (let a = 0; a < q; a++) for (let b = 0; b < a; b++) out.a[b * q + a] = out.a[a * q + b];
  return out;
};

export interface OrdinalFit extends FitResult {
  D: Mat;
  /** Weights: 1 / diagonal of Γ */
  w: Float64Array;
  resid: Float64Array;
  /** (Δ'WΔ)⁻¹ */
  bread: Mat | null;
}

export function fitOrdinal(om: OrdinalModel, o: { start?: ArrayLike<number>; light?: boolean } = {}): OrdinalFit | null {
  const { spec, mom } = om;
  const w = mom.g.map((v) => 1 / v);
  if (w.some((v) => !Number.isFinite(v))) return null;
  interface Point { st: GroupState; r: Float64Array; F: number }
  const at = (th: Float64Array): Point | null => {
    const st = implied(spec, th, 0);
    if (!st) return null;
    const s = sigma(om, st);
    let F = 0;
    const r = s.map((v, i) => mom.s[i] - v);
    for (let i = 0; i < r.length; i++) F += w[i] * r[i] * r[i];
    return Number.isFinite(F) ? { st, r, F } : null;
  };
  const run = (start: Float64Array) => {
    let th = start;
    const first = at(th);
    if (!first) return null;
    let cur: Point = first;
    let it = 0;
    let ok = false;
    for (; it < 500; it++) {
      const D = delta(om, cur.st);
      const H = cross(D, w);
      const g = new Float64Array(spec.q);
      for (let r = 0; r < D.r; r++) for (let a = 0; a < spec.q; a++) g[a] -= D.a[r * spec.q + a] * w[r] * cur.r[r];
      const step = solveStep(H, g);
      let dec = 0;
      for (let a = 0; a < spec.q; a++) dec -= g[a] * step[a];
      if (dec * mom.n < (o.light ? 1e-8 : 1e-15)) { ok = true; break; }
      let a = 1;
      let next: Point | null = null;
      let cand = th;
      for (let k = 0; k < 40; k++, a /= 2) {
        cand = th.map((v, i) => v + a * step[i]);
        next = at(cand);
        if (next && next.F <= cur.F - 1e-4 * a * dec) break;
        next = null;
      }
      if (!next) { ok = dec * mom.n < 1e-6; break; }
      th = cand;
      cur = next;
    }
    return { th, ...cur, it, ok };
  };
  const s0 = Float64Array.from(o.start ?? startValues(spec, om.sample));
  let best = run(s0);
  let seed = 7;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
  if (!o.light) for (let k = 0; k < 8 && !best?.ok; k++) {
    const r = run(s0.map((v) => v * (1 + 0.3 * rnd()) + 0.05 * rnd() * (Math.abs(v) + 0.1)));
    if (r && (!best || r.ok || r.F < best.F)) best = r;
  }
  if (!best) return null;
  const { q } = spec;
  const D = delta(om, best.st);
  const base = { theta: best.th, converged: best.ok, iterations: best.it, objective: (mom.n - 1) * best.F, states: [best.st], D, w, resid: best.r };
  if (o.light) return { ...base, info: mat(0, 0), vcov: null, unidentified: [], bread: null };
  const info = cross(D, w);
  const unidentified = singular(info);
  const bread = !unidentified.length && q ? inverse(info) : null;
  let vcov: Mat | null = null;
  if (bread) {
    // Every row's influence on the parameters: Z W Δ (Δ'WΔ)⁻¹
    const M = D.r;
    const L = mat(M, q);
    for (let r = 0; r < M; r++) for (let a = 0; a < q; a++) { let v = 0; for (let b = 0; b < q; b++) v += D.a[r * q + b] * bread.a[b * q + a]; L.a[r * q + a] = v * w[r]; }
    vcov = mat(q, q);
    const c = new Float64Array(q);
    for (let i = 0; i < mom.n; i++) {
      c.fill(0);
      for (let r = 0; r < M; r++) { const z = mom.Z[i * M + r]; if (z) for (let a = 0; a < q; a++) c[a] += z * L.a[r * q + a]; }
      for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) vcov.a[a * q + b] += (c[a] * c[b] * mom.n) / (mom.n - 1);
    }
  }
  return { ...base, info, vcov, unidentified, bread };
}

/** tr(UΓ) and tr((UΓ)²) from the rows: U = W − WΔ(Δ'WΔ)⁻¹Δ'W, or W on the correlations for the independence model. */
function traces(om: OrdinalModel, w: Float64Array, use: number[], project?: { D: Mat; bread: Mat }): { t1: number; t2: number } {
  const { n, Z } = om.mom;
  const M = om.mom.items.length;
  const k = use.length;
  const Y = new Float64Array(n * k);
  const root = use.map((c) => Math.sqrt(w[c] * n));
  for (let r = 0; r < n; r++) for (let c = 0; c < k; c++) Y[r * k + c] = Z[r * M + use[c]] * root[c];
  if (project) {
    const { D, bread } = project;
    const q = D.c;
    const L = new Float64Array(k * q);
    const R = new Float64Array(k * q);
    for (let c = 0; c < k; c++) for (let a = 0; a < q; a++) { R[c * q + a] = D.a[c * q + a] * Math.sqrt(w[c]); let v = 0; for (let b = 0; b < q; b++) v += D.a[c * q + b] * bread.a[b * q + a]; L[c * q + a] = v * Math.sqrt(w[c]); }
    const f = new Float64Array(q);
    for (let r = 0; r < n; r++) {
      f.fill(0);
      for (let c = 0; c < k; c++) { const y = Y[r * k + c]; if (y) for (let a = 0; a < q; a++) f[a] += y * L[c * q + a]; }
      for (let c = 0; c < k; c++) { let v = 0; for (let a = 0; a < q; a++) v += f[a] * R[c * q + a]; Y[r * k + c] -= v; }
    }
  }
  let t1 = 0;
  for (const v of Y) t1 += v * v;
  let t2 = 0;
  if (n < k) for (let a = 0; a < n; a++) for (let b = 0; b <= a; b++) { let v = 0; for (let c = 0; c < k; c++) v += Y[a * k + c] * Y[b * k + c]; t2 += (a === b ? 1 : 2) * v * v; }
  else {
    const C = new Float64Array(k * k);
    for (let r = 0; r < n; r++) for (let a = 0; a < k; a++) { const v = Y[r * k + a]; if (v) for (let b = 0; b <= a; b++) C[a * k + b] += v * Y[r * k + b]; }
    for (let a = 0; a < k; a++) for (let b = 0; b <= a; b++) t2 += (a === b ? 1 : 2) * C[a * k + b] ** 2;
  }
  return { t1, t2 };
}

export interface OrdinalTest {
  /** Uncorrected and mean- and variance-adjusted */
  chisq: number;
  df: number;
  scaled: number;
  factor: number;
  shift: number;
  baseline: number;
  baselineDf: number;
  baselineScaled: number;
  baselineFactor: number;
  srmr: number;
}

export function testOrdinal(om: OrdinalModel, r: OrdinalFit): OrdinalTest {
  const { mom, spec } = om;
  const M = mom.items.length;
  const all = Array.from({ length: M }, (_, i) => i);
  const covs = all.filter((i) => mom.items[i].kind === 'cov');
  const adjust = (X: number, df: number, t: { t1: number; t2: number }) => {
    if (df <= 0) return { v: 0, factor: 1, shift: 0 };
    const a = Math.sqrt(df / t.t2);
    const shift = df - a * t.t1;
    return { v: a * X + shift, factor: 1 / a, shift };
  };
  const df = M - spec.q;
  const chisq = df > 0 ? r.objective : 0;
  const m = r.bread && df > 0 ? adjust(chisq, df, traces(om, r.w, all, { D: r.D, bread: r.bread })) : { v: chisq, factor: 1, shift: 0 };
  let baseline = 0;
  for (const i of covs) baseline += (mom.n - 1) * r.w[i] * mom.s[i] ** 2;
  const b = adjust(baseline, covs.length, traces(om, r.w, covs));
  // Residuals as correlations
  let ss = 0;
  for (const i of all) {
    const it = mom.items[i];
    if (it.kind === 'slope') continue;
    ss += (r.resid[i] / (mom.sd[it.a] * mom.sd[it.b])) ** 2;
  }
  return { chisq, df, scaled: m.v, factor: m.factor, shift: m.shift, baseline, baselineDf: covs.length, baselineScaled: b.v, baselineFactor: b.factor, srmr: Math.sqrt(ss / ((mom.y.length * (mom.y.length + 1)) / 2)) };
}

/** Score, own information and information shared with the free parameters, for elements that are not in the model. */
export function ordinalCandidates(om: OrdinalModel, r: OrdinalFit, cands: Element[]) {
  const J = jacobian(om, r.states[0], cands);
  const { q } = om.spec;
  // The χ² is (N − 1) times the discrepancy
  const n = om.mom.n - 1;
  return cands.map((_, c) => {
    let score = 0;
    let own = 0;
    const cr = new Float64Array(q);
    for (let i = 0; i < J.r; i++) {
      const d = J.a[i * cands.length + c] * r.w[i] * n;
      if (!d) continue;
      score += d * r.resid[i];
      own += d * J.a[i * cands.length + c];
      for (let a = 0; a < q; a++) cr[a] += d * r.D.a[i * q + a];
    }
    return { score, own, cross: cr };
  });
}
