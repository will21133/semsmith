// The estimation engine against lavaan 0.7 (tests/fixtures/make_reference.R).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, type Result } from '../core/results.ts';
import { parseSyntax } from '../core/syntax.ts';
import { optionsSchema, type Options, type RawData } from '../core/model.ts';
import { columnsOf, parseDelimited } from '../app/importers.ts';
import { invariance } from '../core/invariance.ts';

const file = (f: string) => new URL(`./fixtures/${f}`, import.meta.url);
const ref = JSON.parse(readFileSync(file('reference.json'), 'utf8'));
export const data = (f: string): RawData => ({ kind: 'raw', source: `${f}.csv`, missingCodes: [], columns: columnsOf(parseDelimited(readFileSync(file(`${f}.csv`), 'utf8'))) });
const run = (k: string, o: Partial<Options> = {}) => analyze({ data: data(ref[k].data), options: optionsSchema.parse(o) }, parseSyntax(ref[k].syntax));
const near = (a: number | null | undefined, b: number, tol: number, what: string) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) <= tol, `${what}: ${a} instead of ${b}`);

/** Every estimate, standard error, standardised value and fit index. */
function compare(k: string, r: Result, tol = 2e-4) {
  const f = ref[k].fit;
  const g = r.fit;
  assert.ok(r.converged, k);
  assert.equal(g.df, f.df);
  if (r.likelihood === 'normal') assert.equal(g.q, f.npar);
  near(g.chisq, f.chisq, 1e-3, `${k} χ²`);
  near(g.p, f.pvalue, 1e-5, `${k} p`);
  for (const [a, b] of [['cfi', 'cfi'], ['tli', 'tli'], ['nfi', 'nfi'], ['ifi', 'ifi'], ['rmsea', 'rmsea'], ['rmseaLo', 'rmsea.ci.lower'], ['rmseaHi', 'rmsea.ci.upper'], ['pclose', 'rmsea.pvalue'], ['srmr', 'srmr']] as const) near(g[a], f[b], 1e-4, `${k} ${a}`);
  if (r.likelihood === 'normal') for (const [a, b] of [['logl', 'logl'], ['aic', 'aic'], ['bic', 'bic']] as const) near(g[a], f[b], 1e-2, `${k} ${a}`);
  let n = 0;
  for (const e of ref[k].est) {
    if (e.op === '~1') continue;
    const m = e.op === ':=' ? r.effects.find((x) => x.kind === 'defined' && x.path![0] === e.lhs) : r.estimates.find((x) => x.op === e.op && ((x.lhs === e.lhs && x.rhs === e.rhs) || (e.op === '~~' && x.lhs === e.rhs && x.rhs === e.lhs)));
    assert.ok(m, `${k}: ${e.lhs} ${e.op} ${e.rhs} is missing`);
    near(m.est, e.est, tol, `${k} ${e.lhs}${e.op}${e.rhs}`);
    near(m.se ?? 0, e.se ?? 0, tol, `${k} SE ${e.lhs}${e.op}${e.rhs}`);
    near(m.std, e['std.all'], tol, `${k} std ${e.lhs}${e.op}${e.rhs}`);
    n++;
  }
  assert.ok(n > 8);
}

const cases: [string, Partial<Options>][] = [
  ['cfa', {}],
  ['cfa_wishart', { likelihood: 'wishart' }],
  ['cfa_stdlv', { scale: 'variance' }],
  ['second', {}],
  ['democracy', {}],
  ['fixedpath', {}],
  ['listwise', {}],
  ['fiml', { estimator: 'fiml' }],
  ['mediation', {}],
];
for (const [k, o] of cases) test(`same results as lavaan: ${k}`, () => compare(k, run(k, o)));

