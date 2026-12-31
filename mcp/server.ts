// Semsmith MCP server: structural equation modelling for AI assistants.
// The assistant writes the model as lavaan syntax; Semsmith estimates it and the user sees the same diagram and results in the app.
import { choices, processSchema, runProcess, type Variable } from '../core/process.ts';
import { pathName, processText } from '../core/processReport.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute } from 'node:path';
import { APP_VERSION, UserError, emptyProject, findModel, newId, optionsSchema, type Model, type Options, type Project } from '../core/model.ts';
import { parseSyntax, writeSyntax } from '../core/syntax.ts';
import { analyze, filterLabel, describe as describeColumn, mardia, type Effect, type Estimate, type Result } from '../core/results.ts';
import { invariance, meansComparable } from '../core/invariance.ts';
import { comparePaths } from '../core/groups.ts';
import { compile } from '../core/spec.ts';
import { chol, fromRows } from '../core/linalg.ts';
import { compareModels, difference, nesting } from '../core/compare.ts';
import { makeSample, numericColumn, reverseColumn, rowFilter, editValue, oddValues, suspectCodes, unusualRows } from '../core/sample.ts';
import { compareText, reportText, tables, verdicts, invarianceText, pathsText, type Table } from '../core/report.ts';
import { Store } from '../app/store.ts';
import { DATA_EXT, importData } from '../app/importers.ts';
import { makeExport, EXPORT_KINDS } from '../app/exporters.ts';
import { saveFile } from '../app/server.ts';

const r3 = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(d)));
const rp = (v: number | null | undefined) => (v === null || v === undefined ? null : v < 0.0001 ? '<.0001' : Number(v.toFixed(4)));

