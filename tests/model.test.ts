// Syntax, diagram edits, changes and undo, layout, importers, exports, report text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyChange, emptyProject, findModel, parseProject, type Model } from '../core/model.ts';
import { parseSyntax, writeSyntax } from '../core/syntax.ts';
import { compile, autoCovariances } from '../core/spec.ts';
import { analyze } from '../core/results.ts';
import { exampleProject } from '../core/example.ts';
import { diagramSvg, scene, DEFAULT_DIAGRAM } from '../core/diagram.ts';
import { nodeSize } from '../core/layout.ts';
import { parseExpr, evalExpr } from '../core/expr.ts';
import { reportText, tables, rScript, num, num1, pText } from '../core/report.ts';
import { nesting } from '../core/compare.ts';
import { columnsOf, importData, matrixOf, parseDelimited, xlsxRows } from '../app/importers.ts';
import { readSav } from '../app/sav.ts';
import { makeExport } from '../app/exporters.ts';
import { ZipReader } from '../app/zip.ts';
import * as E from '../web/src/edit.ts';

const fix = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));

test('syntax: reads lavaan, writes it back, keeps positions', () => {
  const src = `# measurement
Trust =~ T1 + NA*T2 +
  T3
Loyal =~ L1 + b*L2 + b*L3
Loyal ~ a*Trust + Price   ! comment
T1 ~~ T2
T3 ~~ 0*T3
ab := a * b`;
  const m = parseSyntax(src);
  assert.equal(m.nodes.filter((n) => n.kind === 'latent').length, 2);
  assert.equal(m.nodes.find((n) => n.name === 'T3')!.varFixed, 0);
  assert.equal(writeSyntax(m), 'Trust =~ T1 + T2 + T3\nLoyal =~ L1 + b*L2 + b*L3\nLoyal ~ a*Trust + Price\nT3 ~~ 0*T3\nT1 ~~ T2\nab := a * b');
  assert.equal(compile(m).q, compile(parseSyntax(writeSyntax(m))).q);
  // Price and Trust covary automatically
  assert.equal(autoCovariances(m).length, 1);
  assert.match(writeSyntax(m, true), /Trust ~~ Price|Price ~~ Trust/);
  const moved = { ...m, nodes: m.nodes.map((n) => (n.name === 'Trust' ? { ...n, x: 999 } : n)) };
  const again = parseSyntax(writeSyntax(m) + '\nLoyal ~ Quality', moved);
  assert.equal(again.nodes.find((n) => n.name === 'Trust')!.x, 999);
  assert.equal(again.id, m.id);
  // a == b joins labels
  const eq = parseSyntax('y ~ a*x + b*z\na == b');
  assert.equal(new Set(eq.edges.map((e) => e.label)).size, 1);
  // Chinese names
  assert.equal(parseSyntax('信任 =~ 题1 + 题2 + 题3').nodes.length, 4);
});

test('syntax: unsupported parts give a clear error', () => {
  for (const [s, re] of [
    ['y ~ x:z', /product column/],
    ['f <~ x1 + x2', /Formative/],
    ['y ~ 1', /Intercepts/],
    ['a < b', /Inequality/],
    ['x1 | t1', /Thresholds/],
    ['f =~ c(1,2)*x1', /Group-specific/],
    ['hello world', /Cannot read/],
    ['', /empty/],
    ['x := a**b', /Cannot read the expression/],
    ['x ~ x', /cannot point to itself/],
  ] as const)
    assert.throws(() => parseSyntax(s), re, s);
});

test('expressions', () => {
  const v = (s: string) => evalExpr(parseExpr(s), (n) => ({ a: 2, b: 3, 总: 5 })[n]!);
  assert.equal(v('a*b + 1'), 7);
  assert.equal(v('-a^2'), -4);
  assert.equal(v('(a - b)/-2'), 0.5);
  assert.equal(v('sqrt(a*a) + abs(-b)'), 5);
  assert.equal(v('总/2'), 2.5);
  assert.throws(() => parseExpr('a*(b'));
  assert.throws(() => parseExpr('alert(1)'));
});

