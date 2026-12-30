// Moderation, mediation and moderated mediation with ordinary regressions, as the PROCESS macro does it:
// scale scores (means of items) or single columns, simple slopes, the Johnson–Neyman region, conditional indirect
// effects and the index of moderated mediation with bootstrap intervals.
import { UserError, indicatorIds, type Options, type Project, type RawData } from './model.ts';
import { numericColumn, rowFilter } from './sample.ts';
import { spdInverse } from './linalg.ts';
import { pfUpper, pt, qt } from './dist.ts';
import { quantile, rng } from './results.ts';
import { processSchema, type ProcessSpec, type Variable } from './processSpec.ts';

export { processSchema, type ProcessSpec, type Variable };

export interface Coef { name: string; b: number; se: number; t: number; p: number; lo: number; hi: number }
export interface Equation {
  outcome: string;
  coefs: Coef[];
  r2: number;
  f: number;
  df1: number;
  df2: number;
  p: number;
  /** What the product adds to R² */
  added: { term: string; dr2: number; f: number; df2: number; p: number }[];
}
export interface Slope { w: number; label: 'low' | 'mean' | 'high' | 'value'; b: number; se: number; t: number; p: number; lo: number; hi: number }
export interface Moderation {
  path: 'a' | 'b' | 'c';
  from: string;
  to: string;
  slopes: Slope[];
  /** Values of W where the slope turns significant, inside the range of the data; shares of rows below them */
  jn: { w: number; below: number }[];
  /** Significant at the low end of W's range? Tells which side of the first boundary is significant. */
  startsSignificant: boolean;
  /** Lines for the plot: Y at a low and a high value of the predictor, other variables at their means */
  lines: { w: number; label: Slope['label']; y: [number, number] }[];
  at: [number, number];
}
export interface Indirect { via: string; w: number | null; label: Slope['label'] | null; est: number; se: number; lo: number; hi: number }
export interface ProcessResult {
  spec: ProcessSpec;
  n: number;
  dropped: number;
  names: { x: string; y: string; m: string[]; w: string | null };
  level: number;
  means: { name: string; mean: number; sd: number; min: number; max: number; items: number; alpha: number | null }[];
  /** W has two values only */
  binary: boolean;
  equations: Equation[];
  moderation: Moderation[];
  direct: Slope[];
  indirect: Indirect[];
  /** Index of moderated mediation per mediator; when both paths are moderated, the difference high − low */
  index: { via: string; kind: 'index' | 'difference'; est: number; se: number; lo: number; hi: number }[];
  bootstrap: { asked: number; used: number } | null;
}

/** What can be chosen: every column, and every factor of the models as the mean of its items. */
export function choices(p: Pick<Project, 'data' | 'models'>): Variable[] {
  if (p.data?.kind !== 'raw') return [];
  const cols = p.data.columns.map((c) => c.name);
  const out = new Map<string, Variable>();
  for (const m of p.models) {
    const observed = indicatorIds(m);
    for (const f of m.nodes.filter((n) => n.kind === 'latent')) {
      const items = m.edges.filter((e) => e.kind === 'load' && e.from === f.id && observed.has(e.to)).map((e) => m.nodes.find((n) => n.id === e.to)!.name).filter((x) => cols.includes(x));
      if (items.length && !out.has(f.name) && !cols.includes(f.name)) out.set(f.name, { name: f.name, items });
    }
  }
  return [...out.values(), ...cols.map((name) => ({ name, items: [name] }))];
}

interface Fit { b: Float64Array; V: Float64Array; k: number; df: number; sse: number; sst: number; r2: number }

