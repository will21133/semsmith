// From the project's data to what estimation needs: complete or incomplete rows, means and covariances per group.
import { UserError, type Data, type Options, type RawData } from './model.ts';
import { mat, matVec, spdInverse, type Mat } from './linalg.ts';
import { pchisqUpper } from './dist.ts';

export interface GroupSample {
  label: string;
  /** Rows used. */
  n: number;
  /** Covariances with divisor N. */
  S: Mat;
  mean: Float64Array;
  /** Row-major n × p values (NaN = missing); absent for covariance input. */
  rows?: Float64Array;
  patterns?: Pattern[];
}
/** Rows that share the same observed variables. */
export interface Pattern {
  obs: number[];
  n: number;
  mean: Float64Array;
  /** Covariances (divisor n) around the pattern's own mean, among the observed variables. */
  S: Mat;
}
export interface Sample {
  names: string[];
  p: number;
  n: number;
  groups: GroupSample[];
  /** Rows dropped because of missing values, and rows in the data (after the filter). */
  dropped: number;
  total: number;
  /** Cells that are missing among the model's variables (share of all). */
  missingCells: number;
}

/** A column as numbers; NaN for missing. Text columns raise an error naming an example value. */
export function numericColumn(d: RawData, name: string): Float64Array {
  const c = d.columns.find((x) => x.name === name);
  if (!c) throw new UserError(`The data has no column “${name}”.`, `数据里没有“${name}”这一列。`);
  const miss = new Set(d.missingCodes);
  const out = new Float64Array(c.values.length);
  for (let i = 0; i < out.length; i++) {
    const v = c.values[i];
    if (v === null || v === '') out[i] = NaN;
    else if (typeof v === 'number') out[i] = miss.has(v) ? NaN : v;
    else {
      const x = Number(v.trim());
      if (v.trim() !== '' && Number.isFinite(x)) out[i] = miss.has(x) ? NaN : x;
      else throw new UserError(`“${name}” contains text (for example “${v.slice(0, 40)}”), so it cannot be used as a measured variable. Recode it as numbers first.`, `“${name}”里有文字（例如“${v.slice(0, 40)}”），不能作为观测变量使用。请先转换成数字。`);
    }
  }
  return out;
}

export function rowFilter(d: RawData, options: Pick<Options, 'filter' | 'omit'>): number[] {
  const n = d.columns[0]?.values.length ?? 0;
  const gone = new Set(options.omit ?? []);
  const all = Array.from({ length: n }, (_, i) => i).filter((i) => !gone.has(i));
  if (!options.filter) return all;
  const c = d.columns.find((x) => x.name === options.filter!.column);
  if (!c) throw new UserError(`The filter uses a column that is not in the data: “${options.filter.column}”.`, `筛选条件用到的列不在数据里：“${options.filter.column}”。`);
  return all.filter((i) => String(c.values[i]) === String(options.filter!.value));
}

/** Values such as -99 or 999 that lie far outside everything else in a column: usually "no answer". */
export function suspectCodes(d: RawData, names?: string[]): { code: number; columns: { name: string; count: number }[] }[] {
  const miss = new Set(d.missingCodes);
  const out = new Map<number, { name: string; count: number }[]>();
  for (const c of d.columns) {
    if (names && !names.includes(c.name)) continue;
    const v = c.values.filter((x): x is number => typeof x === 'number' && !miss.has(x));
    for (const code of [-9, -99, -999, -9999, 99, 999, 9999]) {
      const n = v.filter((x) => x === code).length;
      if (!n || n > v.length / 2) continue;
      const rest = v.filter((x) => x !== code);
      if (!rest.length) continue;
      const mx = rest.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
      const outside = code < 0 ? rest.every((x) => x >= 0) : true;
      if (outside && Math.abs(code) > (code < 0 ? 1 : 5) * mx) out.set(code, [...(out.get(code) ?? []), { name: c.name, count: n }]);
    }
  }
  return [...out].map(([code, columns]) => ({ code, columns }));
}

