// lavaan model syntax ↔ path diagram.
import { UserError, newId, type Defined, type Edge, type Model, type Node, type Options, endogenous } from './model.ts';
import { autoCovariances, scaling } from './spec.ts';
import { layout } from './layout.ts';
import { parseExpr } from './expr.ts';

export const NAME = /^[\p{L}_.][\p{L}\p{N}_.]*$/u;

/** Read lavaan syntax. Names with spaces or signs are written in double quotes, which lavaan itself does not allow. Positions, ids and notes of `prev` are kept for variables and arrows that still exist. */
export function parseSyntax(text: string, prev?: Model): Model {
  // Quoted names travel through the parser as plain ones
  const quoted: string[] = [];
  const real = (s: string) => s.replace(/__q(\d+)__/g, (_, k) => quoted[Number(k)]);
  const source = text.replace(/[“”]/g, '"').replace(/"([^"\n]+)"/g, (_, s: string) => `__q${quoted.push(s.trim()) - 1}__`);
  const err = (line: string, en: string, zh: string): never => {
    const at = line.trim().replace(/__q(\d+)__/g, (_, k) => `"${quoted[Number(k)]}"`);
    // Two words where one name belongs
    const two = /not a valid variable name/.test(en) && /[\p{L}\p{N}] +[\p{L}\p{N}]/u.test(en.slice(0, en.indexOf('”')));
    throw new UserError(`${real(en)}${two ? '. Put a name with spaces in double quotes' : ''} (in “${at}”)`, `${real(zh)}${two ? '。带空格的名称请放在双引号里' : ''}（在“${at}”）`);
  };
  // Join lines that end with or start with an operator, as lavaan does
  const raw = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[#!].*$/, ''))
    .join('\n')
    .replace(/;/g, '\n')
    .replace(/([+~*=,(])\s*\n\s*/g, '$1 ')
    .replace(/\n\s*([+*])/g, ' $1');
  const stmts = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!stmts.length) throw new UserError('The syntax is empty.', '语法是空的。');
  const latents = new Set<string>();
  const order: string[] = [];
  const see = (n: string) => {
    if (!order.includes(n)) order.push(n);
  };
  interface Term {
    name: string;
    fixed?: number;
    label?: string;
    free?: boolean;
  }
  const term = (src: string, line: string): Term => {
    const parts = splitTop(src, '*').map((x) => x.trim());
    const name = parts.pop()!;
    if (name === '1' || name === '0') return err(line, 'Intercepts (~ 1) are not written in Semsmith; they are estimated automatically when needed', '不需要写截距（~ 1），需要时会自动估计');
    if (name.includes(':')) return err(line, `Interactions (${name}) are not supported in the syntax. Add a product column to the data and use that`, `语法里不支持交互项（${name}）。请先在数据中加入乘积列再使用`);
    if (!name) return err(line, 'Something is missing here: a sign such as + or * must be followed by a variable', '这里缺少内容：+ 或 * 后面需要写变量');
    if (!NAME.test(name)) return err(line, `“${name}” is not a valid variable name`, `“${name}”不是有效的变量名`);
    const t: Term = { name: real(name) };
    for (const p of parts) {
      if (p === 'NA') t.free = true;
      else if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(p)) t.fixed = Number(p);
      else if (/^start\s*\(/.test(p)) continue;
      else if (/^c\s*\(/.test(p)) return err(line, 'Group-specific values c(…) are not supported; use the invariance test to compare groups', '不支持按组设定 c(…)；请用不变性检验来比较各组');
      else if (NAME.test(p)) t.label = p;
      else return err(line, `Cannot read “${p}*”`, `看不懂“${p}*”`);
    }
    if (t.fixed !== undefined) delete t.label;
    return t;
  };
  const edges: { kind: Edge['kind']; from: string; to: string; t: Term }[] = [];
  const variances = new Map<string, Term>();
  const defined: { name: string; expr: string }[] = [];
  const equal: [string, string][] = [];
  for (const line of stmts) {
    let m: RegExpMatchArray | null;
    const arrow = line.match(/^([^-<>]+?)\s*(?:<->|->|<-)\s*(.+)$/);
    if (arrow) {
      const [l, r] = [arrow[1].trim(), arrow[2].trim()];
      const say = /<->/.test(line) ? `${l} ~~ ${r}` : /<-/.test(line) ? `${l} ~ ${r}` : `${r} ~ ${l}`;
      err(line, `Arrows are not used here. Write “${say}”, or “factor =~ item” for a measurement`, `这里不用箭头。请写成“${say}”；测量关系写成“潜变量 =~ 题目”`);
    }
    if ((m = line.match(/^(.+?):=(.+)$/))) {
      const name = m[1].trim();
      if (!NAME.test(name)) err(line, `“${name}” is not a valid name`, `“${name}”不是有效的名称`);
      parseExpr(m[2].trim());
      defined.push({ name, expr: m[2].trim() });
    } else if ((m = line.match(/^(.+?)==(.+)$/))) {
      const [a, b] = [m[1].trim(), m[2].trim()];
      if (!NAME.test(a) || !NAME.test(b)) err(line, 'Only simple equalities between two labels (a == b) are supported', '只支持两个标签之间的简单相等（a == b）');
      equal.push([a, b]);
    } else if (/<~/.test(line)) err(line, 'Formative factors (<~) are not supported', '不支持形成型潜变量（<~）');
    else if (/[<>]/.test(line)) err(line, 'Inequality constraints are not supported', '不支持不等式约束');
    else if (/\|/.test(line)) err(line, 'Thresholds are not written in Semsmith; the method “Ordinal (WLSMV)” estimates them automatically', '不需要写阈值；选择“有序选项（WLSMV）”后会自动估计');
    else if ((m = line.match(/^(.+?)(=~|~~|~)(.+)$/))) {
      const op = m[2];
      const left = splitTop(m[1], '+').map((x) => x.trim());
      const right = splitTop(m[3], '+').map((x) => term(x.trim(), line));
      for (const word of left) {
        if (!NAME.test(word)) err(line, `“${word}” is not a valid variable name`, `“${word}”不是有效的变量名`);
        const l = real(word);
        see(l);
        if (op === '=~') latents.add(l);
        for (const t of right) {
          see(t.name);
          if (op === '=~') edges.push({ kind: 'load', from: l, to: t.name, t });
          else if (op === '~') edges.push({ kind: 'reg', from: t.name, to: l, t });
          else if (t.name === l) variances.set(l, t);
          else edges.push({ kind: 'cov', from: l, to: t.name, t });
        }
      }
    } else err(line, 'Cannot read this line. Use =~ (measured by), ~ (predicted by), ~~ (covaries with) or := (defined)', '看不懂这一行。请使用 =~（由…测量）、~（由…预测）、~~（与…共变）或 :=（自定义）');
  }
  // Labels joined by a == b
  const alias = (l?: string) => {
    let x = l;
    for (let k = 0; k < equal.length; k++) for (const [a, b] of equal) if (x === b) x = a;
    return x;
  };
  const old = new Map((prev?.nodes ?? []).map((n) => [n.name, n]));
  const nodes: Node[] = order.map((name) => {
    const o = old.get(name);
    const kind = latents.has(name) ? 'latent' : 'observed';
    const v = variances.get(name);
    return { id: o && o.kind === kind ? o.id : newId(), name, kind, x: o?.x ?? NaN, y: o?.y ?? NaN, ...(v?.fixed !== undefined ? { varFixed: v.fixed } : {}), ...(v?.label ? { varLabel: alias(v.label) } : {}) };
  });
  const idOf = new Map(nodes.map((n) => [n.name, n.id]));
  const oldEdge = new Map((prev?.edges ?? []).map((e) => [`${e.kind}|${e.from}|${e.to}`, e.id]));
  const merged = new Map<string, Edge>();
  for (const e of edges) {
    const from = idOf.get(e.from)!;
    const to = idOf.get(e.to)!;
    if (from === to) throw new UserError(`“${e.from}” cannot point to itself.`, `“${e.from}”不能指向自己。`);
    const k = e.kind === 'cov' ? `cov|${[from, to].sort().join('|')}` : `d|${from}|${to}`;
    // lavaan allows a second line that only adds a modifier for the same parameter
    const before = merged.get(k);
    merged.set(k, {
      id: before?.id ?? oldEdge.get(`${e.kind}|${from}|${to}`) ?? newId(),
      kind: e.kind,
      from,
      to,
      ...(before?.fixed !== undefined ? { fixed: before.fixed } : {}),
      ...(before?.label ? { label: before.label } : {}),
      ...(e.t.fixed !== undefined ? { fixed: e.t.fixed } : {}),
      ...(e.t.label ? { label: alias(e.t.label) } : {}),
    });
  }
  const oldDef = new Map((prev?.defined ?? []).map((d) => [d.name, d.id]));
  const defs: Defined[] = defined.map((d) => ({ id: oldDef.get(d.name) ?? newId(), name: d.name, expr: d.expr }));
  const model: Model = { id: prev?.id ?? newId(), name: prev?.name ?? 'Model 1', nodes, edges: [...merged.values()], defined: defs, autoCov: prev?.autoCov ?? true, notes: prev?.notes ?? '', ...(prev?.createdBy ? { createdBy: prev.createdBy } : {}) };
  // A new layout when most variables are new; otherwise only place the new ones
  const fresh = nodes.filter((n) => Number.isNaN(n.x));
  if (!fresh.length) return model;
  const auto = layout(model);
  if (fresh.length > nodes.length / 3) return { ...model, nodes: auto };
  return { ...model, nodes: nodes.map((n) => (Number.isNaN(n.x) ? { ...n, x: auto.find((a) => a.id === n.id)!.x, y: auto.find((a) => a.id === n.id)!.y } : n)) };
}

function splitTop(s: string, ch: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ch && depth === 0) (out.push(cur), (cur = ''));
    else cur += c;
  }
  return [...out, cur];
}

