// Results, model comparison, groups, data and syntax.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Copy, Download, OctagonAlert } from 'lucide-react';
import type { Model, Options, RawData } from '../../core/model.ts';
import { describe, mardia, type Describe, type Result } from '../../core/results.ts';
import { compareTable, compareText, invarianceTable, invarianceText, meansTable, pathsTable, pathsText, num, num1, pText, reportText, rScript, tables, type Table } from '../../core/report.ts';
import type { Invariance } from '../../core/invariance.ts';
import type { PathComparison } from '../../core/groups.ts';
import { compareModels } from '../../core/compare.ts';
import { makeSample, numericColumn, editValue, oddValues, reverseColumn, rowFilter, suspectCodes, unusualRows } from '../../core/sample.ts';
import { parseSyntax, writeSyntax } from '../../core/syntax.ts';
import { errText, getLang, L, t } from './i18n.ts';
import { Check, Modal, NumberInput, Segmented, Select, TextInput, toast } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';
import { EstimationSettings, FitCard, Notes } from './Inspector.tsx';
import { Engine } from './analysis.ts';

const copyText = (s: string) => navigator.clipboard?.writeText(s).then(
  () => toast(t('copied')),
  () => toast(t('copyFailed'), 'error'),
);

export function TableView({ x, mark }: { x: Table; mark?: (row: number, cell: string) => string }) {
  // Tab-separated, so it pastes into Word and Excel as a table
  const tsv = [x.title, ...x.rows.map((r) => r.join('\t'))].join('\n');
  const isNum = (j: number) => x.rows.slice(1).filter((r) => r[j]).every((r) => /^[−<>.\d[\s–]/.test(r[j]));
  const nums = x.rows[0].map((_, j) => j > 0 && isNum(j));
  return (
    <section className="result-table">
      <header>
        <h3>{x.title}</h3>
        <button type="button" className="icon-btn" title={L('Copy the table', '复制表格')} aria-label={L('Copy the table', '复制表格')} onClick={() => copyText(tsv)}>
          <Copy size={13} />
        </button>
      </header>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {x.rows[0].map((c, j) => (
                <th key={j} className={nums[j] ? 'num' : ''}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {x.rows.slice(1).map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={`${nums[j] ? 'num' : ''} ${mark?.(i, c) ?? ''}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {x.note && <p className="muted small">{x.note}</p>}
    </section>
  );
}

export function ResultsPage({ ctx }: { ctx: Ctx }) {
  const { p, m, fit, exportFile } = ctx;
  const r = fit.result;
  const lang = getLang();
  const text = useMemo(() => (r && m ? reportText(p, m, r, lang) : ''), [r, m, p, lang]);
  const list = useMemo(() => (r ? tables(r, lang) : []), [r, lang]);
  if (!m?.nodes.length || !p.data) return <Empty text={p.data ? L('The model is empty. Draw it first.', '模型是空的，请先画图。') : L('Import data first.', '请先导入数据。')} />;
  if (fit.error)
    return (
      <div className="page">
        <ul className="notes">
          <li className="error">
            <OctagonAlert size={14} />
            <span>{errText(fit.error)}</span>
          </li>
        </ul>
      </div>
    );
  if (!r) return <Empty text={L('Calculating…', '计算中……')} />;
  return (
    <div className={`page results${fit.stale ? ' stale' : ''}`}>
      <div className="page-head">
        <h2>{m.name}</h2>
        <span className="muted">N = {r.n}</span>
        {r.filter && <span className="tag">{L(`only ${r.filter}`, `仅 ${r.filter}`)}</span>}
        {fit.progress !== null && <span className="muted">{L('Bootstrap', '自助法')} {Math.round(fit.progress * 100)}%</span>}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => exportFile('docx')}>
          <Download size={13} /> Word
        </button>
        <button type="button" className="btn small" onClick={() => exportFile('xlsx')}>
          <Download size={13} /> Excel
        </button>
      </div>
      <div className="results-top">
        <FitCard r={r} />
        <div>
          <Notes r={r} />
          {!r.notes.length && <p className="muted small">{L('No problems were found with this solution.', '这个解没有发现问题。')}</p>}
        </div>
      </div>
      <section className="report-text">
        <header>
          <h3>{L('For your paper', '可用于论文的文字')}</h3>
          <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={() => copyText(text)}>
            <Copy size={13} />
          </button>
        </header>
        {text.split('\n\n').map((x, i) => (
          <p key={i}>{x}</p>
        ))}
      </section>
      {list.map((x) => (
        <TableView key={x.title} x={x} />
      ))}
      <Residuals r={r} />
    </div>
  );
}

function Residuals({ r }: { r: Result }) {
  const [open, setOpen] = useState(false);
  const n = r.residuals.names;
  return (
    <section className="result-table">
      <header>
        <h3>{L('Residual correlations', '残差相关')}</h3>
        <button type="button" className="link small" onClick={() => setOpen(!open)}>
          {open ? L('Hide', '隐藏') : L('Show', '显示')}
        </button>
      </header>
      {open && (
        <>
          <div className="table-wrap">
            <table className="table resid">
              <tbody>
                {n.map((a, i) => (
                  <tr key={a}>
                    <th>{a}</th>
                    {n.slice(0, i).map((b, j) => {
                      const v = r.residuals.cor[i][j];
                      return (
                        <td key={b} className="num" title={`${a} – ${b}`} style={Math.abs(v) >= 0.1 ? { background: `rgba(143, 63, 42, ${Math.min(0.5, Math.abs(v))})` } : undefined}>
                          {num1(v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr>
                  <th />
                  {n.slice(0, -1).map((b) => (
                    <th key={b} className="num">
                      {b}
                    </th>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted small">{L('Observed minus model-implied correlations. Shaded: .10 or more, pairs the model does not explain well.', '观测相关减去模型预测的相关。有底色的（绝对值 ≥ .10）是模型解释得不好的变量对。')}</p>
        </>
      )}
    </section>
  );
}

export const Empty = ({ text }: { text: string }) => (
  <div className="empty-view">
    <p className="muted">{text}</p>
  </div>
);

// ---------- Compare ----------

export function ComparePage({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const engine = useRef<Engine | null>(null);
  const [rows, setRows] = useState<Map<string, { r?: Result; err?: string }>>(new Map());
  const [base, setBase] = useState<string>('');
  const models = p.models.filter((m) => m.nodes.length);
  useEffect(() => {
    let live = true;
    const e = (engine.current ??= new Engine());
    setRows(new Map());
    if (!p.data) return;
    for (const m of models)
      e.fit(p.data, m, { ...p.options, bootstrap: 0 }).then(
        (r) => live && setRows((x) => new Map(x).set(m.id, { r })),
        (err) => live && setRows((x) => new Map(x).set(m.id, { err: errText(err) })),
      );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.models, p.data, p.options]);
  useEffect(() => () => engine.current?.stop(), []);
  if (models.length < 2) return <Empty text={L('Comparing needs two or more models. In the Diagram view, use the ▾ next to the model name to duplicate it, then change the copy.', '比较需要两个以上的模型。在“路径图”里点模型名旁边的 ▾ 复制一份，再修改副本。')} />;
  const b = models.find((m) => m.id === base) ?? models[0];
  const lang = getLang();
  const ready = models.every((m) => rows.has(m.id));
  const list = compareModels([b, ...models.filter((m) => m !== b)].map((model) => ({ model, r: rows.get(model.id)?.r ?? null })));
  const text = ready ? compareText(list, lang) : '';
  return (
    <div className="page">
      <div className="page-head">
        <h2>{L('Compare models', '模型比较')}</h2>
        <span className="spacer" />
        <label className="inline-field">
          {L('Compared with', '对照模型')} <Select value={b.id} options={models.map((m) => ({ value: m.id, label: m.name }))} onChange={setBase} />
        </label>
      </div>
      {!ready && <p className="muted">{L('Calculating…', '计算中……')}</p>}
      {text && (
        <section className="report-text">
          <header>
            <h3>{L('What this means', '结论')}</h3>
            <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={() => copyText(text)}>
              <Copy size={13} />
            </button>
          </header>
          <p>{text}</p>
        </section>
      )}
      {ready && <TableView x={compareTable(list, lang)} />}
      {ready && models.filter((m) => rows.get(m.id)?.err).map((m) => <p key={m.id} className="error">{m.name}: {rows.get(m.id)!.err}</p>)}
      <p className="muted small">{L('The table also goes into the Word and Excel files.', '这个表格也会出现在导出的 Word 和 Excel 文件里。')}</p>
    </div>
  );
}

// ---------- Groups ----------

export function GroupsPage({ ctx, value, paths, onResult }: { ctx: Ctx; value: Invariance | null; paths: PathComparison | null; onResult: (x: { v?: Invariance; paths?: PathComparison }) => void }) {
  const { p, m, setOptions } = ctx;
  const engine = useRef<Engine | null>(null);
  const [busy, setBusy] = useState<'' | 'inv' | 'paths'>('');
  const [err, setErr] = useState('');
  useEffect(() => () => engine.current?.stop(), []);
  const cols = useMemo(() => {
    if (p.data?.kind !== 'raw') return [];
    // Questionnaire items of any model, also when their reversed copy is used, do not define groups
    const items = new Set(p.models.flatMap((x) => x.nodes.map((n) => n.name)));
    for (const c of p.data.columns) if (c.reverse) (items.add(c.name), items.add(c.reverse.of));
    return p.data.columns
      .map((c) => ({ name: c.name, n: new Set(c.values.filter((v) => v !== null).map(String)).size, used: items.has(c.name) }))
      .filter((c) => c.n >= 2 && c.n <= 10 && !c.used);
  }, [p.data, p.models]);
  const g = cols.some((c) => c.name === p.options.group) ? p.options.group! : '';
  const measured = m!.edges.some((e) => e.kind === 'load');
  const hasPaths = m!.edges.some((e) => e.kind === 'reg' && e.fixed === undefined);
  // Both comparisons follow the model, the data and the options by themselves
  const need = g ? (measured && !value ? 'inv' : hasPaths && !paths ? 'paths' : '') : '';
  const failed = useRef('');
  const state = `${need}|${g}|${JSON.stringify([m!.nodes.length, m!.edges, p.options])}`;
  useEffect(() => {
    if (!need || !m || failed.current === state) return setBusy('');
    let live = true;
    setBusy(need);
    setErr('');
    const e = (engine.current ??= new Engine());
    (need === 'inv' ? e.invariance(p.data, m, p.options, g).then((v) => ({ v })) : e.paths(p.data, m, p.options, g).then((x) => ({ paths: x })))
      .then(
        (x) => live && onResult(x),
        (x) => {
          if (!live) return;
          failed.current = state;
          setErr(errText(x));
        },
      )
      .finally(() => live && setBusy(''));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, p.data]);
  const levels = useMemo(() => {
    const c = p.data?.kind === 'raw' && g ? p.data.columns.find((x) => x.name === g) : undefined;
    return c ? [...new Set(c.values.filter((v) => v !== null && v !== '').map(String))].map((v) => c.labels?.[v] ?? v).slice(0, 10) : [];
  }, [p.data, g]);
  if (p.data?.kind !== 'raw') return <Empty text={L('Comparing groups needs raw data.', '多组比较需要原始数据。')} />;
  const lang = getLang();
  return (
    <div className="page">
      <div className="page-head">
        <h2>{L('Compare groups', '多组比较')}</h2>
      </div>
      <p className="muted small">{p.options.estimator === 'wlsmv' ? L('Measurement invariance: do the items measure the same thing in every group? The models become stricter step by step; ordinal items have a step of their own for the thresholds. Compare factor means between groups only if scalar invariance holds. Paths are compared by maximum likelihood.', '各组的题目测的是同一个东西吗？依次拟合越来越严格的模型；有序题目多一步，检验阈值是否相等。只有强不变性成立时，才能比较各组的潜变量均值。各组路径的比较用最大似然法。') : L('Measurement invariance: do the items measure the same thing in every group? Four models are fitted, each stricter than the last. Compare factor means between groups only if scalar invariance holds.', '各组的题目测的是同一个东西吗？依次拟合四个越来越严格的模型。只有强不变性（截距相等）成立时，才能比较各组的潜变量均值。')}</p>
      <div className="query-bar">
        <label className="inline-field">
          {L('Groups', '分组变量')}
          <Select value={g} options={[{ value: '', label: L('Choose…', '请选择……') }, ...cols.map((c) => ({ value: c.name, label: `${c.name} (${c.n})` }))]} onChange={(v) => setOptions({ group: v || undefined, refGroup: undefined })} />
        </label>
        {levels.length > 1 && (
          <label className="inline-field" title={L('Factor means of the other groups are given relative to this one', '其他组的潜变量均值以这一组为参照')}>
            {L('Reference group', '参照组')}
            <Select value={levels.includes(p.options.refGroup ?? '') ? p.options.refGroup! : (value?.groups[0].value ?? paths?.groups[0].value ?? levels[0])} options={levels.map((v) => ({ value: v, label: v }))} onChange={(v) => setOptions({ refGroup: v })} />
          </label>
        )}
        {busy && <span className="muted small">{L('Calculating…', '计算中……')}</span>}
      </div>
      {!measured && <p className="muted small">{L('This model has no factors, so only its paths can be compared.', '这个模型没有潜变量，只能比较路径。')}</p>}
      {err && <p className="error">{err}</p>}
      {((value && value.group === g) || (paths && paths.group === g)) && (
        <>
          {value && value.group === g && <Reading title={L('Do the items measure the same in every group?', '各组的题目测的是同一件事吗？')} text={invarianceText(value, lang)} />}
          {paths && paths.group === g && <Reading title={L('Do the paths differ?', '各组的路径是否不同？')} text={pathsText(paths, lang)} />}
          {value && value.group === g && <TableView x={invarianceTable(value, lang)} mark={(_, c) => (c === L('no', '否') ? 'low' : '')} />}
          {value && value.group === g && value.dropped > 0 && <p className="muted small">{L(`${value.dropped} rows with missing values were left out.`, `有 ${value.dropped} 行因缺失值未纳入。`)}</p>}
          {value && value.group === g && meansTable(value, lang) && <TableView x={meansTable(value, lang)!} />}
          {paths && paths.group === g && <TableView x={pathsTable(paths, lang)} mark={(_, c) => (c === L('yes', '是') ? 'low' : '')} />}
          <p className="muted small">{L('These results also go into the Word and Excel files.', '这些结果也会出现在导出的 Word 和 Excel 文件里。')}</p>
        </>
      )}
    </div>
  );
}
const Reading = ({ title, text }: { title: string; text: string }) => (
  <section className="report-text">
    <header>
      <h3>{title}</h3>
      <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={() => copyText(text)}>
        <Copy size={13} />
      </button>
    </header>
    <p>{text}</p>
  </section>
);

// ---------- Data ----------

export function DataPage({ ctx }: { ctx: Ctx }) {
  const { p, m, apply, setOptions, importFile, dialog } = ctx;
  const d = p.data;
  const stats = useMemo(() => {
    if (d?.kind !== 'raw') return [];
    let rows: number[];
    try {
      rows = rowFilter(d, p.options);
    } catch {
      rows = d.columns[0]?.values.map((_, i) => i) ?? [];
    }
    return d.columns.map((c): { name: string; text?: string; s?: Describe } => {
      if (c.values.some((v) => typeof v === 'string')) {
        const u = new Map<string, number>();
        for (const i of rows) if (c.values[i] !== null) u.set(String(c.values[i]), (u.get(String(c.values[i])) ?? 0) + 1);
        return { name: c.name, text: u.size <= 8 ? [...u].map(([k, n]) => `${k} (${n})`).join(', ') : L(`${u.size} different values`, `${u.size} 个不同取值`) };
      }
      const x = numericColumn(d, c.name);
      return { name: c.name, s: describe(c.name, Float64Array.from(rows.map((i) => x[i]))) };
    });
  }, [d, p.options]);
  const normal = useMemo(() => {
    const names = m?.nodes.filter((n) => n.kind === 'observed').map((n) => n.name) ?? [];
    if (d?.kind !== 'raw' || names.length < 2) return null;
    try {
      const s = makeSample(d, names, { ...p.options, estimator: 'ml' });
      return mardia(s.groups[0].rows!, s.n, names.length);
    } catch {
      return null;
    }
  }, [d, m, p.options]);
  if (!d)
    return (
      <div className="empty-view">
        <h2>{L('Start with your data', '先导入数据')}</h2>
        <p className="muted">{L('Excel (.xlsx), CSV or SPSS (.sav): one row per person, variable names in the first row. A covariance or correlation matrix works too. You can drop the file onto this window.', 'Excel（.xlsx）、CSV 或 SPSS（.sav）：每人一行，第一行是变量名。也可以是协方差或相关矩阵。文件可以直接拖到这个窗口。')}</p>
        <button type="button" className="btn primary" onClick={importFile}>
          {L('Import data', '导入数据')}
        </button>
      </div>
    );
  const codes = d.kind === 'raw' ? suspectCodes(d) : [];
  const known = new Set(codes.map((x) => x.code));
  const odd = d.kind === 'raw' ? oddValues(d).filter((q) => !known.has(q.value)) : [];
  const text = d.kind === 'raw' ? d.columns.filter((c) => new Set(c.values.map(String)).size <= 30) : [];
  const fc = d.kind === 'raw' && p.options.filter ? d.columns.find((c) => c.name === p.options.filter!.column) : undefined;
  return (
    <div className="page">
      <div className="page-head">
        <h2>{d.source || L('Data', '数据')}</h2>
        <span className="muted">{d.kind === 'raw' ? L(`${d.columns[0]?.values.length} rows${p.options.omit?.length ? ` (${p.options.omit.length} left out)` : ''}, ${d.columns.length} variables`, `${d.columns[0]?.values.length} 行${p.options.omit?.length ? `（已剔除 ${p.options.omit.length} 行）` : ''}，${d.columns.length} 个变量`) : L(`covariance matrix, N = ${d.n}`, `协方差矩阵，N = ${d.n}`)}</span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={importFile}>
          {L('Replace the data', '更换数据')}
        </button>
      </div>
      {d.kind === 'raw' && (
        <>
          <div className="query-bar data-opts">
            <label className="inline-field" title={L('Numbers that stand for “no answer”, separated by commas', '代表“没有回答”的数字，用逗号分隔')}>
              {L('Missing-value codes', '缺失值代码')}
              <TextInput
                className="short"
                value={d.missingCodes.join(', ')}
                placeholder={L('e.g. -99, 999', '例如 -99, 999')}
                onChange={(v) => {
                  const list = v.split(/[,，;；\s]+/).filter(Boolean).map(Number);
                  if (list.some((x) => !Number.isFinite(x))) return toast(L('Codes must be numbers.', '代码必须是数字。'), 'error');
                  apply({ set: { data: { ...d, missingCodes: list.slice(0, 20) } } }, L('Missing-value codes', '缺失值代码'));
                }}
              />
            </label>
            <label className="inline-field">
              {L('Use only rows where', '只使用')}
              <Select value={p.options.filter?.column ?? ''} options={[{ value: '', label: L('(all rows)', '（所有行）') }, ...text.map((c) => ({ value: c.name, label: c.name }))]} onChange={(v) => setOptions({ filter: v ? { column: v, value: text.find((c) => c.name === v)!.values.find((x) => x !== null)! } : undefined })} />
              {fc && (
                <>
                  =
                  <Select value={String(p.options.filter!.value)} options={[...new Set(fc.values.filter((v) => v !== null).map(String))].map((v) => ({ value: v, label: fc.labels?.[v] ?? v }))} onChange={(v) => setOptions({ filter: { column: fc.name, value: v } })} />
                </>
              )}
            </label>
          </div>
          {codes.length > 0 && (
            <ul className="notes" style={{ maxWidth: 860 }}>
              <li className="warn">
                <AlertTriangle size={14} />
                <span>
                  {L(`Probably “no answer” and not real values: ${codes.map((s) => `${s.code} in ${s.columns.map((c) => `${c.name} (${c.count})`).join(', ')}`).join('; ')}.`, `很可能表示“未回答”，不是真实数值：${codes.map((s) => `${s.columns.map((c) => `${c.name}（${c.count} 个）`).join('、')} 中的 ${s.code}`).join('；')}。`)}{' '}
                  <button type="button" className="btn small" onClick={() => apply({ set: { data: { ...d, missingCodes: [...new Set([...d.missingCodes, ...codes.map((s) => s.code)])] } } }, L('Missing-value codes', '缺失值代码'))}>
                    {L('Treat as missing', '设为缺失')}
                  </button>
                </span>
              </li>
            </ul>
          )}
          {odd.length > 0 && (
            <ul className="notes" style={{ maxWidth: 860 }}>
              {odd.slice(0, 8).map((q) => (
                <li key={`${q.column},${q.row}`} className="warn">
                  <AlertTriangle size={14} />
                  <span>
                    {L(`${q.column} is ${q.value} in row ${q.row + 1}; all other values lie between ${q.low} and ${q.high}. A typing error?`, `${q.column} 在第 ${q.row + 1} 行为 ${q.value}，其他值都在 ${q.low} 到 ${q.high} 之间。是录入错误吗？`)}{' '}
                    <button type="button" className="btn small" onClick={() => apply({ set: { data: editValue(d as RawData, q.row, q.column, null) } }, L('Correct a value', '更正数值'))}>
                      {L('Set to missing', '设为缺失')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{L('Variable', '变量')}</th>
                  {['n', L('Missing', '缺失'), L('Mean', '均值'), 'SD', L('Min', '最小'), L('Max', '最大'), L('Skewness', '偏度'), L('Kurtosis', '峰度'), ''].map((h) => (
                    <th key={h} className="num">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stats.map((x) => (
                  <tr key={x.name}>
                    <td>{x.name}</td>
                    {x.s ? (
                      [String(x.s.n), x.s.missing ? `${x.s.missing} (${((100 * x.s.missing) / (x.s.n + x.s.missing)).toFixed(1)}%)` : '0', num(x.s.mean, 2), num(x.s.sd, 2), num(x.s.min, 2).replace(/\.?0+$/, ''), num(x.s.max, 2).replace(/\.00$/, ''), num(x.s.skew, 2), num(x.s.kurtosis, 2)].map((v, j) => (
                        <td key={j} className={`num${(j === 6 && Math.abs(x.s!.skew) > 2) || (j === 7 && Math.abs(x.s!.kurtosis) > 7) ? ' low' : ''}`}>
                          {v}
                        </td>
                      )).concat(
                        <td key="rev">
                          {!d.columns.find((c) => c.name === x.name)?.reverse && x.s.max > x.s.min && (
                            <button type="button" className="link small" title={L('For negatively worded items: turns the scale round', '用于反向题：把量表方向倒过来')} onClick={() => dialog(<ReverseDialog ctx={ctx} name={x.name} min={x.s!.min} max={x.s!.max} onClose={() => dialog(null)} />)}>
                              {L('Reverse…', '反向计分…')}
                            </button>
                          )}
                        </td>,
                      )
                    ) : (
                      <td colSpan={9} className="muted">
                        {x.text}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            {normal && L(`Multivariate normality of the variables in “${m!.name}”: Mardia's kurtosis ${num(normal.kurtosis, 2)}, critical ratio ${num(normal.cr, 2)}. ${normal.cr > 5 ? 'Clearly non-normal: use robust ML or bootstrap.' : 'No strong departure.'} `, `“${m!.name}”中变量的多元正态性：Mardia 峰度 ${num(normal.kurtosis, 2)}，临界比 ${num(normal.cr, 2)}。${normal.cr > 5 ? '明显非正态：请用稳健 ML 或自助法。' : '没有明显偏离。'}`)}
            {L('Red: |skewness| > 2 or |kurtosis| > 7, often taken as a problem for ML.', '红色：|偏度| > 2 或 |峰度| > 7，通常认为会影响 ML。')}
          </p>
          <Unusual ctx={ctx} />
          <Rows ctx={ctx} />
        </>
      )}
      {d.kind === 'cov' && (
        <div className="table-wrap">
          <table className="table resid">
            <thead>
              <tr>
                <th>{L('Covariances', '协方差')}</th>
                {d.names.map((b) => (
                  <th key={b} className="num">
                    {b}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.names.map((a, i) => (
                <tr key={a}>
                  <th>{a}</th>
                  {d.names.slice(0, i + 1).map((b, j) => (
                    <td key={b} className="num">
                      {num(d.cov[i][j], 3)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** A value that can be corrected with a double click; empty means missing. */
function EditCell({ value, missing, title, edited, locked, onChange }: { value: string | number | null; missing: boolean; title?: string; edited: boolean; locked: boolean; onChange: (v: string | number | null) => void }) {
  const [on, setOn] = useState(false);
  const save = (s: string) => {
    setOn(false);
    const t2 = s.trim();
    const n = Number(t2.replace(',', '.'));
    const v = t2 === '' ? null : Number.isFinite(n) ? n : typeof value === 'number' ? undefined : t2;
    if (v === undefined) return toast(L('This column holds numbers.', '这一列是数字。'), 'error');
    if (v !== value) onChange(v);
  };
  if (on)
    return (
      <td className="num">
        <input className="input cell-edit" autoFocus defaultValue={value === null ? '' : String(value)} onFocus={(e) => e.target.select()} onBlur={(e) => save(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? (e.target as HTMLInputElement).blur() : e.key === 'Escape' && setOn(false))} />
      </td>
    );
  return (
    <td className={`num${missing ? ' muted' : ''}${edited ? ' edited' : ''}`} title={edited ? L('Corrected by hand', '手工更正过') : title} onDoubleClick={() => !locked && setOn(true)}>
      {value === null ? '' : String(value)}
    </td>
  );
}

const PAGE = 50;
/** The data themselves, to look something up. */
function Rows({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const [at, setAt] = useState<number | null>(null);
  const d = p.data;
  if (d?.kind !== 'raw') return null;
  const n = d.columns[0]?.values.length ?? 0;
  const omit = new Set(p.options.omit ?? []);
  const miss = new Set<unknown>(d.missingCodes);
  return (
    <section className="result-table">
      <header>
        <h3>{L('Rows', '数据行')}</h3>
        <button type="button" className="link small" onClick={() => setAt(at === null ? 0 : null)}>
          {at === null ? L('Show', '显示') : L('Hide', '隐藏')}
        </button>
        {at !== null && <span className="muted small">{L('Double-click a value to correct it', '双击数值可以更正')}</span>}
        {at !== null && n > PAGE && (
          <span className="small">
            <button type="button" className="btn small" disabled={at === 0} onClick={() => setAt(at - PAGE)}>
              ‹
            </button>{' '}
            {at + 1}–{Math.min(n, at + PAGE)} / {n}{' '}
            <button type="button" className="btn small" disabled={at + PAGE >= n} onClick={() => setAt(at + PAGE)}>
              ›
            </button>
          </span>
        )}
      </header>
      {at !== null && (
        <div className="table-wrap rows-view">
          <table className="table">
            <thead>
              <tr>
                <th>{L('Row', '行')}</th>
                {d.columns.map((c) => (
                  <th key={c.name} className="num">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: Math.min(PAGE, n - at) }, (_, k) => at + k).map((i) => (
                <tr key={i} className={omit.has(i) ? 'left-out' : ''}>
                  <th>{i + 1}</th>
                  {d.columns.map((c) => (
                    <EditCell key={c.name} value={c.values[i]} missing={miss.has(c.values[i])} title={c.labels?.[String(c.values[i])]} edited={!!d.edits?.some((e) => e.row === i && e.column === c.name)} locked={!!c.reverse} onChange={(v) => ctx.apply({ set: { data: editValue(d, i, c.name, v) } }, L('Correct a value', '更正数值'))} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Rows far from all others: look at them before trusting a model, and leave one out only for a reason. */
function Unusual({ ctx }: { ctx: Ctx }) {
  const { p, m, setOptions } = ctx;
  const omit = p.options.omit ?? [];
  const names = m?.nodes.filter((n) => n.kind === 'observed').map((n) => n.name) ?? [];
  const list = useMemo(() => {
    try {
      return p.data?.kind === 'raw' ? unusualRows(p.data, names, p.options) : [];
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.data, p.options, names.join('|')]);
  if (!list.length && !omit.length) return null;
  const set = (rows: number[]) => setOptions({ omit: rows.length ? [...rows].sort((a, b) => a - b) : undefined });
  return (
    <section className="result-table">
      <header>
        <h3>{L(`Unusual rows in “${m?.name ?? ''}”`, `“${m?.name ?? ''}”中的异常行`)}</h3>
      </header>
      <p className="muted small">{L('Rows far from the others when all variables of the model are taken together (Mahalanobis distance, p < .001). Check them for typing errors or careless answers. Leave a row out only for a reason you can state; a few are normal in a large sample.', '把模型的所有变量放在一起看，与其他行相差很远的行（马氏距离，p < .001）。请检查是否录入错误或乱答。只有能说明理由时才剔除；大样本里出现几行是正常的。')}</p>
      {omit.length > 0 && (
        <p className="small">
          {L(`Left out: row ${omit.map((i) => i + 1).join(', ')}.`, `已剔除：第 ${omit.map((i) => i + 1).join('、')} 行。`)}{' '}
          <button type="button" className="link" onClick={() => set([])}>
            {L('Use all rows again', '恢复使用所有行')}
          </button>
        </p>
      )}
      {list.length > 0 && (
        <div className="table-wrap">
          <table className="table" style={{ width: 'auto' }}>
            <thead>
              <tr>
                <th>{L('Row', '行')}</th>
                <th className="num">d²</th>
                <th className="num">p</th>
                <th>{L('Values', '取值')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.slice(0, 15).map((x) => (
                <tr key={x.row}>
                  <td>{x.row + 1}</td>
                  <td className="num">{num(x.d2, 1)}</td>
                  <td className="num">{pText(x.p)}</td>
                  <td className="small">{names.slice(0, 16).map((v) => `${v} ${(p.data as RawData).columns.find((c) => c.name === v)?.values[x.row] ?? ''}`).join(', ')}{names.length > 16 ? ' …' : ''}</td>
                  <td>
                    <button type="button" className="link small" onClick={() => set([...omit, x.row])}>
                      {L('Leave out', '剔除')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Reverse-score an item: a new column, used in the models in place of the original. */
function ReverseDialog({ ctx, name, min, max, onClose }: { ctx: Ctx; name: string; min: number; max: number; onClose: () => void }) {
  const { p, apply } = ctx;
  const [lo, setLo] = useState<number | null>(min);
  const [hi, setHi] = useState<number | null>(max);
  const [swap, setSwap] = useState(true);
  const used = p.models.filter((m) => m.nodes.some((n) => n.kind === 'observed' && n.name === name));
  const as = `${name}_r`;
  const ok = lo !== null && hi !== null && lo <= min && hi >= max && lo < hi;
  const run = () => {
    if (!ok || p.data?.kind !== 'raw') return;
    const upsert = swap ? used.map((m) => ({ ...m, nodes: m.nodes.map((n) => (n.kind === 'observed' && n.name === name ? { ...n, name: as } : n)) })) : [];
    apply({ set: { data: reverseColumn(p.data, name, lo, hi, as) }, ...(upsert.length ? { upsert } : {}) }, L('Reverse-score', '反向计分'));
    toast(L(`${as} added`, `已添加 ${as}`));
    onClose();
  };
  return (
    <Modal
      title={L(`Reverse-score ${name}`, `反向计分：${name}`)}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!ok} onClick={run}>
            {L('Add the reversed item', '添加反向后的题目')}
          </button>
        </>
      }
    >
      <p className="muted">{L('Give the ends of the answer scale, also if nobody chose them (for example 1 and 7).', '填写量表的两端，即使没有人选过（例如 1 和 7）。')}</p>
      <div className="pair">
        <label className="row">
          <span className="row-label">{L('Lowest', '最低')}</span>
          <span className="row-control">
            <NumberInput value={lo} nullable live onChange={setLo} />
          </span>
        </label>
        <label className="row">
          <span className="row-label">{L('Highest', '最高')}</span>
          <span className="row-control">
            <NumberInput value={hi} nullable live onChange={setHi} />
          </span>
        </label>
      </div>
      <p className="small">
        {as} = {lo !== null && hi !== null ? lo + hi : '…'} − {name}
      </p>
      {used.length > 0 && <Check checked={swap} onChange={setSwap} label={L(`Use ${as} in the models that contain ${name}`, `在含有 ${name} 的模型里改用 ${as}`)} />}
    </Modal>
  );
}

// ---------- Syntax ----------

const drafts = new Map<string, string>();

export function SyntaxPage({ ctx }: { ctx: Ctx }) {
  const { p, m, change } = ctx;
  const [mode, setMode] = useState<'lavaan' | 'r'>('lavaan');
  const current = writeSyntax(m!);
  const [text, setText] = useState(drafts.get(m!.id) ?? current);
  const [err, setErr] = useState('');
  // Typed but not applied: kept while other pages are open
  useEffect(() => {
    if (text !== current) drafts.set(m!.id, text);
    else drafts.delete(m!.id);
  }, [text, current, m]);
  const seen = useRef(current);
  // Follow changes made in the diagram unless there are unsaved edits here
  useEffect(() => {
    if (text === seen.current) setText(current);
    seen.current = current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  const run = () => {
    try {
      const x: Model = parseSyntax(text, m);
      const vars = p.data ? (p.data.kind === 'raw' ? p.data.columns.map((c) => c.name) : p.data.names) : null;
      const bad = vars ? x.nodes.filter((n) => n.kind === 'observed' && !vars.includes(n.name)).map((n) => n.name) : [];
      setErr(bad.length ? L(`Not in the data: ${bad.join(', ')}. The model was updated anyway.`, `数据里没有：${bad.join('、')}。模型已更新。`) : '');
      change(x, L('Syntax', '语法'));
      const s = writeSyntax(x);
      seen.current = s;
      setText(s);
      if (!bad.length) toast(L('Model updated', '模型已更新'));
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <div className="page syntax-page">
      <div className="page-head">
        <span className="seg-wrap">
          <Segmented
            value={mode}
            options={[
              { value: 'lavaan', label: L('lavaan syntax', 'lavaan 语法') },
              { value: 'r', label: L('R script', 'R 脚本') },
            ]}
            onChange={setMode}
          />
        </span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => copyText(mode === 'r' ? rScript(p, m!) : text)}>
          <Copy size={13} /> {t('copy')}
        </button>
        {mode === 'lavaan' && (
          <button type="button" className="btn small primary" disabled={text === current} onClick={run}>
            {L('Apply', '应用')}
          </button>
        )}
      </div>
      {mode === 'r' ? (
        <>
          <p className="muted small">{L('This script fits exactly the same model with the lavaan package, so anyone can check your results.', '这个脚本用 lavaan 包拟合完全相同的模型，任何人都可以核对你的结果。')}</p>
          <pre className="r-script">{rScript(p, m!)}</pre>
        </>
      ) : (
        <div className="syntax-cols">
          <div>
            <textarea
              className="input code-input"
              spellCheck={false}
              value={text}
              aria-label={L('lavaan syntax', 'lavaan 语法')}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), run());
              }}
            />
            {text !== current && !err && (
              <p className="small">
                {L('Not applied to the model yet.', '还没有应用到模型。')}{' '}
                <button type="button" className="link" onClick={() => setText(current)}>
                  {L('Discard', '放弃修改')}
                </button>
              </p>
            )}
            {err && <p className="error">{err}</p>}
          </div>
          <table className="table syntax-help">
            <tbody>
              {[
                ['Trust =~ T1 + T2 + T3', L('A factor measured by items', '由题目测量的潜变量')],
                ['Loyalty ~ Trust + Price', L('Loyalty predicted by Trust and Price', '用信任和价格预测忠诚度')],
                ['T1 ~~ T2', L('Covariance (of residuals, for indicators)', '协方差（指标之间是残差协方差）')],
                ['Y ~ a*X', L('Label a path; same label = equal', '给路径加标签；标签相同即相等')],
                ['T1 ~~ 0*T1', L('Fix a value', '固定为某个值')],
                ['ab := a*b', L('A parameter defined from labels', '由标签定义的参数')],
                ['# …', L('Comment; read but not kept', '注释；会被忽略，不保留')],
              ].map(([a, b]) => (
                <tr key={a}>
                  <td>
                    <code>{a}</code>
                  </td>
                  <td>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export { EstimationSettings };
export type { Options };