/** A copy of a column with its scale turned round: low + high − x. */
export function reverseColumn(d: RawData, name: string, low: number, high: number, as: string): RawData {
  const v = numericColumn(d, name);
  const values = Array.from(v, (x) => (Number.isNaN(x) ? null : low + high - x));
  const at = d.columns.findIndex((c) => c.name === name);
  const columns = d.columns.filter((c) => c.name !== as);
  columns.splice(at + 1, 0, { name: as, values, reverse: { of: name, low, high } });
  return { ...d, columns };
}

/** Values of a grouping column, in order of first appearance, with counts. */
export function groupLevels(d: RawData, column: string, rows: number[]): { value: string; rows: number[] }[] {
  const c = d.columns.find((x) => x.name === column);
  if (!c) throw new UserError(`The data has no column “${column}”.`, `数据里没有“${column}”这一列。`);
  const miss = new Set(d.missingCodes);
  const m = new Map<string, number[]>();
  for (const i of rows) {
    const v = c.values[i];
    if (v === null || v === '' || (typeof v === 'number' && miss.has(v))) continue;
    const k = String(v);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(i);
  }
  return [...m].map(([value, r]) => ({ value: c.labels?.[value] ?? value, rows: r }));
}

export function moments(rows: Float64Array, n: number, p: number): { mean: Float64Array; S: Mat } {
  const mean = new Float64Array(p);
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) mean[j] += rows[i * p + j];
  for (let j = 0; j < p; j++) mean[j] /= n;
  const S = mat(p, p);
  const d = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) d[j] = rows[i * p + j] - mean[j];
    for (let j = 0; j < p; j++) for (let k = 0; k <= j; k++) S.a[j * p + k] += d[j] * d[k];
  }
  for (let j = 0; j < p; j++)
    for (let k = 0; k <= j; k++) {
      const v = S.a[j * p + k] / n;
      S.a[j * p + k] = v;
      S.a[k * p + j] = v;
    }
  return { mean, S };
}

/** Group rows by which variables are observed. Rows with nothing observed are left out. */
export function patternsOf(rows: Float64Array, n: number, p: number): Pattern[] {
  const by = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    let k = '';
    for (let j = 0; j < p; j++) k += Number.isNaN(rows[i * p + j]) ? '0' : '1';
    if (!k.includes('1')) continue;
    const l = by.get(k);
    if (l) l.push(i);
    else by.set(k, [i]);
  }
  return [...by].map(([k, idx]) => {
    const obs = [...k].map((c, j) => (c === '1' ? j : -1)).filter((j) => j >= 0);
    const sub = new Float64Array(idx.length * obs.length);
    idx.forEach((r, a) => obs.forEach((c, b) => (sub[a * obs.length + b] = rows[r * p + c])));
    const m = moments(sub, idx.length, obs.length);
    return { obs, n: idx.length, mean: m.mean, S: m.S };
  });
}

export function groupFromRows(label: string, rows: Float64Array, n: number, p: number, incomplete: boolean): GroupSample {
  if (!incomplete) return { label, n, rows, ...moments(rows, n, p) };
  const patterns = patternsOf(rows, n, p);
  // Starting values and rough scale: pairwise-available means and variances
  const mean = new Float64Array(p);
  const S = mat(p, p);
  for (let j = 0; j < p; j++) {
    let s = 0;
    let c = 0;
    for (let i = 0; i < n; i++) if (!Number.isNaN(rows[i * p + j])) (s += rows[i * p + j]), c++;
    mean[j] = s / c;
  }
  for (let j = 0; j < p; j++)
    for (let k = 0; k <= j; k++) {
      let s = 0;
      let c = 0;
      for (let i = 0; i < n; i++) {
        const a = rows[i * p + j];
        const b = rows[i * p + k];
        if (!Number.isNaN(a) && !Number.isNaN(b)) (s += (a - mean[j]) * (b - mean[k])), c++;
      }
      S.a[j * p + k] = S.a[k * p + j] = c ? s / c : 0;
    }
  return { label, n: patterns.reduce((a, x) => a + x.n, 0), S, mean, rows, patterns };
}