test('same results as lavaan: robust ML (Satorra–Bentler)', () => {
  for (const k of ['cfa_mlm', 'mediation_mlm']) {
    const r = run(k, { estimator: 'mlm' });
    compare(k, r);
    const s = r.fit.scaled!;
    const f = ref[k].fit;
    for (const [a, b] of [['factor', 'chisq.scaling.factor'], ['chisq', 'chisq.scaled'], ['cfi', 'cfi.robust'], ['tli', 'tli.robust'], ['rmsea', 'rmsea.robust'], ['rmseaLo', 'rmsea.ci.lower.robust'], ['rmseaHi', 'rmsea.ci.upper.robust']] as const) near(s[a], f[b], 1e-3, `${k} ${a}`);
  }
});

test('same modification indices as lavaan, with complete and incomplete data', () => {
  const m = run('fiml', { estimator: 'fiml' });
  for (const x of ref.fiml.mi) {
    const y = m.mi.find((z) => z.op === x.op && ((z.lhs === x.lhs && z.rhs === x.rhs) || (x.op === '~~' && z.lhs === x.rhs && z.rhs === x.lhs)));
    assert.ok(y, `${x.lhs} ${x.op} ${x.rhs}`);
    near(y.mi, x.mi, 5e-3, 'MI, FIML');
    near(y.epc, x.epc, 5e-3, 'EPC, FIML');
  }
  const r = run('cfa');
  for (const x of ref.cfa.mi) {
    const y = r.mi.find((z) => z.op === x.op && ((z.lhs === x.lhs && z.rhs === x.rhs) || (x.op === '~~' && z.lhs === x.rhs && z.rhs === x.lhs)));
    assert.ok(y, `${x.lhs} ${x.op} ${x.rhs}`);
    near(y.mi, x.mi, 5e-3, 'MI');
    near(y.epc, x.epc, 5e-3, 'EPC');
  }
  assert.equal(r.mi[0].lhs + r.mi[0].op + r.mi[0].rhs, 'visual=~x9');
});

test('same invariance models as lavaan', () => {
  const v = invariance({ data: data('holzinger'), options: optionsSchema.parse({}) }, parseSyntax(ref.cfa.syntax), 'school');
  assert.deepEqual(v.groups, [{ value: 'Pasteur', n: 156 }, { value: 'Grant-White', n: 145 }]);
  for (const s of v.steps) {
    const f = ref.invariance[s.level].fit;
    assert.ok(s.converged && s.identified);
    assert.equal(s.fit.df, f.df);
    near(s.fit.chisq, f.chisq, 1e-3, s.level);
    near(s.fit.cfi, f.cfi, 1e-4, s.level);
    near(s.fit.rmsea, f.rmsea, 1e-4, s.level);
    near(s.fit.srmr, f.srmr, 1e-4, s.level);
    near(s.fit.bic, f.bic, 1e-2, s.level);
  }
  assert.deepEqual(v.steps.map((s) => s.holds), [undefined, true, false, true]);
  for (const e of ref.invariance.scalar.est.filter((x: any) => x.op === '~1' && x.group === 2 && ['visual', 'textual', 'speed'].includes(x.lhs))) {
    const m = v.latentMeans.find((x) => x.factor === e.lhs)!;
    near(m.est, e.est, 1e-4, 'mean');
    near(m.se, e.se, 1e-4, 'mean SE');
  }
});

test('bootstrap: repeatable, close to normal theory for normal data, and wider or asymmetric for indirect effects', () => {
  const o = { bootstrap: 600, seed: 5 };
  const a = run('mediation', o);
  const b = run('mediation', o);
  const ind = (r: Result) => r.effects.find((e) => e.path?.[0] === 'ind1')!;
  assert.deepEqual(ind(a).boot, ind(b).boot);
  assert.equal(a.bootstrap!.used, 600);
  near(ind(a).boot!.lo, 0.1675, 0.025, 'lower');
  near(ind(a).boot!.hi, 0.357, 0.03, 'upper');
  const path = a.estimates.find((e) => e.label === 'a1')!;
  near((path.boot!.hi - path.boot!.lo) / (path.hi! - path.lo!), 1, 0.15, 'width');
});

