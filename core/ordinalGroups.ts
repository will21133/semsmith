// Ordinal items in several groups (WLSMV): the same factors, equal thresholds, equal loadings, equal intercepts, equal
// residual variances, one after the other, identified as Wu and Estabrook (2016) propose. Checked against lavaan.
import { UserError } from './model.ts';
import { implied, solveStep, startValues, type GroupState } from './estimate.ts';
import type { Spec } from './spec.ts';
import type { Sample } from './sample.ts';
import { ordinalMoments, type OrdinalMoments } from './ordinal.ts';
import { chol, cholInverse, mat, type Mat } from './linalg.ts';
import { adjust, differenceTest } from './difference.ts';

export type OrdinalLevel = 'configural' | 'thresholds' | 'metric' | 'scalar' | 'strict';

/** Correlations and thresholds of every group, with the influence of every row on them. */
export interface GroupMoments {
  mom: OrdinalMoments[];
  /** Categories of every item, the same in all groups */
  cats: number[];
  /** Moments of one group: first all thresholds, item by item, then the correlations */
  M: number;
  s: Float64Array[];
  /** 1 / asymptotic variance */
  w: Float64Array[];
  /** W^½ Γ W^½ of every group: how the moments vary together, with ones on the diagonal (M × M) */
  C: Float64Array[];
  n: number;
}

export function groupMoments(sample: Sample, names: string[], labels: string[]): GroupMoments {
  const { p } = sample;
  const all = Array.from({ length: p }, (_, i) => i);
  const mom = sample.groups.map((g) => ordinalMoments(g.rows!, g.n, p, all, all.map(() => true), [], names));
  const cats = all.map((i) => new Set(mom.flatMap((m) => m.levels[i])).size);
  all.forEach((i) => mom.forEach((m, g) => {
    if (m.levels[i].length === cats[i]) return;
    const seen = new Set(m.levels[i]);
    const gone = [...new Set(mom.flatMap((q) => q.levels[i]))].filter((v) => !seen.has(v)).sort((a, b) => a - b);
    throw new UserError(`Nobody in group ${labels[g]} chose ${gone.join(', ')} for “${names[i]}”. Every answer must occur in every group: merge that category with its neighbour, or choose maximum likelihood.`, `组 ${labels[g]} 里没有人在“${names[i]}”上选 ${gone.join('、')}。每个选项在每组都要有人选：请把它与相邻选项合并，或改用最大似然法。`);
  }));
  const T = cats.reduce((s, c) => s + c - 1, 0);
  const K = (p * (p - 1)) / 2;
  const M = T + K;
  const s = mom.map((m) => Float64Array.from([...m.first.flatMap((x) => [...x]), ...m.s]));
  const Z = mom.map((m) => {
    const z = new Float64Array(m.n * M);
    for (let r = 0; r < m.n; r++) {
      let c = r * M;
      for (let i = 0; i < p; i++) for (let t = 0; t < cats[i] - 1; t++) z[c++] = m.firstInfl[i][r * (cats[i] - 1) + t];
      for (let k = 0; k < K; k++) z[c++] = m.Z[r * K + k];
    }
    return z;
  });
  const w = Z.map((z, g) => { const v = new Float64Array(M); for (let i = 0; i < z.length; i++) v[i % M] += z[i] * z[i]; return v.map((x) => 1 / (x * mom[g].n)); });
  if (w.some((x) => x.some((v) => !Number.isFinite(v)))) throw new UserError('Some items agree perfectly in one of the groups, so their correlation has no standard error. Remove one of them.', '有的题目在某一组里完全一致，相关系数没有标准误。请移除其中一个。');
  const C = Z.map((z, g) => {
    const c = new Float64Array(M * M);
    const root = w[g].map((v) => Math.sqrt(v * mom[g].n));
    const y = new Float64Array(M);
    for (let r = 0; r < mom[g].n; r++) {
      for (let a = 0; a < M; a++) y[a] = z[r * M + a] * root[a];
      for (let a = 0; a < M; a++) { const v = y[a]; if (v) for (let b = 0, at = a * M; b <= a; b++) c[at + b] += v * y[b]; }
    }
    for (let a = 0; a < M; a++) for (let b = 0; b < a; b++) c[b * M + a] = c[a * M + b];
    return c;
  });
  return { mom, cats, M, s, w, C, n: sample.n };
}

