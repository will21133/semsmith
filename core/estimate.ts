// Maximum likelihood estimation by Fisher scoring with step halving.
// Handles complete data (covariances and means), incomplete data (FIML, by missing-data pattern) and several groups.
import { mat, mul, transpose, pick, inverse, clone, spdInverse, chol, cholInverse, eigenSym, matVec, type Mat } from './linalg.ts';
import type { Element, Spec } from './spec.ts';
import type { GroupSample, Sample } from './sample.ts';

export interface GroupState {
  /** The symmetric arrows, with the residual variances that follow from the rest of the model filled in. */
  S: Mat;
  /** (I − A)⁻¹ */
  B: Mat;
  /** Implied covariances of all variables. */
  full: Mat;
  Sigma: Mat;
  mu: Float64Array;
  /** (I − A)⁻¹ m for all variables */
  meanAll: Float64Array;
}

export interface FitResult {
  theta: Float64Array;
  converged: boolean;
  iterations: number;
  /** ½ Σ n [log|Σ| + tr(SΣ⁻¹) + …]; the −log-likelihood without its constant */
  objective: number;
  states: GroupState[];
  /** Information matrix (expected, or observed for FIML) in units of the sample. */
  info: Mat;
  /** Covariance matrix of the estimates, or null when the model is not identified. */
  vcov: Mat | null;
  /** Parameters involved when the information matrix is singular. */
  unidentified: number[];
}

export function matricesAt(spec: Spec, theta: ArrayLike<number>, g: number): { A: Mat; S: Mat; m: Float64Array } {
  const { t } = spec;
  const A = mat(t, t);
  const S = mat(t, t);
  const m = new Float64Array(t);
  for (const e of spec.elements) {
    if (e.group !== g) continue;
    const v = e.par >= 0 ? theta[e.par] : e.value;
    if (e.mat === 'A') A.a[e.i * t + e.j] = v;
    else if (e.mat === 'S') S.a[e.i * t + e.j] = S.a[e.j * t + e.i] = v;
    else m[e.i] = v;
  }
  return { A, S, m };
}

export function implied(spec: Spec, theta: ArrayLike<number>, g: number): GroupState | null {
  const { t, p } = spec;
  const { A, S, m } = matricesAt(spec, theta, g);
  const I = mat(t, t);
  for (let i = 0; i < t * t; i++) I.a[i] = -A.a[i];
  for (let i = 0; i < t; i++) I.a[i * t + i] += 1;
  const B = inverse(I);
  if (!B) return null;
  if (spec.unit?.length && !fillUnit(spec, B, S)) return null;
  const full = mul(mul(B, S), transpose(B));
  const Sigma = mat(p, p);
  for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) Sigma.a[i * p + j] = (full.a[i * t + j] + full.a[j * t + i]) / 2;
  const meanAll = matVec(B, m);
  return { S, B, full, Sigma, mu: meanAll.slice(0, p), meanAll };
}

/** Residual variances of ordinal variables: they make the variance of each latent response, given the covariates, 1. */
function fillUnit(spec: Spec, B: Mat, S: Mat): boolean {
  const { t } = spec;
  const u = spec.unit!;
  const C = clone(S);
  for (const i of [...u, ...spec.given!]) C.a[i * t + i] = 0;
  for (const i of spec.given!) for (let j = 0; j < t; j++) C.a[i * t + j] = C.a[j * t + i] = 0;
  const need = u.map((i) => {
    let v = 1;
    for (let a = 0; a < t; a++) { const b = B.a[i * t + a]; if (b) for (let c = 0; c < t; c++) v -= b * C.a[a * t + c] * B.a[i * t + c]; }
    return v;
  });
  const k = u.length;
  const M = mat(k, k);
  let plain = true;
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { M.a[a * k + b] = B.a[u[a] * t + u[b]] ** 2; if (a !== b && M.a[a * k + b]) plain = false; }
  const inv = plain ? null : inverse(M);
  if (!plain && !inv) return false;
  u.forEach((i, a) => (S.a[i * t + i] = inv ? need.reduce((s, v, b) => s + inv.a[a * k + b] * v, 0) : need[a] / M.a[a * k + a]));
  return true;
}

/** Value of an element: a free parameter, a fixed value, or a residual variance that follows from the rest. */
export const valueOf = (spec: Spec, e: Element, theta: ArrayLike<number>, st: GroupState): number => (e.par >= 0 ? theta[e.par] : e.mat === 'S' && e.i === e.j && spec.unit?.includes(e.i) ? st.S.a[e.i * spec.t + e.i] : e.value);