test('effects add up, in raw and standardised units', () => {
  const r = run('mediation');
  const g = (kind: string, from: string, to: string) => r.effects.filter((e) => e.kind === kind && e.from === from && e.to === to);
  const sum = (l: { est: number }[]) => l.reduce((s, e) => s + e.est, 0);
  near(sum(g('direct', 'x', 'y')) + sum(g('indirect', 'x', 'y')), sum(g('total', 'x', 'y')), 1e-10, 'total');
  near(sum(g('specific', 'x', 'y')), sum(g('indirect', 'x', 'y')), 1e-10, 'indirect');
  assert.equal(g('specific', 'x', 'y').length, 3);
  near(r.effects.find((e) => e.path?.[0] === 'total')!.est, g('total', 'x', 'y')[0].est, 1e-10, 'defined');
});

test('problems are reported instead of numbers that mislead', () => {
  const opt = (o: Partial<Options> = {}) => ({ data: data('holzinger'), options: optionsSchema.parse(o) });
  // Too many parameters
  assert.throws(() => analyze(opt(), parseSyntax('f =~ x1 + x2')), /cannot be estimated.*df = -1/s);
  // One indicator
  assert.throws(() => analyze(opt(), parseSyntax('f =~ x1\nf ~ x3\nx4 ~ x3 + x5')), /single indicator/);
  // Not identified although df ≥ 0: a factor with two indicators that is unrelated to the rest
  const m = parseSyntax('f =~ x1 + x2\ng =~ x4 + x5 + x6\nf ~~ 0*g');
  const r = analyze(opt(), m);
  assert.ok(r.notes.some((n) => n.code === 'unidentified'));
  // Text column, unknown column, constant column
  assert.throws(() => analyze(opt(), parseSyntax('f =~ x1 + x2 + school')), /contains text/);
  assert.throws(() => analyze(opt(), parseSyntax('f =~ x1 + x2 + x99')), /no column/);
  const d = data('holzinger');
  d.columns.push({ name: 'k', values: d.columns[0].values.map(() => 3) }, { name: 'sum', values: d.columns[1].values.map((v, i) => (v as number) + (d.columns[2].values[i] as number)) });
  assert.throws(() => analyze({ data: d, options: optionsSchema.parse({}) }, parseSyntax('f =~ x1 + x2 + k')), /same value in every row/);
  assert.throws(() => analyze({ data: d, options: optionsSchema.parse({}) }, parseSyntax('f =~ x1 + x2 + x3 + sum')), /exact combinations/);
  assert.throws(() => analyze({ data: null, options: optionsSchema.parse({}) }, parseSyntax('f =~ x1 + x2 + x3')), /Import data/);
});

test('covariance input gives the same results as the raw data', () => {
  const d = data('holzinger');
  const names = d.columns.slice(1).map((c) => c.name);
  const x = names.map((n) => d.columns.find((c) => c.name === n)!.values as number[]);
  const n = x[0].length;
  const mean = x.map((v) => v.reduce((a, b) => a + b, 0) / n);
  const cov = x.map((a, i) => x.map((b, j) => a.reduce((s, v, k) => s + (v - mean[i]) * (b[k] - mean[j]), 0) / (n - 1)));
  const r = analyze({ data: { kind: 'cov', source: '', names, cov, n }, options: optionsSchema.parse({}) }, parseSyntax(ref.cfa.syntax));
  near(r.fit.chisq, ref.cfa.fit.chisq, 1e-3, 'χ²');
  assert.throws(() => analyze({ data: { kind: 'cov', source: '', names, cov, n }, options: optionsSchema.parse({ estimator: 'fiml' }) }, parseSyntax(ref.cfa.syntax)), /raw data/);
});

