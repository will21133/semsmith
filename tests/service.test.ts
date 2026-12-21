// The local HTTP service and the project store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { Store } from '../app/store.ts';
import { emptyProject, emptyModel } from '../core/model.ts';
import { exampleProject } from '../core/example.ts';
import { analyze } from '../core/results.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
let dir: string;
let base: string;
let server: import('node:http').Server;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'semsmith-svc-'));
  process.env.SEMSMITH_EXPORT_DIR = join(dir, 'exports');
  const { makeServer } = await import('../app/server.ts');
  store = new Store(join(dir, 'data'));
  const probe = (await import('node:http')).createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  server = makeServer(store, port);
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

test('store: changes apply to the latest version, ids are checked, damaged files are reported, backups kept', () => {
  const id = store.create(emptyProject('A'));
  const a = emptyModel('From the interface');
  const b = emptyModel('From an assistant');
  store.change(id, { upsert: [a] });
  store.change(id, { upsert: [b] });
  assert.equal(store.read(id).models.length, 3);
  assert.throws(() => store.read('../etc/passwd'), /Invalid project id/);
  writeFileSync(join(store.root, 'broken.semsmith'), '{not json');
  assert.throws(() => store.read('broken'), /damaged/);
  assert.ok(existsSync(join(store.root, '.backups', id)));
  store.remove(id);
  assert.equal(readdirSync(join(store.root, '.trash')).length, 1);
});

test('two processes writing at the same time do not lose changes', async () => {
  const id = store.create(emptyProject('Busy'));
  const script = `
    import { Store } from ${JSON.stringify(pathToFileURL(join(HERE, '../app/store.ts')).href)};
    import { emptyModel } from ${JSON.stringify(pathToFileURL(join(HERE, '../core/model.ts')).href)};
    const s = new Store(${JSON.stringify(store.root)});
    for (let i = 0; i < 20; i++) s.change(${JSON.stringify(id)}, { upsert: [emptyModel('child ' + i)] });
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit' });
  // Listen before the loop: the child may finish first
  const exited = new Promise((r) => child.on('exit', r));
  for (let i = 0; i < 20; i++) {
    store.change(id, { upsert: [emptyModel(`parent ${i}`)] });
    await new Promise((r) => setTimeout(r, 5));
  }
  await exited;
  assert.equal(new Store(store.root).read(id).models.length, 41);
});

test('HTTP: data, change, conflicting change, export, delete', async () => {
  let r = await json('POST', '/api/projects', { name: 'Study' });
  const { id, rev } = await r.json();
  r = await json('POST', '/api/read-data', { name: 'd.csv', data: Buffer.from('a,b\n1,2\n3,4\n').toString('base64') });
  const d = await r.json();
  assert.equal(d.data.columns.length, 2);
  r = await json('POST', `/api/projects/${id}/change`, { change: { set: { data: d.data } }, baseRev: rev });
  assert.equal(r.status, 200, await r.clone().text());
  const r1 = await r.json();
  assert.equal(r1.project, undefined);
  store.change(id, { upsert: [emptyModel('AI')] });
  r = await json('POST', `/api/projects/${id}/change`, { change: { set: { name: 'Study 2' } }, baseRev: r1.rev });
  const r2 = await r.json();
  assert.equal(r2.project.name, 'Study 2');
  assert.equal(r2.project.models.length, 2);
  r = await json('POST', `/api/projects/${id}/change`, { change: { upsert: [{ id: 'x' }] } });
  assert.equal(r.status, 400);
  r = await json('POST', '/api/read-data', { name: 'd.docx', data: 'AAAA' });
  assert.equal(r.status, 400);
  r = await json('DELETE', `/api/projects/${id}`, {});
  assert.equal(r.status, 200);
});

test('HTTP: example project and every export', async () => {
  let r = await json('POST', '/api/projects-example', { lang: 'zh' });
  const { id } = await r.json();
  const p = store.read(id);
  assert.equal(p.name, exampleProject('zh').name);
  const m = p.models[0];
  const result = analyze(p, m);
  for (const kind of ['docx', 'xlsx', 'report-txt', 'syntax', 'r', 'svg', 'project']) {
    r = await json('POST', `/api/projects/${id}/export`, { kind, lang: 'zh', model: m.id, result });
    const saved = await r.json();
    assert.equal(r.status, 200, JSON.stringify(saved));
    assert.ok(existsSync(saved.path), kind);
  }
  r = await json('POST', `/api/projects/${id}/export`, { kind: 'docx', model: m.id });
  assert.equal(r.status, 400, 'tables need results');
  const file = readFileSync(join(process.env.SEMSMITH_EXPORT_DIR!, `${p.name.replace(/[:]/g, '_')}.semsmith`)).toString('base64');
  r = await json('POST', '/api/projects-import', { data: file });
  assert.equal(r.status, 200, await r.clone().text());
  r = await json('POST', '/api/projects-import', { data: Buffer.from('{}x').toString('base64') });
  assert.equal(r.status, 400);
});

test('HTTP: requests from other sites and other hosts are refused; changes must be JSON', async () => {
  let r = await fetch(base + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  r = await json('POST', '/api/projects', {}, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const port = new URL(base).port;
  const res = await new Promise<number>((resolve) => {
    import('node:http').then(({ request }) => {
      const q = request({ host: '127.0.0.1', port, path: '/api/projects', headers: { Host: `evil.example:${port}` } }, (s) => resolve(s.statusCode ?? 0));
      q.end();
    });
  });
  assert.equal(res, 403);
});

test('every request in the interface that changes something sends a JSON body', () => {
  const src = readFileSync(join(HERE, '../web/src/api.ts'), 'utf8');
  for (const m of src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)', [^)]*\)/g)) assert.match(m[0], /, [^,]+\)$|, \{[^}]*\}\)$/, m[0]);
  const noBody = [...src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)', `?[^,)]*`?\)/g)];
  assert.deepEqual(noBody.map((m) => m[0]), []);
});