/** Least squares; the first column of X is the constant. Null when the columns depend on each other. */
function ols(X: Float64Array[], y: Float64Array, robust = false, only = false): Fit | null {
  const k = X.length, n = y.length;
  const A = { r: k, c: k, a: new Float64Array(k * k) }, c = new Float64Array(k);
  for (let i = 0; i < k; i++) {
    const u = X[i];
    for (let j = i; j < k; j++) {
      const v = X[j];
      let s = 0;
      for (let r = 0; r < n; r++) s += u[r] * v[r];
      A.a[i * k + j] = A.a[j * k + i] = s;
    }
    let s = 0;
    for (let r = 0; r < n; r++) s += u[r] * y[r];
    c[i] = s;
  }
  // Scaled to a unit diagonal, so that large units do not look like dependence
  const d = Float64Array.from({ length: k }, (_, i) => Math.sqrt(A.a[i * k + i]) || 1);
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) A.a[i * k + j] /= d[i] * d[j];
  const inv = spdInverse(A);
  if (!inv) return null;
  const I = inv.inv.a;
  for (let i = 0; i < k; i++) if (!(I[i * k + i] < 1e9)) return null;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) I[i * k + j] /= d[i] * d[j];
  const b = new Float64Array(k);
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) b[i] += I[i * k + j] * c[j];
  if (only) return { b, V: I, k, df: n - k, sse: NaN, sst: NaN, r2: NaN };
  let sse = 0, mean = 0, sst = 0;
  for (const v of y) mean += v / n;
  const e = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    let f = 0;
    for (let i = 0; i < k; i++) f += b[i] * X[i][r];
    e[r] = y[r] - f;
    sse += e[r] ** 2;
    sst += (y[r] - mean) ** 2;
  }
  const df = n - k, V = new Float64Array(k * k);
  if (!robust) for (let i = 0; i < k * k; i++) V[i] = (I[i] * sse) / df;
  else {
    const M = new Float64Array(k * k), h = new Float64Array(k);
    for (let r = 0; r < n; r++) {
      let lev = 0;
      for (let i = 0; i < k; i++) { h[i] = 0; for (let j = 0; j < k; j++) h[i] += I[i * k + j] * X[j][r]; lev += h[i] * X[i][r]; }
      const w = (e[r] / (1 - lev)) ** 2;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) M[i * k + j] += w * h[i] * h[j];
    }
    V.set(M);
  }
  return { b, V, k, df, sse, sst, r2: 1 - sse / sst };
}

const pT = (t: number, df: number) => 2 * pt(-Math.abs(t), df);

export function runProcess(p: Pick<Project, 'data' | 'options'>, given: ProcessSpec): ProcessResult {
  const s = processSchema.parse(given);
  const d = p.data;
  if (!d) throw new UserError('Import data first.', '请先导入数据。');
  if (d.kind !== 'raw') throw new UserError('Moderation needs raw data, not a covariance matrix.', '调节效应需要原始数据，不能用协方差矩阵。');
  const { x, y, w } = s;
  if (!x || !y) throw new UserError('Choose the predictor X and the outcome Y.', '请选择自变量 X 和因变量 Y。');
  if (!w && !s.m.length) throw new UserError('Choose a moderator W, a mediator M, or both.', '请选择调节变量 W、中介变量 M，或两个都选。');
  const on = new Set(w ? s.on.filter((k) => k === 'c' || s.m.length) : []);
  if (w && !on.size) throw new UserError('Choose which path the moderator changes.', '请选择调节变量影响哪一条路径。');
  const all: Variable[] = [x, y, ...s.m, ...(w ? [w] : []), ...s.covariates];
  const seen = new Map<string, string>();
  for (const v of all) for (const i of v.items) {
    if (seen.has(i)) throw new UserError(`“${i}” is used twice: in ${seen.get(i)} and in ${v.name}.`, `“${i}”用了两次：在 ${seen.get(i)} 和 ${v.name} 里。`);
    seen.set(i, v.name);
  }
  return calculate(d, p.options, s, on);
}