test('same results as lavaan: paths between groups, and distances of unusual rows', async () => {
  const { comparePaths } = await import('../core/groups.ts');
  const { unusualRows } = await import('../core/sample.ts');
  const g = ref.grouppaths;
  const m = parseSyntax(g.syntax);
  const v = comparePaths({ data: data(g.data), options: optionsSchema.parse({}) }, m, 'school');
  near(v.base.chisq, g.chisq, 1e-3, 'χ², paths free');
  assert.equal(v.base.df, g.df);
  near(v.equal.fit.chisq, g.equal, 1e-3, 'χ², paths equal');
  assert.equal(v.equal.fit.df, g['equal.df']);
  assert.deepEqual(v.groups.map((x) => x.value), g.groups);
  v.paths.forEach((p, i) => near(p.dChisq, g.one[i] - g.chisq, 1e-3, `Δχ² ${p.from} → ${p.to}`));
  for (const e of g.est) {
    const x = v.paths.find((p) => p.from === e.rhs && p.to === e.lhs)!.est[e.group - 1];
    near(x.b, e.est, 2e-4, `${e.lhs} ~ ${e.rhs}`);
    near(x.se, e.se, 2e-4, 'SE');
    near(x.std, e.std, 2e-4, 'std');
  }
  // Labels do not tie the groups together
  const lab = parseSyntax(g.syntax.replace('textual ~ visual', 'textual ~ a*visual').replace('visual + textual', 'visual + b*textual') + '\nind := a*b');
  near(comparePaths({ data: data(g.data), options: optionsSchema.parse({}) }, lab, 'school').base.chisq, g.chisq, 1e-3, 'labelled model');
  const names = Array.from({ length: 9 }, (_, i) => `x${i + 1}`);
  const far = unusualRows(data(g.data), names, {}, 0.05);
  far.forEach((x) => near(x.d2, ref.mahalanobis[x.row], 1e-6, `row ${x.row}`));
  assert.ok(far.length > 5);
  const less = analyze({ data: data(ref.cfa.data), options: optionsSchema.parse({ omit: [far[0].row, far[1].row] }) }, parseSyntax(ref.cfa.syntax));
  assert.equal(less.n, 299);
});

test('three groups: which of them differ, and another reference group', async () => {
  const { comparePaths } = await import('../core/groups.ts');
  const d = data('holzinger');
  // A third group in which the path from visual to speed is reversed
  const n = d.columns[0].values.length;
  const grp = Array.from({ length: n }, (_, i) => ['A', 'B', 'C'][i % 3]);
  const v1 = d.columns.find((c) => c.name === 'x1')!.values as number[];
  const cols = d.columns.map((c) => (['x7', 'x8', 'x9'].includes(c.name) ? { ...c, values: (c.values as number[]).map((x, i) => x + (grp[i] === 'C' ? -0.9 : 0.6) * (v1[i] - 5)) } : c));
  const x = { ...d, columns: [...cols, { name: 'grp', values: grp }] } as RawData;
  const m = parseSyntax('visual =~ x1 + x2 + x3\nspeed =~ x7 + x8 + x9\nspeed ~ visual');
  const v = comparePaths({ data: x, options: optionsSchema.parse({}) }, m, 'grp');
  const p = v.paths[0].pairs!;
  assert.equal(p.length, 3);
  const at = (a: string, b: string) => p.find((q) => [v.groups[q.a].value, v.groups[q.b].value].sort().join('') === a + b)!.p;
  assert.ok(at('A', 'B') > 0.05 && at('A', 'C') < 0.01 && at('B', 'C') < 0.01, JSON.stringify(p));
  // Two paths with one label are tested as one parameter
  const two = comparePaths({ data: x, options: optionsSchema.parse({}) }, parseSyntax('visual =~ x1 + x2 + x3\nspeed =~ x7 + x8 + x9\ntextual =~ x4 + x5 + x6\nspeed ~ k*visual\ntextual ~ k*visual'), 'grp');
  assert.deepEqual(two.paths.map((q) => q.dDf), [2, 2]);
  assert.ok(Math.abs(two.paths[0].dChisq - two.paths[1].dChisq) < 1e-6);
  const i = invariance({ data: x, options: optionsSchema.parse({ refGroup: 'C' }) }, m, 'grp');
  assert.equal(i.groups[0].value, 'C');
  assert.ok(i.latentMeans.every((q) => q.group !== 'C'));
});
