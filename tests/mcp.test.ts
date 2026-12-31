// End-to-end: an MCP client works on a project over stdio, as Claude would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Store } from '../app/store.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir: string;
let client: Client;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'semsmith-mcp-'));
  store = new Store(join(dir, 'data'));
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'mcp', 'main.ts')],
      env: { ...process.env, SEMSMITH_DATA_DIR: join(dir, 'data'), SEMSMITH_EXPORT_DIR: join(dir, 'exports') } as Record<string, string>,
      stderr: 'pipe',
    }),
  );
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { isError: !!r.isError, data, text };
}

const DATA = join(ROOT, 'tests/fixtures/holzinger.csv');
const CFA = 'visual =~ x1 + x2 + x3\ntextual =~ x4 + x5 + x6\nspeed =~ x7 + x8 + x9';

test('tools are listed with descriptions', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 20);
  for (const t of tools) assert.ok((t.description ?? '').length > 30, t.name);
  assert.match(client.getInstructions() ?? '', /lavaan syntax/);
});

test('an assistant imports data, builds, fits, checks and reports a measurement model', async () => {
  let r = await call('create_project', { name: 'HS' });
  assert.ok(!r.isError);
  r = await call('import_data', { project: 'HS', path: DATA });
  assert.equal(r.data.rows, 301);
  r = await call('describe_data', { project: 'hs', variables: ['x1', 'x2', 'x3'] });
  assert.equal(r.data.numeric.length, 3);
  assert.equal(r.data.correlations.length, 3);
  assert.ok(!r.text.includes('Pasteur'), 'no row-level data');
  r = await call('set_model', { project: 'HS', name: 'CFA', syntax: CFA });
  assert.equal(r.data.df, 24);
  assert.equal(r.data.automatic.length, 3);
  r = await call('fit_model', { project: 'HS' });
  assert.equal(r.data.usable, true);
  assert.equal(r.data.fit.chisq, 85.306);
  assert.equal(r.data.fit.cfi, 0.931);
  assert.equal(r.data.loadings.length, 9);
  r = await call('modification_indices', { project: 'HS', limit: 3 });
  assert.equal(r.data.indices[0].add, 'visual =~ x9');
  r = await call('reliability', { project: 'HS' });
  assert.equal(r.data.factors[1].alpha, 0.883);
  r = await call('test_invariance', { project: 'HS', group: 'school' });
  assert.match(r.data.reading, /Metric invariance held, but scalar invariance did not/);
  assert.deepEqual(r.data.items_that_differ.items.slice(0, 2).map((x: any) => x.item).sort(), ['x3', 'x7']);
  r = await call('set_model', { project: 'HS', name: 'One factor', syntax: 'g =~ x1 + x2 + x3 + x4 + x5 + x6 + x7 + x8 + x9' });
  r = await call('compare_models', { project: 'HS' });
  assert.equal(r.data.models.length, 2);
  assert.equal(r.data.compared_with_CFA[0].delta_df, 3);
  r = await call('report', { project: 'HS', model: 'CFA', language: 'zh', tables: true });
  assert.match(r.text, /χ²\(24\) = 85\.31/);
  // The person sees the same models in the app
  const p = store.read(store.list().find((x) => x.name === 'HS')!.id);
  assert.deepEqual(p.models.map((m) => m.name), ['CFA', 'One factor']);
  assert.ok(p.models[0].nodes.every((n) => Number.isFinite(n.x)));
  for (const kind of ['docx', 'xlsx', 'report-txt', 'syntax', 'r', 'svg', 'project']) {
    r = await call('export', { project: 'HS', model: 'CFA', kind });
    assert.ok(!r.isError && existsSync(r.data.saved), `${kind}: ${r.text}`);
  }
});

test('mediation with bootstrap intervals', async () => {
  await call('create_project', { name: 'Med' });
  await call('import_data', { project: 'Med', path: join(ROOT, 'tests/fixtures/mediation.csv') });
  await call('set_model', { project: 'Med', syntax: 'm1 ~ a*x\ny ~ b*m1 + c*x\nab := a*b' });
  const r = await call('effects', { project: 'Med', from: 'x', to: 'y', bootstrap: 500 });
  assert.match(r.data.intervals, /500 of 500/);
  const ind = r.data.effects.find((e: any) => e.type === 'specific indirect');
  assert.equal(ind.effect, 'x → m1 → y');
  assert.ok(ind.bootstrap_ci[0] > 0);
  // Options are kept for the app
  assert.equal(store.read(store.list().find((x) => x.name === 'Med')!.id).options.bootstrap, 500);
});