/** Which parameters there are at a level, and what they say about the moments. */
interface Layout {
  spec: Spec;
  level: OrdinalLevel;
  q: number;
  /** Index of a threshold, scale, intercept or factor mean of a group; −1 when fixed (scale 1, others 0) */
  tau: (g: number, item: number, k: number) => number;
  scale: (g: number, item: number) => number;
  nu: (g: number, item: number) => number;
  alpha: Map<string, number>;
  /** Factors without arrows into them */
  tops: number[];
  /** Names of the parameters that are not loadings or covariances */
  own: Map<string, number>;
}
const ORDER: OrdinalLevel[] = ['configural', 'thresholds', 'metric', 'scalar', 'strict'];

/** `spec` holds loadings and factor covariances per group; loadings are equal there from the metric level on. `free`: one item left out of the last constraint. */
function layout(spec0: Spec, gm: GroupMoments, level: OrdinalLevel, free = -1): Layout {
  const { p } = spec0;
  const G = spec0.nGroups;
  // Residual variances follow from the scales and are no parameters
  const map = new Map<number, number>();
  const elements = spec0.elements.map((e) => {
    if (e.mat === 'S' && e.i === e.j && e.i < p) return { ...e, par: -1, value: 0 };
    if (e.par < 0) return e;
    if (!map.has(e.par)) map.set(e.par, map.size);
    return { ...e, par: map.get(e.par)! };
  });
  const back = [...map.keys()];
  const spec: Spec = { ...spec0, elements, q: back.length, parNames: back.map((i) => spec0.parNames[i]), parLabels: back.map((i) => spec0.parLabels[i]) };
  let q = spec.q;
  const L = ORDER.indexOf(level);
  const own = new Map<string, number>();
  const fresh = (k: string) => { if (!own.has(k)) own.set(k, q++); return own.get(k)!; };
  const eqT = (i: number) => L >= 1 && !(level === 'thresholds' && i === free);
  for (let i = 0; i < p; i++) for (let k = 0; k < gm.cats[i] - 1; k++) for (let g = 0; g < G; g++) fresh(eqT(i) ? `t${i},${k}` : `t${i},${k},${g}`);
  const hasScale = (g: number, i: number) => g > 0 && eqT(i) && L < 4;
  const hasNu = (g: number, i: number) => g > 0 && eqT(i) && (L < 3 || (level === 'scalar' && i === free));
  for (let g = 1; g < G; g++) for (let i = 0; i < p; i++) { if (hasScale(g, i)) fresh(`d${i},${g}`); if (hasNu(g, i)) fresh(`n${i},${g}`); }
  const alpha = new Map<string, number>();
  const tops = [...spec.latent].filter((l) => !spec.endo.has(l));
  if (L >= 3) for (let g = 1; g < G; g++) for (const l of tops) alpha.set(`${l},${g}`, fresh(`a${l},${g}`));
  return { spec, level, q, own, tau: (g, i, k) => own.get(eqT(i) ? `t${i},${k}` : `t${i},${k},${g}`)!, scale: (g, i) => (hasScale(g, i) ? own.get(`d${i},${g}`)! : -1), nu: (g, i) => (hasNu(g, i) ? own.get(`n${i},${g}`)! : -1), alpha, tops };
}

/** Moments of all groups that follow from the parameters; null where a variance would be negative. */
function follow(L: Layout, gm: GroupMoments, th: ArrayLike<number>): { m: Float64Array[]; states: GroupState[]; d: number[][]; mu: number[][] } | null {
  const { spec } = L;
  const { p, t } = spec;
  const states: GroupState[] = [];
  const m: Float64Array[] = [];
  const scales: number[][] = [];
  const mus: number[][] = [];
  let theta1: number[] = [];
  for (let g = 0; g < spec.nGroups; g++) {
    const st = implied(spec, th, g);
    if (!st) return null;
    states.push(st);
    const common = Array.from({ length: p }, (_, i) => st.full.a[i * t + i]);
    if (!g) theta1 = common.map((c) => 1 - c);
    const d = common.map((c, i) => {
      const k = L.scale(g, i);
      if (k >= 0) return th[k];
      if (g && L.level === 'strict') { const v = c + theta1[i]; return v > 0 ? 1 / Math.sqrt(v) : NaN; }
      return 1;
    });
    if (d.some((v) => !(v > 1e-6))) return null;
    // Means of the factors, carried to the items
    const a = new Float64Array(t);
    for (const l of L.tops) { const k = L.alpha.get(`${l},${g}`); if (k !== undefined) for (let i = 0; i < p; i++) a[i] += st.B.a[i * t + l] * th[k]; }
    const out = new Float64Array(gm.M);
    const mu = d.map((_, i) => { const n = L.nu(g, i); return a[i] + (n >= 0 ? th[n] : 0); });
    let c = 0;
    for (let i = 0; i < p; i++) for (let k = 0; k < gm.cats[i] - 1; k++) out[c++] = d[i] * (th[L.tau(g, i, k)] - mu[i]);
    for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) out[c++] = d[i] * d[j] * st.full.a[i * t + j];
    m.push(out);
    scales.push(d);
    mus.push(mu);
  }
  return { m, states, d: scales, mu: mus };
}

