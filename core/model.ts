// Project format of Semsmith (.semsmith, JSON) and the changes that can be applied to it.
import { z } from 'zod';
import { processSchema } from './processSpec.ts';

export const APP_VERSION = '0.3.0';
export const FILE_EXT = '.semsmith';

/** An error whose message is meant for the user (English and Chinese). */
export class UserError extends Error {
  zh?: string;
  status?: number;
  constructor(message: string, zh?: string) {
    super(message);
    this.zh = zh;
  }
}

// ---------- Data ----------

const columnSchema = z.object({
  name: z.string().min(1).max(200),
  /** Numbers, or labels for text columns; null = missing. */
  values: z.array(z.union([z.number(), z.string(), z.null()])),
  /** Value labels (from SPSS), e.g. {"1": "Female"} */
  labels: z.record(z.string(), z.string()).optional(),
  /** A reverse-scored copy of another column */
  reverse: z.object({ of: z.string(), low: z.number(), high: z.number() }).optional(),
});
export type Column = z.infer<typeof columnSchema>;

const rawDataSchema = z.object({
  kind: z.literal('raw'),
  source: z.string().max(500).default(''),
  columns: z.array(columnSchema).max(2000),
  /** Numbers that mean "missing" (e.g. -99, 999). */
  missingCodes: z.array(z.number()).max(20).default([]),
  /** Single values corrected by hand; the columns already hold the new value */
  edits: z.array(z.object({ row: z.number().int().min(0), column: z.string(), from: z.union([z.number(), z.string(), z.null()]), to: z.union([z.number(), z.string(), z.null()]) })).max(5000).optional(),
});
const covDataSchema = z.object({
  kind: z.literal('cov'),
  source: z.string().max(500).default(''),
  names: z.array(z.string().min(1)).min(1).max(300),
  /** Covariance matrix computed with N − 1. */
  cov: z.array(z.array(z.number())),
  means: z.array(z.number()).optional(),
  n: z.number().int().min(3),
});
export const dataSchema = z.discriminatedUnion('kind', [rawDataSchema, covDataSchema]);
export type Data = z.infer<typeof dataSchema>;
export type RawData = z.infer<typeof rawDataSchema>;
export type CovData = z.infer<typeof covDataSchema>;

// ---------- Model (a path diagram) ----------

const id = z.string().min(1).max(64);
export const nodeSchema = z.object({
  id,
  name: z.string().min(1).max(200),
  kind: z.enum(['latent', 'observed']),
  x: z.number(),
  y: z.number(),
  /** Variance (exogenous) or residual variance: fixed at a value, or shared through a label. */
  varFixed: z.number().optional(),
  varLabel: z.string().max(60).optional(),
});
export type Node = z.infer<typeof nodeSchema>;

export const edgeSchema = z.object({
  id,
  /** load: factor → indicator; reg: predictor → outcome; cov: covariance (between residuals for outcomes) */
  kind: z.enum(['load', 'reg', 'cov']),
  from: id,
  to: id,
  fixed: z.number().optional(),
  /** Same label = equal parameters; can be used in defined parameters. */
  label: z.string().max(60).optional(),
});
export type Edge = z.infer<typeof edgeSchema>;

export const definedSchema = z.object({ id, name: z.string().min(1).max(60), expr: z.string().min(1).max(500) });
export type Defined = z.infer<typeof definedSchema>;

export const modelSchema = z.object({
  id,
  name: z.string().min(1).max(200),
  nodes: z.array(nodeSchema).max(400).default([]),
  edges: z.array(edgeSchema).max(3000).default([]),
  defined: z.array(definedSchema).max(100).default([]),
  /** Predictors and exogenous factors covary unless a covariance is fixed. */
  autoCov: z.boolean().default(true),
  notes: z.string().max(20000).default(''),
  createdBy: z.string().max(100).optional(),
});
export type Model = z.infer<typeof modelSchema>;