test('diagram edits: factor, indicators, paths, second role of an indicator, removing an automatic covariance', () => {
  let m: Model = { ...emptyProject().models[0] };
  const f = E.addFactor(m, 'F', ['a', 'b', 'c']);
  m = E.addFactor(f.m, 'G', ['d', 'e', 'f']).m;
  assert.equal(m.edges.filter((e) => e.kind === 'load').length, 6);
  assert.equal(autoCovariances(m).length, 1);
  const id = (n: string) => m.nodes.find((x) => x.name === n)!.id;
  // Deleting the automatic covariance fixes it at 0
  const [x, y] = autoCovariances(m)[0];
  const cut = E.removeItems(m, new Set([`auto:${x}|${y}`]));
  assert.equal(cut.edges.find((e) => e.kind === 'cov')!.fixed, 0);
  assert.equal(compile(cut).q, compile(m).q - 1);
  m = E.connect(m, id('F'), id('G'), 'path')!;
  assert.equal(m.edges.at(-1)!.kind, 'reg');
  assert.equal(E.connect(m, id('F'), id('G'), 'path'), null, 'no duplicate arrow');
  assert.equal(E.connect(m, id('F'), id('F'), 'path'), null);
  const c = E.connect(m, id('a'), id('b'), 'cov')!;
  assert.equal(E.connect(c, id('b'), id('a'), 'cov'), null);
  const gone = E.removeItems(m, new Set([id('F')]));
  assert.ok(gone.edges.every((e) => e.from !== id('F') && e.to !== id('F')));
  // Nothing overlaps after arranging
  const s = scene(E.arrange(m), null, DEFAULT_DIAGRAM).nodes;
  for (let i = 0; i < s.length; i++) for (let j = 0; j < i; j++) assert.ok(Math.abs(s[i].x - s[j].x) >= (s[i].w + s[j].w) / 2 || Math.abs(s[i].y - s[j].y) >= (s[i].h + s[j].h) / 2, `${s[i].name} overlaps ${s[j].name}`);
  assert.ok(nodeSize({ name: '一个比较长的中文变量名称', kind: 'observed' }).w > 150);
});

test('changes: undo restores models, order and data; damaged projects are repaired or refused', () => {
  const p = exampleProject('en');
  const [a, b, c] = p.models;
  const r = applyChange(p, { remove: [b.id], upsert: [{ ...a, name: 'New' }], set: { name: 'X' } });
  assert.deepEqual(r.project.models.map((m) => m.name), ['New', c.name]);
  const back = applyChange(r.project, r.inverse).project;
  assert.deepEqual(back, p);
  assert.equal(findModel(p).id, c.id);
  assert.throws(() => findModel(p, 'nope'), /Models: /);
  const raw = JSON.parse(JSON.stringify(p));
  raw.models[0].edges.push({ id: 'q', kind: 'reg', from: 'zz', to: 'yy' });
  assert.equal(parseProject(raw).models[0].edges.length, a.edges.length);
  assert.throws(() => parseProject({ app: 'other' }), /not a Semsmith/);
  raw.data.columns[0].values.pop();
  assert.throws(() => parseProject(raw), /different lengths/);
});

test('nested models', () => {
  const p = (s: string) => parseSyntax(s);
  const three = p('A =~ a1 + a2 + a3\nB =~ b1 + b2 + b3');
  assert.equal(nesting(three, p('G =~ a1 + a2 + a3 + b1 + b2 + b3')), 'nested');
  assert.equal(nesting(p('m ~ x\ny ~ m'), p('m ~ x\ny ~ m + x')), 'nested');
  assert.equal(nesting(p('m ~ x\ny ~ m'), p('x ~ m\ny ~ x')), 'unclear');
  assert.equal(nesting(three, p('A =~ a1 + a2 + a3')), 'different-variables');
});

