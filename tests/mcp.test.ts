// End-to-end: an MCP client works on a project over stdio, as Claude would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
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
  assert.equal(tools.length, 16);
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
  assert.match(r.data.reading, /up to the metric level/);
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