/** Multiplier of a group: N for normal likelihood, N − 1 for the Wishart convention. */
export const weight = (g: GroupSample, wishart: boolean) => (wishart ? g.n - 1 : g.n);

interface Piece {
  /** W(Σ − S*)W padded to p × p, summed over patterns, times n */
  Q: Mat;
  /** Σ n Wᵀ(x̄ − μ) padded */
  b: Float64Array;
  value: number;
  /** Patterns: weight and inverse covariance padded to p × p */
  W: { n: number; inv: Mat }[];
}

function pieceOf(st: GroupState, g: GroupSample, p: number, means: boolean, wishart: boolean): Piece | null {
  if (!g.patterns) {
    const s = spdInverse(st.Sigma);
    if (!s) return null;
    const n = weight(g, wishart);
    const k = wishart ? g.n / (g.n - 1) : 1;
    const Star = mat(p, p);
    for (let i = 0; i < p * p; i++) Star.a[i] = g.S.a[i] * k;
    const d = new Float64Array(p);
    if (means) {
      for (let i = 0; i < p; i++) d[i] = g.mean[i] - st.mu[i];
      for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) Star.a[i * p + j] += d[i] * d[j];
    }
    const WS = mul(s.inv, Star);
    let tr = 0;
    for (let i = 0; i < p; i++) tr += WS.a[i * p + i];
    const WSW = mul(WS, s.inv);
    const Q = mat(p, p);
    for (let i = 0; i < p * p; i++) Q.a[i] = n * (s.inv.a[i] - WSW.a[i]);
    const b = matVec(s.inv, d);
    for (let i = 0; i < p; i++) b[i] *= n;
    return { Q, b, value: 0.5 * n * (s.logdet + tr), W: [{ n, inv: s.inv }] };
  }
  const Q = mat(p, p);
  const b = new Float64Array(p);
  const W: Piece['W'] = [];
  let value = 0;
  for (const pt of g.patterns) {
    const k = pt.obs.length;
    const s = spdInverse(pick(st.Sigma, pt.obs));
    if (!s) return null;
    const d = new Float64Array(k);
    for (let i = 0; i < k; i++) d[i] = pt.mean[i] - st.mu[pt.obs[i]];
    const Star = mat(k, k);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) Star.a[i * k + j] = pt.S.a[i * k + j] + d[i] * d[j];
    const WS = mul(s.inv, Star);
    let tr = 0;
    for (let i = 0; i < k; i++) tr += WS.a[i * k + i];
    const WSW = mul(WS, s.inv);
    const pad = mat(p, p);
    const wd = matVec(s.inv, d);
    for (let i = 0; i < k; i++) {
      b[pt.obs[i]] += pt.n * wd[i];
      for (let j = 0; j < k; j++) {
        const at = pt.obs[i] * p + pt.obs[j];
        Q.a[at] += pt.n * (s.inv.a[i * k + j] - WSW.a[i * k + j]);
        pad.a[at] = s.inv.a[i * k + j];
      }
    }
    W.push({ n: pt.n, inv: pad });
    value += 0.5 * pt.n * (s.logdet + tr);
  }
  return { Q, b, value, W };
}

/** ∂Σ for an element is w (u vᵀ + v uᵀ); u is a column of B, v of B or of the implied covariances. */
export const isHalf = (e: Element) => (e.mat === 'S' && e.i === e.j ? 0.5 : 1);

/** Gradient for a list of elements (each as if it were its own parameter). */
function elementGradient(els: Element[], st: GroupState, pc: Piece, p: number, t: number): Float64Array {
  const Bo = sub(st.B, p, t);
  const Ho = sub(st.full, p, t);
  const QB = mul(pc.Q, Bo);
  const BQB = mul(transpose(Bo), QB);
  const BQH = mul(transpose(QB), Ho);
  const bB = matVec(transpose(Bo), pc.b);
  const out = new Float64Array(els.length);
  els.forEach((e, k) => {
    if (e.mat === 'S') out[k] = isHalf(e) * BQB.a[e.i * t + e.j];
    else if (e.mat === 'A') out[k] = BQH.a[e.i * t + e.j] - bB[e.i] * st.meanAll[e.j];
    else out[k] = -bB[e.i];
  });
  return out;
}

const sub = (m: Mat, p: number, t: number): Mat => ({ r: p, c: t, a: m.a.slice(0, p * t) });

