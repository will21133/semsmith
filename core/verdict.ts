// Usual cut-offs for fit indices, with the wording kept to what they are: conventions.
import type { FitIndices } from './results.ts';

export interface Verdict {
  key: 'chisq' | 'cfi' | 'tli' | 'rmsea' | 'srmr' | 'chisqDf';
  value: number;
  level: 'good' | 'ok' | 'poor';
  rule: string;
}
const n1 = (v: number, d = 2) => v.toFixed(d).replace(/^0\./, '.');
export function verdicts(f: FitIndices): Verdict[] {
  if (f.df <= 0) return [];
  const s = f.scaled;
  const out: Verdict[] = [];
  const up = (key: Verdict['key'], v: number | null, good: number, ok: number) => v !== null && out.push({ key, value: v, level: v >= good ? 'good' : v >= ok ? 'ok' : 'poor', rule: `≥ ${n1(good)} / ≥ ${n1(ok)}` });
  const dn = (key: Verdict['key'], v: number | null, good: number, ok: number, d = 2) => v !== null && out.push({ key, value: v, level: v <= good ? 'good' : v <= ok ? 'ok' : 'poor', rule: d ? `≤ ${n1(good, d)} / ≤ ${n1(ok, d)}` : `≤ ${good} / ≤ ${ok}` });
  dn('chisqDf', s ? s.chisq / f.df : f.chisqDf, 3, 5, 0);
  up('cfi', s ? s.cfi : f.cfi, 0.95, 0.9);
  up('tli', s ? s.tli : f.tli, 0.95, 0.9);
  dn('rmsea', s ? s.rmsea : f.rmsea, 0.06, 0.08);
  dn('srmr', f.srmr, 0.08, 0.1);
  return out;
}
