// Small expression evaluator for defined parameters such as a*b or (ind1 + ind2) / total.
import { UserError } from './model.ts';

export type Expr = { k: 'num'; v: number } | { k: 'name'; v: string } | { k: 'op'; op: string; a: Expr; b: Expr } | { k: 'neg'; a: Expr } | { k: 'fn'; fn: string; a: Expr };
const FN: Record<string, (x: number) => number> = { sqrt: Math.sqrt, exp: Math.exp, log: Math.log, abs: Math.abs };

export function parseExpr(src: string): Expr {
  const toks = src.match(/\s+|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[\p{L}_.][\p{L}\p{N}_.]*|./gu)?.filter((x) => x.trim()) ?? [];
  let i = 0;
  const bad = (): never => {
    throw new UserError(`Cannot read the expression “${src}”${toks[i] ? ` at “${toks[i]}”` : ''}. Use parameter labels, numbers, + − * / ^ and parentheses, e.g. a*b.`, `看不懂表达式“${src}”${toks[i] ? `（在“${toks[i]}”处）` : ''}。请使用参数标签、数字、+ − * / ^ 和括号，例如 a*b。`);
  };
  const atom = (): Expr => {
    const t = toks[i];
    if (t === undefined) return bad();
    if (t === '(') {
      i++;
      const e = sum();
      if (toks[i] !== ')') bad();
      i++;
      return e;
    }
    if (t === '-') return i++, { k: 'neg', a: power() };
    if (t === '+') return i++, power();
    if (/^[\d.]/.test(t) && Number.isFinite(Number(t))) return i++, { k: 'num', v: Number(t) };
    if (/^[\p{L}_.]/u.test(t)) {
      i++;
      if (toks[i] === '(' && FN[t]) {
        i++;
        const a = sum();
        if (toks[i] !== ')') bad();
        i++;
        return { k: 'fn', fn: t, a };
      }
      return { k: 'name', v: t };
    }
    return bad();
  };
  const power = (): Expr => {
    const a = atom();
    if (toks[i] === '^') return i++, { k: 'op', op: '^', a, b: power() };
    return a;
  };
  const product = (): Expr => {
    let a = power();
    while (toks[i] === '*' || toks[i] === '/') {
      const op = toks[i++];
      a = { k: 'op', op, a, b: power() };
    }
    return a;
  };
  const sum = (): Expr => {
    let a = product();
    while (toks[i] === '+' || toks[i] === '-') {
      const op = toks[i++];
      a = { k: 'op', op, a, b: product() };
    }
    return a;
  };
  const e = sum();
  if (i < toks.length) bad();
  return e;
}

export function evalExpr(e: Expr, get: (name: string) => number): number {
  switch (e.k) {
    case 'num':
      return e.v;
    case 'name':
      return get(e.v);
    case 'neg':
      return -evalExpr(e.a, get);
    case 'fn':
      return FN[e.fn](evalExpr(e.a, get));
    default: {
      const a = evalExpr(e.a, get);
      const b = evalExpr(e.b, get);
      return e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : e.op === '/' ? a / b : a ** b;
    }
  }
}

export function exprNames(e: Expr): string[] {
  if (e.k === 'name') return [e.v];
  if (e.k === 'op') return [...exprNames(e.a), ...exprNames(e.b)];
  if (e.k === 'neg' || e.k === 'fn') return exprNames(e.a);
  return [];
}
