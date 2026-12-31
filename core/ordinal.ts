// Ordinal variables (Likert items, yes/no answers): thresholds, polychoric and polyserial correlations with their
// asymptotic covariances (Muthén 1984), and diagonally weighted least squares with robust standard errors and the
// scaled-and-shifted χ². Known as WLSMV in Mplus and lavaan; delta parameterisation, covariates conditioned on.
import { UserError } from './model.ts';
import { dnorm, qnorm } from './dist.ts';
import { mat, inverse, spdInverse, type Mat } from './linalg.ts';

// ---------- Normal probabilities ----------

const PA = [2.2352520354606839287, 161.02823106855587881, 1067.6894854603709582, 18154.981253343561249, 0.065682337918207449113];
const PB = [47.20258190468824187, 976.09855173777669322, 10260.932208618978205, 45507.789335026729956];
const PC = [0.39894151208813466764, 8.8831497943883759412, 93.506656132177855979, 597.27027639480026226, 2494.5375852903726711, 6848.1904505362823326, 11602.651437647350124, 9842.7148383839780218, 1.0765576773720192317e-8];
const PD = [22.266688044328115691, 235.38790178262499861, 1519.377599407554805, 6485.558298266760755, 18615.571640885098091, 34900.952721145977266, 38912.003286093271411, 19685.429676859990727];
const PP = [0.21589853405795699, 0.1274011611602473639, 0.022235277870649807, 0.001421619193227893466, 2.9112874951168792e-5, 0.02307344176494017303];
const PQ = [1.28426009614491121, 0.468238212480865118, 0.0659881378689285515, 0.00378239633202758244, 7.29751555083966205e-5];

/** Φ(z) by Cody's rational approximations: as exact as dist.ts and much faster, because pairs of items need millions. */
export function pnorm(z: number): number {
  const y = Math.abs(z);
  let v: number;
  if (y <= 0.67448975) {
    const q = y > 1.11e-16 ? z * z : 0;
    let a = PA[4] * q;
    let b = q;
    for (let i = 0; i < 3; i++) { a = (a + PA[i]) * q; b = (b + PB[i]) * q; }
    return 0.5 + (z * (a + PA[3])) / (b + PB[3]);
  }
  if (y > 38.6) v = 0;
  else {
    if (y <= 5.656854249492381) {
      let a = PC[8] * y;
      let b = y;
      for (let i = 0; i < 7; i++) { a = (a + PC[i]) * y; b = (b + PD[i]) * y; }
      v = (a + PC[7]) / (b + PD[7]);
    } else {
      const q = 1 / (y * y);
      let a = PP[5] * q;
      let b = q;
      for (let i = 0; i < 4; i++) { a = (a + PP[i]) * q; b = (b + PQ[i]) * q; }
      v = (0.3989422804014327 - (q * (a + PP[4])) / (b + PQ[4])) / y;
    }
    const t = Math.trunc(y * 16) / 16;
    v *= Math.exp(-t * t * 0.5) * Math.exp(-(y - t) * (y + t) * 0.5);
  }
  return z > 0 ? 1 - v : v;
}

const GL: [number[], number[]][] = [
  [[-0.9324695142031522, -0.6612093864662647, -0.238619186083197], [0.1713244923791705, 0.3607615730481384, 0.4679139345726904]],
  [[-0.9815606342467191, -0.904117256370475, -0.769902674194305, -0.5873179542866171, -0.3678314989981802, -0.1252334085114692], [0.04717533638651177, 0.1069393259953183, 0.1600783285433464, 0.2031674267230659, 0.2334925365383547, 0.2491470458134029]],
  [
    [-0.9931285991850949, -0.9639719272779138, -0.912234428251326, -0.8391169718222188, -0.7463319064601508, -0.636053680726515, -0.5108670019508271, -0.3737060887154196, -0.2277858511416451, -0.07652652113349733],
    [0.01761400713915212, 0.04060142980038694, 0.06267204833410906, 0.08327674157670475, 0.1019301198172404, 0.1181945319615184, 0.1316886384491766, 0.1420961093183821, 0.1491729864726037, 0.1527533871307259],
  ],
];