export function createMcpServer(store: Store): McpServer {
  const server = new McpServer(
    { name: 'semsmith', version: APP_VERSION },
    {
      instructions: `Semsmith does structural equation modelling like Amos or lavaan: confirmatory factor analysis (CFA), path analysis, mediation, full SEM, model comparison and measurement invariance.
Flow: create_project or list_projects → import_data (a .csv, .xlsx or SPSS .sav file the user names) or import_covariance → describe_data → set_model with lavaan syntax → fit_model → modification_indices, effects, reliability, compare_models, test_invariance, moderation as needed → report or export. The user sees the same project, diagram and numbers in the Semsmith app.
Model syntax (lavaan; put names with spaces in double quotes): "F =~ x1 + x2 + x3" factor measured by items; "Y ~ X + M" regression; "x1 ~~ x2" (residual) covariance; "a*X" labels a path, equal labels make paths equal; "1*x" fixes; "ab := a*b" defines a parameter. Semsmith fixes the first loading of each factor at 1, estimates residual variances, and lets exogenous variables covary, so do not write those. Residuals of final outcomes are not correlated unless you write it (lavaan's sem() would add it). Likert items with fewer than five categories, yes/no answers or strongly skewed answers: estimator wlsmv, which finds thresholds itself; with five or more roughly symmetric categories ML is common practice as well. Intercepts, thresholds, interactions (x:z) and formative factors are not supported in models; for moderation and moderated mediation use the tool moderation, which works with scale scores.
Good practice: check the measurement model (CFA) before structural paths; report χ², df, CFI, TLI, RMSEA with its interval and SRMR, never one index alone; do not chase modification indices without theory, and tell the user when a model was changed after seeing the data; use bootstrap intervals (2000–5000) for indirect effects; results do not prove causality. If the solution did not converge, is not identified or has negative variances, say so and do not interpret it.
Only summary statistics are returned, never the rows of the data.`,
    },
  );
  // Unknown arguments are refused, so that a misspelt option is not ignored in silence
  const register = server.registerTool.bind(server) as (name: string, def: any, fn: any) => any;
  server.registerTool = ((name: string, def: any, fn: any) => register(name, { ...def, inputSchema: z.strictObject(def.inputSchema ?? {}) }, fn)) as typeof server.registerTool;
  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });
  const wrap =
    <A,>(fn: (a: A) => Promise<unknown> | unknown) =>
    async (a: A) => {
      try {
        return ok(await fn(a));
      } catch (e) {
        const text = e instanceof UserError ? (e.message === 'Project not found.' ? 'Project not found. Call list_projects to see the names and ids.' : e.message) : `Unexpected error: ${(e as Error)?.message ?? e}`;
        return { isError: true, content: [{ type: 'text' as const, text }] };
      }
    };

  // ---------- Helpers ----------

  const open = (ref: string): { id: string; p: Project } => {
    if (store.exists(ref)) return { id: ref, p: store.read(ref) };
    const all = store.list();
    const hit = all.filter((x) => x.name === ref);
    const near = hit.length ? hit : all.filter((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
    if (near.length === 1) return { id: near[0].id, p: store.read(near[0].id) };
    if (near.length > 1) throw new UserError(`Several projects are named “${ref}”. Use the id: ${near.map((x) => x.id).join(', ')}.`);
    throw new UserError(`No project “${ref}”. Projects: ${all.map((x) => `${x.name} (${x.id})`).slice(0, 20).join('; ') || 'none yet; call create_project'}.`);
  };
  const variables = (p: Project) => (p.data ? (p.data.kind === 'raw' ? p.data.columns.map((c) => c.name) : p.data.names) : []);
  /** One letter missing, added, wrong or swapped */
  const slip = (a: string, b: string) => {
    if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const [x, y] = [a.slice(i), b.slice(i)];
    return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
  };
  const close = (name: string, list: string[]) => {
    const n = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return list.filter((x) => {
      const y = x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      return y === n || slip(n, y) || (n.length > 2 && (y.includes(n) || n.includes(y)));
    }).slice(0, 5);
  };
  const checkNames = (p: Project, m: Model) => {
    if (!p.data) return;
    const vars = variables(p);
    const missing = m.nodes.filter((n) => n.kind === 'observed' && !vars.includes(n.name)).map((n) => n.name);
    if (missing.length)
      throw new UserError(`Not in the data: ${missing.map((n) => { const c = close(n, vars); return `“${n}”${c.length ? ` (did you mean ${c.join(', ')}?)` : ''}`; }).join(', ')}. Variables in the data: ${vars.slice(0, 80).join(', ')}${vars.length > 80 ? ', …' : ''}. Names on the left of =~ are factors; all others must be columns.`);
    const clash = m.nodes.filter((n) => n.kind === 'latent' && vars.includes(n.name)).map((n) => n.name);
    if (clash.length) throw new UserError(`${clash.join(', ')}: a factor cannot have the same name as a column of the data. Rename the factor.`);
  };
  const optionShape = {
    estimator: z.string().max(20).optional().describe('ml: maximum likelihood (default). mlm: robust standard errors and Satorra–Bentler χ² for non-normal data, complete rows only. fiml: ML that uses rows with missing values. wlsmv: for ordinal answers (Likert items with few categories, yes/no): polychoric correlations, robust standard errors, adjusted χ²; complete rows only'),
    ordinal_variables: z.array(z.string()).max(300).optional().describe('wlsmv only: measured variables to treat as ordinal. By default those with at most 10 different whole numbers are. Predictors without incoming arrows always enter as numbers'),
    continuous_variables: z.array(z.string()).max(300).optional().describe('wlsmv only: measured variables to treat as continuous although they have few values'),
    bootstrap: z.number().int().min(0).max(20000).optional().describe('Bootstrap resamples for confidence intervals, e.g. 2000 or 5000; 0 = none. Recommended for indirect effects'),
    ci_level: z.number().min(0.5).max(0.999).optional().describe('Confidence level, default 0.95'),
    chisq_convention: z.enum(['normal', 'wishart']).optional().describe('normal: N as in lavaan and Mplus (default); wishart: N − 1 as in Amos and LISREL'),
    filter_column: z.string().optional().describe('Use only rows where this column equals filter_value; "" removes the filter'),
    filter_value: z.union([z.string(), z.number()]).optional(),
    leave_out_rows: z.array(z.number().int().min(1)).max(1000).optional().describe('Row numbers of the data (from 1, header not counted) to leave out, for a reason the person has given; [] uses all rows again'),
  };
  type Opt = { estimator?: string; ordinal_variables?: string[]; continuous_variables?: string[]; bootstrap?: number; ci_level?: number; chisq_convention?: Options['likelihood']; filter_column?: string; filter_value?: string | number; leave_out_rows?: number[] };
  const withOptions = (p: Project, a: Opt): Options => {
    const o: Options = { ...p.options };
    if (a.estimator) {
      const e = a.estimator.trim().toLowerCase();
      const known: Record<string, Options['estimator']> = { ml: 'ml', mlm: 'mlm', robust: 'mlm', mlr: 'mlm', sb: 'mlm', 'satorra-bentler': 'mlm', fiml: 'fiml', wlsmv: 'wlsmv', dwls: 'wlsmv', wls: 'wlsmv', ordinal: 'wlsmv', categorical: 'wlsmv' };
      if (!known[e]) throw new UserError(`Estimator “${a.estimator}” is not available. Use ml, mlm (robust, Satorra–Bentler), fiml (rows with missing values) or wlsmv (ordinal items).`);
      o.estimator = known[e];
    }
    for (const [list, kind] of [[a.ordinal_variables, 'ordinal'], [a.continuous_variables, 'continuous']] as const) {
      if (!list) continue;
      const all = variables(p);
      const bad = list.find((v) => !all.includes(v));
      if (bad) throw new UserError(`No variable “${bad}”.${close(bad, all).length ? ` Did you mean ${close(bad, all).join(', ')}?` : ''}`);
      o.measure = { ...o.measure, ...Object.fromEntries(list.map((v) => [v, kind])) };
    }
    if (a.bootstrap !== undefined) o.bootstrap = a.bootstrap;
    if (a.ci_level !== undefined) o.ciLevel = a.ci_level;
    if (a.chisq_convention) o.likelihood = a.chisq_convention;
    if (a.leave_out_rows) {
      const n = p.data?.kind === 'raw' ? (p.data.columns[0]?.values.length ?? 0) : 0;
      const bad = a.leave_out_rows.find((i) => i > n);
      if (bad) throw new UserError(`There is no row ${bad}: the data has ${n} rows.`);
      if (a.leave_out_rows.length) o.omit = [...new Set(a.leave_out_rows.map((i) => i - 1))].sort((x, y) => x - y);
      else delete o.omit;
    }
    if (a.filter_column === '') delete o.filter;
    else if (a.filter_column !== undefined) {
      if (a.filter_value === undefined) throw new UserError('Give filter_value together with filter_column.');
      const c = p.data?.kind === 'raw' ? p.data.columns.find((x) => x.name === a.filter_column) : undefined;
      if (!c) throw new UserError(`The data has no column “${a.filter_column}”.`);
      const byLabel = Object.entries(c.labels ?? {}).find(([, l]) => l === String(a.filter_value))?.[0];
      const value = byLabel ?? a.filter_value;
      if (!c.values.some((v) => String(v) === String(value))) throw new UserError(`No row has ${a.filter_column} = ${a.filter_value}. Values: ${[...new Set(c.values.filter((v) => v !== null).map(String))].slice(0, 12).join(', ')}.`);
      o.filter = { column: a.filter_column, value };
    }
    return optionsSchema.parse(o);
  };
  const cache = new Map<string, Result>();
  /** `plain`: without bootstrap, for answers that do not need intervals */
  const run = (id: string, p0: Project, m: Model, plain = false): Result => {
    const p = plain && p0.options.bootstrap ? { ...p0, options: { ...p0.options, bootstrap: 0 } } : p0;
    const key = `${id}:${store.rev(id)}:${m.id}:${JSON.stringify(p.options)}`;
    let r = cache.get(key);
    if (!r) {
      r = analyze(p, m);
      if (cache.size > 30) cache.clear();
      cache.set(key, r);
    }
    return r;
  };
  /** Options given with a call are saved, so that the app shows the same analysis. */
  const prepare = (a: { project: string } & Opt): { id: string; p: Project } => {
    const { id, p } = open(a.project);
    const options = withOptions(p, a);
    if (JSON.stringify(options) === JSON.stringify(p.options)) return { id, p };
    return { id, p: store.change(id, { set: { options } }).project };
  };

  /** Said in every answer, because a filter set earlier is easy to forget */
  const limited = (r: Result) => ({ ...(r.omitted ? { rows_left_out_by_hand: r.omitted } : {}), ...(r.filter ? { only_rows_where: `${r.filter} (a saved filter; remove it with filter_column: "")` } : {}) });
  const usable = (r: Result) => r.converged && !r.notes.some((n) => n.level === 'error');
  const notesOf = (r: Result) => r.notes.map((n) => `${n.level === 'info' ? 'note' : n.level}: ${n.en}`);
  const fitOut = (r: Result) => {
    const s = r.fit.scaled;
    const f = s?.shift !== undefined ? { ...r.fit, ...s } : r.fit;
    return {
      n: f.n,
      free_parameters: f.q,
      chisq: r3(f.chisq),
      df: f.df,
      p: rp(f.p),
      cfi: r3(f.cfi),
      tli: r3(f.tli),
      rmsea: r3(f.rmsea),
      rmsea_90ci: f.rmseaLo === null ? null : [r3(f.rmseaLo), r3(f.rmseaHi)],
      srmr: r3(f.srmr),
      ...(s?.shift !== undefined ? { note: 'WLSMV: chisq, p, cfi, tli and rmsea are the mean- and variance-adjusted ones, the values to report. There is no AIC or BIC, and χ² of two models cannot be subtracted' } : s ? { robust: { sb_chisq: r3(s.chisq), scaling_factor: r3(s.factor), p: rp(s.p), cfi: r3(s.cfi), tli: r3(s.tli), rmsea: r3(s.rmsea), rmsea_90ci: [r3(s.rmseaLo), r3(s.rmseaHi)] } } : {}),
      ...(f.aic !== null ? { aic: r3(f.aic, 1), bic: r3(f.bic, 1) } : {}),
      common_cutoffs: verdicts(r.fit).map((v) => `${v.key === 'chisqDf' ? 'χ²/df' : v.key.toUpperCase()} ${r3(v.value)}: ${v.level === 'good' ? 'good' : v.level === 'ok' ? 'acceptable' : 'below the usual cut-off'} (good / acceptable: ${v.rule})`),
    };
  };
  const ci = (e: { lo: number | null; hi: number | null; boot?: { lo: number; hi: number } }) => (e.boot ? [r3(e.boot.lo), r3(e.boot.hi)] : e.lo === null ? null : [r3(e.lo), r3(e.hi)]);
  const est = (e: Estimate) => ({
    parameter: e.op === '~' ? `${e.lhs} ~ ${e.rhs}` : `${e.lhs} ${e.op} ${e.rhs}`,
    ...(e.label ? { label: e.label } : {}),
    std: r3(e.std),
    est: r3(e.est),
    ...(e.free ? { se: r3(e.se), p: rp(e.p), ci: ci(e) } : { fixed: true }),
  });
  const eff = (e: Effect) => ({
    effect: e.kind === 'defined' ? `${e.path![0]} := ${e.expr}` : e.path ? e.path.join(' → ') : `${e.from} → ${e.to}`,
    type: e.kind === 'specific' ? 'specific indirect' : e.kind === 'indirect' ? 'total indirect' : e.kind,
    std: r3(e.std),
    est: r3(e.est),
    se: r3(e.se),
    ...(e.boot ? { bootstrap_ci: [r3(e.boot.lo), r3(e.boot.hi)], bootstrap_p: rp(e.boot.p) } : { p: rp(e.p), ci: ci(e) }),
  });
  const tableText = (t: Table) => `${t.title}\n${t.rows.map((r) => r.join(' | ')).join('\n')}${t.note ? `\n${t.note}` : ''}`;
  const project = z.string().describe('Project name or id');
  const model = z.string().optional().describe('Model name or id; default: the most recent model');

  // ---------- Projects and data ----------

  server.registerTool('list_projects', { description: 'Semsmith projects on this computer, newest first.', inputSchema: {}, annotations: { readOnlyHint: true } }, wrap(() => store.list().map((x) => ({ id: x.id, name: x.name, rows: x.rows, variables: x.variables, models: x.models, modified: new Date(x.modified).toISOString() }))));

  server.registerTool(
    'create_project',
    { description: 'Create an empty project. Then import_data or import_covariance.', inputSchema: { name: z.string().min(1).max(200), notes: z.string().max(5000).optional() } },
    wrap(({ name, notes }: { name: string; notes?: string }) => {
      if (store.list().some((x) => x.name === name)) throw new UserError(`A project named “${name}” already exists. Use it, or choose another name.`);
      const id = store.create({ ...emptyProject(name), models: [], notes: notes ?? '' });
      return { id, name };
    }),
  );

  server.registerTool(
    'get_project',
    { description: 'Overview of a project: data, options, and every model as lavaan syntax.', inputSchema: { project }, annotations: { readOnlyHint: true } },
    wrap(({ project }: { project: string }) => {
      const { id, p } = open(project);
      return {
        id,
        name: p.name,
        notes: p.notes || undefined,
        data: p.data ? { source: p.data.source, kind: p.data.kind === 'raw' ? 'rows' : 'covariance matrix', rows: p.data.kind === 'raw' ? p.data.columns[0]?.values.length : p.data.n, variables: variables(p), missing_codes: p.data.kind === 'raw' ? p.data.missingCodes : undefined } : null,
        options: p.options,
        models: p.models.map((m) => ({ name: m.name, id: m.id, syntax: writeSyntax(m) || '(empty)', notes: m.notes || undefined })),
      };
    }),
  );

  server.registerTool(
    'import_data',
    {
      description: `Import a data file into a project (replaces its data). Give the absolute path of a ${DATA_EXT.map((x) => '.' + x).join(', ')} file: first row = variable names, one row per case. Blank cells, NA, "." count as missing; numbers such as -99 must be given in missing_codes. A file that holds a correlation or covariance matrix is recognised too.`,
      inputSchema: { project, path: z.string().describe('Absolute path of the file'), missing_codes: z.array(z.number()).max(20).optional().describe('Numbers that mean missing, e.g. [-99, 999]'), n: z.number().int().optional().describe('Sample size, only for a matrix file that does not state it') },
    },
    wrap(({ project, path, missing_codes, n }: { project: string; path: string; missing_codes?: number[]; n?: number }) => {
      const { id, p } = open(project);
      if (!isAbsolute(path)) throw new UserError('Give the absolute path of the file, e.g. /Users/me/data.csv or C:\\\\Users\\\\me\\\\data.csv.');
      const ext = extname(path).slice(1).toLowerCase();
      if (!DATA_EXT.includes(ext)) throw new UserError(`Semsmith reads ${DATA_EXT.map((x) => '.' + x).join(', ')} files, not .${ext}.`);
      if (!existsSync(path) || !statSync(path).isFile()) throw new UserError(`No file at ${path}.`);
      const r = importData(basename(path), readFileSync(path));
      if (r.matrix) {
        const N = n ?? r.matrix.n;
        if (!N) throw new UserError(`This is a ${r.matrix.correlation ? 'correlation' : 'covariance'} matrix of ${r.matrix.names.length} variables without a sample size. Call again with n.`);
        store.change(id, { set: { data: { kind: 'cov', source: basename(path), names: r.matrix.names, cov: r.matrix.cov, ...(r.matrix.means ? { means: r.matrix.means } : {}), n: N } } });
        return { imported: 'matrix', variables: r.matrix.names, n: N, note: r.matrix.correlation && !r.matrix.hasSd ? 'A correlation matrix without standard deviations: standardised results are right, but unstandardised estimates and all standard errors refer to standardised variables.' : undefined };
      }
      const d = { ...(r.data as Extract<Project['data'], { kind: 'raw' }>), missingCodes: missing_codes ?? [] };
      const { omit: _o, ...keep } = p.options;
      store.change(id, { set: { data: d, options: keep } });
      const text = d.columns.filter((c) => c.values.some((v) => typeof v === 'string')).map((c) => c.name);
      const codes = suspectCodes(d);
      const broken = p.models.filter((m) => m.nodes.some((x) => x.kind === 'observed' && !d.columns.some((c) => c.name === x.name))).map((m) => m.name);
      return {
        rows: r.rows,
        variables: d.columns.map((c) => c.name),
        text_columns: text.length ? text : undefined,
        warning: codes.length ? `Probably missing-value codes: ${codes.map((s) => `${s.code} in ${s.columns.map((c) => `${c.name} (${c.count} rows)`).join(', ')}`).join('; ')}. If so, call import_data again with missing_codes: [${codes.map((s) => s.code).join(', ')}].` : undefined,
        models_with_unknown_variables: broken.length ? broken : undefined,
      };
    }),
  );

  server.registerTool(
    'import_covariance',
    {
      description: 'Use a covariance or correlation matrix from a paper instead of raw data. Rows may be the lower triangle only.',
      inputSchema: {
        project,
        names: z.array(z.string()).min(2),
        matrix: z.array(z.array(z.number())).describe('Full matrix or lower triangle including the diagonal'),
        n: z.number().int().min(3).describe('Sample size'),
        sds: z.array(z.number().positive()).optional().describe('Standard deviations, when matrix is a correlation matrix'),
        means: z.array(z.number()).optional(),
        source: z.string().max(300).optional().describe('Where the matrix comes from'),
      },
    },
    wrap((a: { project: string; names: string[]; matrix: number[][]; n: number; sds?: number[]; means?: number[]; source?: string }) => {
      const { id } = open(a.project);
      const k = a.names.length;
      if (a.matrix.length !== k) throw new UserError(`${k} names but ${a.matrix.length} rows in the matrix.`);
      if (new Set(a.names).size !== k) throw new UserError('The names must be unique.');
      const full = a.names.map((_, i) => a.names.map((_2, j) => { const v = a.matrix[Math.max(i, j)][Math.min(i, j)]; if (v === undefined) throw new UserError(`Row ${Math.max(i, j) + 1} of the matrix is too short.`); return v; }));
      if (a.matrix.every((r) => r.length === k)) for (let i = 0; i < k; i++) for (let j = 0; j < i; j++) if (Math.abs(a.matrix[i][j] - a.matrix[j][i]) > 1e-6 * Math.max(1, Math.abs(a.matrix[i][j]))) throw new UserError(`The matrix is not symmetric: ${a.names[i]}–${a.names[j]} is ${a.matrix[i][j]} and ${a.matrix[j][i]}.`);
      const corr = full.every((r, i) => Math.abs(r[i] - 1) < 1e-9);
      if (a.sds && (!corr || a.sds.length !== k)) throw new UserError(corr ? `Give ${k} standard deviations.` : 'Standard deviations go with a correlation matrix (ones on the diagonal).');
      if (a.means && a.means.length !== k) throw new UserError(`Give ${k} means.`);
      const big = full.flatMap((r, i) => r.slice(0, i).map((v, j) => ({ v: v / Math.sqrt(full[i][i] * full[j][j]), i, j }))).find((x) => Math.abs(x.v) > 1);
      if (full.some((r, i) => !(r[i] > 0))) throw new UserError('The diagonal must be positive (variances, or 1 for correlations).');
      if (big) throw new UserError(`${a.names[big.j]} and ${a.names[big.i]} would correlate ${big.v.toFixed(2)}, which is impossible. Check the matrix for a typing error.`);
      if (!chol(fromRows(full), 1e-10)) throw new UserError('No data could have this matrix (it is not positive definite). Check it for a typing error, or for a variable that is a total of others.');
      const cov = a.sds ? full.map((r, i) => r.map((v, j) => v * a.sds![i] * a.sds![j])) : full;
      store.change(id, { set: { data: { kind: 'cov', source: a.source ?? 'matrix', names: a.names, cov, ...(a.means ? { means: a.means } : {}), n: a.n } } });
      return { variables: k, n: a.n, note: corr && !a.sds ? 'Correlations without standard deviations: use the standardised results; unstandardised estimates refer to standardised variables.' : undefined };
    }),
  );

  server.registerTool(
    'describe_data',
    {
      description: 'Descriptive statistics per variable (n, missing, mean, SD, min, max, skewness, excess kurtosis) and, for chosen variables, their correlations, multivariate normality and the row numbers of multivariate outliers (Mahalanobis distance, p < .001). The values in the rows are not returned.',
      inputSchema: { project, variables: z.array(z.string()).max(60).optional().describe('Default: all numeric variables (up to 60). Correlations are given when 2 or more are named'), },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project, variables: vars }: { project: string; variables?: string[] }) => {
      const { p } = open(project);
      if (!p.data) throw new UserError('The project has no data. Call import_data first.');
      const all = variables(p);
      for (const v of vars ?? []) if (!all.includes(v)) throw new UserError(`No variable “${v}”.${close(v, all).length ? ` Did you mean ${close(v, all).join(', ')}?` : ` Variables: ${all.slice(0, 80).join(', ')}.`}`);
      if (p.data.kind === 'cov') {
        const d = p.data;
        const ix = (vars ?? d.names).map((v) => d.names.indexOf(v));
        return { n: d.n, sds: Object.fromEntries(ix.map((i) => [d.names[i], r3(Math.sqrt(d.cov[i][i]))])), correlations: ix.map((i) => [d.names[i], ...ix.filter((j) => j <= i).map((j) => r3(d.cov[i][j] / Math.sqrt(d.cov[i][i] * d.cov[j][j])))]) };
      }
      const d = p.data;
      const rows = rowFilter(d, p.options);
      const stats: unknown[] = [];
      const text: unknown[] = [];
      const num: string[] = [];
      for (const v of vars ?? all) {
        const c = d.columns.find((x) => x.name === v)!;
        if (c.values.some((x) => typeof x === 'string')) {
          const count = new Map<string, number>();
          for (const i of rows) if (c.values[i] !== null) count.set(String(c.values[i]), (count.get(String(c.values[i])) ?? 0) + 1);
          text.push({ name: v, distinct: count.size, ...(count.size <= 12 ? { counts: Object.fromEntries(count) } : { note: 'free text or ids; not listed' }) });
          continue;
        }
        if (stats.length >= 60) continue;
        num.push(v);
        const x = numericColumn(d, v);
        const s = describeColumn(v, Float64Array.from(rows.map((i) => x[i])));
        stats.push({ name: v, n: s.n, missing: s.missing, mean: r3(s.mean), sd: r3(s.sd), min: r3(s.min), max: r3(s.max), skew: r3(s.skew, 2), kurtosis: r3(s.kurtosis, 2), ...(c.labels ? { labels: c.labels } : {}) });
      }
      let extra = {};
      if (vars && num.length > 1) {
        const s = makeSample(d, num, { ...p.options, estimator: 'ml' });
        const S = s.groups[0].S;
        const k = num.length;
        const m = mardia(s.groups[0].rows!, s.n, k);
        extra = { complete_rows: s.n, correlations: num.map((n, i) => [n, ...num.slice(0, i + 1).map((_, j) => r3(S.a[i * k + j] / Math.sqrt(S.a[i * k + i] * S.a[j * k + j])))]), mardia_kurtosis: m ? { excess: r3(m.kurtosis, 2), critical_ratio: r3(m.cr, 2), reading: m.cr > 5 ? 'clearly non-normal: consider estimator "mlm" or bootstrap' : 'no strong departure from multivariate normality' } : 'not available: some variables are exact combinations of others' };
      }
      if (vars && num.length > 1) {
        const far = unusualRows(d, num, p.options);
        extra = { ...extra, unusual_rows: far.length ? { rows: far.slice(0, 20).map((x) => ({ row: x.row + 1, d2: r3(x.d2, 1), p: rp(x.p) })), advice: 'Ask the person to check these rows. Leave out (leave_out_rows in fit_model) only for a stated reason.' } : 'none with p < .001' };
      }
      const odd = oddValues(d).filter((q) => !vars || vars.includes(q.column));
      return { rows: rows.length, ...(odd.length ? { values_far_from_all_others: odd.slice(0, 20).map((q) => ({ variable: q.column, row: q.row + 1, value: q.value, others_between: [q.low, q.high] })), advice_on_values: 'Probably typing errors. Ask the person, then correct_values.' } : {}), ...(p.options.filter ? { filter: p.options.filter } : {}), ...(p.options.omit?.length ? { left_out_rows: p.options.omit.map((i) => i + 1) } : {}), numeric: stats, ...(text.length ? { text } : {}), ...extra };
    }),
  );

  server.registerTool(
    'correct_values',
    {
      description: 'Correct single values of the data, for example a typing error such as 55 on a scale from 1 to 7: give the right value, or null for missing. Corrections are recorded in the project, the report and the R script. Only with values the person has confirmed.',
      inputSchema: { project, values: z.array(z.object({ row: z.number().int().min(1).describe('Row of the data, from 1, header not counted'), variable: z.string(), value: z.union([z.number(), z.string(), z.null()]) })).min(1).max(200) },
    },
    wrap(({ project, values }: { project: string; values: { row: number; variable: string; value: number | string | null }[] }) => {
      const { id, p } = open(project);
      if (p.data?.kind !== 'raw') throw new UserError('Only raw data can be corrected.');
      let d = p.data;
      const n = d.columns[0]?.values.length ?? 0;
      const all = variables(p);
      for (const v of values) {
        if (!all.includes(v.variable)) throw new UserError(`No variable “${v.variable}”.${close(v.variable, all).length ? ` Did you mean ${close(v.variable, all).join(', ')}?` : ''}`);
        if (v.row > n) throw new UserError(`There is no row ${v.row}: the data has ${n} rows.`);
        d = editValue(d, v.row - 1, v.variable, v.value);
      }
      store.change(id, { set: { data: d } });
      return { corrected: values.length, corrections_in_the_project: d.edits?.length ?? 0 };
    }),
  );

  server.registerTool(
    'reverse_items',
    {
      description: 'Reverse-score negatively worded items (low + high − x), e.g. on a 1–7 scale 8 − x. Adds a column named like SA3_r next to the original and, unless told otherwise, uses it in every model in place of the original.',
      inputSchema: { project, items: z.array(z.string()).min(1).max(100), low: z.number().describe('Lowest possible answer, e.g. 1'), high: z.number().describe('Highest possible answer, e.g. 7'), update_models: z.boolean().optional().describe('Default true') },
    },
    wrap(({ project, items, low, high, update_models }: { project: string; items: string[]; low: number; high: number; update_models?: boolean }) => {
      const { id, p } = open(project);
      if (p.data?.kind !== 'raw') throw new UserError('Reverse-scoring needs raw data.');
      if (low >= high) throw new UserError('low must be below high.');
      let d = p.data;
      const all = variables(p);
      const names = new Map<string, string>();
      for (const v of items) {
        if (!all.includes(v)) throw new UserError(`No variable “${v}”.${close(v, all).length ? ` Did you mean ${close(v, all).join(', ')}?` : ''}`);
        const x = numericColumn(d, v);
        const out = Array.from(x).filter((k) => k < low || k > high);
        if (out.length) throw new UserError(`${v} has ${out.length} values outside ${low}–${high} (for example ${out[0]}). Check the scale and the missing-value codes first.`);
        const as = `${v}_r`;
        d = reverseColumn(d, v, low, high, as);
        names.set(v, as);
      }
      const models = update_models === false ? [] : p.models.filter((m) => m.nodes.some((n) => n.kind === 'observed' && names.has(n.name))).map((m) => ({ ...m, nodes: m.nodes.map((n) => (n.kind === 'observed' && names.has(n.name) ? { ...n, name: names.get(n.name)! } : n)) }));
      store.change(id, { set: { data: d }, ...(models.length ? { upsert: models } : {}) });
      return { added: [...names.values()], models_updated: models.map((m) => m.name) };
    }),
  );

  // ---------- Models ----------

  server.registerTool(
    'set_model',
    {
      description: 'Create or replace a model from lavaan syntax. It is drawn as a path diagram in the app. Returns the number of free parameters and degrees of freedom; then call fit_model.',
      inputSchema: { project, syntax: z.string().max(20000).describe('lavaan syntax, one statement per line'), name: z.string().max(200).optional().describe('Model name. An existing name is replaced; a new name adds a model (needed for compare_models). Default: "Model 1", "Model 2", …'), notes: z.string().max(5000).optional().describe('Why the model looks this way, e.g. what was changed and the reason') },
    },
    wrap(({ project, syntax, name, notes }: { project: string; syntax: string; name?: string; notes?: string }) => {
      const { id, p } = open(project);
      const existing = name ? p.models.find((m) => m.name === name) : undefined;
      // An untouched empty model is filled rather than left behind
      const blank = !existing && p.models.length === 1 && !p.models[0].nodes.length ? p.models[0] : undefined;
      let auto = name;
      for (let k = p.models.length + (blank ? 0 : 1); !auto || (!name && p.models.some((m) => m.name === auto && m !== blank)); k++) auto = `Model ${k}`;
      const m0 = parseSyntax(syntax, existing);
      const m: Model = { ...m0, id: existing?.id ?? blank?.id ?? newId(), name: auto, ...(notes !== undefined ? { notes } : {}), createdBy: 'AI assistant (MCP)' };
      checkNames(p, m);
      const spec = compile(m, { scale: p.options.scale });
      store.change(id, { upsert: [m] });
      const moments = (spec.p * (spec.p + 1)) / 2;
      const df = moments - spec.q;
      return {
        model: m.name,
        replaced: !!existing || undefined,
        observed: spec.p,
        factors: spec.latent.size,
        free_parameters: spec.q,
        df,
        note: df < 0 ? `Not identified: ${spec.q} free parameters but only ${moments} variances and covariances. Simplify the model.` : df === 0 ? 'Saturated (df = 0): paths can be estimated but the fit cannot be tested.' : p.data ? undefined : 'No data yet: call import_data.',
        automatic: spec.elements.filter((e) => e.auto).map((e) => `${e.lhs} ~~ ${e.rhs}`),
      };
    }),
  );

  server.registerTool(
    'delete_model',
    { description: 'Delete a model from a project. It cannot be undone from here: ask first unless you made the model yourself.', inputSchema: { project, model: z.string() }, annotations: { destructiveHint: true } },
    wrap(({ project, model }: { project: string; model: string }) => {
      const { id, p } = open(project);
      const m = findModel(p, model);
      store.change(id, { remove: [m.id] });
      return { deleted: m.name, left: p.models.filter((x) => x.id !== m.id).map((x) => x.name) };
    }),
  );

  server.registerTool(
    'fit_model',
    {
      description: 'Estimate a model: fit indices, loadings, paths, covariances, R², and warnings. Options given here are saved in the project.',
      inputSchema: { project, model, ...optionShape },
    },
    wrap((a: { project: string; model?: string } & Opt) => {
      const { id, p } = prepare(a);
      const m = findModel(p, a.model);
      checkNames(p, m);
      const r = run(id, p, m);
      const by = (role: string[]) => r.estimates.filter((e) => role.includes(e.role)).map(est);
      const g = (k: string, v: unknown[]) => (v.length ? { [k]: v } : {});
      return {
        model: m.name,
        ...limited(r),
        estimator: r.estimator === 'mlm' ? 'robust ML (Satorra–Bentler)' : r.estimator === 'fiml' ? 'FIML' : r.estimator === 'wlsmv' ? 'WLSMV' : 'ML',
        ...(r.ordinal ? { ordinal: Object.fromEntries(r.ordinal.variables.map((v) => [v.name, `${v.categories.length} categories`])), ...(r.ordinal.continuous.length ? { treated_as_continuous: r.ordinal.continuous } : {}), ...(r.ordinal.covariates.length ? { covariates: r.ordinal.covariates } : {}) } : {}),
        usable: usable(r),
        ...(r.notes.length ? { notes: notesOf(r) } : {}),
        rows_dropped: r.dropped || undefined,
        fit: fitOut(r),
        ...g('loadings', by(['loading'])),
        ...g('paths', by(['regression'])),
        ...g('covariances', by(['covariance', 'residualCov'])),
        ...g('negative_or_fixed_variances', r.estimates.filter((e) => (e.role === 'variance' || e.role === 'residual') && (e.est < 0 || !e.free)).map(est)),
        r2: Object.fromEntries(r.r2.map((x) => [x.name, r3(x.r2)])),
        ...(r.effects.length ? { effects_hint: 'Indirect and total effects: call effects.' } : {}),
        std_note: 'std = standardised; for covariances it is the correlation. ci = ' + `${Math.round(r.ciLevel * 100)}% interval${r.bootstrap ? ` (bias-corrected bootstrap, ${r.bootstrap.used} resamples)` : ''}`,
      };
    }),
  );

  server.registerTool(
    'effects',
    {
      description: 'Direct, indirect (total and along each specific path) and total effects, and defined parameters (:=), with confidence intervals. For mediation, use bootstrap 2000–5000. Options given here are saved in the project.',
      inputSchema: { project, model, from: z.string().optional(), to: z.string().optional(), ...optionShape },
    },
    wrap((a: { project: string; model?: string; from?: string; to?: string } & Opt) => {
      const { id, p } = prepare(a);
      const m = findModel(p, a.model);
      const r = run(id, p, m);
      const names = m.nodes.map((n) => n.name);
      for (const v of [a.from, a.to]) if (v && !names.includes(v)) throw new UserError(`“${v}” is not in the model. Variables: ${names.join(', ')}.`);
      const list = r.effects.filter((e) => e.kind === 'defined' || ((!a.from || e.from === a.from) && (!a.to || e.to === a.to)));
      if (!list.length) throw new UserError('This model has no indirect effects: no variable lies between two others.');
      return { model: m.name, ...limited(r), usable: usable(r), ...(r.notes.some((n) => n.level !== 'info') ? { notes: notesOf(r) } : {}), intervals: r.bootstrap ? `${Math.round(r.ciLevel * 100)}% bias-corrected bootstrap, ${r.bootstrap.used} of ${r.bootstrap.requested} resamples used, seed ${r.bootstrap.seed}` : `${Math.round(r.ciLevel * 100)}% normal-theory (delta method); ${p.data?.kind === 'cov' ? 'bootstrap needs raw data' : 'set bootstrap for better intervals of indirect effects'}`, effects: list.map(eff) };
    }),
  );

  server.registerTool(
    'modification_indices',
    { description: 'Parameters that are not in the model, ranked by how much χ² would drop if each were added (MI), with the expected change (EPC). Suggestions to think about, not to follow automatically.', inputSchema: { project, model, limit: z.number().int().min(1).max(100).optional().describe('Default 15'), min_mi: z.number().optional().describe('Default 3.84 (p < .05)') }, annotations: { readOnlyHint: true } },
    wrap(({ project, model, limit, min_mi }: { project: string; model?: string; limit?: number; min_mi?: number }) => {
      const { id, p } = open(project);
      const m = findModel(p, model);
      const r = run(id, p, m, true);
      if (!usable(r)) throw new UserError(`The model has no usable solution, so modification indices would mislead. ${notesOf(r)[0] ?? ''}`);
      const list = r.mi.filter((x) => x.mi >= (min_mi ?? 3.84)).slice(0, limit ?? 15);
      const top = r.residuals.cor.flatMap((row, i) => row.slice(0, i).map((v, j) => ({ pair: `${r.residuals.names[j]} – ${r.residuals.names[i]}`, residual_correlation: r3(v)! }))).sort((a, b) => Math.abs(b.residual_correlation) - Math.abs(a.residual_correlation)).slice(0, 8);
      return { model: m.name, ...limited(r), indices: list.map((x) => ({ add: `${x.lhs} ${x.op} ${x.rhs}`, mi: r3(x.mi, 2), epc: r3(x.epc), std_epc: r3(x.stdEpc) })), ...(list.length ? {} : { note: 'Nothing above the threshold.' }), largest_residual_correlations: top, caution: 'Add a parameter only if theory supports it, one at a time, and report that the model was modified after seeing the data.' };
    }),
  );

  server.registerTool(
    'reliability',
    { description: "Reliability and validity of the factors: Cronbach's α, composite reliability (CR), average variance extracted (AVE), Fornell–Larcker comparison and HTMT.", inputSchema: { project, model }, annotations: { readOnlyHint: true } },
    wrap(({ project, model }: { project: string; model?: string }) => {
      const { id, p } = open(project);
      const m = findModel(p, model);
      const r = run(id, p, m, true);
      if (!r.reliability.length) throw new UserError('This model has no factors measured by indicators.');
      if (!usable(r)) throw new UserError(`The model has no usable solution. ${notesOf(r)[0] ?? ''}`);
      const L = r.latentCor;
      const problems: string[] = [];
      for (const x of r.reliability) {
        if (x.reversed.length && x.items.length > 2) problems.push(`${x.reversed.join(', ')} loads against the other items of ${x.factor}: probably reverse-worded and not yet reversed. The values here assume it is reversed; a scale score or α computed from the raw items would be wrong. Use reverse_items.`);
        if (x.cr !== null && x.cr < 0.7) problems.push(`${x.factor}: CR ${r3(x.cr)} is below .70`);
        if (x.ave !== null && x.ave < 0.5) problems.push(`${x.factor}: AVE ${r3(x.ave)} is below .50`);
        for (const i of x.items) if (Math.abs(i.std) < 0.5) problems.push(`${i.name} loads only ${r3(i.std)} on ${x.factor}`);
      }
      if (L)
        L.names.forEach((a, i) =>
          L.names.forEach((b, j) => {
            if (j >= i) return;
            const c = Math.abs(L.cor[i][j]);
            if (c > Math.min(L.cor[i][i], L.cor[j][j])) problems.push(`${a} and ${b} correlate ${r3(c)}, more than √AVE of one of them (Fornell–Larcker not met)`);
            const h = L.htmt[i][j];
            if (h !== null && h > 0.85) problems.push(`HTMT of ${a} and ${b} is ${r3(h)}, above .85`);
          }),
        );
      return {
        model: m.name,
        ...limited(r),
        factors: r.reliability.map((x) => ({ factor: x.factor, items: x.items.length, ...(x.reversed.length && x.items.length > 2 ? { treated_as_reversed: x.reversed } : {}), alpha: r3(x.alpha), cr: r3(x.cr), ave: r3(x.ave) })),
        ...(L ? { factor_correlations: Object.fromEntries(L.names.flatMap((a, i) => L.names.slice(0, i).map((b, j) => [`${b} – ${a}`, { r: r3(L.cor[i][j]), htmt: r3(L.htmt[i][j]) }]))), sqrt_ave: Object.fromEntries(L.names.map((n, i) => [n, r3(L.cor[i][i])])) } : {}),
        below_usual_thresholds: problems.length ? problems : 'none',
      };
    }),
  );

  server.registerTool(
    'compare_models',
    { description: 'Fit two or more models of the project to the same data and compare them: fit indices side by side, and a χ² difference test against the first when they are nested.', inputSchema: { project, models: z.array(z.string()).min(2).max(10).optional().describe('Model names; default: all models') }, annotations: { readOnlyHint: true } },
    wrap(({ project, models }: { project: string; models?: string[] }) => {
      const { id, p } = open(project);
      const list = models ? models.map((m) => findModel(p, m)) : p.models;
      if (list.length < 2) throw new UserError('Give at least two models. Add another with set_model and a new name.');
      const o = { ...p, options: { ...p.options, bootstrap: 0 } };
      const failed: { model: string; error: string }[] = [];
      const rs = list.flatMap((m) => {
        try {
          return [{ m, r: run(id, o, m, true) }];
        } catch (e) {
          failed.push({ model: m.name, error: e instanceof UserError ? e.message : String(e) });
          return [];
        }
      });
      if (rs.length < 2) throw new UserError(`Fewer than two of these models can be estimated. ${failed.map((x) => `${x.model}: ${x.error}`).join(' ')}`);
      const base = rs[0];
      return {
        ...limited(base.r),
        ...(p.options.estimator === 'mlm' ? { chisq_is: 'Satorra–Bentler scaled; differences use the scaled difference test (2001)' } : {}),
        ...(failed.length ? { not_estimated: failed } : {}),
        models: rs.map(({ m, r }) => ({ model: m.name, usable: usable(r), n: r.n, chisq: r3(r.fit.scaled?.chisq ?? r.fit.chisq), df: r.fit.df, p: rp(r.fit.scaled?.p ?? r.fit.p), cfi: r3(r.fit.scaled?.cfi ?? r.fit.cfi), tli: r3(r.fit.scaled?.tli ?? r.fit.tli), rmsea: r3(r.fit.scaled?.rmsea ?? r.fit.rmsea), srmr: r3(r.fit.srmr), ...(r.fit.aic !== null ? { aic: r3(r.fit.aic, 1), bic: r3(r.fit.bic, 1) } : {}) })),
        reading: compareText(compareModels(rs.map(({ m, r }) => ({ model: m, r }))), 'en'),
        [`compared_with_${base.m.name}`]: rs.slice(1).map(({ m, r }) => {
          const nest = nesting(base.m, m);
          if (nest === 'different-variables') return { model: m.name, note: 'Different observed variables: χ², AIC and BIC cannot be compared.' };
          if (r.n !== base.r.n) return { model: m.name, note: 'Different numbers of rows used: not comparable.' };
          const nested = nest !== 'unclear';
          const d = difference(base.r, r);
          if (r.fit.aic === null || r.fit.bic === null || base.r.fit.aic === null || base.r.fit.bic === null) return { model: m.name, delta_cfi: r3((r.fit.scaled?.cfi ?? 1) - (base.r.fit.scaled?.cfi ?? 1)), delta_rmsea: r3((r.fit.scaled?.rmsea ?? 0) - (base.r.fit.scaled?.rmsea ?? 0)), ...(nested && d.p !== null ? { delta_chisq: r3(d.dChisq), delta_df: d.dDf, p: rp(d.p), reading: d.p < 0.05 ? `the model with fewer degrees of freedom (${r.fit.df < base.r.fit.df ? m.name : base.m.name}) fits significantly better` : `the simpler model (${r.fit.df > base.r.fit.df ? m.name : base.m.name}) does not fit significantly worse` } : {}), note: 'WLSMV: there is no AIC or BIC. delta_chisq, where given, is the scaled and shifted difference (Satorra 2000); the adjusted χ² values themselves cannot be subtracted.' };
          return { model: m.name, delta_aic: r3(r.fit.aic - base.r.fit.aic, 1), delta_bic: r3(r.fit.bic - base.r.fit.bic, 1), ...(d.dDf > 0 && nested ? { delta_chisq: r3(d.dChisq), delta_df: d.dDf, p: rp(d.p), reading: d.p === null ? 'the difference test is not available' : d.p < 0.05 ? `the model with fewer degrees of freedom (${r.fit.df < base.r.fit.df ? m.name : base.m.name}) fits significantly better` : `the simpler model (${r.fit.df > base.r.fit.df ? m.name : base.m.name}) does not fit significantly worse` } : { note: nested ? 'Same degrees of freedom: compare AIC and BIC.' : 'Not clearly nested (neither contains all arrows of the other): compare AIC and BIC, not Δχ².' }) };
        }),
        note: `${base.r.fit.aic === null ? '' : 'Lower AIC and BIC are better. '}Models with the same df and fit may be statistically equivalent; theory has to decide.`,
      };
    }),
  );

  server.registerTool(
    'test_invariance',
    { description: 'Measurement invariance across groups (e.g. gender, school): configural, metric, scalar and strict models (with estimator wlsmv and ordinal items also equal thresholds) with Δχ², ΔCFI, ΔRMSEA, and factor mean differences. Uses the measurement part of the model (factors and items); paths between factors are ignored. When a level fails, names the items responsible.', inputSchema: { project, model, group: z.string().describe('Column that defines the groups'), values: z.array(z.string()).optional().describe('Only these groups (labels or codes)') }, annotations: { readOnlyHint: true } },
    wrap(({ project, model, group, values }: { project: string; model?: string; group: string; values?: string[] }) => {
      const { p } = open(project);
      const m = findModel(p, model);
      const all = variables(p);
      if (p.data?.kind === 'cov') throw new UserError('Comparing groups needs raw data; this project has a covariance matrix.');
      if (!all.includes(group)) throw new UserError(`No column “${group}”.${close(group, all).length ? ` Did you mean ${close(group, all).join(', ')}?` : ''}`);
      const v = invariance(p, m, group, values);
      return {
        model: m.name,
        ...(p.options.filter ? { only_rows_where: `${p.options.filter.column} = ${filterLabel(p.data, p.options.filter)} (a saved filter)` } : {}),
        ...(v.pathsIgnored ? { note: 'This model has paths between factors; they were ignored and all factors were left free to covary, so the results are those of the measurement model.' } : {}),
        ...(v.asContinuous ? { method: `maximum likelihood; the items are taken as continuous, because WLSMV was not possible: ${v.because?.en}` } : v.ordinal ? { method: 'WLSMV, items as ordinal, steps after Wu and Estabrook (2016); delta_chisq by the method of Satorra (2000)' } : {}),
        groups: v.groups,
        rows_dropped: v.dropped || undefined,
        steps: v.steps.map((s) => ({ level: s.level, converged: s.converged, chisq: r3((s.fit.scaled ?? s.fit).chisq), df: s.fit.df, cfi: r3((s.fit.scaled ?? s.fit).cfi), rmsea: r3((s.fit.scaled ?? s.fit).rmsea), srmr: r3(s.fit.srmr), ...(s.dDf !== undefined ? { delta_chisq: r3(s.dChisq), delta_df: s.dDf, p: rp(s.dP), delta_cfi: r3(s.dCfi), delta_rmsea: r3(s.dRmsea), holds: s.holds } : {}) })),
        reading: invarianceText(v, 'en'),
        ...(v.differs?.items.length ? { items_that_differ: { parameter: v.differs.level === 'metric' ? 'loading' : v.differs.level === 'thresholds' ? 'thresholds' : 'intercept', items: v.differs.items.map((x) => ({ item: x.item, chisq_drop_if_freed: r3(x.dChisq, 2), p: rp(x.p) })) } } : {}),
        ...(meansComparable(v) ? { factor_mean_differences: v.latentMeans.map((x) => ({ factor: x.factor, group: `${x.group} vs ${v.groups[0].value}`, difference: r3(x.est), se: r3(x.se), p: rp(x.p) })) } : {}),
      };
    }),
  );

  server.registerTool(
    'compare_paths',
    {
      description: 'Do the structural paths differ between groups (multi-group analysis, moderation by a grouping variable)? Loadings are held equal; then the paths are held equal, all together and one at a time (Δχ²). Gives the path estimates of every group. For models with factors check test_invariance (metric level) first.',
      inputSchema: { project, model, group: z.string().describe('Column that defines the groups'), values: z.array(z.string()).min(2).max(10).optional().describe('Only these groups') },
    },
    wrap(({ project, model, group, values }: { project: string; model?: string; group: string; values?: string[] }) => {
      const { p } = open(project);
      const m = findModel(p, model);
      const all = variables(p);
      if (p.data?.kind === 'cov') throw new UserError('Comparing groups needs raw data; this project has a covariance matrix.');
      if (!all.includes(group)) throw new UserError(`No column “${group}”.${close(group, all).length ? ` Did you mean ${close(group, all).join(', ')}?` : ''}`);
      const v = comparePaths(p, m, group, values);
      return {
        model: m.name,
        ...(v.asContinuous ? { method: 'maximum likelihood; the items are taken as continuous, because WLSMV does not compare paths between groups here' } : {}),
        groups: v.groups,
        rows_dropped: v.dropped || undefined,
        fit_with_paths_free: { chisq: r3(v.base.chisq), df: v.base.df, cfi: r3(v.base.cfi), rmsea: r3(v.base.rmsea) },
        ...(v.metric ? { equal_loadings_hold: v.metric.holds } : {}),
        all_paths_equal: { delta_chisq: r3(v.equal.dChisq), delta_df: v.equal.dDf, p: rp(v.equal.p) },
        paths: v.paths.map((x) => ({ path: `${x.from} → ${x.to}`, by_group: Object.fromEntries(v.groups.map((g, i) => [g.value, { beta: r3(x.est[i].std), b: r3(x.est[i].b), se: r3(x.est[i].se), p: rp(x.est[i].p) }])), delta_chisq_if_equal: r3(x.dChisq), delta_df: x.dDf, p: rp(x.p) })),
        reading: pathsText(v, 'en'),
      };
    }),
  );

  // ---------- Output ----------

  server.registerTool(
    'report',
    { description: 'A methods-and-results paragraph in journal style and the result tables as text, in English or Chinese.', inputSchema: { project, model, language: z.enum(['en', 'zh']).optional(), tables: z.boolean().optional().describe('Include all tables (default false)') }, annotations: { readOnlyHint: true } },
    wrap(({ project, model, language, tables: withTables }: { project: string; model?: string; language?: 'en' | 'zh'; tables?: boolean }) => {
      const { id, p } = open(project);
      const m = findModel(p, model);
      const r = run(id, p, m);
      const lang = language ?? 'en';
      return [reportText(p, m, r, lang), ...(withTables ? tables(r, lang).map(tableText) : [])].join('\n\n');
    }),
  );

  server.registerTool(
    'moderation',
    {
      description: 'Moderation, mediation and moderated mediation with regressions on scale scores, like the PROCESS macro (its models 1, 4, 5, 7, 8, 14, 15, 58, 59): interaction test and ΔR², simple slopes at −1 SD, mean, +1 SD (or at both values of a two-valued moderator), Johnson–Neyman region, conditional indirect effects and the index of moderated mediation with percentile bootstrap intervals. A variable is a column, a factor of a model (mean of its items), or "Name = item1 + item2 + item3" (mean of these items). The choice is kept in the project, and the user sees the same analysis with plots on the page “Moderation”. For latent moderation by groups use compare_paths.',
      inputSchema: {
        project,
        x: z.string().describe('Predictor'), y: z.string().describe('Outcome'),
        w: z.string().optional().describe('Moderator'),
        mediators: z.array(z.string()).max(6).optional().describe('Parallel mediators'),
        moderated_paths: z.array(z.enum(['x_to_m', 'm_to_y', 'x_to_y'])).min(1).optional().describe('Which paths W changes. Default: x_to_y without mediators, x_to_m with them'),
        covariates: z.array(z.string()).max(20).optional(),
        center: z.boolean().optional().describe('Mean-centre before multiplying (default true)'),
        robust: z.boolean().optional().describe('HC3 standard errors'),
        resamples: z.number().int().min(100).max(20000).optional().describe('Bootstrap resamples, default 5000'),
      },
    },
    wrap((a: { project: string; x: string; y: string; w?: string; mediators?: string[]; moderated_paths?: string[]; covariates?: string[]; center?: boolean; robust?: boolean; resamples?: number }) => {
      const { id, p } = open(a.project);
      const list = choices(p), cols = variables(p);
      const find = (s: string): Variable => {
        const own = s.match(/^\s*(.+?)\s*=\s*(.+)$/);
        if (own) return { name: own[1], items: own[2].split('+').map((x) => x.trim()).filter(Boolean) };
        const hit = list.find((v) => v.name === s) ?? list.find((v) => v.name.toLowerCase() === s.trim().toLowerCase());
        if (!hit) throw new UserError(`No column or factor “${s}”.${close(s, [...list.map((v) => v.name), ...cols]).length ? ` Did you mean ${close(s, [...list.map((v) => v.name), ...cols]).join(', ')}?` : ''}`);
        return hit;
      };
      const short = { x_to_m: 'a', m_to_y: 'b', x_to_y: 'c' } as const;
      const spec = processSchema.parse({ x: find(a.x), y: find(a.y), m: (a.mediators ?? []).map(find), w: a.w ? find(a.w) : undefined, covariates: (a.covariates ?? []).map(find), on: a.moderated_paths ? a.moderated_paths.map((k) => short[k as keyof typeof short]) : a.mediators?.length ? ['a'] : ['c'], center: a.center ?? true, robust: a.robust ?? false, boot: a.resamples ?? 5000 });
      const r = runProcess(p, spec);
      store.change(id, { set: { options: { ...p.options, process: spec } } });
      const f = (s: { b: number; se: number; p: number; lo: number; hi: number }) => ({ b: r3(s.b), se: r3(s.se), p: rp(s.p), ci: [r3(s.lo), r3(s.hi)] });
      const place = (q: { w: number | null; label: string | null }) => (q.w === null ? {} : { w: r3(q.w), ...(q.label !== 'value' ? { level: q.label === 'low' ? '-1 SD' : q.label === 'high' ? '+1 SD' : 'mean' } : {}) });
      return {
        n: r.n, rows_dropped: r.dropped || undefined,
        reading: processText(r, 'en'),
        equations: r.equations.map((e) => ({ outcome: e.outcome, r2: r3(e.r2), coefficients: e.coefs.map((c) => ({ name: c.name || '(constant)', ...f(c) })), ...(e.added.length ? { interactions_add: e.added.map((x) => ({ term: x.term, delta_r2: r3(x.dr2, 4), p: rp(x.p) })) } : {}) })),
        ...(r.moderation.length ? { simple_slopes: r.moderation.map((m) => ({ path: pathName(m), slopes: m.slopes.map((s) => ({ ...place(s), ...f(s) })), johnson_neyman_boundaries: m.jn.map((q) => r3(q.w)) })) } : {}),
        ...(r.indirect.length ? { indirect: r.indirect.map((q) => ({ via: q.via || 'total', ...place(q), estimate: r3(q.est, 4), boot_ci: [r3(q.lo, 4), r3(q.hi, 4)] })), index_of_moderated_mediation: r.index.length ? r.index.map((q) => ({ via: q.via, kind: q.kind, estimate: r3(q.est, 4), boot_ci: [r3(q.lo, 4), r3(q.hi, 4)] })) : undefined } : {}),
      };
    }),
  );

  server.registerTool(
    'export',
    {
      description: 'Save a file to the export folder (Downloads by default) and return its path: docx (report and tables), xlsx (all tables), report-txt, syntax (lavaan), r (an R script that reproduces the analysis), svg (the path diagram), project, process-docx and process-xlsx (the last moderation analysis).',
      inputSchema: { project, model, kind: z.enum(EXPORT_KINDS as [string, ...string[]]), language: z.enum(['en', 'zh']).optional(), group: z.string().optional().describe('docx, xlsx: also include the comparison of groups by this column (invariance and paths)') },
    },
    wrap(({ project, model, kind, language, group }: { project: string; model?: string; kind: string; language?: 'en' | 'zh'; group?: string }) => {
      const { id, p } = open(project);
      const m = (kind === 'project' || kind.startsWith('process')) && !p.models.length ? emptyProject().models[0] : findModel(p, model);
      const analysis = kind.startsWith('process') ? (p.options.process ? runProcess(p, p.options.process) : undefined) : undefined;
      const need = ['docx', 'xlsx', 'report-txt', 'svg'].includes(kind);
      let result: Result | undefined;
      try {
        result = need ? run(id, p, m) : undefined;
      } catch (e) {
        if (kind !== 'svg') throw e;
      }
      const f = makeExport(p, m, kind as (typeof EXPORT_KINDS)[number], { lang: language ?? 'en', result, process: analysis, ...(group && need && kind !== 'svg' ? { ...(m.edges.some((e) => e.kind === 'load') ? { invariance: invariance(p, m, group) } : {}), ...(m.edges.some((e) => e.kind === 'reg' && e.fixed === undefined) ? { paths: comparePaths(p, m, group) } : {}) } : {}) });
      const s = saveFile(f.fileName, f.data);
      return { saved: s.path, ...(kind === 'docx' ? { note: 'The Word file made here has no picture; exporting from the app adds the path diagram.' } : {}) };
    }),
  );
  return server;
}