function calculate(d: RawData, options: Options, s: ProcessSpec, on: Set<'a' | 'b' | 'c'>): ProcessResult {
  const level = options.ciLevel, { x, y, w } = s as Required<ProcessSpec>;
  const all: Variable[] = [x, y, ...s.m, ...(w ? [w] : []), ...s.covariates];
  // Scores: means of the items; a row with a missing item is left out
  const raw = all.map((v) => v.items.map((i) => numericColumn(d, i)));
  const rows = rowFilter(d, options), keep = rows.filter((r) => raw.every((v) => v.every((c) => !Number.isNaN(c[r])))), n = keep.length;
  const params = 2 + s.m.length * 2 + s.covariates.length + (w ? 1 : 0) + on.size;
  if (n < params + 5) throw new UserError(`Only ${n} complete rows: too few for this model.`, `只有 ${n} 行完整数据，不够做这个模型。`);
  const score = raw.map((v) => Float64Array.from(keep, (r) => v.reduce((a, c) => a + c[r], 0) / v.length));
  const mean = (v: Float64Array) => v.reduce((a, b) => a + b, 0) / v.length;
  const variance = (v: Float64Array) => { const m = mean(v); return v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1); };
  const means = all.map((v, i) => {
    const k = v.items.length, total = variance(score[i]) * k * k;
    const each = raw[i].reduce((a, c) => a + variance(Float64Array.from(keep, (r) => c[r])), 0);
    return { name: v.name, mean: mean(score[i]), sd: Math.sqrt(variance(score[i])), min: score[i].reduce((a, b) => Math.min(a, b)), max: score[i].reduce((a, b) => Math.max(a, b)), items: k, alpha: k > 1 ? (k / (k - 1)) * (1 - each / total) : null };
  });
  for (const m of means) if (!(m.sd > 1e-12)) throw new UserError(`“${m.name}” has the same value in every row.`, `“${m.name}”每一行的值都一样。`);

  const at = { x: 0, y: 1, m: s.m.map((_, i) => 2 + i), w: w ? 2 + s.m.length : -1 };
  const covAt = s.covariates.map((_, i) => 2 + s.m.length + (w ? 1 : 0) + i);
  // Only variables that are multiplied are centred
  const shift = means.map((m, i) => (s.center && ((i === at.x && (on.has('a') || on.has('c'))) || (i === at.w && on.size > 0) || (at.m.includes(i) && on.has('b'))) ? m.mean : 0));
  const values = w ? [...new Set(score[at.w])].sort((a, b) => a - b) : [];
  const binary = values.length === 2;
  const W = w ? means[at.w] : null;
  const spots: { w: number; label: Slope['label'] }[] = !W ? [] : binary ? values.map((v) => ({ w: v, label: 'value' as const })) : [{ w: Math.max(W.min, W.mean - W.sd), label: 'low' }, { w: W.mean, label: 'mean' }, { w: Math.min(W.max, W.mean + W.sd), label: 'high' }];

  // Columns of each equation, by name of their role
  type Term = { key: string; name: string; col: (S: Float64Array[]) => Float64Array };
  const plain = (key: string, i: number): Term => ({ key, name: all[i].name, col: (S) => (shift[i] ? S[i].map((v) => v - shift[i]) : S[i]) });
  const times = (key: string, i: number, j: number): Term => ({ key, name: `${all[i].name} × ${all[j].name}`, col: (S) => S[i].map((v, r) => (v - shift[i]) * (S[j][r] - shift[j])) });
  const cov = covAt.map((i, k) => plain(`z${k}`, i));
  const eqs: { y: number; terms: Term[] }[] = at.m.map((i) => ({ y: i, terms: [plain('x', at.x), ...(on.has('a') ? [plain('w', at.w), times('xw', at.x, at.w)] : []), ...cov] }));
  eqs.push({ y: at.y, terms: [plain('x', at.x), ...at.m.map((i, k) => plain(`m${k}`, i)), ...(on.has('b') || on.has('c') ? [plain('w', at.w)] : []), ...(on.has('c') ? [times('xw', at.x, at.w)] : []), ...(on.has('b') ? at.m.map((i, k) => times(`m${k}w`, i, at.w)) : []), ...cov] });
  const fitAll = (S: Float64Array[], only = false) => eqs.map((e) => ols([new Float64Array(S[0].length).fill(1), ...e.terms.map((t) => t.col(S))], S[e.y], s.robust && !only, only));
  const fits = fitAll(score);
  const bad = fits.findIndex((f) => !f);
  if (bad >= 0) throw new UserError(`The variables that predict ${all[eqs[bad].y].name} depend on each other completely (one can be calculated from the others). Remove one of them.`, `预测 ${all[eqs[bad].y].name} 的几个变量完全共线（其中一个可以由其他的算出来），请去掉一个。`);
  const F = fits as Fit[];
  const where = (e: number, key: string) => eqs[e].terms.findIndex((t) => t.key === key) + 1;
  const last = eqs.length - 1;

  const equations: Equation[] = F.map((f, e) => {
    const crit = qt(1 - (1 - level) / 2, f.df);
    const coef = (name: string, i: number): Coef => { const b = f.b[i], se = Math.sqrt(f.V[i * f.k + i]), t = b / se; return { name, b, se, t, p: pT(t, f.df), lo: b - crit * se, hi: b + crit * se }; };
    const df1 = f.k - 1;
    let F1 = f.r2 / df1 / ((1 - f.r2) / f.df);
    if (s.robust) {              // Wald test of all slopes with the robust covariances
      const V = { r: df1, c: df1, a: Float64Array.from({ length: df1 * df1 }, (_, q) => f.V[(Math.floor(q / df1) + 1) * f.k + (q % df1) + 1]) }, inv = spdInverse(V);
      F1 = inv ? inv.inv.a.reduce((a, v, q) => a + v * f.b[Math.floor(q / df1) + 1] * f.b[(q % df1) + 1], 0) / df1 : NaN;
    }
    const added = eqs[e].terms.flatMap((t, i) => {
      if (!/w$/.test(t.key) || t.key === 'w') return [];
      const X = [new Float64Array(n).fill(1), ...eqs[e].terms.filter((u) => u !== t).map((u) => u.col(score))], less = ols(X, score[eqs[e].y])!, c = coef(t.name, i + 1);
      return [{ term: t.name, dr2: f.r2 - less.r2, f: c.t ** 2, df2: f.df, p: c.p }];
    });
    return { outcome: all[eqs[e].y].name, coefs: [coef('', 0), ...eqs[e].terms.map((t, i) => coef(t.name, i + 1))], r2: f.r2, f: F1, df1, df2: f.df, p: pfUpper(F1, df1, f.df), added };
  });

  /** Slope of a term at a value of W: b₁ + b₃·w */
  const slopeAt = (e: number, main: string, product: string | null, value: number, label: Slope['label']): Slope => {
    const f = F[e], i = where(e, main), j = product ? where(e, product) : 0, v = value - (at.w >= 0 ? shift[at.w] : 0);
    const b = f.b[i] + (j ? f.b[j] * v : 0), se = Math.sqrt(f.V[i * f.k + i] + (j ? 2 * v * f.V[i * f.k + j] + v * v * f.V[j * f.k + j] : 0)), t = b / se, crit = qt(1 - (1 - level) / 2, f.df);
    return { w: value, label, b, se, t, p: pT(t, f.df), lo: b - crit * se, hi: b + crit * se };
  };
  const moderated = (path: 'a' | 'b' | 'c', e: number, from: number, main: string, product: string): Moderation => {
    const f = F[e], i = where(e, main), j = where(e, product), crit2 = qt(1 - (1 - level) / 2, f.df) ** 2, w0 = shift[at.w];
    const b1 = f.b[i], b3 = f.b[j], v1 = f.V[i * f.k + i], v3 = f.V[j * f.k + j], v13 = f.V[i * f.k + j];
    // (b₁ + b₃w)² = t²·(v₁ + 2w·v₁₃ + w²·v₃)
    const A = b3 * b3 - crit2 * v3, B = 2 * (b1 * b3 - crit2 * v13), C = b1 * b1 - crit2 * v1, D = B * B - 4 * A * C;
    const roots = binary || D < 0 || !A ? [] : [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)].map((v) => v + w0).filter((v) => v > W!.min && v < W!.max).sort((a, b) => a - b);
    const sx = means[from], two = from === at.x && new Set(score[from]).size === 2, ends: [number, number] = two ? [sx.min, sx.max] : [sx.mean - sx.sd, sx.mean + sx.sd];
    const lines = spots.map(({ w: v, label }) => ({ w: v, label, y: ends.map((u) => eqs[e].terms.reduce((a, t, q) => {
      const c = f.b[q + 1], uc = u - shift[from], vc = v - w0;
      if (t.key === main) return a + c * uc;
      if (t.key === product) return a + c * uc * vc;
      if (t.key === 'w') return a + c * vc;
      return a + c * mean(t.col(score));            // everything else at its mean
    }, f.b[0])) as [number, number] }));
    return { path, from: all[from].name, to: all[eqs[e].y].name, slopes: spots.map((q) => slopeAt(e, main, product, q.w, q.label)), jn: roots.map((v) => ({ w: v, below: score[at.w].filter((q) => q < v).length / n })), startsSignificant: slopeAt(e, main, product, W!.min, 'value').p < 1 - level, lines, at: ends };
  };
  const moderation: Moderation[] = [
    ...(on.has('a') ? at.m.map((_, k) => moderated('a', k, at.x, 'x', 'xw')) : []),
    ...(on.has('b') ? at.m.map((i, k) => moderated('b', last, i, `m${k}`, `m${k}w`)) : []),
    ...(on.has('c') ? [moderated('c', last, at.x, 'x', 'xw')] : []),
  ];
  const direct = on.has('c') ? spots.map((q) => slopeAt(last, 'x', 'xw', q.w, q.label)) : [slopeAt(last, 'x', null, 0, 'mean')];

  // ---------- Indirect effects: products of two paths, so their intervals come from resampling ----------
  const some = on.has('a') || on.has('b');
  const places = some ? spots : [{ w: null, label: null }];
  const effects = (fs: { b: Float64Array }[]) => {
    const out: number[] = [];
    at.m.forEach((_, k) => {
      const a = (v: number) => fs[k].b[where(k, 'x')] + (on.has('a') ? fs[k].b[where(k, 'xw')] * v : 0), b = (v: number) => fs[last].b[where(last, `m${k}`)] + (on.has('b') ? fs[last].b[where(last, `m${k}w`)] * v : 0);
      const at_ = places.map((q) => { const v = q.w === null ? 0 : q.w - shift[at.w]; return a(v) * b(v); });
      out.push(...at_);
      if (some) out.push(on.has('a') && on.has('b') && !binary ? at_.at(-1)! - at_[0] : on.has('a') && on.has('b') ? at_[1] - at_[0] : on.has('a') ? fs[k].b[where(k, 'xw')] * b(0) : a(0) * fs[last].b[where(last, `m${k}w`)]);
    });
    if (at.m.length > 1 && !some) out.push(out.reduce((x1, v) => x1 + v, 0));
    return out;
  };
  const indirect: Indirect[] = [], index: ProcessResult['index'] = [];
  let bootstrap: ProcessResult['bootstrap'] = null;
  if (at.m.length) {
    const est = effects(F), draws: Float64Array[] = est.map(() => new Float64Array(s.boot));
    let used = 0;
    if (s.boot) {
      const random = rng(options.seed), S = score.map((v) => new Float64Array(v.length)), pickRow = new Int32Array(n);
      for (let t = 0; t < s.boot; t++) {
        for (let r = 0; r < n; r++) pickRow[r] = Math.floor(random() * n);
        for (let v = 0; v < S.length; v++) for (let r = 0; r < n; r++) S[v][r] = score[v][pickRow[r]];
        const fs = fitAll(S, true);
        if (fs.some((f) => !f)) continue;
        effects(fs as Fit[]).forEach((v, q) => (draws[q][used] = v));
        used++;
      }
      bootstrap = { asked: s.boot, used };
    }
    const range = (q: number) => {
      const v = draws[q].slice(0, used).sort(), al = (1 - level) / 2, m = used ? mean(v) : NaN;
      return used < 100 ? { se: NaN, lo: NaN, hi: NaN } : { se: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (used - 1)), lo: quantile(v, al), hi: quantile(v, 1 - al) };
    };
    let q = 0;
    for (const v of s.m) {
      for (const place of places) indirect.push({ via: v.name, ...place, est: est[q], ...range(q++) });
      if (some) index.push({ via: v.name, kind: on.has('a') && on.has('b') ? 'difference' : 'index', est: est[q], ...range(q++) });
    }
    if (q < est.length) indirect.push({ via: '', w: null, label: null, est: est[q], ...range(q) });
  }
  return { spec: s, n, dropped: rows.length - n, names: { x: x.name, y: y.name, m: s.m.map((v) => v.name), w: w?.name ?? null }, level, means, binary, equations, moderation, direct, indirect, index, bootstrap };
}