/** P(X > h, Y > k) for standard normal variables with correlation r (Drezner–Wesolowsky, as improved by Genz 2004). */
function upper(h: number, k: number, r: number): number {
  if (h === Infinity || k === Infinity) return 0;
  if (h === -Infinity) return pnorm(-k);
  if (k === -Infinity) return pnorm(-h);
  const ar = Math.abs(r);
  const [X, W] = GL[ar < 0.3 ? 0 : ar < 0.75 ? 1 : 2];
  let hk = h * k;
  let v = 0;
  if (ar < 0.925) {
    if (ar > 0) {
      const hs = (h * h + k * k) / 2;
      const as = Math.asin(r);
      for (let i = 0; i < X.length; i++)
        for (const s of [-1, 1]) {
          const sn = Math.sin((as * (s * X[i] + 1)) / 2);
          v += W[i] * Math.exp((sn * hk - hs) / (1 - sn * sn));
        }
      v *= as / (4 * Math.PI);
    }
    return v + pnorm(-h) * pnorm(-k);
  }
  if (r < 0) {
    k = -k;
    hk = -hk;
  }
  if (ar < 1) {
    const as = (1 - r) * (1 + r);
    let a = Math.sqrt(as);
    const bs = (h - k) ** 2;
    const c = (4 - hk) / 8;
    const d = (12 - hk) / 16;
    const asr = -(bs / as + hk) / 2;
    if (asr > -100) v = a * Math.exp(asr) * (1 - (c * (bs - as) * (1 - (d * bs) / 5)) / 3 + (c * d * as * as) / 5);
    if (-hk < 100) {
      const b = Math.sqrt(bs);
      v -= Math.exp(-hk / 2) * Math.sqrt(2 * Math.PI) * pnorm(-b / a) * b * (1 - (c * bs * (1 - (d * bs) / 5)) / 3);
    }
    a /= 2;
    for (let i = 0; i < X.length; i++)
      for (const s of [-1, 1]) {
        const xs = (a * (s * X[i] + 1)) ** 2;
        const rs = Math.sqrt(1 - xs);
        const e = -(bs / xs + hk) / 2;
        if (e > -100) v += a * W[i] * Math.exp(e) * (Math.exp((-hk * xs) / (2 * (1 + rs) ** 2)) / rs - (1 + c * xs * (1 + d * xs)));
      }
    v = -v / (2 * Math.PI);
  }
  if (r > 0) return v + pnorm(-Math.max(h, k));
  return -v + Math.max(0, pnorm(-h) - pnorm(-k));
}

/** P(X ≤ a, Y ≤ b). */
export const pbinorm = (a: number, b: number, r: number) => upper(-a, -b, r);
const dbinorm = (a: number, b: number, r: number) => (Number.isFinite(a) && Number.isFinite(b) ? Math.exp(-(a * a - 2 * r * a * b + b * b) / (2 * (1 - r * r))) / (2 * Math.PI * Math.sqrt(1 - r * r)) : 0);

// ---------- First stage: every variable by itself ----------

/** What the model is fitted to: observed variables given the covariates. */
export interface OrdinalMoments {
  /** Dependent variables (their column in the rows), which of them are ordinal, and the covariates. */
  y: number[];
  ordinal: boolean[];
  x: number[];
  n: number;
  /** Per variable: the values of its categories (empty when continuous), thresholds or [intercept], and how often each value occurs. */
  levels: number[][];
  counts: number[][];
  first: Float64Array[];
  /** Standard errors of the thresholds or the intercept. */
  firstSe: Float64Array[];
  /** Influence of every row on them: n × thresholds, per variable */
  firstInfl: Float64Array[];
  slopes: Float64Array[];
  /** Residual correlations among the latent responses, and residual standard deviations (1 when ordinal). */
  R: Mat;
  sd: Float64Array;
  /** Covariances of the covariates (divisor N − 1, as in lavaan). */
  Sx: Mat;
  meanX: Float64Array;
  /** What is modelled: variances of continuous variables, slopes, correlations or covariances. */
  items: { kind: 'var' | 'slope' | 'cov'; a: number; b: number }[];
  s: Float64Array;
  /** n × items influence of every row on every one of them. */
  Z: Float64Array;
  /** Asymptotic variances: the diagonal of Γ. */
  g: Float64Array;
  /** Pairs with a table that has empty cells, and pairs that agree perfectly. */
  empty: [number, number][];
  perfect: [number, number][];
}