export const optionsSchema = z.object({
  /** ml: normal-theory; mlm: robust standard errors and Satorra–Bentler scaled χ²; fiml: uses incomplete rows; wlsmv: ordinal items */
  estimator: z.enum(['ml', 'mlm', 'fiml', 'wlsmv']).default('ml'),
  /** WLSMV: variables whose kind was chosen by hand. The others are ordinal when they hold few whole numbers. */
  measure: z.record(z.string(), z.enum(['ordinal', 'continuous'])).optional(),
  /** normal: N (lavaan, Mplus); wishart: N − 1 (Amos, LISREL, EQS) */
  likelihood: z.enum(['normal', 'wishart']).default('normal'),
  /** How factors get their scale when nothing is fixed. */
  scale: z.enum(['marker', 'variance']).default('marker'),
  bootstrap: z.number().int().min(0).max(20000).default(0),
  seed: z.number().int().min(1).max(2147483646).default(20260101),
  ciLevel: z.number().min(0.5).max(0.999).default(0.95),
  /** Only rows where this column has this value (one group). */
  filter: z.object({ column: z.string(), value: z.union([z.string(), z.number()]) }).optional(),
  /** Rows (from 0) left out by hand, for example impossible answers. */
  omit: z.array(z.number().int().min(0)).max(1000).optional(),
  /** Column that defines groups for the invariance test. */
  group: z.string().optional(),
  /** Group the others are compared with */
  refGroup: z.string().optional(),
  /** Moderation and moderated mediation (page “Moderation”) */
  process: processSchema.optional(),
});
export type Options = z.infer<typeof optionsSchema>;

export const projectSchema = z.object({
  app: z.literal('semsmith'),
  format: z.number().int().default(1),
  version: z.string().default(APP_VERSION),
  name: z.string().min(1).max(200),
  notes: z.string().max(100000).default(''),
  data: dataSchema.nullable().default(null),
  models: z.array(modelSchema).max(100).default([]),
  options: optionsSchema.prefault({}),
});
export type Project = z.infer<typeof projectSchema>;

export const newId = () => crypto.randomUUID().slice(0, 13);

export function emptyModel(name = 'Model 1'): Model {
  return { id: newId(), name, nodes: [], edges: [], defined: [], autoCov: true, notes: '' };
}

export function emptyProject(name = 'New project', modelName = 'Model 1'): Project {
  return { app: 'semsmith', format: 1, version: APP_VERSION, name, notes: '', data: null, models: [emptyModel(modelName)], options: optionsSchema.parse({}) };
}

/** Drop edges to missing nodes and duplicate ids, so a damaged file still opens. */
export function repairModel(m: Model): Model {
  const seen = new Set<string>();
  const nodes = m.nodes.filter((n) => !seen.has(n.id) && seen.add(n.id));
  const eseen = new Set<string>();
  const edges = m.edges.filter((e) => seen.has(e.from) && seen.has(e.to) && e.from !== e.to && !eseen.has(e.id) && eseen.add(e.id));
  // A label that starts with a digit cannot be written as syntax
  const odd = edges.some((e) => e.label && /^\d/.test(e.label));
  const fixed = odd ? edges.map((e) => (e.label && /^\d/.test(e.label) ? { ...e, label: `p${e.label}` } : e)) : edges;
  return nodes.length === m.nodes.length && edges.length === m.edges.length && !odd ? m : { ...m, nodes, edges: fixed };
}

const badCov = (d: CovData) => d.cov.length !== d.names.length || d.cov.some((r) => r.length !== d.names.length);

export function parseProject(raw: unknown): Project {
  if (raw && typeof raw === 'object' && (raw as any).app && (raw as any).app !== 'semsmith') throw new UserError('This is not a Semsmith project.', '这不是 Semsmith 项目。');
  if (raw && typeof raw === 'object' && Number((raw as any).format) > 1) throw new UserError('This project was made with a newer version of Semsmith.', '这个项目由更新版本的 Semsmith 创建。');
  const r = projectSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new UserError(`The project is not valid (${i?.path.join('.')}: ${i?.message}).`, `项目内容无效（${i?.path.join('.')}：${i?.message}）。`);
  }
  const p = r.data;
  if (p.data?.kind === 'raw') {
    const n = p.data.columns[0]?.values.length ?? 0;
    if (p.data.columns.some((c) => c.values.length !== n)) throw new UserError('The data columns have different lengths.', '数据各列的长度不一致。');
  }
  if (p.data?.kind === 'cov' && badCov(p.data)) throw new UserError('The covariance matrix does not match the variable names.', '协方差矩阵和变量名数量不一致。');
  return { ...p, models: p.models.map(repairModel) };
}