/** The rows and moments of the variables a model uses. */
export function makeSample(data: Data | null, names: string[], options: Options, group?: string): Sample {
  if (!data) throw new UserError('Import data first.', '请先导入数据。');
  if (!names.length) throw new UserError('The model has no observed variables yet.', '模型里还没有观测变量。');
  const p = names.length;
  if (data.kind === 'cov') {
    if (group) throw new UserError('Comparing groups needs raw data, not a covariance matrix.', '多组比较需要原始数据，不能用协方差矩阵。');
    if (options.estimator !== 'ml') throw new UserError('Robust estimation, WLSMV and FIML need raw data. With a covariance matrix, use ML.', '稳健估计、WLSMV 和 FIML 需要原始数据。使用协方差矩阵时请选 ML。');
    const idx = names.map((v) => {
      const i = data.names.indexOf(v);
      if (i < 0) throw new UserError(`The covariance matrix has no variable “${v}”.`, `协方差矩阵里没有变量“${v}”。`);
      return i;
    });
    const S = mat(p, p);
    for (let i = 0; i < p; i++) for (let j = 0; j < p; j++) S.a[i * p + j] = (data.cov[idx[i]][idx[j]] * (data.n - 1)) / data.n;
    return { names, p, n: data.n, dropped: 0, total: data.n, missingCells: 0, groups: [{ label: '', n: data.n, S, mean: Float64Array.from(idx.map((i) => data.means?.[i] ?? 0)) }] };
  }
  const cols = names.map((v) => numericColumn(data, v));
  const base = rowFilter(data, options);
  const parts = group ? groupLevels(data, group, base) : [{ value: '', rows: base }];
  const fiml = options.estimator === 'fiml';
  let dropped = 0;
  let missing = 0;
  const groups = parts.map(({ value, rows }) => {
    const keep: number[] = [];
    for (const i of rows) {
      let m = 0;
      for (let j = 0; j < p; j++) if (Number.isNaN(cols[j][i])) m++;
      missing += m;
      if (m === 0 || (fiml && m < p)) keep.push(i);
      else dropped++;
    }
    const a = new Float64Array(keep.length * p);
    keep.forEach((r, i) => {
      for (let j = 0; j < p; j++) a[i * p + j] = cols[j][r];
    });
    if (keep.length <= p) {
      const g = value ? ` (${group} = ${value})` : '';
      throw new UserError(
        `Only ${keep.length} complete rows${g} for ${p} variables; that is not enough to estimate a model.${dropped ? ` Many rows have missing values: check the missing-value codes${options.estimator === 'wlsmv' ? '' : ', or choose FIML to use incomplete rows'}.` : ''}`,
        `${p} 个变量只有 ${keep.length} 行完整数据${g}，不足以估计模型。${dropped ? `很多行有缺失值：请检查缺失值代码${options.estimator === 'wlsmv' ? '' : '，或改用 FIML 以利用不完整的行'}。` : ''}`,
      );
    }
    return groupFromRows(value, a, keep.length, p, fiml);
  });
  for (const g of groups)
    for (let j = 0; j < p; j++)
      if (!(g.S.a[j * p + j] > 1e-12 * Math.max(1, g.mean[j] ** 2)))
        throw new UserError(`“${names[j]}” has the same value in every row${g.label ? ` of group ${g.label}` : ''}, so it cannot be analysed.`, `“${names[j]}”在${g.label ? `组 ${g.label} 的` : ''}每一行都相同，无法分析。`);
  const total = parts.reduce((s, x) => s + x.rows.length, 0);
  return { names, p, n: groups.reduce((s, g) => s + g.n, 0), groups, dropped, total, missingCells: total ? missing / (total * p) : 0 };
}