/** Expected information among elements. */
function elementInfo(els: Element[], st: GroupState, pc: Piece, p: number, t: number): Mat {
  const k = els.length;
  const out = mat(k, k);
  const Bo = sub(st.B, p, t);
  const Ho = sub(st.full, p, t);
  const Bt = transpose(Bo);
  const Ht = transpose(Ho);
  for (const { n, inv } of pc.W) {
    const WB = mul(inv, Bo);
    const WH = mul(inv, Ho);
    const BB = mul(Bt, WB);
    const BH = mul(Bt, WH);
    const HH = mul(Ht, WH);
    for (let x = 0; x < k; x++) {
      const e = els[x];
      for (let y = 0; y <= x; y++) {
        const f = els[y];
        let v = 0;
        if (e.mat !== 'M' && f.mat !== 'M') {
          const uu = BB.a[e.i * t + f.i];
          let vv: number;
          let uv: number;
          let vu: number;
          if (e.mat === 'S' && f.mat === 'S') {
            vv = BB.a[e.j * t + f.j];
            uv = BB.a[e.i * t + f.j];
            vu = BB.a[e.j * t + f.i];
          } else if (e.mat === 'A' && f.mat === 'A') {
            vv = HH.a[e.j * t + f.j];
            uv = BH.a[e.i * t + f.j];
            vu = BH.a[f.i * t + e.j];
          } else if (e.mat === 'S') {
            vv = BH.a[e.j * t + f.j];
            uv = BH.a[e.i * t + f.j];
            vu = BB.a[e.j * t + f.i];
          } else {
            vv = BH.a[f.j * t + e.j];
            uv = BB.a[e.i * t + f.j];
            vu = BH.a[f.i * t + e.j];
          }
          v = isHalf(e) * isHalf(f) * (uu * vv + uv * vu);
        }
        // Mean part: ∂μ for A is u·mean_j, for M is u
        if (e.mat !== 'S' && f.mat !== 'S') {
          const a = e.mat === 'A' ? st.meanAll[e.j] : 1;
          const b = f.mat === 'A' ? st.meanAll[f.j] : 1;
          if (a !== 0 && b !== 0) v += a * b * BB.a[e.i * t + f.i];
        }
        out.a[x * k + y] += n * v;
      }
    }
  }
  for (let x = 0; x < k; x++) for (let y = 0; y < x; y++) out.a[y * k + x] = out.a[x * k + y];
  return out;
}

export interface Evaluation {
  value: number;
  states: GroupState[];
  pieces: Piece[];
}
export function evaluate(spec: Spec, sample: Sample, theta: ArrayLike<number>, wishart = false): Evaluation | null {
  const states: GroupState[] = [];
  const pieces: Piece[] = [];
  let value = 0;
  for (let g = 0; g < spec.nGroups; g++) {
    const st = implied(spec, theta, g);
    if (!st) return null;
    const pc = pieceOf(st, sample.groups[g], spec.p, spec.means, wishart);
    if (!pc || !Number.isFinite(pc.value)) return null;
    states.push(st);
    pieces.push(pc);
    value += pc.value;
  }
  return { value, states, pieces };
}

/** Free elements per group (computed once per spec). */
const freeCache = new WeakMap<Spec, Element[][]>();
function freeElements(spec: Spec): Element[][] {
  let f = freeCache.get(spec);
  if (!f) {
    f = Array.from({ length: spec.nGroups }, (_, g) => spec.elements.filter((e) => e.group === g && e.par >= 0));
    freeCache.set(spec, f);
  }
  return f;
}

export function gradient(spec: Spec, ev: Evaluation): Float64Array {
  const out = new Float64Array(spec.q);
  freeElements(spec).forEach((els, g) => {
    const v = elementGradient(els, ev.states[g], ev.pieces[g], spec.p, spec.t);
    els.forEach((e, k) => (out[e.par] += v[k]));
  });
  return out;
}

export function information(spec: Spec, ev: Evaluation): Mat {
  const out = mat(spec.q, spec.q);
  freeElements(spec).forEach((els, g) => {
    const v = elementInfo(els, ev.states[g], ev.pieces[g], spec.p, spec.t);
    const k = els.length;
    for (let x = 0; x < k; x++) for (let y = 0; y < k; y++) out.a[els[x].par * spec.q + els[y].par] += v.a[x * k + y];
  });
  return out;
}