test('mistakes get answers an assistant can act on', async () => {
  let r = await call('fit_model', { project: 'nope' });
  assert.match(r.text, /Projects: .*HS/);
  r = await call('set_model', { project: 'HS', syntax: 'visual =~ X1 + x2 + x33' });
  assert.match(r.text, /did you mean x1/);
  r = await call('import_data', { project: 'HS', path: 'data.csv' });
  assert.match(r.text, /absolute path/);
  r = await call('import_data', { project: 'HS', path: join(dir, 'missing.csv') });
  assert.match(r.text, /No file at/);
  r = await call('fit_model', { project: 'HS', model: 'CFA2' });
  assert.match(r.text, /Models: CFA, One factor/);
  r = await call('fit_model', { project: 'HS', filter_column: 'school', filter_value: 'Oxford' });
  assert.match(r.text, /Values: Pasteur, Grant-White/);
  r = await call('set_model', { project: 'HS', name: 'bad', syntax: 'f =~ x1 + x2' });
  assert.match(r.data.note, /Not identified/);
  r = await call('fit_model', { project: 'HS', model: 'bad' });
  assert.ok(r.isError);
  assert.match(r.text, /df = -1/);
  // Undeclared missing-value codes are noticed
  const f = join(dir, 'codes.csv');
  writeFileSync(f, 'a,b\n1,2\n2,-99\n3,1\n4,2\n5,3\n');
  await call('create_project', { name: 'Codes' });
  r = await call('import_data', { project: 'Codes', path: f });
  assert.match(r.data.warning, /-99/);
});

test('a correlation matrix from a paper', async () => {
  await call('create_project', { name: 'Paper' });
  let r = await call('import_covariance', { project: 'Paper', names: ['a', 'b', 'c', 'd'], matrix: [[1], [0.6, 1], [0.5, 0.55, 1], [0.5, 0.45, 0.6, 1]], sds: [1, 2, 1.5, 1], n: 200 });
  assert.equal(r.data.variables, 4);
  await call('set_model', { project: 'Paper', syntax: 'F =~ a + b + c + d' });
  r = await call('fit_model', { project: 'Paper' });
  assert.equal(r.data.fit.df, 2);
  assert.equal(r.data.usable, true);
  r = await call('fit_model', { project: 'Paper', estimator: 'fiml' });
  assert.match(r.text, /raw data/);
  r = await call('import_covariance', { project: 'Paper', names: ['a', 'b'], matrix: [[1, 0.5], [0.4, 1]], n: 100 });
  assert.match(r.text, /not symmetric/);
});