/** Rows far from the rest when all variables of a model are taken together (squared Mahalanobis distance). */
export function unusualRows(d: RawData, names: string[], options: Pick<Options, 'filter' | 'omit'>, alpha = 0.001): { row: number; d2: number; p: number }[] {
  const p = names.length;
  if (p < 2) return [];
  const cols = names.map((v) => numericColumn(d, v));
  const rows = rowFilter(d, options).filter((i) => cols.every((c) => !Number.isNaN(c[i])));
  if (rows.length <= p + 1) return [];
  const a = new Float64Array(rows.length * p);
  rows.forEach((r, i) => cols.forEach((c, j) => (a[i * p + j] = c[r])));
  const { mean, S } = moments(a, rows.length, p);
  // Divisor N − 1, as SPSS and Amos use
  for (let i = 0; i < p * p; i++) S.a[i] *= rows.length / (rows.length - 1);
  const inv = spdInverse(S)?.inv;
  if (!inv) return [];
  return rows
    .map((row, i) => {
      const x = Float64Array.from({ length: p }, (_, j) => a[i * p + j] - mean[j]);
      const w = matVec(inv, x);
      const d2 = x.reduce((s, v, j) => s + v * w[j], 0);
      return { row, d2, p: pchisqUpper(d2, p) };
    })
    .filter((x) => x.p < alpha)
    .sort((x, y) => y.d2 - x.d2);
}

/** A single value far away from all others in a column that otherwise holds a short scale: 55 among answers from 1 to 7. */
export function oddValues(d: RawData): { column: string; row: number; value: number; low: number; high: number }[] {
  const miss = new Set(d.missingCodes);
  const out: { column: string; row: number; value: number; low: number; high: number }[] = [];
  for (const c of d.columns) {
    const v = c.values.map((x, row) => ({ x, row })).filter((q): q is { x: number; row: number } => typeof q.x === 'number' && !miss.has(q.x));
    if (v.length < 20) continue;
    const s = [...v].sort((a, b) => a.x - b.x);
    const few = Math.max(1, Math.floor(0.01 * v.length));
    // Take away up to 1% at each end when a gap of more than three times the remaining range separates it
    for (let k = few; k >= 1; k--) {
      const inner = s[s.length - 1 - k].x - s[0].x;
      if (inner > 0 && s[s.length - k].x - s[s.length - 1 - k].x > 3 * inner) {
        s.slice(-k).forEach((q) => out.push({ column: c.name, row: q.row, value: q.x, low: s[0].x, high: s[s.length - 1 - k].x }));
        break;
      }
      const inner2 = s[s.length - 1].x - s[k].x;
      if (inner2 > 0 && s[k].x - s[k - 1].x > 3 * inner2) {
        s.slice(0, k).forEach((q) => out.push({ column: c.name, row: q.row, value: q.x, low: s[k].x, high: s[s.length - 1].x }));
        break;
      }
    }
  }
  return out;
}

/** Correct one value; what it was is kept, so that the report and the R script can say so. */
export function editValue(d: RawData, row: number, column: string, to: number | string | null): RawData {
  const c = d.columns.find((x) => x.name === column);
  if (!c || c.values[row] === to) return d;
  const old = d.edits?.find((e) => e.row === row && e.column === column);
  const from = old ? old.from : c.values[row];
  const rest = (d.edits ?? []).filter((e) => e !== old);
  const edits = from === to ? rest : [...rest, { row, column, from, to }];
  // Reverse-scored copies follow their original
  const columns = d.columns.map((x) => {
    const v = x === c ? to : x.reverse?.of === column ? (typeof to === 'number' ? x.reverse.low + x.reverse.high - to : null) : undefined;
    return v === undefined ? x : { ...x, values: x.values.map((q, i) => (i === row ? v : q)) };
  });
  return { ...d, columns, edits: edits.length ? edits : undefined };
}