/** Score, own information and information with the free parameters for elements that are not in the model. */
export function candidateScores(spec: Spec, ev: Evaluation, g: number, cands: Element[]) {
  const free = freeElements(spec)[g];
  const all = [...cands, ...free];
  const gr = elementGradient(cands, ev.states[g], ev.pieces[g], spec.p, spec.t);
  const inf = elementInfo(all, ev.states[g], ev.pieces[g], spec.p, spec.t);
  const k = all.length;
  return cands.map((_, x) => {
    const cross = new Float64Array(spec.q);
    free.forEach((e, y) => (cross[e.par] += inf.a[x * k + cands.length + y]));
    return { score: -gr[x], own: inf.a[x * k + x], cross };
  });
}

/** Per-row scores (complete data) for robust standard errors: n × q, and Σ zᵀVz for the scaling factor. */
export function caseScores(spec: Spec, sample: Sample, ev: Evaluation) {
  const { p, t, q } = spec;
  const J = mat(q, q);
  let trVG = 0;
  freeElements(spec).forEach((els0, g) => {
    const els = els0.filter((e) => e.mat !== 'M');
    const gs = sample.groups[g];
    const st = ev.states[g];
    const W = ev.pieces[g].W[0].inv;
    const Bo = sub(st.B, p, t);
    const Ho = sub(st.full, p, t);
    const BW = mul(transpose(Bo), W);
    const HW = mul(transpose(Ho), W);
    const WSW = mul(mul(W, gs.S), W);
    const BWSWB = mul(mul(transpose(Bo), WSW), Bo);
    const BWSWH = mul(mul(transpose(Bo), WSW), Ho);
    const WS = mul(W, gs.S);
    let trWSWS = 0;
    for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) trWSWS += WS.a[i * p + j] * WS.a[j * p + i];
    const d = new Float64Array(p);
    const s = new Float64Array(q);
    const rows = gs.rows!;
    for (let r = 0; r < gs.n; r++) {
      for (let j = 0; j < p; j++) d[j] = rows[r * p + j] - gs.mean[j];
      const bd = matVec(BW, d);
      const hd = matVec(HW, d);
      s.fill(0);
      for (const e of els) s[e.par] += isHalf(e) * (bd[e.i] * (e.mat === 'S' ? bd[e.j] : hd[e.j]) - (e.mat === 'S' ? BWSWB : BWSWH).a[e.i * t + e.j]);
      for (let x = 0; x < q; x++) if (s[x] !== 0) for (let y = 0; y < q; y++) J.a[x * q + y] += s[x] * s[y];
      const Wd = matVec(W, d);
      let dWd = 0;
      for (let j = 0; j < p; j++) dWd += d[j] * Wd[j];
      const WSWd = matVec(WSW, d);
      let dWSWd = 0;
      for (let j = 0; j < p; j++) dWSWd += d[j] * WSWd[j];
      trVG += 0.5 * (dWd * dWd - 2 * dWSWd + trWSWS);
    }
  });
  return { J, trVG };
}

// ---------- Starting values ----------

export function startValues(spec: Spec, sample: Sample): Float64Array {
  const th = new Float64Array(spec.q);
  const done = new Uint8Array(spec.q);
  const { p } = spec;
  for (let g = 0; g < spec.nGroups; g++) {
    const gs = sample.groups[g];
    const S = gs.S;
    const sd = (i: number) => Math.sqrt(S.a[i * p + i]);
    // The indicator that anchors each factor: a fixed loading, else the first
    const anchor = new Map<number, { j: number; v: number }>();
    for (const e of spec.elements) {
      if (e.group !== g || e.mat !== 'A' || !spec.latent.has(e.j) || e.i >= p) continue;
      const a = anchor.get(e.j);
      if (!a || (e.par < 0 && e.value !== 0 && a.v === 0)) anchor.set(e.j, { j: e.i, v: e.par < 0 ? e.value : 0 });
    }
    const latSd = (l: number) => {
      const a = anchor.get(l);
      if (!a) return 1;
      return a.v !== 0 ? (0.7 * sd(a.j)) / Math.abs(a.v) : 1;
    };
    for (const e of spec.elements) {
      if (e.group !== g || e.par < 0 || done[e.par]) continue;
      done[e.par] = 1;
      let v = 0;
      if (e.mat === 'A') {
        if (e.op === '=~') {
          if (e.i < p) {
            const a = anchor.get(e.j)!;
            const c = a.j === e.i ? 1 : S.a[e.i * p + a.j];
            const sign = c < 0 ? -1 : 1;
            v = ((sign * 0.7 * sd(e.i)) / latSd(e.j)) * (a.v < 0 ? -1 : 1);
          } else v = (0.7 * latSd(e.i)) / latSd(e.j);
        }
      } else if (e.mat === 'S') {
        if (e.i === e.j) {
          const endo = spec.endo.has(e.i);
          v = e.i < p ? S.a[e.i * p + e.i] * (endo ? 0.5 : 1) : latSd(e.i) ** 2 * (endo ? 0.6 : 1);
        } else if (e.i < p && e.j < p && !spec.endo.has(e.i) && !spec.endo.has(e.j)) v = S.a[e.i * p + e.j];
      } else v = e.i < p ? gs.mean[e.i] : 0;
      th[e.par] = v;
    }
  }
  return th;
}