test('data files: csv, decimal commas, missing values, SPSS, matrices', () => {
  const c = columnsOf(parseDelimited('id;score;group;score\n1;3,5;a;1\n2;NA;b;2\n3;4;;.\n'));
  assert.deepEqual(c.map((x) => x.name), ['id', 'score', 'group', 'score_2']);
  assert.deepEqual(c[1].values, [3.5, null, 4]);
  assert.deepEqual(c[2].values, ['a', 'b', null]);
  assert.deepEqual(c[3].values, [1, 2, null]);
  assert.throws(() => columnsOf([['1', '2'], ['3', '4']]), /variable names/);
  for (const f of ['sample.sav', 'sample.zsav']) {
    const s = readSav(fix(f));
    assert.deepEqual(s.map((x) => x.name), ['gender', 'SatisfactionWithWork', 'x_long_variable_name1', '城市', 'comment']);
    assert.deepEqual(s[0].values, [1, 2, 2, 1, null]);
    assert.deepEqual(s[0].labels, { 1: 'Female', 2: 'Male' });
    assert.deepEqual(s[1].values, [3.5, 4.25, null, 1, 2], 'user-missing value');
    assert.deepEqual(s[2].values, [1000000.5, -3, 0, 7, 99]);
    assert.deepEqual(s[3].values, ['北京', '上海市浦东新区', null, 'Oslo', 'São Paulo']);
  }
  assert.throws(() => readSav(Buffer.from('not spss at all, but long enough to have a header'.repeat(10))), /SPSS/);
  const m = matrixOf(parseDelimited(',a,b,c\na,1,,\nb,0.5,1,\nc,0.3,0.2,1\nsd,2,3,4\nn,120,120,120\n'))!;
  assert.equal(m.n, 120);
  assert.equal(m.cov[0][1], 3);
  assert.equal(m.cov[2][2], 16);
  const amos = matrixOf(parseDelimited('rowtype_,varname_,a,b\nn,,200,200\ncorr,a,1,\ncorr,b,.4,1\nstddev,,1.5,2\nmean,,3,4\n'))!;
  assert.equal(amos.n, 200);
  assert.ok(Math.abs(amos.cov[0][1] - 1.2) < 1e-12);
  assert.deepEqual(amos.means, [3, 4]);
  assert.equal(matrixOf(parseDelimited('a,b\n1,2\n')), null);
  assert.throws(() => importData('x.xls', Buffer.from('')), /\.xlsx/);
});

test('report text and tables use journal style; exports are valid files; the R script names the same model', () => {
  assert.equal(num(-0.0004), '0.000');
  assert.equal(num(-1.5, 2), '−1.50');
  assert.equal(num1(0.456, 2), '.46');
  assert.equal(num1(-0.456, 2), '−.46');
  assert.equal(pText(0.0004), '< .001');
  const p = exampleProject('en');
  const m = p.models[0];
  const r = analyze(p, m);
  const en = reportText(p, m, r, 'en');
  assert.match(en, /χ²\(72, N = 320\) = 78\.26, p = \.287, CFI = \.997/);
  assert.match(en, /delta-method/);
  assert.match(reportText(p, m, r, 'zh'), /采用最大似然法估计（N = 320/);
  assert.ok(tables(r, 'en').length >= 8);
  const svg = diagramSvg(m, r, DEFAULT_DIAGRAM);
  assert.ok(svg.startsWith('<svg') && !/NaN|undefined/.test(svg));
  assert.match(svg, /0\.55\*\*\*/);
  const docx = makeExport(p, m, 'docx', { lang: 'en', result: r, png: { data: Buffer.from('89504e47', 'hex'), w: 800, h: 300 } });
  const z = new ZipReader(docx.data as Buffer, 'docx');
  assert.match(z.text('word/document.xml')!, /Composite reliability/);
  assert.ok(z.read('word/media/diagram1.png'));
  const xlsx = makeExport(p, m, 'xlsx', { lang: 'zh', result: r });
  assert.ok(xlsxRows(xlsx.data as Buffer).length >= 2);
  const R = rScript({ ...p, options: { ...p.options, estimator: 'mlm' } }, m);
  assert.match(R, /estimator = "MLM"/);
  assert.match(R, /chain := a1\*d\*b2/);
  // Unusable solutions are not written up
  assert.match(reportText(p, m, { ...r, converged: false }, 'en'), /no usable solution/);
});
