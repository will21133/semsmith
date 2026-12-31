// Ordinal items in several groups, and χ² differences of nested models, against lavaan (fixtures/make_ordinal_groups.R)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze } from '../core/results.ts';
import { invariance, meansComparable } from '../core/invariance.ts';
import { comparePaths } from '../core/groups.ts';
import { compareModels, difference } from '../core/compare.ts';
import { compareTable, compareText, invarianceTable, invarianceText, meansTable, rScript } from '../core/report.ts';
import { parseSyntax } from '../core/syntax.ts';
import { emptyProject, type Project } from '../core/model.ts';

const J = JSON.parse(readFileSync(new URL('./fixtures/ordinal_groups.json', import.meta.url), 'utf8'));
const ONE = JSON.parse(readFileSync(new URL('./fixtures/ordinal.json', import.meta.url), 'utf8'));
const near = (a: number | null | undefined, b: number, tol: number, what: string) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what}: ${a} but lavaan ${b}`);
const project = (d: Record<string, unknown[]>, options = {}): Project => { const p = emptyProject('t'); p.data = { kind: 'raw', source: 'data.csv', missingCodes: [], columns: Object.entries(d).map(([name, values]) => ({ name, values: values.slice() as any })) }; p.options = { ...p.options, estimator: 'wlsmv', ...options }; return p; };
const TWO = 'A =~ a1 + a2 + a3 + a4\nB =~ b1 + b2 + b3 + b4';
const set = (d: Record<string, any[]>, change: (r: Record<string, any>) => void) => { const k = Object.keys(d), n = d[k[0]].length, out: Record<string, any[]> = Object.fromEntries(k.map((x) => [x, []])); for (let i = 0; i < n; i++) { const r = Object.fromEntries(k.map((x) => [x, d[x][i]])); change(r); k.forEach((x) => out[x].push(r[x])); } return out; };

for (const c of J.groups)
  test(`groups as in lavaan: ${c.data}`, () => {
    const v = invariance(project(J.data[c.data]), parseSyntax(TWO), 'g');
    assert.ok(v.ordinal && !v.asContinuous);
    assert.deepEqual(v.steps.map((s) => s.level), c.steps.map((s: any) => s.level));
    c.steps.forEach((q: any, i: number) => {
      const s = v.steps[i], f = q.fit, k = s.fit.scaled!;
      assert.ok(s.converged && s.identified); assert.equal(s.fit.df, f.df); assert.equal(s.fit.q, f.npar);
      near(s.fit.chisq, f.chisq, 1e-6, 'χ²'); near(k.chisq, f['chisq.scaled'], 1e-5, 'adjusted χ²'); near(k.p, f['pvalue.scaled'], 1e-4, 'p');
      near(k.cfi, f['cfi.scaled'], 1e-5, 'CFI'); near(k.tli, f['tli.scaled'], 1e-5, 'TLI'); near(k.rmsea, f['rmsea.scaled'], 1e-5, 'RMSEA'); near(k.rmseaHi, f['rmsea.ci.upper.scaled'], 1e-4, 'RMSEA high'); near(s.fit.srmr, f.srmr, 1e-5, 'SRMR');
      if (q.diff?.df > 0) { assert.equal(s.dDf, q.diff.df); near(s.dChisq, q.diff.chisq, 1e-3, 'Δχ²'); near(s.dP, q.diff.p, 1e-3, 'p of Δχ²'); }
      else if (i) { assert.equal(s.dDf, 0); assert.equal(s.dP, null); assert.ok(s.holds); }
      if (q.level === 'scalar') for (const m of q.means.filter((x: any) => x.group > 1)) { const x = v.latentMeans.find((y) => y.factor === m.lhs && y.group === v.groups[m.group - 1].value)!; near(x.est, m.est, 1e-4, `mean of ${m.lhs}`); near(x.se, m.se, 5e-4, `its SE`); }
    });
    for (const lang of ['en', 'zh'] as const) { const t = [invarianceText(v, lang), invarianceTable(v, lang), meansTable(v, lang)]; assert.ok(!/NaN|undefined|Infinity/.test(JSON.stringify(t))); assert.ok(!invarianceTable(v, lang).rows[0].includes('BIC')); }
  });

test('the item that was made to differ is found', () => {
  const v = invariance(project(J.data.shifted), parseSyntax(TWO), 'g');
  assert.equal(v.steps.find((s) => s.holds === false)!.level, 'scalar');
  assert.equal(meansComparable(v), false); assert.equal(meansTable(v, 'en'), null);
  assert.equal(v.differs!.level, 'scalar'); assert.equal(v.differs!.items[0].item, 'a2');
  assert.match(invarianceText(v, 'en'), /Metric invariance held, but scalar invariance did not .* should therefore not be compared .*a2/);
});

test('what cannot be compared as ordinal is compared by maximum likelihood, with the reason', () => {
  const d = J.data.five;
  // Nobody in the second group chose 5 for a1
  let v = invariance(project(set(d, (r) => { if (r.g === 'two' && r.a1 === 5) r.a1 = 4; })), parseSyntax(TWO), 'g');
  assert.ok(v.asContinuous && !v.ordinal); assert.match(v.because!.en, /Nobody in group two chose 5 for “a1”/); assert.match(invarianceTable(v, 'zh').note!, /没能用 WLSMV：组 two 里没有人/);
  assert.ok(invarianceTable(v, 'en').rows[0].includes('BIC'));
  v = invariance(project(d, { measure: { b1: 'continuous' } }), parseSyntax(TWO), 'g');
  assert.match(v.because!.en, /b1 is not ordinal/);
  assert.equal(comparePaths(project(d), parseSyntax(`${TWO}\nB ~ A`), 'g').asContinuous, true);
  // Without WLSMV nothing is said about it
  v = invariance(project(d, { estimator: 'ml' }), parseSyntax(TWO), 'g'); assert.ok(!v.asContinuous && !v.because);
});

test('factor variances of 1 give the same fit as markers; the reference group can be chosen', () => {
  const a = invariance(project(J.data.five), parseSyntax(TWO), 'g'), b = invariance(project(J.data.five, { scale: 'variance' }), parseSyntax(TWO), 'g');
  a.steps.forEach((s, i) => { near(b.steps[i].fit.chisq, s.fit.chisq, 1e-6, s.level); assert.equal(b.steps[i].fit.df, s.fit.df); });
  const c = invariance(project(J.data.five, { refGroup: 'two' }), parseSyntax(TWO), 'g');
  assert.equal(c.latentMeans[0].group, 'one'); assert.ok(c.latentMeans[0].est < 0 && a.latentMeans[0].est > 0);
});

J.nested.forEach((c: any, i: number) =>
  test(`nested models ${i + 1}: the difference as in lavTestLRT`, () => {
    const p = project(ONE.data[c.data]);
    const m = c.models.map((s: string) => { const x = parseSyntax(s); if (c.data === 'x') x.autoCov = false; return x; });
    const r = m.map((x: any) => analyze(p, x));
    for (const [a, b] of [r, [...r].reverse()]) { const d = difference(a, b); assert.equal(d.dDf, c.df); near(d.dChisq, c.chisq, 1e-3, 'Δχ²'); near(d.p, c.p, 1e-3, 'p'); }
  }),
);

test('the comparison of models says it, and refuses what is not nested', () => {
  const p = project(ONE.data.five), three = parseSyntax(J.nested[1].models[0]), one = parseSyntax(J.nested[1].models[1]);
  const list = compareModels([three, one].map((model, i) => ({ model: { ...model, name: ['Three', 'One'][i] }, r: analyze(p, model) })));
  assert.equal(list[1].diff!.dDf, 3); assert.ok(list[1].diff!.p! < 0.001);
  assert.match(compareText(list, 'en'), /“Three” fitted significantly better than the simpler “One”, Δχ²\(3\) = 195\.4/);
  const t = compareTable(list, 'en'); assert.ok(t.rows[0].includes('Δχ²') && !t.rows[0].includes('AIC')); assert.match(t.note!, /Satorra \(2000\)/); assert.equal(new Set(t.rows.map((r) => r.length)).size, 1);
  // Another treatment of a variable: other moments, no test
  const q = project(ONE.data.five, { measure: { a1: 'continuous' } });
  assert.equal(difference(analyze(p, three), analyze(q, one)).p, null);
});

test('the R script does the same steps', () => {
  const s = rScript(project(J.data.five, { group: 'g' }), parseSyntax(`${TWO}\nB ~ A`));
  assert.match(s, /factors <- list\(A = c\("a1", "a2", "a3", "a4"\), B = /); assert.match(s, /satorra\.2000/); assert.match(s, /Do the paths differ across g\? \(maximum likelihood\)/); assert.ok(!/cfa\.model/.test(s));
});

test('a one-factor model lies within a two-factor model, also when a path joins the factors', async () => {
  const { nesting } = await import('../core/compare.ts');
  const one = parseSyntax('G =~ a1 + a2 + a3 + b1 + b2 + b3 + c1 + c2 + c3'), f = 'A =~ a1 + a2 + a3\nB =~ b1 + b2 + b3\nC =~ c1 + c2 + c3\n';
  for (const s of ['', 'B ~ A\nC ~ A + B', 'C ~ A + B', 'B ~ A\nC ~ A\nB ~~ C']) assert.equal(nesting(parseSyntax(f + s), one), 'nested', s);
  // Here the paths restrict the correlations already, so neither contains the other
  for (const s of ['B ~ A\nC ~ B', 'B ~ A\nC ~ A', 'A ~~ 0*B', 'B ~ k*A\nC ~ k*A + B', 'B ~ A\nC ~ B\nA ~ C']) assert.equal(nesting(parseSyntax(f + s), one), 'unclear', s);
  const free = { ...parseSyntax(f), autoCov: false }; assert.equal(nesting(free, one), 'unclear');
});