// ---------- Fitting ----------

export function solveStep(info: Mat, g: Float64Array): Float64Array {
  const q = info.r;
  // Scale to unit diagonal, then add the smallest ridge that makes the system positive definite
  const s = new Float64Array(q);
  for (let i = 0; i < q; i++) s[i] = 1 / Math.sqrt(Math.max(info.a[i * q + i], 1e-300));
  for (let ridge = 0; ; ridge = ridge ? ridge * 10 : 1e-10) {
    const m = mat(q, q);
    for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) m.a[i * q + j] = info.a[i * q + j] * s[i] * s[j];
    for (let i = 0; i < q; i++) m.a[i * q + i] += ridge;
    const l = chol(m, 1e-11);
    if (l || ridge > 10) {
      const inv = l ? cholInverse(l) : m;
      const sg = g.map((v, i) => v * s[i]);
      const x = matVec(inv, sg);
      return x.map((v, i) => -v * s[i]);
    }
  }
}

export interface FitOptions {
  wishart?: boolean;
  start?: ArrayLike<number>;
  maxIter?: number;
  /** Skip standard errors (bootstrap). */
  light?: boolean;
  tol?: number;
}

function iterate(spec: Spec, sample: Sample, start: ArrayLike<number>, o: FitOptions) {
  const wishart = !!o.wishart;
  let theta = Float64Array.from(start);
  let ev = evaluate(spec, sample, theta, wishart);
  if (!ev) return null;
  const tol = o.tol ?? 1e-11;
  let it = 0;
  let converged = false;
  let slow = 0;
  for (; it < (o.maxIter ?? 400); it++) {
    const g = gradient(spec, ev);
    const info = information(spec, ev);
    const step = solveStep(info, g);
    let dec = 0;
    for (let i = 0; i < spec.q; i++) dec -= g[i] * step[i];
    if (dec < tol * Math.max(1, sample.n / 100)) {
      converged = true;
      break;
    }
    let a = 1;
    let next: Evaluation | null = null;
    let cand = theta;
    for (let h = 0; h < 40; h++, a /= 2) {
      cand = theta.map((v, i) => v + a * step[i]);
      next = evaluate(spec, sample, cand, wishart);
      if (next && next.value <= ev.value - 1e-4 * a * dec) break;
      next = null;
    }
    if (!next) {
      // No further decrease within rounding error
      converged = dec < 1e-6;
      break;
    }
    slow = ev.value - next.value < 1e-9 ? slow + 1 : 0;
    theta = cand;
    ev = next;
    if (slow > 20) {
      converged = dec < 1e-6;
      break;
    }
  }
  return { theta, ev, it, converged };
}

export function fit(spec: Spec, sample: Sample, o: FitOptions = {}): FitResult | null {
  const base = o.start ?? startValues(spec, sample);
  let best = iterate(spec, sample, base, o);
  if (!best?.converged && !o.light) {
    // Other starting points: factors less correlated with their indicators, small pushes in either direction
    let seed = 7;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
    for (let k = 0; k < 8 && !best?.converged; k++) {
      const s0 = startValues(spec, sample);
      const s = s0.map((v) => v * (1 + 0.3 * rnd()) + 0.05 * rnd() * (Math.abs(v) + 0.1));
      const r = iterate(spec, sample, s, o);
      if (r && (!best || r.converged || r.ev.value < best.ev.value)) best = r;
    }
  }
  if (!best) return null;
  const { theta, ev, it, converged } = best;
  const res: FitResult = { theta, converged, iterations: it, objective: ev.value, states: ev.states, info: mat(0, 0), vcov: null, unidentified: [] };
  if (o.light) return res;
  const expected = information(spec, ev);
  const q = spec.q;
  const sing = singular(expected);
  res.unidentified = sing;
  res.info = expected;
  if (sample.groups.some((g) => g.patterns)) {
    const H = observedInformation(spec, sample, theta, !!o.wishart);
    if (H) res.info = H;
  }
  if (!sing.length && q) {
    const inv = inverse(res.info) ?? inverse(expected);
    res.vcov = inv;
  }
  return res;
}