// ---------- Changes ----------

export const changeSchema = z.object({
  set: z
    .object({ name: z.string().min(1).max(200), notes: z.string().max(100000), data: dataSchema.nullable(), options: optionsSchema, order: z.array(id) })
    .partial()
    .optional(),
  upsert: z.array(modelSchema).optional(),
  remove: z.array(id).optional(),
});
export type Change = z.infer<typeof changeSchema>;

export const isEmptyChange = (c: Change) => !(c.set && Object.keys(c.set).length) && !c.upsert?.length && !c.remove?.length;

/** Apply a change; returns the new project and the change that undoes it. */
export function applyChange(p: Project, c: Change): { project: Project; inverse: Change } {
  const next: Project = { ...p };
  const inverse: Change = {};
  if (c.set) {
    const back: NonNullable<Change['set']> = {};
    if (c.set.name !== undefined) (back.name = p.name), (next.name = c.set.name);
    if (c.set.notes !== undefined) (back.notes = p.notes), (next.notes = c.set.notes);
    if (c.set.data !== undefined) (back.data = p.data), (next.data = c.set.data);
    if (c.set.options !== undefined) (back.options = p.options), (next.options = c.set.options);
    inverse.set = back;
  }
  let models = p.models;
  if (c.upsert?.length || c.remove?.length) {
    const rm = new Set(c.remove ?? []);
    const up = new Map((c.upsert ?? []).map((m) => [m.id, m]));
    const undoUp: Model[] = [];
    const undoRm: string[] = [];
    for (const m of p.models) if (rm.has(m.id) || up.has(m.id)) undoUp.push(m);
    for (const k of up.keys()) if (!p.models.some((m) => m.id === k)) undoRm.push(k);
    models = p.models.filter((m) => !rm.has(m.id)).map((m) => up.get(m.id) ?? m);
    for (const m of up.values()) if (!models.some((x) => x.id === m.id) && !rm.has(m.id)) models.push(m);
    if (undoUp.length) inverse.upsert = undoUp;
    if (undoRm.length) inverse.remove = undoRm;
    if (rm.size) inverse.set = { ...inverse.set, order: p.models.map((m) => m.id) };
  }
  if (c.set?.order) {
    const pos = new Map(c.set.order.map((k, i) => [k, i]));
    if (!inverse.set?.order) inverse.set = { ...inverse.set, order: models.map((m) => m.id) };
    models = [...models].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  }
  next.models = models.map(repairModel);
  return { project: next, inverse };
}

// ---------- Lookups ----------

export const nodeByName = (m: Model, name: string) => m.nodes.find((n) => n.name === name) ?? m.nodes.find((n) => n.name.toLowerCase() === name.trim().toLowerCase());

/** Nodes with an incoming arrow. */
export function endogenous(m: Model): Set<string> {
  return new Set(m.edges.filter((e) => e.kind !== 'cov').map((e) => e.to));
}

/** Observed variables that are measured by a factor and play no other role in the arrows. */
export function indicatorIds(m: Model): Set<string> {
  const out = new Set<string>();
  const kinds = new Map(m.nodes.map((n) => [n.id, n.kind]));
  for (const e of m.edges) if (e.kind === 'load' && kinds.get(e.to) === 'observed') out.add(e.to);
  for (const e of m.edges) if (e.kind === 'reg') out.delete(e.from);
  return out;
}

export function findModel(p: Project, ref?: string): Model {
  if (!p.models.length) throw new UserError('The project has no model yet.', '项目里还没有模型。');
  if (ref === undefined || ref === '') return p.models[p.models.length - 1];
  const m = p.models.find((x) => x.id === ref) ?? p.models.find((x) => x.name === ref) ?? p.models.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
  if (!m) throw new UserError(`No model named “${ref}”. Models: ${p.models.map((x) => x.name).join(', ')}.`, `没有叫“${ref}”的模型。现有模型：${p.models.map((x) => x.name).join('、')}。`);
  return m;
}