interface Uni {
  /** Bounds of the row's category on the latent scale (ordinal), or the standardised residual */
  lo: Float64Array;
  hi: Float64Array;
  z: Float64Array;
  cat: Int32Array;
  levels: number[];
  counts: number[];
  par: Float64Array;
  /** n × k: influence of each row on each parameter */
  infl: Float64Array;
  k: number;
  nTh: number;
  sd: number;
}

function influence(score: Float64Array, n: number, k: number): { infl: Float64Array; cov: Mat } | null {
  const J = mat(k, k);
  for (let r = 0; r < n; r++) for (let a = 0; a < k; a++) { const v = score[r * k + a]; if (v !== 0) for (let b = 0; b < k; b++) J.a[a * k + b] += v * score[r * k + b]; }
  const inv = inverse(J);
  if (!inv) return null;
  const infl = new Float64Array(n * k);
  for (let r = 0; r < n; r++) for (let a = 0; a < k; a++) { let s = 0; for (let b = 0; b < k; b++) s += inv.a[a * k + b] * score[r * k + b]; infl[r * k + a] = s; }
  return { infl, cov: inv };
}

function solve(A: Mat, b: Float64Array): Float64Array | null {
  const inv = inverse(A);
  if (!inv) return null;
  return b.map((_, i) => { let s = 0; for (let j = 0; j < b.length; j++) s += inv.a[i * b.length + j] * b[j]; return s; });
}

