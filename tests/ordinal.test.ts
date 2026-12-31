// WLSMV against lavaan: thresholds, polychoric and polyserial correlations, their asymptotic variances, estimates,
// standard errors, the adjusted χ² and the indices made from it. The reference values come from fixtures/make_ordinal.R.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, ordinalNames } from '../core/results.ts';
import { parseSyntax } from '../core/syntax.ts';
import { emptyProject, type Options, type Project } from '../core/model.ts';
import { pbinorm, pnorm, ordinalMoments } from '../core/ordinal.ts';
import { pnorm as slow } from '../core/dist.ts';
import { reportText, tables, rScript } from '../core/report.ts';
import { compareModels } from '../core/compare.ts';

const J = JSON.parse(readFileSync(new URL('./fixtures/ordinal.json', import.meta.url), 'utf8'));
const close = (a: number | null | undefined, b: number | null | undefined, tol: number, what: string) => assert.ok(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what}: ${a} but lavaan ${b}`);
const project = (data: string, ordered: string[] | null, options: Partial<Options> = {}): Project => {
  const p = emptyProject('t');
  const d = J.data[data] as Record<string, (number | null)[]>;
  p.data = { kind: 'raw', source: 'data.csv', columns: Object.entries(d).map(([name, values]) => ({ name, values })), missingCodes: [] };
  p.options = { ...p.options, estimator: 'wlsmv', ...(ordered ? { measure: Object.fromEntries(Object.keys(d).map((n) => [n, ordered.includes(n) ? ('ordinal' as const) : ('continuous' as const)])) } : {}), ...options };
  return p;
};
const model = (c: { data: string; model: string }) => {
  const m = parseSyntax(c.model);
  // lavaan has no covariance between a factor and a covariate unless it is written
  if (c.data === 'x') m.autoCov = false;
  return m;
};

test('normal probabilities', () => {
  for (let z = -12; z < 8; z += 0.37) assert.ok(Math.abs(pnorm(z) / slow(z) - 1) < 1e-13, String(z));
  assert.equal(pnorm(-Infinity), 0);
  assert.equal(pnorm(Infinity), 1);
  for (const r of [-0.99, -0.93, -0.8, -0.5, -0.1, 0, 0.2, 0.6, 0.9, 0.95, 0.999]) assert.ok(Math.abs(pbinorm(0, 0, r) - (0.25 + Math.asin(r) / (2 * Math.PI))) < 1e-14, `r = ${r}`);
  // P(X ≤ a, Y ≤ b) + P(X ≤ a, Y > b) = P(X ≤ a)
  for (const r of [-0.97, -0.6, 0.3, 0.94]) for (const [a, b] of [[-1, 0.5], [2, -0.3], [0.1, 0.1]]) assert.ok(Math.abs(pbinorm(a, b, r) + pbinorm(a, -b, -r) - pnorm(a)) < 1e-14);
});

J.cases.forEach((c: any, k: number) =>
  test(`lavaan case ${k + 1}: ${c.data}, ${c.ordered.length} ordinal variables`, () => {
    const p = project(c.data, c.ordered);
    const r = analyze(p, model(c));
    const f = c.fit;
    assert.ok(r.converged);
    assert.equal(r.n, c.n);
    assert.equal(r.fit.df, f.df);
    const s = r.fit.scaled!;
    // lavaan stops a little earlier than we do, so its last digits differ
    close(r.fit.chisq, f.chisq, 5e-5, 'χ²');
    close(s.chisq, f['chisq.scaled'], 5e-5, 'adjusted χ²');
    close(s.factor, f['chisq.scaling.factor'], 1e-6, 'scaling');
    close(s.p, f['pvalue.scaled'], 1e-5, 'p');
    close(s.cfi, f['cfi.scaled'], 1e-5, 'CFI');
    close(s.tli, f['tli.scaled'], 1e-5, 'TLI');
    close(s.rmsea, f['rmsea.scaled'], 1e-5, 'RMSEA');
    close(s.rmseaLo, f['rmsea.ci.lower.scaled'], 2e-5, 'RMSEA low');
    close(s.rmseaHi, f['rmsea.ci.upper.scaled'], 2e-5, 'RMSEA high');
    close(r.fit.cfi, f.cfi, 1e-5, 'CFI, uncorrected');
    close(r.fit.baselineChisq, f['baseline.chisq'], 1e-5, 'baseline χ²');
    close(r.fit.srmr, f.srmr, 1e-5, 'SRMR');
    assert.equal(r.fit.aic, null);
    if (!c.model.includes('k*')) assert.equal(r.fit.q, f.npar);
    let seen = 0;
    for (const e of c.est) {
      if (e.op === '|') {
        // With a covariate inside the model lavaan moves the thresholds to the point where it is 0; ours are those of the sample
        if (/~~ age/.test(c.model)) continue;
        const t = r.ordinal!.variables.find((v) => v.name === e.lhs)!.thresholds[Number(e.rhs.slice(1)) - 1];
        close(t.est, e.est, 1e-6, `${e.lhs}|${e.rhs}`);
        close(t.se, e.se, 1e-6, `SE of ${e.lhs}|${e.rhs}`);
        continue;
      }
      if (e.op === ':=') {
        const x = r.effects.find((q) => q.kind === 'defined' && q.path![0] === e.lhs)!;
        close(x.est, e.est, 1e-5, e.lhs);
        close(x.se, e.se, 1e-5, `SE of ${e.lhs}`);
        continue;
      }
      if (!['=~', '~', '~~'].includes(e.op)) continue;
      const x = r.estimates.find((q) => q.op === e.op && ((q.lhs === e.lhs && q.rhs === e.rhs) || (e.op === '~~' && q.lhs === e.rhs && q.rhs === e.lhs)));
      if (!x) {
        assert.ok(Math.abs(e.est) < 1e-12, `${e.lhs} ${e.op} ${e.rhs} is missing`);
        continue;
      }
      seen++;
      const name = `${e.lhs} ${e.op} ${e.rhs}`;
      close(x.est, e.est, 5e-5, name);
      close(x.std, e.std, 5e-5, `standardised ${name}`);
      if (x.free) close(x.se, e.se, 1e-5, `SE of ${name}`);
      else if (e.se) assert.fail(`${name} should be free`);
    }
    assert.ok(seen > 5);
    for (const [name, v] of Object.entries(c.r2)) close(r.r2.find((x) => x.name === name)?.r2, v as number, 5e-5, `R² of ${name}`);
    // The largest modification indices. lavaan's are smaller by the factor (N − 1)/N, because its score has another divisor
    if (c.mi && !c.model.includes('k*')) {
      let hit = 0;
      for (const q of c.mi) {
        const x = r.mi.find((y) => y.op === q.op && ((y.lhs === q.lhs && y.rhs === q.rhs) || (q.op === '~~' && y.lhs === q.rhs && y.rhs === q.lhs)));
        if (!x) continue;
        hit++;
        close(x.mi, q.mi, 2e-4 + 1.01 / c.n, `MI of ${q.lhs} ${q.op} ${q.rhs}`);
        close(x.epc, q.epc, (2e-4 + 1.01 / c.n) * Math.max(1, 1 / Math.abs(q.epc)), `EPC of ${q.lhs} ${q.op} ${q.rhs}`);
      }
      assert.ok(hit || !c.mi.length || r.fit.df < 2, 'no modification index in common');
    }
  }),
);

const cfa = 'A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3\nC =~ c1 + c2 + c3';

test('which variables are ordinal', () => {
  const p = project('x', null);
  const m = parseSyntax('A =~ a1 + a2 + a3\nbuy ~ A + sex\nspent ~ buy + age');
  const kind = Object.fromEntries(ordinalNames(p, m).map((x) => [x.name, x.ordinal]));
  // Predictors (sex, age) are never listed; spending is a measurement
  assert.deepEqual(kind, { a1: true, a2: true, a3: true, buy: true, spent: false });
  p.options.measure = { a1: 'continuous' };
  assert.equal(ordinalNames(p, m).find((x) => x.name === 'a1')!.ordinal, false);
  const r = analyze(p, m);
  // Predictors that covary with a factor are part of the model, as numbers
  assert.deepEqual(r.ordinal!.continuous.sort(), ['a1', 'age', 'sex', 'spent']);
  p.options.measure = Object.fromEntries(['a1', 'a2', 'a3', 'buy'].map((n) => [n, 'continuous' as const]));
  assert.throws(() => analyze(p, m), /looks ordinal/);
});

test('report, tables and warnings for ordinal items', () => {
  const p = project('two', null);
  const m = parseSyntax(cfa);
  const r = analyze(p, m);
  const en = reportText(p, m, r, 'en');
  assert.match(en, /WLSMV/);
  assert.match(en, /treated as ordinal \(2 categories\)/);
  assert.match(en, /[^B]χ²\(32, N = 500\) = 28\.85/);
  assert.match(reportText(p, m, r, 'zh'), /按有序变量处理（2 个选项）/);
  const t = tables(r, 'en');
  assert.ok(!t[0].rows[0].includes('AIC'));
  assert.ok(t.some((x) => x.title.startsWith('Ordinal variables')) && t.some((x) => x.title === 'Polychoric correlations'));
  for (const x of t) for (const row of x.rows) for (const c of row) assert.ok(!/NaN|undefined|null|Infinity/.test(c), `${x.title}: ${c}`);
  // Maximum likelihood points to the better method when there are few categories
  const ml = analyze({ ...p, options: { ...p.options, estimator: 'ml' } }, m);
  assert.ok(ml.notes.some((n) => n.code === 'fewcategories'));
  assert.ok(!analyze({ ...project('five', null), options: { ...p.options, estimator: 'ml' } }, m).notes.some((n) => n.code === 'fewcategories'));
});

test('nested models are never compared by subtracting χ²', () => {
  const p = project('five', null);
  const [a, b] = [parseSyntax(cfa), parseSyntax('G =~ a1 + a2 + a3 + a4 + b1 + b2 + b3 + c1 + c2 + c3')];
  const [, x] = compareModels([a, b].map((model) => ({ model, r: analyze(p, model) })));
  assert.ok(x.indicesOnly && x.dAic === undefined);
  // Nested, so there is a test, but not the difference of the two χ²
  const [u, v] = [a, b].map((m) => analyze(p, m).fit.scaled!.chisq); assert.ok(Math.abs(x.diff!.dChisq - (v - u)) > 1);
  assert.ok(x.dCfi! < -0.05);
});

test('bootstrap with ordinal items agrees with the standard errors', () => {
  const p = project('five', null, { bootstrap: 400 });
  const r = analyze(p, parseSyntax(`${cfa}\nB ~ A\nC ~ B + A`));
  assert.equal(r.bootstrap!.used, 400);
  const e = r.effects.find((x) => x.kind === 'indirect')!;
  assert.ok(Math.abs((e.boot!.hi - e.boot!.lo) / (e.hi! - e.lo!) - 1) < 0.25);
  // The same seed gives the same interval
  assert.deepEqual(analyze(p, parseSyntax(`${cfa}\nB ~ A\nC ~ B + A`)).effects.find((x) => x.kind === 'indirect')!.boot, e.boot);
});

test('unusual data give an explanation, not a crash', () => {
  const p = project('two', null);
  const col = (n: string) => (p.data as any).columns.find((c: any) => c.name === n);
  const keep = col('a1').values.slice();
  col('a1').values = keep.map(() => 1);
  assert.throws(() => analyze(p, parseSyntax(cfa)), /same value in every row/);
  // Two identical items
  col('a1').values = col('a2').values.slice();
  assert.ok(analyze(p, parseSyntax(cfa)).notes.some((n) => n.code === 'perfect'));
  // An answer that only two people chose
  col('a1').values = keep.map((v: number, i: number) => (i < 2 ? 3 : v));
  assert.ok(analyze(p, parseSyntax(cfa)).notes.some((n) => n.code === 'thin'));
  col('a1').values = keep;
  assert.throws(() => analyze(p, parseSyntax('A =~ a1\nB =~ b1 + b2 + b3')), /single indicator/);
  assert.throws(() => analyze({ ...p, data: { kind: 'cov', source: '', names: ['a1', 'a2'], cov: [[1, 0.5], [0.5, 1]], n: 100 } as any }, parseSyntax('a2 ~ a1')), /raw data/);
});

test('direct calls: a covariate that is a combination of others is refused', () => {
  const n = 60;
  const rows = Float64Array.from({ length: n * 3 }, (_, k) => { const i = Math.floor(k / 3); return [i % 2, i, 2 * i][k % 3]; });
  assert.throws(() => ordinalMoments(rows, n, 3, [0], [true], [1, 2], ['y', 'x', 'x2']), /combinations|do not vary/);
});

test('the R script names the ordinal variables and leaves covariates given', () => {
  const p = project('x', null, { bootstrap: 100 });
  const m = parseSyntax('A =~ a1 + a2 + a3\nA ~ age + sex\nbuy ~ A + sex');
  const s = rScript(p, m);
  assert.match(s, /ordered = c\("a1", "a2", "a3", "buy"\)/);
  assert.match(s, /estimator = "WLSMV"/);
  assert.match(s, /fixed.x = TRUE/);
  assert.ok(!/age ~~ sex|sex ~~ age/.test(s));
  assert.ok(!/fixed.x = FALSE,\n\s+ordered/.test(s));
});