/** Derivatives of the moments. Those in loadings and covariances by central differences, the others are simple. */
function derivative(L: Layout, gm: GroupMoments, th: Float64Array): Mat[] {
  const { spec, q } = L;
  const G = spec.nGroups;
  const { p, t } = spec;
  const D = Array.from({ length: G }, () => mat(gm.M, q));
  for (let j = 0; j < spec.q; j++) {
    const h = 1e-5 * Math.max(0.1, Math.abs(th[j]));
    const at = (x: number) => { const v = th.slice(); v[j] += x; return follow(L, gm, v); };
    const [u, v] = [at(h), at(-h)];
    if (!u || !v) continue;
    for (let g = 0; g < G; g++) for (let r = 0; r < gm.M; r++) D[g].a[r * q + j] = (u.m[g][r] - v.m[g][r]) / (2 * h);
  }
  const now = follow(L, gm, th)!;
  for (let g = 0; g < G; g++) {
    const a = D[g].a;
    const [d, mu, st] = [now.d[g], now.mu[g], now.states[g]];
    let r = 0;
    for (let i = 0; i < p; i++) for (let k = 0; k < gm.cats[i] - 1; k++, r++) {
      const tau = L.tau(g, i, k);
      a[r * q + tau] = d[i];
      if (L.scale(g, i) >= 0) a[r * q + L.scale(g, i)] = th[tau] - mu[i];
      if (L.nu(g, i) >= 0) a[r * q + L.nu(g, i)] = -d[i];
      for (const l of L.tops) { const x = L.alpha.get(`${l},${g}`); if (x !== undefined) a[r * q + x] = -d[i] * st.B.a[i * t + l]; }
    }
    for (let i = 0; i < p; i++) for (let j = 0; j < i; j++, r++) {
      const c = st.full.a[i * t + j];
      if (L.scale(g, i) >= 0) a[r * q + L.scale(g, i)] = d[j] * c;
      if (L.scale(g, j) >= 0) a[r * q + L.scale(g, j)] = d[i] * c;
    }
  }
  return D;
}

export interface GroupFit {
  level: OrdinalLevel;
  theta: Float64Array;
  converged: boolean;
  identified: boolean;
  q: number;
  df: number;
  chisq: number;
  scaled: number;
  factor: number;
  shift: number;
  baseline: number;
  baselineDf: number;
  baselineScaled: number;
  srmr: number;
  /** Factor means of the other groups */
  means: { factor: number; group: number; est: number; se: number | null }[];
  /** For difference tests: derivatives, and D'WΓWD */
  D: Mat[];
  B: Mat;
  L: Layout;
}

/** Information Δ'WΔ over the groups, weighted by their size. Most derivatives are 0. */
function bread(D: Mat[], w: Float64Array[], share: number[]): Mat {
  const q = D[0].c;
  const H = mat(q, q);
  const at: number[] = [];
  D.forEach((d, g) => {
    for (let r = 0; r < d.r; r++) {
      at.length = 0;
      for (let a = 0; a < q; a++) if (d.a[r * q + a]) at.push(a);
      const k = w[g][r] * share[g];
      for (const a of at) { const v = d.a[r * q + a] * k; for (const b of at) H.a[a * q + b] += v * d.a[r * q + b]; }
    }
  });
  return H;
}

/** Inverse of the information, or null when some parameters cannot be told apart */
function positiveInverse(H: Mat): Mat | null {
  const q = H.r;
  const s = Float64Array.from({ length: q }, (_, i) => 1 / Math.sqrt(H.a[i * q + i]));
  if (s.some((v) => !Number.isFinite(v))) return null;
  const m = mat(q, q);
  for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) m.a[i * q + j] = H.a[i * q + j] * s[i] * s[j];
  const l = chol(m, 1e-8);
  if (!l) return null;
  const inv = cholInverse(l);
  for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) inv.a[i * q + j] *= s[i] * s[j];
  return inv;
}

