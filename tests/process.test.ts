// Moderation and conditional indirect effects against statsmodels (see fixtures/make_process_reference.py)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { choices, processSchema, runProcess, type ProcessSpec } from '../core/process.ts';
import { slopesPlot } from '../core/processReport.ts';
import { emptyProject, type Project } from '../core/model.ts';
import { exampleProject } from '../core/example.ts';

const R = JSON.parse(readFileSync(new URL('./fixtures/process_reference.json', import.meta.url), 'utf8'));
const lines = readFileSync(new URL('./fixtures/mediation.csv', import.meta.url), 'utf8').trim().split(/\r?\n/).map((l) => l.split(',').map((x) => x.replace(/"/g, '')));
const project: Project = { ...emptyProject('t'), data: { kind: 'raw', source: 'mediation.csv', missingCodes: [], columns: lines[0].map((name, j) => ({ name, values: lines.slice(1).map((r) => (r[j] === '' || r[j] === 'NA' ? null : Number(r[j]))) })) } as Project['data'] };
const v = (name: string) => ({ name, items: [name] });
const run = (s: Partial<ProcessSpec>, p = project) => runProcess(p, processSchema.parse({ x: v('x'), y: v('y'), boot: 0, ...s }));
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what}: ${a} instead of ${b}`);

test('moderation: coefficients, R², F and what the product adds', () => {
  for (const [ref, s] of [['model1', {}], ['model1_hc3', { robust: true }], ['model1_cov', { covariates: [v('m2')] }]] as const) {
    const q = R[ref], e = run({ w: v('w'), ...s } as any).equations[0];
    const order = ['Intercept', 'x', 'w', 'x:w', ...(ref === 'model1_cov' ? ['m2'] : [])];
    order.forEach((name, i) => { const j = q.terms.indexOf(name); if (name === 'Intercept' && ref === 'model1_cov') return; for (const k of ['b', 'se', 't', 'p', 'lo', 'hi'] as const) near(e.coefs[i][k], q[k][j], 1e-9, `${ref} ${name} ${k}`); });
    for (const k of ['r2', 'f'] as const) near(e[k], q[k], 1e-9, `${ref} ${k}`);
    near(e.p, q.fp, 1e-9, ref); near(e.df2, q.df, 0, ref);
  }
  near(run({ w: v('w') }).equations[0].added[0].dr2, R.model1_dr2, 1e-10, 'ΔR²');
});

test('simple slopes and the Johnson–Neyman region', () => {
  for (const center of [true, false]) {
    const m = run({ w: v('w'), center }).moderation[0];
    R.slopes.forEach((q: any, i: number) => { for (const k of ['w', 'b', 'se', 'p'] as const) near(m.slopes[i][k], q[k], 1e-8, `slope ${i} ${k}`); });
    assert.equal(m.jn.length, R.jn.length);
    m.jn.forEach((q, i) => near(q.w, R.jn[i], 1e-7, 'boundary'));
  }
});

test('conditional indirect effects, index and bootstrap intervals', () => {
  const m1 = [v('m1')], w = v('w');
  for (const [ref, s] of [['model7', { m: m1, w, on: ['a'] }], ['model14', { m: m1, w, on: ['b'] }], ['model58', { m: m1, w, on: ['a', 'b'] }], ['model4', { m: [v('m1'), v('m2')] }]] as const) {
    const r = run({ ...s, boot: 5000 } as any), got = [...r.indirect, ...r.index];
    assert.equal(got.length, R[ref].est.length, ref);
    got.forEach((g, i) => {
      near(g.est, R[ref].est[i], 1e-9, `${ref} ${i}`);
      const [lo, hi] = R[ref].ci[i], width = hi - lo;           // other random numbers: the limits agree within 6 % of the width
      assert.ok(Math.abs(g.lo - lo) < 0.06 * width && Math.abs(g.hi - hi) < 0.06 * width, `${ref} ${i}: [${g.lo}, ${g.hi}] instead of [${lo}, ${hi}]`);
    });
    assert.deepEqual(r.bootstrap, { asked: 5000, used: 5000 });
  }
});

test('a moderator with two values: a slope for each, no region', () => {
  const d = project.data as any, i = d.columns.findIndex((c: any) => c.name === 'w'), two = { ...project, data: { ...d, columns: [...d.columns, { name: 'g', values: d.columns[i].values.map((x: number) => (x > 0 ? 2 : 1)) }] } } as Project;
  const r = run({ w: v('g') }, two);
  assert.ok(r.binary);
  assert.deepEqual(r.moderation[0].slopes.map((s) => s.w), [1, 2]);
  assert.equal(r.moderation[0].jn.length, 0);
  // Each slope is that of the group on its own
  const only = (g: number) => { const c = two.data as any, keep = c.columns.find((q: any) => q.name === 'g').values, xs = c.columns.find((q: any) => q.name === 'x').values.filter((_: any, k: number) => keep[k] === g), ys = c.columns.find((q: any) => q.name === 'y').values.filter((_: any, k: number) => keep[k] === g), mx = xs.reduce((a: number, b: number) => a + b) / xs.length, my = ys.reduce((a: number, b: number) => a + b) / ys.length; return xs.reduce((a: number, q: number, k: number) => a + (q - mx) * (ys[k] - my), 0) / xs.reduce((a: number, q: number) => a + (q - mx) ** 2, 0); };
  r.moderation[0].slopes.forEach((s) => near(s.b, only(s.w), 1e-9, `group ${s.w}`));
});

test('factors of the diagram can be chosen as scale scores; missing answers leave the row out', () => {
  const p = exampleProject('en'), c = choices(p), f = c.filter((q) => q.items.length > 1);
  assert.ok(f.length >= 3, JSON.stringify(f));
  const r = runProcess(p, processSchema.parse({ x: f[0], y: f[1], w: f[2], boot: 0 }));
  assert.ok(r.n > 200 && r.dropped > 0);
  assert.ok(r.means[0].alpha! > 0.6 && r.means[0].alpha! < 1);
});

test('what cannot be calculated is explained', () => {
  assert.throws(() => run({}), /moderator W, a mediator/);
  assert.throws(() => run({ w: v('x') }), /used twice/);
  assert.throws(() => run({ w: v('w'), covariates: [v('nothing')] }), /no column/);
  const d = project.data as any, same = { ...project, data: { ...d, columns: [...d.columns, { name: 'k', values: d.columns[0].values.map(() => 3) }, { name: 'x2', values: d.columns.find((c: any) => c.name === 'x').values.map((q: number) => 2 * q + 1) }] } } as Project;
  assert.throws(() => run({ w: v('k') }, same), /same value/);
  assert.throws(() => run({ w: v('w'), covariates: [v('x2')] }, same), /depend on each other/);
});

test('the plot: names of any length stay inside the picture and apart from each other', () => {
  const two = { ...project, data: { ...(project.data as any), columns: (project.data as any).columns } } as Project;
  for (const name of ['w', '社会支持', '领导与员工之间的关系质量（自评）', 'Perceived organisational support (self-rated)']) for (const lang of ['zh', 'en'] as const) {
    const r = run({ w: { name, items: ['w'] } }, two), svg = slopesPlot(r, r.moderation[0], lang);
    const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/)!.map(Number);
    const marks = [...svg.matchAll(/<line x1="([\d.]+)" x2="[\d.]+" y1="([\d.]+)"[^>]*stroke-width="2"[^>]*\/><text x="([\d.]+)" y="([\d.]+)" >([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[4], to: +m[3] + [...m[5]].length * 6 }));
    assert.equal(marks.length, 3, svg.slice(-700));
    for (const m of marks) assert.ok(m.x >= 0 && m.to <= w && m.y < h, `${name} ${JSON.stringify(m)}`);
    marks.slice(1).forEach((m, i) => assert.ok(m.y > marks[i].y || m.x > marks[i].to, name));
  }
});