/** Observed variables without incoming arrows that covary with each other only, by the automatic covariances. */
export function covariateIds(m: Model): Set<string> {
  const endo = endogenous(m);
  const x = new Set(m.nodes.filter((n) => n.kind === 'observed' && !endo.has(n.id) && n.varFixed === undefined && !n.varLabel).map((n) => n.id));
  const pairs: [string, string][] = [...m.edges.filter((e) => e.kind === 'cov').map((e): [string, string] => [e.from, e.to]), ...autoCovariances(m)];
  for (const e of m.edges) if (e.kind === 'cov') (x.delete(e.from), x.delete(e.to));
  for (let again = true; again; ) {
    again = false;
    for (const [a, b] of pairs) if (x.has(a) !== x.has(b)) { x.delete(a); x.delete(b); again = true; }
  }
  return x;
}

/** The model as lavaan syntax. With `explicit`, automatic covariances and the scale of each factor are written out, so that lavaan() fits exactly the same model. */
export function writeSyntax(m0: Model, explicit?: Options['scale'], conditional = false): string {
  const q = (s: string) => (NAME.test(s) ? s : `"${s}"`);
  let m: Model = { ...m0, nodes: m0.nodes.map((n) => ({ ...n, name: q(n.name) })) };
  if (explicit) {
    const { marker, unitVar } = scaling(m, explicit);
    m = { ...m, nodes: m.nodes.map((n) => (unitVar.has(n.id) ? { ...n, varFixed: 1 } : n)), edges: m.edges.map((e) => (marker.has(e.id) ? { ...e, fixed: 1 } : e)) };
  }
  const name = new Map(m.nodes.map((n) => [n.id, n.name]));
  const given = conditional ? covariateIds(m) : undefined;
  // A fixed arrow cannot carry a label in lavaan: its value takes the label's place in the defined parameters
  const freeLabels = new Set(m.edges.filter((e) => e.fixed === undefined).map((e) => e.label));
  const held = new Map(m.edges.filter((e) => e.fixed !== undefined && e.label && !freeLabels.has(e.label)).map((e) => [e.label!, e.fixed!]));
  const plug = (s: string) => s.replace(/[\p{L}_.][\p{L}\p{N}_.]*/gu, (w) => (held.has(w) ? (held.get(w)! < 0 ? `(${held.get(w)})` : String(held.get(w))) : w));
  const mod = (x: { fixed?: number; label?: string }) => (x.fixed !== undefined ? `${x.fixed}*` : x.label ? `${x.label}*` : '');
  const lines: string[] = [];
  for (const l of m.nodes.filter((n) => n.kind === 'latent')) {
    const es = m.edges.filter((e) => e.kind === 'load' && e.from === l.id);
    if (es.length) lines.push(`${l.name} =~ ${es.map((e) => mod(e) + name.get(e.to)).join(' + ')}`);
  }
  for (const y of m.nodes) {
    const es = m.edges.filter((e) => e.kind === 'reg' && e.to === y.id);
    if (es.length) lines.push(`${y.name} ~ ${es.map((e) => mod(e) + name.get(e.from)).join(' + ')}`);
  }
  for (const n of m.nodes) if (n.varFixed !== undefined || n.varLabel) lines.push(`${n.name} ~~ ${mod({ fixed: n.varFixed, label: n.varLabel })}${n.name}`);
  for (const e of m.edges) if (e.kind === 'cov') lines.push(`${name.get(e.from)} ~~ ${mod(e)}${name.get(e.to)}`);
  if (explicit) for (const [a, b] of autoCovariances(m)) {
    // A covariate that only covaries with other covariates is taken as given (WLSMV): lavaan does that when no line mentions it
    if (given?.has(a) && given.has(b)) continue;
    lines.push(`${name.get(a)} ~~ ${name.get(b)}`);
  }
  for (const d of m.defined) lines.push(`${d.name} := ${plug(d.expr)}`);
  return lines.join('\n');
}

export { endogenous };