/** V = C W^½ Δ of every group (moments × parameters) and B = Δ'WΓWΔ */
function meat(gm: GroupMoments, D: Mat[], share: number[]): { V: Float64Array[]; B: Mat } {
  const { M } = gm;
  const q = D[0].c;
  const B = mat(q, q);
  const V = D.map((d, g) => {
    const V = new Float64Array(M * q);
    const C = gm.C[g];
    const root = gm.w[g].map((v) => Math.sqrt(v * share[g]));
    for (let r = 0; r < M; r++) for (let a = 0; a < q; a++) { const x = d.a[r * q + a] * root[r]; if (x) for (let i = 0; i < M; i++) V[i * q + a] += C[i * M + r] * x; }
    for (let r = 0; r < M; r++) for (let a = 0; a < q; a++) { const x = d.a[r * q + a] * root[r]; if (x) for (let b = 0; b < q; b++) B.a[a * q + b] += x * V[r * q + b]; }
    return V;
  });
  return { V, B };
}

export function fitGroups(spec: Spec, sample: Sample, gm: GroupMoments, level: OrdinalLevel, o: { free?: number; near?: GroupFit; light?: boolean } = {}): GroupFit | null {
  const L = layout(spec, gm, level, o.free);
  const G = spec.nGroups;
  const { p } = spec;
  // As lavaan counts: a group weighs n − 1
  const share = gm.mom.map((m) => (m.n - 1) / (gm.n - G));
  // Start: loadings and factor covariances from the correlations, thresholds from the first group
  const fake: Sample = { ...sample, groups: sample.groups.map((g, i) => ({ ...g, S: gm.mom[i].R })) };
  const th = new Float64Array(L.q);
  th.set(startValues(L.spec, fake));
  for (let g = G - 1; g >= 0; g--) { let c = 0; for (let i = 0; i < p; i++) { for (let k = 0; k < gm.cats[i] - 1; k++) th[L.tau(g, i, k)] = gm.s[g][c++]; if (L.scale(g, i) >= 0) th[L.scale(g, i)] = 1; } }
  // Or from a fit with nearly the same parameters
  if (o.near) {
    const old = o.near;
    L.spec.elements.forEach((e, k) => { const f = old.L.spec.elements[k]; if (e.par >= 0) th[e.par] = f.par >= 0 ? old.theta[f.par] : f.value; });
    for (const [k, i] of L.own) { const from = old.L.own.get(k) ?? old.L.own.get(k.split(',').slice(0, 2).join(',')); if (from !== undefined && k[0] === 't') th[i] = old.theta[from]; else if (old.L.own.has(k)) th[i] = old.theta[old.L.own.get(k)!]; }
  }
  const cost = (x: Float64Array) => { const f = follow(L, gm, x); if (!f) return null; let F = 0; for (let g = 0; g < G; g++) for (let r = 0; r < gm.M; r++) F += share[g] * gm.w[g][r] * (gm.s[g][r] - f.m[g][r]) ** 2; return Number.isFinite(F) ? { F, ...f } : null; };
  let x: Float64Array = th;
  let cur = cost(x);
  if (!cur) return null;
  let converged = false;
  let D = derivative(L, gm, x);
  for (let it = 0; it < 300; it++) {
    const H = bread(D, gm.w, share);
    const grad = new Float64Array(L.q);
    for (let g = 0; g < G; g++) for (let r = 0; r < gm.M; r++) { const v = share[g] * gm.w[g][r] * (gm.s[g][r] - cur.m[g][r]); for (let a = 0; a < L.q; a++) grad[a] -= D[g].a[r * L.q + a] * v; }
    const step = solveStep(H, grad);
    let dec = 0;
    for (let a = 0; a < L.q; a++) dec -= grad[a] * step[a];
    if (dec * gm.n < 1e-12) { converged = true; break; }
    let k = 1;
    let next: ReturnType<typeof cost> = null;
    let cand = x;
    for (let h = 0; h < 40; h++, k /= 2) { cand = x.map((v, i) => v + k * step[i]); next = cost(cand); if (next && next.F <= cur.F - 1e-4 * k * dec) break; next = null; }
    if (!next) { converged = dec * gm.n < 1e-5; break; }
    x = cand;
    cur = next;
    D = derivative(L, gm, x);
  }
  const { q } = L;
  const H = bread(D, gm.w, share);
  const inv = positiveInverse(H);
  const identified = !!inv;
  const N = gm.n;
  let chisq = 0;
  let baseline = 0;
  const T = gm.M - (p * (p - 1)) / 2;
  let srmr = 0;
  for (let g = 0; g < G; g++) {
    let ss = 0;
    for (let r = 0; r < gm.M; r++) { const e = gm.s[g][r] - cur.m[g][r]; chisq += (N - G) * share[g] * gm.w[g][r] * e * e; if (r >= T) { ss += e * e; baseline += (N - G) * share[g] * gm.w[g][r] * gm.s[g][r] ** 2; } }
    srmr += (gm.mom[g].n / N) * Math.sqrt(ss / ((p * (p + 1)) / 2));
  }
  const df = G * gm.M - q;
  const baselineDf = G * (gm.M - T);
  const { V, B } = meat(gm, D, share);
  const base = { level, theta: x, converged, identified, q, df, chisq, baseline, baselineDf, srmr, D, B, L };
  if (o.light) return { ...base, scaled: NaN, factor: NaN, shift: NaN, baselineScaled: NaN, means: [] };
  // tr(UΓ) = tr(WΓ) − tr(E B) and tr((UΓ)²) = tr((WΓ)²) − 2 tr(E Δ'WΓWΓWΔ) + tr((E B)²), with E = (Δ'WΔ)⁻¹
  const { M } = gm;
  const square = (from: number) => gm.C.reduce((s, c) => { for (let a = from; a < M; a++) for (let b = from; b < M; b++) s += c[a * M + b] ** 2; return s; }, 0);
  let [t1, t2] = [G * M, square(0)];
  if (inv) {
    const VV = mat(q, q);
    for (const v of V) for (let r = 0; r < M; r++) for (let a = 0; a < q; a++) { const u = v[r * q + a]; if (u) for (let b = 0; b <= a; b++) VV.a[a * q + b] += u * v[r * q + b]; }
    const EB = mat(q, q);
    for (let a = 0; a < q; a++) for (let c = 0; c < q; c++) { const u = inv.a[a * q + c]; if (u) for (let b = 0; b < q; b++) EB.a[a * q + b] += u * B.a[c * q + b]; }
    for (let a = 0; a < q; a++) { t1 -= EB.a[a * q + a]; for (let b = 0; b < q; b++) t2 += EB.a[a * q + b] * EB.a[b * q + a] - 2 * inv.a[a * q + b] * (b <= a ? VV.a[a * q + b] : VV.a[b * q + a]); }
  }
  const m = df > 0 && inv ? adjust(chisq, df, { t1, t2 }) : { v: chisq, factor: 1, shift: 0 };
  const b = adjust(baseline, baselineDf, { t1: baselineDf, t2: square(T) });
  // Robust standard errors of the factor means
  const means = [...L.alpha].map(([k, i]) => { const [factor, group] = k.split(',').map(Number); return { factor, group, est: x[i], se: null as number | null, i }; });
  if (inv) for (const a of means) {
    let v = 0;
    for (let c = 0; c < q; c++) for (let d = 0; d < q; d++) v += inv.a[a.i * q + c] * B.a[c * q + d] * inv.a[d * q + a.i];
    a.se = Math.sqrt(Math.max(0, v) / (N - G));
  }
  return { ...base, scaled: m.v, factor: m.factor, shift: m.shift, baselineScaled: b.v, means: means.map(({ i: _i, ...r }) => r), D };
}

/** χ² difference of two levels: the groups' moments stacked, weighted by group size. */
export function groupDifference(free: GroupFit, tight: GroupFit, gm: GroupMoments): { chisq: number; df: number } | null {
  const G = gm.mom.length;
  const stack = (D: Mat[]): Mat => { const a = new Float64Array(G * D[0].a.length); D.forEach((d, g) => a.set(d.a, g * d.a.length)); return { r: G * gm.M, c: D[0].c, a }; };
  const w = new Float64Array(G * gm.M);
  gm.mom.forEach((m, g) => { for (let r = 0; r < gm.M; r++) w[g * gm.M + r] = (gm.w[g][r] * (m.n - 1)) / (gm.n - G); });
  return differenceTest({ D: stack(free.D), w, B: free.B, chisq: free.chisq }, { D: stack(tight.D), chisq: tight.chisq });
}