function univariate(v: Float64Array, X: Float64Array, nx: number, ordinal: boolean, name: string): Uni {
  const n = v.length;
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  const z = new Float64Array(n);
  const cat = new Int32Array(n);
  if (!ordinal) {
    // Regression by least squares: intercept, slopes, residual variance
    const k = nx + 1;
    const XX = mat(k, k);
    const Xy = new Float64Array(k);
    const at = (r: number, a: number) => (a ? X[r * nx + a - 1] : 1);
    for (let r = 0; r < n; r++) for (let a = 0; a < k; a++) { Xy[a] += at(r, a) * v[r]; for (let b = 0; b < k; b++) XX.a[a * k + b] += at(r, a) * at(r, b); }
    const beta = solve(XX, Xy);
    let rss = 0;
    if (beta) for (let r = 0; r < n; r++) { let e = v[r]; for (let a = 0; a < k; a++) e -= beta[a] * at(r, a); z[r] = e; rss += e * e; }
    if (!beta || !(rss > 1e-12 * n)) throw new UserError(`“${name}” does not vary, or the covariates determine it exactly.`, `“${name}”没有变化，或者被协变量完全决定。`);
    const s2 = rss / n;
    const sd = Math.sqrt(s2);
    // Influence with the observed information: (X'X)⁻¹x·e for the coefficients, e² − σ² for the variance
    const XXi = inverse(XX)!;
    const infl = new Float64Array(n * (k + 1));
    for (let r = 0; r < n; r++) {
      for (let a = 0; a < k; a++) { let t = 0; for (let b = 0; b < k; b++) t += XXi.a[a * k + b] * at(r, b); infl[r * (k + 1) + a] = t * z[r]; }
      infl[r * (k + 1) + k] = (z[r] * z[r] - s2) / n;
      z[r] /= sd;
    }
    return { lo, hi, z, cat, levels: [], counts: [], par: Float64Array.from([...beta, s2]), infl, k: k + 1, nTh: 1, sd };
  }
  const levels = [...new Set(v)].sort((a, b) => a - b);
  if (levels.length < 2) throw new UserError(`Everyone gave the same answer to “${name}”, so it cannot be used.`, `“${name}”所有人的回答都一样，不能使用。`);
  const index = new Map(levels.map((l, i) => [l, i]));
  const counts = levels.map(() => 0);
  for (let r = 0; r < n; r++) counts[(cat[r] = index.get(v[r])!)]++;
  const nTh = levels.length - 1;
  const k = nTh + nx;
  const par = new Float64Array(k);
  let cum = 0;
  for (let c = 0; c < nTh; c++) par[c] = qnorm((cum += counts[c]) / n);
  const score = new Float64Array(n * k);
  // Ordered probit; without covariates the thresholds above are already the answer
  const run = (p: Float64Array) => {
    let ll = 0;
    for (let r = 0; r < n; r++) {
      let eta = 0;
      for (let a = 0; a < nx; a++) eta += p[nTh + a] * X[r * nx + a];
      const c = cat[r];
      hi[r] = c < nTh ? p[c] - eta : Infinity;
      lo[r] = c ? p[c - 1] - eta : -Infinity;
      const P = lo[r] > 0 ? pnorm(-lo[r]) - pnorm(-hi[r]) : pnorm(hi[r]) - pnorm(lo[r]);
      if (!(P > 0)) return NaN;
      ll += Math.log(P);
      const dh = Number.isFinite(hi[r]) ? dnorm(hi[r]) / P : 0;
      const dl = Number.isFinite(lo[r]) ? dnorm(lo[r]) / P : 0;
      for (let a = 0; a < k; a++) score[r * k + a] = 0;
      if (c < nTh) score[r * k + c] = dh;
      if (c) score[r * k + c - 1] = -dl;
      for (let a = 0; a < nx; a++) score[r * k + nTh + a] = (dl - dh) * X[r * nx + a];
    }
    return ll;
  };
  let ll = run(par);
  if (nx) {
    for (let it = 0; it < 200; it++) {
      const g = new Float64Array(k);
      const H = mat(k, k);
      for (let r = 0; r < n; r++) {
        for (let a = 0; a < k; a++) g[a] += score[r * k + a];
        // −∂² log P
        const c = cat[r];
        const P = lo[r] > 0 ? pnorm(-lo[r]) - pnorm(-hi[r]) : pnorm(hi[r]) - pnorm(lo[r]);
        const dh = Number.isFinite(hi[r]) ? (-hi[r] * dnorm(hi[r])) / P : 0;
        const dl = Number.isFinite(lo[r]) ? (-lo[r] * dnorm(lo[r])) / P : 0;
        const row = (w: number, th: number) => {
          if (!w) return;
          const e = (a: number) => (a === th ? 1 : a >= nTh ? -X[r * nx + a - nTh] : 0);
          for (let a = 0; a < k; a++) { const ea = e(a); if (ea) for (let b = 0; b < k; b++) H.a[a * k + b] -= w * ea * e(b); }
        };
        row(dh, c);
        row(-dl, c - 1);
        for (let a = 0; a < k; a++) { const s = score[r * k + a]; if (s) for (let b = 0; b < k; b++) H.a[a * k + b] += s * score[r * k + b]; }
      }
      const step = solve(H, g);
      if (!step) break;
      let gain = 0;
      for (let a = 0; a < k; a++) gain += step[a] * g[a];
      if (Math.abs(gain) < 1e-16 * n) break;
      let h = 1;
      let next = NaN;
      const from = par.slice();
      for (let t = 0; t < 30; t++, h /= 2) {
        for (let a = 0; a < k; a++) par[a] = from[a] + h * step[a];
        next = run(par);
        if (next >= ll - 1e-10 * Math.abs(ll)) break;
      }
      ll = next;
    }
  }
  const inf = influence(score, n, k);
  if (!inf || !Number.isFinite(ll)) throw new UserError(`The covariates predict “${name}” perfectly, or are combinations of each other, so its regression has no solution.`, `协变量能完全预测“${name}”，或协变量之间互为组合，因此它的回归没有解。`);
  return { lo, hi, z, cat, levels, counts, par, infl: inf.infl, k, nTh, sd: 1 };
}

// ---------- Second stage: pairs ----------

/** Maximum of a log-likelihood in the correlation, given its first derivative and information. */
function bestCorrelation(eval_: (r: number) => { g: number; i: number }, start: number, tol = 1e-13): number {
  let lo = -0.99999;
  let hi = 0.99999;
  let r = Math.max(-0.95, Math.min(0.95, start));
  let before: { r: number; g: number } | null = null;
  for (let it = 0; it < 100; it++) {
    const now = eval_(r);
    const { g } = now;
    // The slope seen between the last two points is closer to the curvature than the expected information
    const seen = before && before.r !== r ? (before.g - g) / (r - before.r) : 0;
    const i = seen > 0 ? seen : now.i;
    before = { r, g };
    if (g > 0) lo = r;
    else hi = r;
    let next = i > 0 ? r + g / i : NaN;
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    if (Math.abs(next - r) < tol || hi - lo < tol) return next;
    r = next;
  }
  return r;
}