test('round 1 of user tests: reversed items, filters that stay visible, codes, labels, impossible matrices', async () => {
  // 300 people, one factor, item c worded the other way round, -99 for no answer
  const rows = ['g,a,b,c,d'];
  let s = 1;
  const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
  const lim = (x: number) => Math.min(7, Math.max(1, Math.round(4 + x)));
  for (let i = 0; i < 300; i++) {
    const f = 1.6 * (rnd() + rnd());
    const e = () => 0.9 * (rnd() + rnd());
    rows.push([1 + (i % 2), lim(f + e()), i % 60 === 0 ? -99 : lim(f + e()), 8 - lim(f + e()), lim(f + e())].join(','));
  }
  const file = join(dir, 'reversed.csv');
  writeFileSync(file, rows.join('\n'));
  await call('create_project', { name: 'Rev' });
  let r = await call('import_data', { project: 'Rev', path: file });
  assert.match(r.data.warning, /-99 in b \(5 rows\)/);
  await call('set_model', { project: 'Rev', syntax: 'F =~ a + b + c + d' });
  r = await call('fit_model', { project: 'Rev' });
  assert.match(r.data.notes.join(' '), /-99 in b \(5\)/, 'the warning is repeated with the results');
  await call('import_data', { project: 'Rev', path: file, missing_codes: [-99] });
  r = await call('fit_model', { project: 'Rev', estimator: 'robust' });
  assert.match(r.data.notes.join(' '), /c loads on F against the other items/);
  assert.match((await call('report', { project: 'Rev' })).text, /c loaded negatively/);
  r = await call('reverse_items', { project: 'Rev', items: ['c'], low: 1, high: 7 });
  assert.deepEqual(r.data, { added: ['c_r'], models_updated: ['Model 1'] });
  r = await call('reliability', { project: 'Rev' });
  assert.equal(r.data.factors[0].treated_as_reversed, undefined);
  r = await call('reverse_items', { project: 'Rev', items: ['a'], low: 1, high: 5 });
  assert.match(r.text, /outside 1–5/);
  // A saved filter is named in every answer
  await call('fit_model', { project: 'Rev', filter_column: 'g', filter_value: 2 });
  r = await call('modification_indices', { project: 'Rev' });
  assert.match(r.data.only_rows_where, /g = 2/);
  assert.match((await call('report', { project: 'Rev' })).text, /only rows with g = 2/);
  r = await call('test_invariance', { project: 'Rev', group: 'g' });
  assert.match(r.text, /limited to rows where g = 2/);
  await call('fit_model', { project: 'Rev', filter_column: '' });
  r = await call('fit_model', { project: 'Rev', estimator: 'pls' });
  assert.match(r.text, /mlm \(robust/);
  r = await call('set_model', { project: 'Rev', name: 'arrow', syntax: 'a -> b' });
  assert.match(r.text, /b ~ a/);
  r = await call('import_covariance', { project: 'Rev', names: ['x', 'y'], matrix: [[1], [1.4, 1]], n: 100 });
  assert.match(r.text, /impossible/);
  // One model that cannot be estimated does not stop the comparison
  await call('set_model', { project: 'HS', name: 'bad', syntax: 'f =~ x1 + x2' });
  r = await call('compare_models', { project: 'HS' });
  assert.equal(r.data.models.length, 2);
  assert.equal(r.data.not_estimated[0].model, 'bad');
});

test('groups: paths compared; unusual rows found and left out for a reason', async () => {
  await call('create_project', { name: 'Paths' });
  const csv = fileURLToPath(new URL('./fixtures/holzinger.csv', import.meta.url));
  await call('import_data', { project: 'Paths', path: csv });
  await call('set_model', { project: 'Paths', syntax: 'visual =~ x1 + x2 + x3\ntextual =~ x4 + x5 + x6\nspeed =~ x7 + x8 + x9\ntextual ~ a*visual\nspeed ~ visual + b*textual\nind := a*b' });
  let r = await call('compare_paths', { project: 'Paths', group: 'school' });
  assert.equal(r.data.paths.length, 3);
  assert.equal(r.data.equal_loadings_hold, true);
  assert.equal(r.data.all_paths_equal.delta_df, 3);
  assert.match(r.data.reading, /no evidence that the paths differ/);
  r = await call('compare_paths', { project: 'Paths', group: 'scool' });
  assert.match(r.text, /Did you mean school/);
  r = await call('describe_data', { project: 'Paths', variables: ['x1', 'x2', 'x3', 'x4'] });
  assert.ok(r.data.unusual_rows === 'none with p < .001' || r.data.unusual_rows.rows[0].row > 0);
  r = await call('fit_model', { project: 'Paths', leave_out_rows: [5, 9] });
  assert.equal(r.data.rows_left_out_by_hand, 2);
  assert.match((await call('report', { project: 'Paths' })).text, /2 unusual rows were left out \[give the reason\]/);
  r = await call('fit_model', { project: 'Paths', leave_out_rows: [999] });
  assert.match(r.text, /no row 999/);
});

test('second user test: a typing error is found and corrected; models are compared in words', async () => {
  const f = join(dir, 'typo.csv');
  const r0 = (i: number, k: number) => 1 + ((i * 7 + k * 3 + Math.floor(i / 3) * k) % 7);
  writeFileSync(f, 'a1,a2,a3,b1,b2,b3\n' + Array.from({ length: 120 }, (_, i) => { const s = 3 * Math.sin(i * 1.7); const t2 = 0.6 * s + 2 * Math.cos(i * 2.3); return [0, 1, 2, 3, 4, 5].map((k) => (i === 40 && k === 1 ? 55 : Math.min(7, Math.max(1, Math.round(4 + (k < 3 ? s : t2) + 0.35 * (r0(i, k) - 4)))))).join(','); }).join('\n'));
  await call('create_project', { name: 'Typo' });
  await call('import_data', { project: 'Typo', path: f });
  let r = await call('describe_data', { project: 'Typo' });
  assert.deepEqual(r.data.values_far_from_all_others.map((x: any) => [x.variable, x.row, x.value]), [['a2', 41, 55]]);
  r = await call('correct_values', { project: 'Typo', values: [{ row: 41, variable: 'a2', value: 5 }] });
  assert.equal(r.data.corrections_in_the_project, 1);
  await call('set_model', { project: 'Typo', name: 'Two factors', syntax: 'A =~ a1 + a2 + a3\nB =~ b1 + b2 + b3' });
  await call('set_model', { project: 'Typo', name: 'Unrelated', syntax: 'A =~ a1 + a2 + a3\nB =~ b1 + b2 + b3\nA ~~ 0*B' });
  r = await call('compare_models', { project: 'Typo', models: ['Two factors', 'Unrelated'] });
  assert.match(r.data.reading, /“Two factors” fitted significantly better than the simpler “Unrelated”, Δχ²\(1\)/);
  assert.match((await call('report', { project: 'Typo', model: 'Two factors' })).text, /1 value was corrected by hand \[explain\]/);
});

test('a misspelt argument is refused, not ignored', async () => {
  const r: any = await client.callTool({ name: 'list_projects', arguments: { nmae: 'x' } });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /nmae/);
});