/** Parameters behind a (numerically) singular information matrix. */
export function singular(info: Mat): number[] {
  const q = info.r;
  if (!q) return [];
  const s = new Float64Array(q);
  const zero: number[] = [];
  for (let i = 0; i < q; i++) {
    const v = info.a[i * q + i];
    if (!(v > 1e-14)) zero.push(i);
    s[i] = v > 0 ? 1 / Math.sqrt(v) : 0;
  }
  if (zero.length) return zero;
  const m = mat(q, q);
  for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) m.a[i * q + j] = info.a[i * q + j] * s[i] * s[j];
  const { values, vectors } = eigenSym(m);
  if (values[q - 1] > 1e-7) return [];
  const w = Array.from({ length: q }, (_, i) => Math.abs(vectors.a[i * q + q - 1]));
  const mx = Math.max(...w);
  return w.map((v, i) => [v, i]).filter(([v]) => v > 0.25 * mx).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
}

/** Quick refit from a nearby solution (bootstrap): BFGS that starts with the inverse information of the original fit. */
export function refit(spec: Spec, sample: Sample, start: Float64Array, H0: Mat, wishart = false): { theta: Float64Array; states: GroupState[] } | null {
  const q = spec.q;
  let H = clone(H0);
  let x = start.slice();
  let ev = evaluate(spec, sample, x, wishart);
  if (!ev) return null;
  let g = gradient(spec, ev);
  for (let it = 0; it < 200; it++) {
    const Hg = matVec(H, g);
    let dec = 0;
    for (let i = 0; i < q; i++) dec += g[i] * Hg[i];
    if (!(dec > 0)) {
      H = clone(H0);
      if (it > 100) return null;
      const again = matVec(H, g);
      dec = 0;
      for (let i = 0; i < q; i++) dec += g[i] * again[i];
      Hg.set(again);
      if (!(dec > 0)) return dec === 0 ? { theta: x, states: ev.states } : null;
    }
    // The squared distance to the optimum in standard errors
    if (dec < 1e-7) return { theta: x, states: ev.states };
    let a = 1;
    let next: Evaluation | null = null;
    let cand = x;
    for (let h = 0; h < 30; h++, a /= 2) {
      cand = x.map((v, i) => v - a * Hg[i]);
      next = evaluate(spec, sample, cand, wishart);
      if (next && next.value <= ev.value - 1e-4 * a * dec) break;
      next = null;
    }
    if (!next) return dec < 1e-4 ? { theta: x, states: ev.states } : null;
    const g2 = gradient(spec, next);
    const s = cand.map((v, i) => v - x[i]);
    const y = g2.map((v, i) => v - g[i]);
    let sy = 0;
    for (let i = 0; i < q; i++) sy += s[i] * y[i];
    if (sy > 1e-14) {
      const Hy = matVec(H, y);
      let yHy = 0;
      for (let i = 0; i < q; i++) yHy += y[i] * Hy[i];
      const c = (1 + yHy / sy) / sy;
      for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) H.a[i * q + j] += c * s[i] * s[j] - (Hy[i] * s[j] + s[i] * Hy[j]) / sy;
    }
    x = cand;
    ev = next;
    g = g2;
  }
  return null;
}

/** Hessian of the objective, by central differences of the analytic gradient. */
export function observedInformation(spec: Spec, sample: Sample, theta: Float64Array, wishart: boolean): Mat | null {
  const q = spec.q;
  const H = mat(q, q);
  for (let j = 0; j < q; j++) {
    const h = 1e-4 * Math.max(Math.abs(theta[j]), 0.1);
    const up = theta.slice();
    const dn = theta.slice();
    up[j] += h;
    dn[j] -= h;
    const eu = evaluate(spec, sample, up, wishart);
    const ed = evaluate(spec, sample, dn, wishart);
    if (!eu || !ed) return null;
    const gu = gradient(spec, eu);
    const gd = gradient(spec, ed);
    for (let i = 0; i < q; i++) H.a[i * q + j] = (gu[i] - gd[i]) / (2 * h);
  }
  for (let i = 0; i < q; i++) for (let j = 0; j < i; j++) H.a[i * q + j] = H.a[j * q + i] = (H.a[i * q + j] + H.a[j * q + i]) / 2;
  return H;
}