const CELL = 1e-300;

/** Thresholds, slopes and residual correlations of the rows (n × p, complete), with the influence of every row on them. */
export function ordinalMoments(rows: Float64Array, n: number, p: number, y: number[], ordinal: boolean[], x: number[], names: string[], near?: Mat): OrdinalMoments {
  const nx = x.length;
  const X = new Float64Array(n * nx);
  const meanX = new Float64Array(nx);
  for (let r = 0; r < n; r++) for (let a = 0; a < nx; a++) meanX[a] += (X[r * nx + a] = rows[r * p + x[a]]) / n;
  const Sx = mat(nx, nx);
  for (let r = 0; r < n; r++) for (let a = 0; a < nx; a++) for (let b = 0; b < nx; b++) Sx.a[a * nx + b] += ((X[r * nx + a] - meanX[a]) * (X[r * nx + b] - meanX[b])) / (n - 1);
  // Centred and scaled covariates keep the probit regressions well conditioned; undone below
  const scale = Array.from({ length: nx }, (_, a) => Math.sqrt(Sx.a[a * nx + a]) || 1);
  if (nx && !spdInverse(Sx)) throw new UserError('Some covariates do not vary or are exact combinations of others. Remove one of them.', '有的协变量没有变化，或是其他协变量的精确组合。请移除其中一个。');
  const Xs = X.map((v, i) => (v - meanX[i % nx]) / scale[i % nx]);
  const m = y.length;
  const uni = y.map((c, j) => univariate(Float64Array.from({ length: n }, (_, r) => rows[r * p + c]), Xs, nx, ordinal[j], names[c]));
  const R = mat(m, m);
  const items: OrdinalMoments['items'] = [];
  for (let j = 0; j < m; j++) if (!ordinal[j]) items.push({ kind: 'var', a: j, b: j });
  for (let j = 0; j < m; j++) for (let a = 0; a < nx; a++) items.push({ kind: 'slope', a: j, b: a });
  for (let i = 0; i < m; i++) for (let j = 0; j < i; j++) items.push({ kind: 'cov', a: i, b: j });
  const M = items.length;
  const Z = new Float64Array(n * M);
  const s = new Float64Array(M);
  const empty: [number, number][] = [];
  const perfect: [number, number][] = [];
  const back = uni.map((u) => Array.from({ length: nx }, (_, a) => u.par[u.nTh + a] / scale[a]));

  items.forEach((it, col) => {
    const u = uni[it.a];
    if (it.kind === 'var') {
      s[col] = u.par[u.k - 1];
      for (let r = 0; r < n; r++) Z[r * M + col] = u.infl[r * u.k + u.k - 1];
      return;
    }
    if (it.kind === 'slope') {
      s[col] = back[it.a][it.b];
      for (let r = 0; r < n; r++) Z[r * M + col] = u.infl[r * u.k + u.nTh + it.b] / scale[it.b];
      return;
    }
    const w = uni[it.b];
    const pr = pair(u, w, Xs, nx, n, ordinal[it.a], ordinal[it.b], near?.a[it.a * m + it.b]);
    if (pr.empty) empty.push([it.a, it.b]);
    if (pr.perfect) perfect.push([it.a, it.b]);
    R.a[it.a * m + it.b] = R.a[it.b * m + it.a] = pr.rho;
    // Covariance = correlation × standard deviations of the continuous ones
    const k = u.sd * w.sd;
    s[col] = pr.rho * k;
    for (let r = 0; r < n; r++) {
      let v = pr.infl[r] * k;
      if (!ordinal[it.a]) v += (s[col] / (2 * u.sd * u.sd)) * u.infl[r * u.k + u.k - 1];
      if (!ordinal[it.b]) v += (s[col] / (2 * w.sd * w.sd)) * w.infl[r * w.k + w.k - 1];
      Z[r * M + col] = v;
    }
  });
  for (let j = 0; j < m; j++) R.a[j * m + j] = 1;
  const g = new Float64Array(M);
  for (let r = 0; r < n; r++) for (let c = 0; c < M; c++) g[c] += Z[r * M + c] ** 2;
  for (let c = 0; c < M; c++) g[c] *= n;

  // Thresholds and intercepts at covariates of zero, on their own scale
  const first = uni.map((u, j) => {
    const sh = back[j].reduce((t, b, a) => t + b * meanX[a], 0);
    return Float64Array.from({ length: u.nTh }, (_, t) => (ordinal[j] ? u.par[t] + sh : u.par[0] - sh));
  });
  const firstInfl = uni.map((u, j) => {
    const out = new Float64Array(n * u.nTh);
    for (let r = 0; r < n; r++) for (let t = 0; t < u.nTh; t++) { let e = u.infl[r * u.k + t]; for (let a = 0; a < nx; a++) e += ((ordinal[j] ? 1 : -1) * meanX[a] * u.infl[r * u.k + u.nTh + a]) / scale[a]; out[r * u.nTh + t] = e; }
    return out;
  });
  const firstSe = uni.map((u, j) => Float64Array.from({ length: u.nTh }, (_, t) => {
    let v = 0;
    for (let r = 0; r < n; r++) v += firstInfl[j][r * u.nTh + t] ** 2;
    return Math.sqrt((v * n) / (n - 1));
  }));
  return { y, ordinal, x, n, levels: uni.map((u) => u.levels), counts: uni.map((u) => u.counts), first, firstSe, firstInfl, slopes: back.map((b) => Float64Array.from(b)), R, sd: Float64Array.from(uni, (u) => u.sd), Sx, meanX, items, s, Z, g, empty, perfect };
}