test('moderated mediation through the assistant: columns, factors and means of items', async () => {
  await call('create_project', { name: 'Mod' });
  await call('import_data', { project: 'Mod', path: join(ROOT, 'tests', 'fixtures', 'mediation.csv') });
  let r = await call('moderation', { project: 'Mod', x: 'X', y: 'y', w: 'w', mediators: ['m1'], resamples: 300 });
  assert.equal(r.data.indirect.length, 3);
  assert.equal(r.data.index_of_moderated_mediation[0].kind, 'index');
  assert.match(r.data.reading, /Index of moderated mediation = −0\.025/);
  assert.equal(store.read(store.list().find((x) => x.name === 'Mod')!.id).options.process!.on[0], 'a');
  r = await call('moderation', { project: 'Mod', x: 'x', y: 'y', w: 'Both = m1 + m2' });
  assert.equal(r.data.simple_slopes[0].slopes.length, 3);
  assert.match(r.data.reading, /2 items/);
  assert.ok(existsSync((await call('export', { project: 'Mod', kind: 'process-docx' })).data.saved));
  r = await call('moderation', { project: 'Mod', x: 'x', y: 'yy', w: 'w' });
  assert.match(r.text, /No column or factor “yy”/);
});

test('ordinal items through the assistant: WLSMV, chosen variables, comparison', async () => {
  const J = JSON.parse(readFileSync(new URL('./fixtures/ordinal.json', import.meta.url), 'utf8'));
  const d = J.data.five as Record<string, number[]>;
  const names = Object.keys(d);
  const file = join(dir, 'likert.csv');
  writeFileSync(file, [names.join(','), ...d[names[0]].map((_, i) => names.map((n) => d[n][i]).join(','))].join('\n'));
  await call('create_project', { name: 'Likert' });
  await call('import_data', { project: 'Likert', path: file });
  await call('set_model', { project: 'Likert', name: 'Three', syntax: J.cases[0].model });
  await call('set_model', { project: 'Likert', name: 'One', syntax: `G =~ ${names.join(' + ')}` });
  const r = (await call('fit_model', { project: 'Likert', model: 'Three', estimator: 'WLSMV' })).data;
  assert.equal(r.estimator, 'WLSMV');
  assert.ok(Math.abs(r.fit.chisq - J.cases[0].fit['chisq.scaled']) < 0.001);
  assert.ok(Math.abs(r.fit.cfi - J.cases[0].fit['cfi.scaled']) < 0.001);
  assert.equal(r.fit.aic, undefined);
  assert.equal(Object.keys(r.ordinal).length, names.length);
  const c = (await call('compare_models', { project: 'Likert', models: ['Three', 'One'] })).text;
  assert.match(c, /cannot be subtracted/);
  assert.ok(!/NaN|"aic"/.test(c)); assert.match(c, /"delta_df": 3/);
  const one = (await call('fit_model', { project: 'Likert', model: 'Three', continuous_variables: ['a1'] })).data;
  assert.deepEqual(one.treated_as_continuous, ['a1']);
  assert.match((await call('report', { project: 'Likert', model: 'Three' })).text, /WLSMV/);
});