function pair(u: Uni, w: Uni, X: Float64Array, nx: number, n: number, ou: boolean, ow: boolean, near?: number): { rho: number; infl: Float64Array; empty: boolean; perfect: boolean } {
  let rho: number;
  let empty = false;
  let perfect = false;
  let info = 0;
  // A resample starts from the original correlation and need not be exact to the last digit
  const tol = near === undefined ? 1e-13 : 1e-6;
  const score = new Float64Array(n);
  // Derivatives of the pair's log-likelihood in the first-stage parameters, times the score of the correlation
  const du = new Float64Array(u.k);
  const dw = new Float64Array(w.k);
  const addTh = (q: Uni, d: Float64Array, r: number, hiD: number, loD: number, sc: number) => {
    const c = q.cat[r];
    if (c < q.nTh) d[c] += hiD * sc;
    if (c) d[c - 1] -= loD * sc;
    for (let a = 0; a < nx; a++) d[q.nTh + a] -= (hiD - loD) * X[r * nx + a] * sc;
  };
  if (ou && ow) {
    const [A, B] = [u.nTh + 1, w.nTh + 1];
    const T = new Float64Array(A * B);
    for (let r = 0; r < n; r++) T[u.cat[r] * B + w.cat[r]]++;
    empty = T.some((v) => v === 0);
    const rect = (h1: number, l1: number, h2: number, l2: number, r: number) => {
      const P = Math.max(CELL, pbinorm(h1, h2, r) - pbinorm(l1, h2, r) - pbinorm(h1, l2, r) + pbinorm(l1, l2, r));
      return { P, d: dbinorm(h1, h2, r) - dbinorm(l1, h2, r) - dbinorm(h1, l2, r) + dbinorm(l1, l2, r) };
    };
    // Tables without covariates: every row of a cell counts the same
    const cu = Float64Array.from([-Infinity, ...u.par.slice(0, u.nTh), Infinity]);
    const cw = Float64Array.from([-Infinity, ...w.par.slice(0, w.nTh), Infinity]);
    const start = near ?? (Math.sin((Math.PI / 2) * tau(T, A, B)) || 0);
    if (!nx) {
      const F = T.slice();
      if (A === 2 && B === 2 && empty) {
        // lavaan and Mplus add half a case to an empty cell of a 2 × 2 table, with the margins unchanged
        const zero = [0, 1, 2, 3].filter((i) => F[i] === 0);
        if (zero.length === 1) { const sg = zero[0] === 0 || zero[0] === 3 ? 0.5 : -0.5; F[0] += sg; F[3] += sg; F[1] -= sg; F[2] -= sg; } else perfect = true;
      }
      rho = perfect ? (T[0] > 0 ? 0.999 : -0.999) : bestCorrelation((r) => {
        let g = 0;
        let i = 0;
        for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) { const { P, d } = rect(cu[a + 1], cu[a], cw[b + 1], cw[b], r); if (F[a * B + b] > 0) g += (F[a * B + b] * d) / P; i += (n * d * d) / P; }
        return { g, i };
      }, start, tol);
      const cell = new Float64Array(A * B);
      const s1 = Math.sqrt(1 - rho * rho);
      const D = [new Float64Array(A * B), new Float64Array(A * B), new Float64Array(A * B), new Float64Array(A * B)];
      const cond = (a: number, h: number, l: number) => (Number.isFinite(a) ? dnorm(a) * (pnorm((h - rho * a) / s1) - pnorm((l - rho * a) / s1)) : 0);
      for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) {
        const c = a * B + b;
        const { P, d } = rect(cu[a + 1], cu[a], cw[b + 1], cw[b], rho);
        cell[c] = d / P;
        D[0][c] = cond(cu[a + 1], cw[b + 1], cw[b]) / P;
        D[1][c] = cond(cu[a], cw[b + 1], cw[b]) / P;
        D[2][c] = cond(cw[b + 1], cu[a + 1], cu[a]) / P;
        D[3][c] = cond(cw[b], cu[a + 1], cu[a]) / P;
      }
      for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) {
        const c = a * B + b;
        if (!T[c]) continue;
        const f = T[c] * cell[c];
        if (a < u.nTh) du[a] += D[0][c] * f;
        if (a) du[a - 1] -= D[1][c] * f;
        if (b < w.nTh) dw[b] += D[2][c] * f;
        if (b) dw[b - 1] -= D[3][c] * f;
      }
      for (let r = 0; r < n; r++) score[r] = cell[u.cat[r] * B + w.cat[r]];
    } else {
      rho = bestCorrelation((q) => {
        let g = 0;
        let i = 0;
        for (let r = 0; r < n; r++) { const { P, d } = rect(u.hi[r], u.lo[r], w.hi[r], w.lo[r], q); g += d / P; i += (d / P) ** 2; }
        return { g, i };
      }, start, tol);
      perfect = Math.abs(rho) > 0.9999;
      const s1 = Math.sqrt(1 - rho * rho);
      const cond = (a: number, h: number, l: number) => (Number.isFinite(a) ? dnorm(a) * (pnorm((h - rho * a) / s1) - pnorm((l - rho * a) / s1)) : 0);
      for (let r = 0; r < n; r++) {
        const { P, d } = rect(u.hi[r], u.lo[r], w.hi[r], w.lo[r], rho);
        score[r] = d / P;
        addTh(u, du, r, cond(u.hi[r], w.hi[r], w.lo[r]) / P, cond(u.lo[r], w.hi[r], w.lo[r]) / P, score[r]);
        addTh(w, dw, r, cond(w.hi[r], u.hi[r], u.lo[r]) / P, cond(w.lo[r], u.hi[r], u.lo[r]) / P, score[r]);
      }
    }
  } else if (!ou && !ow) {
    // Both continuous: the correlation of the residuals
    rho = 0;
    for (let r = 0; r < n; r++) rho += (u.z[r] * w.z[r]) / n;
    const infl = new Float64Array(n);
    // Of the correlation: z₁z₂ − ρ(z₁² + z₂²)/2
    for (let r = 0; r < n; r++) infl[r] = (u.z[r] * w.z[r] - (rho * (u.z[r] ** 2 + w.z[r] ** 2)) / 2) / n;
    return { rho, infl, empty, perfect: 1 - rho * rho < 1e-10 };
  } else {
    // One of each: polyserial
    const [o, c, dO, dC] = ou ? [u, w, du, dw] : [w, u, dw, du];
    const at = (q: number, r: number) => {
      const s1 = Math.sqrt(1 - q * q);
      const z = c.z[r];
      const h = (o.hi[r] - q * z) / s1;
      const l = (o.lo[r] - q * z) / s1;
      const P = Math.max(CELL, l > 0 ? pnorm(-l) - pnorm(-h) : pnorm(h) - pnorm(l));
      const fh = Number.isFinite(h) ? dnorm(h) : 0;
      const fl = Number.isFinite(l) ? dnorm(l) : 0;
      const d = ((fh ? fh * (q * o.hi[r] - z) : 0) - (fl ? fl * (q * o.lo[r] - z) : 0)) / (s1 ** 3 * P);
      return { P, fh, fl, d, s1, z };
    };
    let mean = 0;
    for (let r = 0; r < n; r++) mean += o.cat[r] / n;
    let vr = 0;
    let cv = 0;
    for (let r = 0; r < n; r++) { vr += (o.cat[r] - mean) ** 2 / n; cv += ((o.cat[r] - mean) * c.z[r]) / n; }
    rho = bestCorrelation((q) => {
      let g = 0;
      let i = 0;
      for (let r = 0; r < n; r++) { const { d } = at(q, r); g += d; i += d * d; }
      return { g, i };
    }, near ?? cv / Math.sqrt(vr), tol);
    perfect = Math.abs(rho) > 0.9999;
    // Observed information: minus the second derivatives of log P, P = Φ(h) − Φ(l), h = (τ − ρz)/√(1 − ρ²)
    const s1 = Math.sqrt(1 - rho * rho);
    const s3 = s1 ** 3;
    for (let r = 0; r < n; r++) {
      const { P, fh, fl, d, z } = at(rho, r);
      score[r] = d;
      const [th, tl] = [fh ? o.hi[r] : 0, fl ? o.lo[r] : 0];
      const h = (th - rho * z) / s1;
      const l = (tl - rho * z) / s1;
      const [hr, lr] = [(rho * th - z) / s3, (rho * tl - z) / s3];
      // ha, la: derivatives of h and l in the parameter; hra, lra: of hr and lr
      const second = (ha: number, la: number, hra: number, lra: number) => (fh * (hra - h * ha * hr) - fl * (lra - l * la * lr)) / P - (d * (fh * ha - fl * la)) / P;
      const up = second(1 / s1, 0, rho / s3, 0);
      const down = second(0, 1 / s1, 0, rho / s3);
      const dz = second(-rho / s1, -rho / s1, -1 / s3, -1 / s3);
      const c0 = o.cat[r];
      if (c0 < o.nTh) dO[c0] -= up;
      if (c0) dO[c0 - 1] -= down;
      for (let k = 0; k < nx; k++) { dO[o.nTh + k] += (up + down) * X[r * nx + k]; dC[1 + k] += (dz * X[r * nx + k]) / c.sd; }
      dC[0] += dz / c.sd;
      dC[c.k - 1] += (dz * z) / (2 * c.sd ** 2);
      info -= second(hr, lr, th / s3 + (3 * rho * hr) / (s1 * s1), tl / s3 + (3 * rho * lr) / (s1 * s1));
    }
  }
  if (!info) for (let r = 0; r < n; r++) info += score[r] ** 2;
  const infl = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    let v = score[r];
    for (let a = 0; a < u.k; a++) v -= du[a] * u.infl[r * u.k + a];
    for (let a = 0; a < w.k; a++) v -= dw[a] * w.infl[r * w.k + a];
    infl[r] = info > 0 ? v / info : 0;
  }
  return { rho, infl, empty, perfect };
}

/** Kendall's τ-b of a table, to start from. */
function tau(T: Float64Array, A: number, B: number): number {
  let c = 0;
  let d = 0;
  let tu = 0;
  let tw = 0;
  for (let i = 0; i < A * B; i++) for (let j = i + 1; j < A * B; j++) {
    const [a, b, a2, b2] = [Math.floor(i / B), i % B, Math.floor(j / B), j % B];
    const f = T[i] * T[j];
    if (!f) continue;
    if (a === a2) tu += f;
    else if (b === b2) tw += f;
    else if ((a - a2) * (b - b2) > 0) c += f;
    else d += f;
  }
  return (c - d) / Math.sqrt((c + d + tu) * (c + d + tw));
}
