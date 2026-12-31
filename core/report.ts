// Results as text and tables for a paper, in English or Chinese, and an R (lavaan) script that reproduces the analysis.
import { APP_VERSION, indicatorIds, type Edge, type Model, type Options, type Project } from './model.ts';
import { ordinalNames, type Effect, type Estimate, type FitIndices, type Result } from './results.ts';
import { meansComparable, measurementPart, type Invariance } from './invariance.ts';
import type { PathComparison } from './groups.ts';
import { usableResult, type Compared } from './compare.ts';
import { NAME, writeSyntax } from './syntax.ts';
import { verdicts } from './verdict.ts';

export { verdicts, type Verdict } from './verdict.ts';

export type Lang = 'en' | 'zh';
export interface Table {
  title: string;
  rows: string[][];
  note?: string;
  /** Short name for an Excel sheet */
  sheet?: string;
}

export const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : (v < 0 && Number(Math.abs(v).toFixed(d)) !== 0 ? '−' : '') + Math.abs(v).toFixed(d));
/** Values that cannot exceed 1 are written without the leading zero (APA). */
export const num1 = (v: number | null | undefined, d = 2) => num(v, d).replace(/^(−?)0\./, '$1.');
export const pText = (p: number | null | undefined) => (p === null || p === undefined ? '–' : p < 0.001 ? '< .001' : num1(p, 3));
const pEq = (p: number | null) => (p === null ? '' : p < 0.001 ? 'p < .001' : `p = ${num1(p, 3)}`);

export function fitSentence(r: Result, lang: Lang): string {
  const f = r.fit;
  const s = f.scaled;
  if (f.df === 0) return lang === 'zh' ? '模型为饱和模型（自由度为 0），无法检验拟合。' : 'The model is saturated (df = 0), so its fit cannot be tested.';
  const X = s ? s.chisq : f.chisq;
  const p = s ? s.p : f.p;
  const c = s ? s.cfi : f.cfi;
  const t = s ? s.tli : f.tli;
  const m = s ? s.rmsea : f.rmsea;
  const lo = s ? s.rmseaLo : f.rmseaLo;
  const hi = s ? s.rmseaHi : f.rmseaHi;
  const chi = s && s.shift === undefined ? 'SBχ²' : 'χ²';
  const core = `${chi}(${f.df}${lang === 'zh' ? '' : `, N = ${f.n}`}) = ${num(X, 2)}, ${pEq(p)}, CFI = ${num1(c, 3)}, TLI = ${num1(t, 3)}, RMSEA = ${num1(m, 3)}, 90% CI [${num1(lo, 3)}, ${num1(hi, 3)}], SRMR = ${num1(f.srmr, 3)}`;
  if (lang === 'zh') return `模型拟合指标为：${core.replace(/, /g, '，').replace(/\[(.+?)，(.+?)\]/, '[$1, $2]')}。`;
  return `The model fit was ${core}.`;
}

const estimatorText = (r: Result, o: Options, lang: Lang) => {
  const zh = lang === 'zh';
  if (r.estimator === 'mlm') return zh ? '稳健最大似然法（Satorra–Bentler 校正 χ² 和稳健标准误）' : 'robust maximum likelihood (Satorra–Bentler scaled χ² and robust standard errors)';
  if (r.estimator === 'fiml') return zh ? '全信息最大似然法（FIML），利用所有不完整的个案' : 'full information maximum likelihood (FIML), which uses incomplete cases';
  if (r.estimator === 'wlsmv') return zh ? '加权最小二乘法（WLSMV：基于多分格相关的对角加权最小二乘，均值与方差调整的 χ² 和稳健标准误）' : 'the WLSMV estimator (diagonally weighted least squares on polychoric correlations, with a mean- and variance-adjusted χ² and robust standard errors)';
  void o;
  return zh ? '最大似然法' : 'maximum likelihood';
};

/** A methods and results paragraph with the numbers filled in. */
export function reportText(p: Pick<Project, 'options' | 'data'>, m: Model, r: Result, lang: Lang): string {
  const zh = lang === 'zh';
  const out: string[] = [];
  // Fit, measurement, paths and indirect effects are separate paragraphs
  const para = () => out.length && out[out.length - 1] !== '\n\n' && out.push('\n\n');
  const o = p.options;
  const lat = m.nodes.filter((n) => n.kind === 'latent').length;
  const reg = m.edges.some((e) => e.kind === 'reg');
  const kind = zh ? (lat ? (reg ? '结构方程模型' : '验证性因子分析') : '路径分析') : lat ? (reg ? 'structural equation model' : 'confirmatory factor analysis') : 'path analysis';
  if (!r.converged || r.notes.some((n) => n.code === 'unidentified')) return zh ? '这个模型没有得到可用的解（未收敛或不可识别），不能写进论文。请先修改模型。' : 'This model has no usable solution (it did not converge or is not identified), so there is nothing to report. Revise the model first.';
  out.push(
    zh
      ? `使用 Semsmith ${APP_VERSION} ${lat ? (reg ? '建立结构方程模型' : '进行验证性因子分析') : '进行路径分析'}，采用${estimatorText(r, o, lang)}估计（N = ${r.n}${r.filter ? `，仅 ${r.filter}` : ''}${r.dropped ? `，另有 ${r.dropped} 行因缺失值未纳入` : ''}${r.omitted ? `，剔除 ${r.omitted} 行异常数据【请注明原因】` : ''}）。${fitSentence(r, lang)}`
      : `We fitted a ${kind} in Semsmith ${APP_VERSION} using ${estimatorText(r, o, lang)} (N = ${r.n}${r.filter ? `; only rows with ${r.filter}` : ''}${r.dropped ? `; ${r.dropped} rows with missing values were excluded` : ''}${r.omitted ? `; ${r.omitted} unusual ${r.omitted > 1 ? 'rows were' : 'row was'} left out [give the reason]` : ''}). ${fitSentence(r, lang)}`,
  );
  // What was done to the data and which constraints were set
  const did: string[] = [];
  if (r.ordinal) {
    const q = r.ordinal;
    const k = q.variables.map((v) => v.categories.length);
    const range = Math.min(...k) === Math.max(...k) ? String(k[0]) : `${Math.min(...k)}–${Math.max(...k)}`;
    const list = (x: string[]) => (x.length > 12 ? `${x.length} ${zh ? '个变量' : 'variables'}` : x.join(zh ? '、' : ', '));
    did.push(zh ? `${list(q.variables.map((v) => v.name))} 按有序变量处理（${range} 个选项）${q.continuous.length ? `，${list(q.continuous)} 按连续变量处理` : ''}` : `${list(q.variables.map((v) => v.name))} ${q.variables.length > 1 ? 'were' : 'was'} treated as ordinal (${range} categories)${q.continuous.length ? `, ${list(q.continuous)} as continuous` : ''}`);
  }
  if (p.data?.kind === 'raw') {
    const codes = p.data.missingCodes;
    if (codes.length) did.push(zh ? `数值 ${codes.join('、')} 按缺失处理` : `${codes.length > 1 ? 'The values' : 'The value'} ${codes.join(', ')} ${codes.length > 1 ? 'were' : 'was'} treated as missing`);
    const names = new Set(m.nodes.map((n) => n.name));
    const rv = p.data.columns.filter((c) => c.reverse && names.has(c.name)).map((c) => c.reverse!.of);
    if (rv.length) did.push(zh ? `${rv.join('、')} 已反向计分` : `${rv.join(', ')} ${rv.length > 1 ? 'were' : 'was'} reverse-scored`);
    const ed = p.data.edits?.length ?? 0;
    if (ed) did.push(zh ? `手工更正了 ${ed} 个数值【请说明】` : `${ed} value${ed > 1 ? 's were' : ' was'} corrected by hand [explain]`);
  }
  const byLabel = new Map<string, number>();
  for (const e of m.edges) if (e.label && e.fixed === undefined) byLabel.set(e.label, (byLabel.get(e.label) ?? 0) + 1);
  const eq = [...byLabel].filter(([, n]) => n > 1).map(([l]) => l);
  const nm = new Map(m.nodes.map((n) => [n.id, n.name]));
  for (const l of eq) did.push(zh ? `${m.edges.filter((e) => e.label === l).map((e) => `${nm.get(e.from)} → ${nm.get(e.to)}`).join('、')} 设为相等` : `the parameters ${m.edges.filter((e) => e.label === l).map((e) => `${nm.get(e.from)} → ${nm.get(e.to)}`).join(' and ')} were held equal`);
  if (did.length) out.push(zh ? `${did.join('；')}。` : `${did.join('; ').replace(/^./, (c) => c.toUpperCase())}.`);
  const v = verdicts(r.fit).filter((x) => x.key !== 'chisqDf');
  if (v.length) {
    const label = (k: string) => k.toUpperCase();
    const poor = v.filter((x) => x.level === 'poor').map((x) => label(x.key));
    const mid = v.filter((x) => x.level === 'ok').map((x) => label(x.key));
    out.push(
      poor.length
        ? zh ? `按常用标准，${poor.join('、')} 未达到可接受水平，模型拟合不理想，下面的路径应谨慎解读。` : `By the usual cut-offs, ${poor.join(', ')} ${poor.length > 1 ? 'were' : 'was'} not acceptable, so the fit was unsatisfactory and the paths below should be read with caution.`
        : mid.length
          ? zh ? `按常用标准，拟合可以接受（${mid.join('、')} 未达到良好水平）。` : `By the usual cut-offs the fit was acceptable (${mid.join(', ')} fell short of good).`
          : zh ? '按常用标准，模型拟合良好。' : 'By the usual cut-offs the fit was good.',
    );
  }
  const bad = r.notes.filter((n) => n.code === 'heywood' || n.code === 'latentnpd' || n.code === 'codes');
  for (const b of bad) out.push(zh ? `注意：${b.zh}` : `Note: ${b.en}`);
  const loads = r.estimates.filter((e) => e.role === 'loading' && e.std !== null);
  para();
  if (loads.length) {
    const rev = r.reliability.flatMap((x) => (x.items.length > 2 ? x.reversed : []));
    const s = loads.map((e) => (rev.includes(e.rhs) ? Math.abs(e.std!) : e.std!));
    const lo = Math.min(...s);
    const hi = Math.max(...s);
    const free = loads.filter((e) => e.free && e.p !== null);
    const sig = free.every((e) => e.p! < 0.001) ? (zh ? '，均显著（p < .001）' : ', all p < .001') : free.every((e) => e.p! < 0.05) ? (zh ? '，均显著（p < .05）' : ', all p < .05') : '';
    out.push(zh ? `标准化因子载荷在 ${num1(lo)} 到 ${num1(hi)} 之间${free.length ? sig : ''}。` : `Standardised loadings ranged from ${num1(lo)} to ${num1(hi)}${free.length ? sig : ''}.`);
  }
  const rv = r.reliability.filter((x) => x.reversed.length && x.items.length > 2);
  if (rv.length) out.push(zh ? `${rv.map((x) => x.reversed.join('、')).join('、')} 的载荷为负（反向题），此处按绝对值报告。` : `${rv.map((x) => x.reversed.join(', ')).join(', ')} loaded negatively (reverse-worded) and ${rv.flatMap((x) => x.reversed).length > 1 ? 'are' : 'is'} given here as an absolute value.`);
  const weak = loads.filter((e) => Math.abs(e.std!) < 0.5);
  if (weak.length) out.push(zh ? `${weak.map((e) => `${e.rhs}（${num1(e.std)}）`).join('、')} 的载荷低于 .50。` : `${weak.map((e) => `${e.rhs} (${num1(e.std)})`).join(', ')} loaded below .50.`);
  const rel = r.reliability.filter((x) => x.cr !== null);
  if (rel.length) out.push(zh ? `组合信度（CR）为 ${rel.map((x) => `${x.factor} ${num1(x.cr)}`).join('、')}；平均方差提取量（AVE）为 ${rel.map((x) => `${x.factor} ${num1(x.ave)}`).join('、')}。` : `Composite reliability was ${rel.map((x) => `${num1(x.cr)} for ${x.factor}`).join(', ')}; average variance extracted was ${rel.map((x) => `${num1(x.ave)} for ${x.factor}`).join(', ')}.`);
  const regs = r.estimates.filter((e) => e.role === 'regression' && e.free);
  para();
  if (regs.length) {
    const one = (e: Estimate) => `${e.rhs} → ${e.lhs}: β = ${num1(e.std)}, B = ${num(e.est, 2)}, SE = ${num(e.se, 2)}, ${pEq(e.p)}`;
    out.push(zh ? `结构路径：${regs.map(one).join('；')}。` : `Structural paths: ${regs.map(one).join('; ')}.`);
  }
  // R² has no clear meaning in a feedback loop
  const struct = r.notes.some((n) => n.code === 'loop') ? [] : r.r2.filter((x) => regs.some((e) => e.lhs === x.name));
  if (struct.length) out.push(zh ? `解释的方差：${struct.map((x) => `${x.name} R² = ${num1(x.r2)}`).join('，')}。` : `Variance explained: ${struct.map((x) => `${x.name} R² = ${num1(x.r2)}`).join(', ')}.`);
  const spec = r.effects.filter((e) => e.kind === 'specific' && e.path!.length > 2);
  const def = r.effects.filter((e) => e.kind === 'defined');
  // Total indirect effects where there are several routes
  const total = r.effects.filter((e) => e.kind === 'indirect' && spec.filter((q) => q.from === e.from && q.to === e.to).length > 1);
  const eff = [...spec.slice(0, 12), ...total.slice(0, 8), ...def];
  para();
  if (eff.length) {
    const lvl = Math.round(r.ciLevel * 100);
    const one = (e: Effect) => {
      const iv = e.boot ? `[${num(e.boot.lo, 3)}, ${num(e.boot.hi, 3)}]` : `[${num(e.lo, 3)}, ${num(e.hi, 3)}]`;
      return `${e.kind === 'defined' ? e.path![0] : e.kind === 'indirect' ? (zh ? `${e.from} → ${e.to} 间接合计` : `${e.from} → ${e.to} in total`) : e.path!.join(' → ')} = ${num(e.est, 3)}, ${lvl}% CI ${iv}`;
    };
    const how = r.bootstrap ? (zh ? `偏差校正的自助法区间，${r.bootstrap.used} 次重复抽样` : `bias-corrected bootstrap intervals, ${r.bootstrap.used} resamples`) : p.data?.kind === 'cov' ? (zh ? 'Delta 法（正态近似）区间；自助法需要原始数据' : 'delta-method (normal) intervals; bootstrap intervals would need the raw data') : zh ? 'Delta 法（正态近似）区间；间接效应建议改用自助法' : 'delta-method (normal) intervals; bootstrap intervals are preferable for indirect effects';
    out.push(zh ? `间接效应${def.length ? '与自定义参数' : ''}（非标准化；${how}）：${eff.map(one).join('；')}。` : `Indirect effects${def.length ? ' and defined parameters' : ''} (unstandardised; ${how}): ${eff.map(one).join('; ')}.`);
    const clear = spec.slice(0, 12).filter((e) => { const [a, b] = e.boot ? [e.boot.lo, e.boot.hi] : [e.lo, e.hi]; return a !== null && b !== null && a * b > 0; });
    const not = spec.slice(0, 12).filter((e) => !clear.includes(e));
    const path = (e: Effect) => e.path!.join(' → ');
    if (clear.length) out.push(zh ? `${clear.map(path).join('；')} 的间接效应显著（区间不包含 0）。` : `The indirect ${clear.length > 1 ? 'effects' : 'effect'} ${clear.map(path).join('; ')} ${clear.length > 1 ? 'were' : 'was'} significant (the interval excludes 0).`);
    if (not.length) out.push(zh ? `${not.map(path).join('；')} 的间接效应不显著（区间包含 0）。` : `The indirect ${not.length > 1 ? 'effects' : 'effect'} ${not.map(path).join('; ')} ${not.length > 1 ? 'were' : 'was'} not significant (the interval includes 0).`);
  }
  return out.join(zh ? '' : ' ').replace(/ *\n\n */g, '\n\n').trim();
}

export function tables(r: Result, lang: Lang): Table[] {
  const zh = lang === 'zh';
  const T = (en: string, z: string) => (zh ? z : en);
  const out: Table[] = [];
  const f = r.fit;
  const s = f.scaled;
  const lvl = `${Math.round(r.ciLevel * 100)}% CI`;
  const boot = !!r.bootstrap;
  const iv = (lo: number | null | undefined, hi: number | null | undefined, d = 3) => (lo === null || lo === undefined || !Number.isFinite(lo) ? '–' : `[${num(lo, d)}, ${num(hi, d)}]`);
  if (f.df > 0) {
    const head = ['χ²', 'df', 'p', 'χ²/df', 'CFI', 'TLI', 'RMSEA', '90% CI', 'SRMR', 'AIC', 'BIC'];
    const row = (X: number, p: number | null, c: number | null, t: number | null, m: number | null, lo: number | null, hi: number | null) => [num(X), String(f.df), pText(p), num(X / f.df, 2), num1(c, 3), num1(t, 3), num1(m, 3), `[${num1(lo, 3)}, ${num1(hi, 3)}]`, num1(f.srmr, 3), num(f.aic, 1), num(f.bic, 1)];
    if (s?.shift !== undefined) out.push({
      title: T('Model fit', '模型拟合'),
      // No likelihood, so no AIC and BIC
      rows: [head.slice(0, 9), row(s.chisq, s.p, s.cfi, s.tli, s.rmsea, s.rmseaLo, s.rmseaHi).slice(0, 9)],
      note: T(`N = ${f.n}. WLSMV: χ² is mean- and variance-adjusted (scaling factor ${num(s.factor)}, shift ${num(s.shift)}); CFI, TLI and RMSEA are calculated from it. To compare nested models use “Compare models”: the two χ² must not be subtracted.`, `N = ${f.n}。WLSMV：χ² 经过均值与方差调整（校正因子 ${num(s.factor)}，平移量 ${num(s.shift)}），CFI、TLI、RMSEA 由它算出。要比较嵌套模型请用“模型比较”，两个 χ² 不能直接相减。`),
    });
    else out.push({
      title: T('Model fit', '模型拟合'),
      rows: s ? [['', ...head], [T('ML', 'ML'), ...row(f.chisq, f.p, f.cfi, f.tli, f.rmsea, f.rmseaLo, f.rmseaHi)], [T('Robust (Satorra–Bentler)', '稳健（Satorra–Bentler）'), ...row(s.chisq, s.p, s.cfi, s.tli, s.rmsea, s.rmseaLo, s.rmseaHi)]] : [head, row(f.chisq, f.p, f.cfi, f.tli, f.rmsea, f.rmseaLo, f.rmseaHi)],
      note: `N = ${f.n}${s ? T(`; scaling factor = ${num(s.factor)}`, `；校正因子 = ${num(s.factor)}`) : ''}`,
    });
  }
  const load = r.estimates.filter((e) => e.role === 'loading');
  if (load.length) {
    const rel = new Map(r.reliability.map((x) => [x.factor, x]));
    let last = '';
    out.push({
      title: T('Measurement model', '测量模型'),
      rows: [
        [T('Factor', '潜变量'), T('Indicator', '指标'), T('Std. loading', '标准化载荷'), T('Loading', '载荷'), 'SE', 'z', 'p', r.ordinal ? T('Ordinal α', '有序 α') : "Cronbach's α", 'CR', 'AVE'],
        ...load.map((e) => {
          const first = e.lhs !== last;
          last = e.lhs;
          const x = first ? rel.get(e.lhs) : undefined;
          return [first ? e.lhs : '', e.rhs, num1(e.std, 3), num(e.est) + (e.free ? '' : T(' (fixed)', '（固定）')), num(e.se), num(e.z, 2), e.free ? pText(e.p) : '–', x ? num1(x.alpha, 3) : '', x ? num1(x.cr, 3) : '', x ? num1(x.ave, 3) : ''];
        }),
      ],
      ...(load.some((e) => !e.free && e.est === 1) || r.ordinal ? { note: [...(load.some((e) => !e.free && e.est === 1) ? [T('(fixed): held at 1 to give the factor its scale, so it has no test. Its standardised loading is estimated like the others.', '（固定）：固定为 1 以确定潜变量的单位，因此没有显著性检验；其标准化载荷照常估计。')] : []), ...(r.ordinal ? [T('α, CR and AVE describe the latent responses behind the ordinal answers (α from the polychoric correlations, “ordinal alpha”); a sum score of the raw answers is usually less reliable.', 'α、CR、AVE 描述的是有序回答背后的潜在反应（α 由多分格相关计算，即“有序 α”）；直接把原始分相加得到的量表分，信度通常更低。')] : [])].join(' ') } : {}),
    });
  }
  const reg = r.estimates.filter((e) => e.role === 'regression');
  if (reg.length)
    out.push({
      title: T('Structural paths', '结构路径'),
      rows: [
        [T('Path', '路径'), 'β', 'B', 'SE', 'z', 'p', lvl, ...(boot ? [T(`Bootstrap ${lvl}`, `自助法 ${lvl}`)] : [])],
        ...reg.map((e) => [`${e.rhs} → ${e.lhs}`, num1(e.std, 3), num(e.est), num(e.se), num(e.z, 2), e.free ? pText(e.p) : '–', iv(e.lo, e.hi), ...(boot ? [iv(e.boot?.lo, e.boot?.hi)] : [])]),
      ],
    });
  const eff = r.effects;
  if (eff.length) {
    // One block for each pair: total, direct, indirect, then the single routes
    const order = { total: 0, direct: 1, indirect: 2, specific: 3, defined: 4 };
    const pairs = [...new Set(eff.map((e) => (e.kind === 'defined' ? `=${e.key}` : `${e.from}>${e.to}`)))];
    const via = (e: Effect) => T(`via ${e.path!.slice(1, -1).join(' → ')}`, `经 ${e.path!.slice(1, -1).join(' → ')}`);
    const rows = pairs.flatMap((k) => {
      const all = eff.filter((e) => (e.kind === 'defined' ? `=${e.key}` : `${e.from}>${e.to}`) === k).sort((x, y) => order[x.kind] - order[y.kind]);
      const routes = all.filter((e) => e.kind === 'specific' && e.path!.length > 2);
      return all
        .filter((e) => e.kind !== 'specific' || (routes.length > 1 && e.path!.length > 2))
        .map((e, i) => {
          const what = e.kind === 'defined' ? T('Defined', '自定义') : e.kind === 'total' ? T('Total', '总效应') : e.kind === 'direct' ? T('Direct', '直接') : e.kind === 'specific' ? `– ${via(e)}` : routes.length === 1 ? T(`Indirect ${via(routes[0])}`, `间接（${via(routes[0])}）`) : T('Indirect, total', '间接合计');
          return [i ? '' : e.kind === 'defined' ? `${e.path![0]} = ${e.expr}` : `${e.from} → ${e.to}`, what, num(e.std), num(e.est), num(e.se), pText(e.p), iv(e.lo, e.hi), ...(boot ? [iv(e.boot?.lo, e.boot?.hi), pText(e.boot?.p)] : [])];
        });
    });
    out.push({
      title: T('Direct, indirect and total effects', '直接、间接与总效应'),
      sheet: T('Effects', '效应'),
      rows: [[T('Path', '路径'), T('Effect', '效应'), T('Std.', '标准化'), T('Estimate', '估计值'), 'SE', 'p', lvl, ...(boot ? [T(`Bootstrap ${lvl}`, `自助法 ${lvl}`), T('Bootstrap p', '自助法 p')] : [])], ...rows],
      ...(boot ? { note: T(`Bias-corrected bootstrap intervals, ${r.bootstrap!.used} resamples, seed ${r.bootstrap!.seed}`, `偏差校正自助法区间，${r.bootstrap!.used} 次重复抽样，随机种子 ${r.bootstrap!.seed}`) } : {}),
    });
  }
  const cov = r.estimates.filter((e) => e.role === 'covariance' || e.role === 'residualCov');
  if (cov.length)
    out.push({
      title: T('Covariances and correlations', '协方差与相关'),
      rows: [['', T('Correlation', '相关'), T('Covariance', '协方差'), 'SE', 'z', 'p'], ...cov.map((e) => [`${e.lhs} ↔ ${e.rhs}${e.role === 'residualCov' ? T(' (residuals)', '（残差）') : ''}`, num1(e.std, 3), num(e.est), num(e.se), num(e.z, 2), e.free ? pText(e.p) : '–'])],
    });
  if (r.r2.length) out.push({ title: T('Variance explained', '解释的方差'), rows: [[T('Variable', '变量'), 'R²'], ...r.r2.map((x) => [x.name, num1(x.r2, 3)])] });
  if (r.latentCor) {
    const L = r.latentCor;
    out.push({ title: T('Discriminant validity: factor correlations with √AVE on the diagonal (Fornell–Larcker)', '区分效度：潜变量相关，对角线为 √AVE（Fornell–Larcker）'), sheet: T('Discriminant validity', '区分效度'), rows: [['', ...L.names], ...L.names.map((n, i) => [n, ...L.names.map((_, j) => (j > i ? '' : num1(L.cor[i][j], 3)))])] });
    if (L.htmt.some((x) => x.some((v) => v !== null))) out.push({ title: T('Heterotrait–monotrait ratio (HTMT)', '异质-单质比率（HTMT）'), sheet: 'HTMT', rows: [['', ...L.names], ...L.names.map((n, i) => [n, ...L.names.map((_, j) => (j >= i ? '' : num1(L.htmt[i][j], 3)))])], note: T('Values below .85 (or .90) are usually taken as support for discriminant validity.', '通常认为低于 .85（或 .90）支持区分效度。') });
  }
  if (r.ordinal) {
    const q = r.ordinal;
    const most = Math.max(...q.variables.map((v) => v.thresholds.length));
    out.push({
      title: T('Ordinal variables: answers and thresholds', '有序变量：各选项人数与阈值'),
      sheet: T('Thresholds', '阈值'),
      rows: [
        [T('Variable', '变量'), T('Categories', '选项'), T('Answers', '人数'), ...Array.from({ length: most }, (_, k) => `τ${k + 1} (SE)`)],
        ...q.variables.map((v) => [v.name, v.categories.join(' / '), v.counts.join(' / '), ...Array.from({ length: most }, (_, k) => (v.thresholds[k] ? `${num(v.thresholds[k].est)} (${num(v.thresholds[k].se)})` : ''))]),
      ],
      note: T(`Thresholds are the cut points between neighbouring answers on the latent response${q.covariates.length ? `, where ${q.covariates.join(', ')} = 0` : ''}.`, `阈值是相邻选项在潜在反应上的分界点${q.covariates.length ? `（${q.covariates.join('、')} 取 0 时）` : ''}。`),
    });
    const C = q.correlations;
    const mixed = q.continuous.length > 0;
    if (C.names.length <= 40) out.push({
      title: mixed ? T('Correlations of the latent responses (polychoric, polyserial, Pearson)', '潜在反应的相关（多分格、多序列与皮尔逊相关）') : T('Polychoric correlations', '多分格相关'),
      sheet: T('Polychoric correlations', '多分格相关'),
      rows: [['', ...C.names], ...C.names.map((n, i) => [n, ...C.names.map((_, j) => (j > i ? '' : j === i ? '1' : num1(C.cor[i][j], 3)))])],
      ...(q.covariates.length ? { note: T(`Given ${q.covariates.join(', ')}.`, `已控制 ${q.covariates.join('、')}。`) } : {}),
    });
  }
  if (r.mi.length) out.push({ title: T('Largest modification indices', '最大的修正指数'), rows: [[T('Parameter', '参数'), 'MI', T('Expected change', '预期变化'), T('Std. change', '标准化变化')], ...r.mi.slice(0, 15).map((x) => [`${x.lhs} ${x.op} ${x.rhs}`, num(x.mi, 2), num(x.epc), num(x.stdEpc)])], note: T('Add a parameter only when theory supports it, and say so in the paper.', '只有理论支持时才增加参数，并在论文中说明。') });
  return out;
}

/** What the invariance test means, in a sentence or two. */
export function invarianceText(v: Invariance, lang: Lang): string {
  const zh = lang === 'zh';
  const name = { configural: zh ? '构型' : 'configural', thresholds: zh ? '阈值' : 'threshold', metric: zh ? '弱' : 'metric', scalar: zh ? '强' : 'scalar', strict: zh ? '严格' : 'strict' };
  const fail = v.steps.findIndex((s) => s.holds === false);
  const out: string[] = [];
  const all = v.steps.slice(1).map((s) => name[s.level]);
  if (fail < 0) out.push(zh ? `各级测量不变性（${all.join('、')}）均成立（ΔCFI ≥ −.010 且 ΔRMSEA ≤ .015），可以比较各组的潜变量均值。` : `${`${all.slice(0, -1).join(', ')} and ${all.at(-1)}`.replace(/^./, (c) => c.toUpperCase())} invariance all held (ΔCFI ≥ −.010 and ΔRMSEA ≤ .015), so factor means can be compared between the groups.`);
  else {
    out.push(zh ? `${name[v.steps[fail - 1].level]}不变性成立，${name[v.steps[fail].level]}不变性不成立（ΔCFI = ${num1(v.steps[fail].dCfi, 3)}，ΔRMSEA = ${num1(v.steps[fail].dRmsea, 3)}）。` : `${name[v.steps[fail - 1].level][0].toUpperCase() + name[v.steps[fail - 1].level].slice(1)} invariance held, but ${name[v.steps[fail].level]} invariance did not (ΔCFI = ${num1(v.steps[fail].dCfi, 3)}, ΔRMSEA = ${num1(v.steps[fail].dRmsea, 3)}).`);
    if (!meansComparable(v)) out.push(zh ? '因此不应直接比较各组的潜变量均值。' : 'Factor means should therefore not be compared between the groups as they are.');
    if (v.differs?.items.length) out.push(zh ? `各组差异最大的题目（${v.differs.level === 'metric' ? '载荷' : v.differs.level === 'thresholds' ? '阈值' : v.ordinal?.yesNo ? '阈值或截距' : '截距'}）：${v.differs.items.slice(0, 4).map((x) => `${x.item}（Δχ² = ${num(x.dChisq, 2)}）`).join('、')}。放开这些题目即为部分不变性。` : `The items that differed most (${v.differs.level === 'metric' ? 'loadings' : v.differs.level === 'thresholds' ? 'thresholds' : v.ordinal?.yesNo ? 'thresholds or intercepts' : 'intercepts'}) were ${v.differs.items.slice(0, 4).map((x) => `${x.item} (Δχ² = ${num(x.dChisq, 2)})`).join(', ')}; freeing them gives partial invariance.`);
  }
  if (meansComparable(v) && v.latentMeans.length) {
    const sg = v.latentMeans.filter((x) => x.p !== null && x.p < 0.05);
    out.push(sg.length ? (zh ? `潜变量均值差异显著的有：${sg.map((x) => `${x.factor}（${x.group} 比 ${v.groups[0].value} ${x.est > 0 ? '高' : '低'} ${num(Math.abs(x.est), 2)}，p ${pText(x.p)}）`).join('、')}。` : `Factor means differed for ${sg.map((x) => `${x.factor} (${x.group} ${x.est > 0 ? 'higher' : 'lower'} than ${v.groups[0].value} by ${num(Math.abs(x.est), 2)}, ${x.p! < 0.001 ? 'p < .001' : `p = ${num1(x.p, 3)}`})`).join(', ')}.`) : zh ? `没有潜变量均值与 ${v.groups[0].value} 有显著差异${v.groups.length > 2 ? '（其他组之间未比较，可更换参照组）' : ''}。` : `No factor mean differed significantly from that of ${v.groups[0].value}${v.groups.length > 2 ? ' (the other groups were not compared with each other; change the reference group to do so)' : ''}.`);
  }
  if (v.ordinal) out.push(zh ? '（题目按有序选项处理，用 WLSMV 估计，步骤依照 Wu 和 Estabrook（2016）。）' : '(The items were treated as ordinal and estimated by WLSMV, with the steps of Wu & Estabrook, 2016.)');
  if (v.pathsIgnored) out.push(zh ? '（检验只使用模型的测量部分，忽略潜变量之间的路径。）' : '(Only the measurement part of the model was used; paths between factors were ignored.)');
  return out.join(zh ? '' : ' ');
}
/** “gender 1” says more than “1” */
const groupName = (group: string, value: string) => (/^-?[\d.]+$/.test(value) ? `${group} ${value}` : value);

/** Paths between groups, in words. */
export function pathsText(v: PathComparison, lang: Lang): string {
  const zh = lang === 'zh';
  const out: string[] = [];
  const k = v.paths.filter((x) => x.p !== null && x.p < 0.05);
  const eq = (d: { dChisq: number; dDf: number; p: number | null }) => `Δχ²(${d.dDf}) = ${num(d.dChisq, 2)}${zh ? '，' : ', '}${pEq(d.p)}`;
  const sig = v.equal.p !== null && v.equal.p < 0.05;
  out.push(
    zh
      ? `把所有路径设为各组相等后，拟合${sig ? '显著变差' : '没有显著变差'}（${eq(v.equal)}），${sig ? '说明至少有一条路径在组间不同。' : '没有证据表明路径在组间不同。'}`
      : `Holding all paths equal across the groups ${sig ? 'made the fit significantly worse' : 'did not make the fit significantly worse'}, ${eq(v.equal)}: ${sig ? 'at least one path differs.' : 'there is no evidence that the paths differ.'}`,
  );
  const show = (x: PathComparison['paths'][number]) => `${x.from} → ${x.to}${zh ? '（' : ' ('}${v.groups.map((g, i) => `${groupName(v.group, g.value)} β = ${num1(x.est[i].std)}`).join(zh ? '，' : ', ')}${zh ? '；' : '; '}${eq(x)}${zh ? '）' : ')'}`;
  if (k.length) out.push(zh ? `${sig ? '不同的路径有：' : '单独检验时差异显著的路径有：'}${k.map(show).join('；')}。${sig ? '' : '由于总体检验不显著，这些差异应谨慎看待。'}` : `${sig ? 'Paths that differed:' : 'Tested one at a time, these paths differed:'} ${k.map(show).join('; ')}.${sig ? '' : ' As the overall test is not significant, treat them with caution.'}`);
  else if (sig) out.push(zh ? '但逐条检验时没有单独显著的路径。' : 'Tested one at a time, however, no single path differed significantly.');
  for (const x of v.paths.filter((q) => q.pairs?.length)) {
    const on = x.pairs!.filter((q) => q.p < 0.05);
    const pn = (q: { a: number; b: number }) => `${groupName(v.group, v.groups[q.a].value)} – ${groupName(v.group, v.groups[q.b].value)}`;
    out.push(zh ? `${x.from} → ${x.to} 的两两比较（Holm 校正）：${on.length ? `${on.map((q) => `${pn(q)}（${pEq(q.p)}）`).join('、')} 有差异` : '没有哪两组单独有显著差异'}${on.length && on.length < x.pairs!.length ? `，${x.pairs!.filter((q) => q.p >= 0.05).map(pn).join('、')} 无显著差异` : ''}。` : `Pairwise tests for ${x.from} → ${x.to} (Holm-adjusted): ${on.length ? `a difference between ${on.map((q) => `${pn(q)} (${pEq(q.p)})`).join(', ')}` : 'no two groups differed on their own'}${on.length && on.length < x.pairs!.length ? `; none between ${x.pairs!.filter((q) => q.p >= 0.05).map(pn).join(', ')}` : ''}.`);
  }
  if (v.metric && !v.metric.holds) out.push(zh ? `注意：载荷相等的假设不成立（ΔCFI = ${num1(v.metric.dCfi, 3)}，ΔRMSEA = ${num1(v.metric.dRmsea, 3)}），各组潜变量的含义可能不同，路径不宜直接比较。` : `Note: equal loadings did not hold (ΔCFI = ${num1(v.metric.dCfi, 3)}, ΔRMSEA = ${num1(v.metric.dRmsea, 3)}); the factors may mean different things in the groups, so their paths should not be compared as they are.`);
  if (v.paths.length > 3) out.push(zh ? '（逐条检验次数较多时会增加偶然显著的可能。）' : '(With many tests, one may be significant by chance.)');
  return out.join(zh ? '' : ' ');
}
export function pathsTable(v: PathComparison, lang: Lang): Table {
  const zh = lang === 'zh';
  const star = (p: number | null) => (p === null ? '' : p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : '');
  return {
    title: zh ? `各组的路径（分组变量：${v.group}）` : `Paths by ${v.group}`,
    sheet: zh ? '多组路径' : 'Paths by group',
    rows: [
      [zh ? '路径' : 'Path', ...v.groups.flatMap((g) => [`${groupName(v.group, g.value)}: β`, 'B (SE)']), 'Δχ²', 'Δdf', 'p', zh ? '不同' : 'Differs'],
      ...v.paths.map((x) => [`${x.from} → ${x.to}`, ...x.est.flatMap((e) => [num1(e.std) + star(e.p), `${num(e.b)} (${num(e.se)})`]), num(x.dChisq, 2), String(x.dDf), pText(x.p), x.p !== null && x.p < 0.05 ? (zh ? '是' : 'yes') : zh ? '否' : 'no']),
      [zh ? '所有路径' : 'All paths together', ...v.groups.flatMap(() => ['', '']), num(v.equal.dChisq, 2), String(v.equal.dDf), pText(v.equal.p), v.equal.p !== null && v.equal.p < 0.05 ? (zh ? '是' : 'yes') : zh ? '否' : 'no'],
    ],
    note: `${v.groups.map((g) => `${groupName(v.group, g.value)}: n = ${g.n}`).join('; ')}. ${v.asContinuous ? (zh ? '用最大似然法估计，题目按连续变量处理。' : 'Estimated by maximum likelihood, which takes the items as continuous. ') : ''}${zh ? `${v.metric ? '载荷设为各组相等。' : ''}Δχ²：把该路径设为各组相等后 χ² 增加多少。* p < .05，** p < .01，*** p < .001。` : `${v.metric ? 'Loadings are held equal. ' : ''}Δχ²: how much χ² rises when the path is held equal across the groups. * p < .05, ** p < .01, *** p < .001.`}`,
  };
}
export function meansTable(v: Invariance, lang: Lang): Table | null {
  if (!meansComparable(v) || !v.latentMeans.length) return null;
  const zh = lang === 'zh';
  return { title: zh ? `潜变量均值，与 ${v.groups[0].value} 相比` : `Factor means compared with ${v.groups[0].value}`, sheet: zh ? '潜变量均值' : 'Factor means', rows: [[zh ? '潜变量' : 'Factor', zh ? '组' : 'Group', zh ? '差值' : 'Difference', 'SE', 'z', 'p'], ...v.latentMeans.map((x) => [x.factor, x.group, num(x.est), num(x.se), num(x.z, 2), pText(x.p)])] };
}

export function invarianceTable(v: Invariance, lang: Lang): Table {
  const zh = lang === 'zh';
  const T = (en: string, z: string) => (zh ? z : en);
  const name = { configural: T('Configural', '构型不变'), thresholds: T('Thresholds', '阈值不变'), metric: T('Metric (loadings)', '弱不变（载荷）'), scalar: v.ordinal?.yesNo ? T('Scalar (thresholds, loadings)', '强不变（阈值和载荷）') : T('Scalar (+ intercepts)', '强不变（+截距）'), strict: T('Strict (+ residuals)', '严格不变（+残差）') };
  const cut = (row: string[]) => (v.ordinal ? row.filter((_, i) => i !== 6) : row);
  const steady = v.steps.some((s) => s.level === 'thresholds' && s.dDf === 0);
  return {
    title: T(`Measurement invariance across ${v.group}`, `跨“${v.group}”的测量不变性`),
    sheet: T('Invariance', '测量不变性'),
    rows: [
      [T('Model', '模型'), 'χ²', 'df', 'CFI', 'RMSEA', 'SRMR', 'BIC', 'Δχ²', 'Δdf', 'p', 'ΔCFI', 'ΔRMSEA', T('Holds', '成立')],
      ...v.steps.map((s) => { const k = s.fit.scaled ?? s.fit; return [name[s.level], num(k.chisq, 2), String(s.fit.df), num1(k.cfi, 3), num1(k.rmsea, 3), num1(s.fit.srmr, 3), num(s.fit.bic, 1), s.dChisq === undefined ? '' : num(s.dChisq, 2), s.dDf === undefined ? '' : String(s.dDf), s.dP === undefined ? '' : pText(s.dP), s.dCfi === undefined ? '' : num1(s.dCfi, 3), s.dRmsea === undefined ? '' : num1(s.dRmsea, 3), s.holds === undefined ? '' : s.holds ? T('yes', '是') : T('no', '否')]; }),
    ].map(cut),
    note: `${v.groups.map((g) => `${g.value}: n = ${g.n}`).join('; ')}. ${v.asContinuous ? T(`Estimated by maximum likelihood, which takes the items as continuous${v.because ? ` (WLSMV was not possible: ${v.because.en})` : ''}. `, `这里用最大似然法估计，题目按连续变量处理${v.because ? `（没能用 WLSMV：${v.because.zh}）` : ''}。`) : ''}${v.ordinal ? T('WLSMV; Δχ² by the method of Satorra (2000), not by subtraction. ', 'WLSMV；Δχ² 用 Satorra（2000）的方法计算，不是直接相减。') : ''}${v.ordinal?.yesNo ? T('With yes/no items thresholds, loadings and intercepts can only be tested together. ', '有只含两个选项的题目时，阈值、载荷和截距只能一起检验。') : steady ? T('With three answers equal thresholds are no restriction, so that step always holds. ', '只有三个选项时，阈值相等不构成限制，这一步必然成立。') : ''}${T('“Holds” means ΔCFI ≥ −.010 and ΔRMSEA ≤ .015 compared with the model above (Cheung & Rensvold, 2002; Chen, 2007).', '“成立”指与上一个模型相比 ΔCFI ≥ −.010 且 ΔRMSEA ≤ .015（Cheung & Rensvold, 2002；Chen, 2007）。')}${v.ordinal ? T(' These limits were derived for continuous items.', '这两个界限是针对连续题目提出的。') : ''}`,
  };
}

/** Models side by side, every one against the first. */
export function compareTable(list: Compared[], lang: Lang): Table {
  const zh = lang === 'zh';
  const base = list[0]?.model.name ?? '';
  // WLSMV has no AIC, BIC or χ² difference: leave those columns out
  const bare = !!list[0]?.r && list[0].r.fit.aic === null;
  const tested = list.some((x) => x.diff);
  const cut = (row: string[]) => (bare ? [...row.slice(0, 7), ...(tested ? row.slice(9, 12) : []), row[12]] : row);
  return {
    title: zh ? '模型比较' : 'Comparison of models',
    sheet: zh ? '模型比较' : 'Models',
    rows: [
      [zh ? '模型' : 'Model', 'χ²', 'df', 'CFI', 'TLI', 'RMSEA', 'SRMR', 'AIC', 'BIC', 'Δχ²', 'Δdf', 'p', 'ΔCFI', 'ΔAIC'],
      ...list.map((x): string[] => {
        if (!usableResult(x.r)) return [x.model.name, zh ? '没有可用的解' : 'no usable solution', ...new Array(12).fill('')];
        const f = x.r!.fit;
        const s = f.scaled;
        return [x.model.name, num(s ? s.chisq : f.chisq, 2), String(f.df), num1(s ? s.cfi : f.cfi, 3), num1(s ? s.tli : f.tli, 3), num1(s ? s.rmsea : f.rmsea, 3), num1(f.srmr, 3), num(f.aic, 1), num(f.bic, 1), x.diff ? num(x.diff.dChisq, 2) : '', x.diff ? String(x.diff.dDf) : '', x.diff ? pText(x.diff.p) : '', x.dCfi !== undefined ? num1(x.dCfi, 3) : '', x.dAic !== undefined ? num(x.dAic, 1) : x.why ? (zh ? '不可比' : 'not comparable') : ''];
      }),
    ].map(cut),
    note: list.some((x) => x.indicesOnly)
      ? zh ? `Δ：与“${base}”相比。WLSMV 没有 AIC、BIC。${tested ? 'Δχ² 是用 Satorra（2000）的方法重新算的，不等于两个 χ² 之差，只用于嵌套模型。' : '调整后的 χ² 不能相减，请比较 CFI、RMSEA 和 SRMR。'}` : `Δ: compared with “${base}”. WLSMV has no AIC or BIC${tested ? '. Δχ² is calculated by the method of Satorra (2000), is not the difference of the two χ², and is given for nested models only.' : ', and its adjusted χ² values cannot be subtracted: compare CFI, RMSEA and SRMR.'}`
      : zh ? `Δ：与“${base}”相比。Δχ² 只用于嵌套模型。AIC、BIC 越小越好。` : `Δ: compared with “${base}”. Δχ² is given for nested models only. Lower AIC and BIC are better.`,
  };
}
/** What the comparison says, in words. */
export function compareText(list: Compared[], lang: Lang): string {
  const zh = lang === 'zh';
  const b = list[0];
  if (!b || !usableResult(b.r)) return '';
  const B = b.model.name;
  return list
    .slice(1)
    .map((x) => {
      const X = x.model.name;
      if (!usableResult(x.r)) return zh ? `“${X}”没有可用的解。` : `“${X}” has no usable solution.`;
      if (x.why === 'variables') return zh ? `“${X}”与“${B}”的观测变量不同，χ²、AIC、BIC 都不能比较。` : `“${X}” has other observed variables than “${B}”, so neither χ² nor AIC and BIC can be compared.`;
      if (x.why === 'rows') return zh ? `“${X}”使用的行数（${x.r!.n}）与“${B}”（${b.r!.n}）不同，不能直接比较。` : `“${X}” uses ${x.r!.n} rows and “${B}” ${b.r!.n}, so they cannot be compared.`;
      if (x.indicesOnly && !x.diff) {
        const k = (r: Result) => r.fit.scaled ?? r.fit;
        const say = (r: Result) => `CFI = ${num1(k(r).cfi, 3)}${zh ? '，' : ', '}RMSEA = ${num1(k(r).rmsea, 3)}`;
        const d = x.dCfi ?? 0;
        return zh ? `“${X}”（${say(x.r!)}）与“${B}”（${say(b.r!)}）相比，${Math.abs(d) < 0.01 ? 'CFI 相差不到 .01，拟合没有实质差别' : `“${d > 0 ? X : B}”拟合更好`}。` : `“${X}” (${say(x.r!)}) against “${B}” (${say(b.r!)}): ${Math.abs(d) < 0.01 ? 'CFI differs by less than .01, which is no real difference' : `“${d > 0 ? X : B}” fits better`}.`;
      }
      if (x.diff && x.diff.p !== null) {
        const more = x.r!.fit.df < b.r!.fit.df ? X : B;
        const less = more === X ? B : X;
        const t = `Δχ²(${x.diff.dDf}) = ${num(x.diff.dChisq, 2)}${zh ? '，' : ', '}${pEq(x.diff.p)}`;
        return x.diff.p < 0.05 ? (zh ? `“${more}”的拟合显著优于较简单的“${less}”（${t}），多出的参数是需要的。` : `“${more}” fitted significantly better than the simpler “${less}”, ${t}: the additional parameters are needed.`) : zh ? `“${more}”并不显著优于较简单的“${less}”（${t}），应选较简单的模型。` : `“${more}” did not fit significantly better than the simpler “${less}”, ${t}, so the simpler model is preferred.`;
      }
      if (x.nested) return zh ? `“${X}”与“${B}”自由度相同，拟合无法区分优劣，需要由理论决定。` : `“${X}” and “${B}” have the same degrees of freedom; fit cannot decide between them, theory has to.`;
      const d = x.dAic ?? 0;
      return zh ? `“${X}”与“${B}”不是嵌套模型；按 AIC，${Math.abs(d) < 2 ? '两者没有实质差别' : `“${d < 0 ? X : B}”更好`}（ΔAIC = ${num(d, 1)}）。` : `“${X}” and “${B}” are not nested; by AIC ${Math.abs(d) < 2 ? 'there is no real difference' : `“${d < 0 ? X : B}” is better`} (ΔAIC = ${num(d, 1)}).`;
    })
    .join(zh ? '' : ' ');
}

/** Names that lavaan accepts, unique, by original name. */
export function safeNames(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set(names.filter((n) => NAME.test(n)));
  for (const n of names) {
    if (NAME.test(n)) {
      out.set(n, n);
      continue;
    }
    const base = n.replace(/[^\p{L}\p{N}_.]+/gu, '_').replace(/^_+|_+$/g, '').replace(/^(?=\p{N})|^$/u, 'v');
    let s = base;
    for (let k = 2; used.has(s); k++) s = `${base}_${k}`;
    used.add(s);
    out.set(n, s);
  }
  return out;
}

/** The steps for ordinal items in several groups, for models where Semsmith takes them; else null */
function ordinalScript(p: Project, m0: Model, given: Model): string[] | null {
  const o = p.options;
  const q = (s: string) => JSON.stringify(s);
  const m = measurementPart(m0);
  const nm = new Map(m.nodes.map((n) => [n.id, n.name]));
  const loads = m.edges.filter((e) => e.kind === 'load');
  const factors = m.nodes.filter((n) => n.kind === 'latent');
  const items = m.nodes.filter((n) => n.kind === 'observed');
  const kinds = new Map(ordinalNames(p, given).map((x) => [x.name, x.ordinal]));
  const old = new Map(given.nodes.map((n) => [n.id, n.name]));
  if (!items.length || items.some((n) => !kinds.get(old.get(n.id)!) || n.varFixed !== undefined || n.varLabel) || loads.some((e) => factors.some((f) => f.id === e.to) || e.fixed !== undefined || e.label) || factors.some((f) => f.varFixed !== undefined)) return null;
  const covs = m.edges.filter((e) => e.kind === 'cov');
  return [
    '', `# Measurement invariance across ${o.group}, items as ordinal (Wu and Estabrook 2016)`,
    `factors <- list(${factors.map((f) => `${f.name} = c(${loads.filter((e) => e.from === f.id).map((e) => q(nm.get(e.to)!)).join(', ')})`).join(', ')})`,
    `covariances <- c(${covs.map((e) => q(`${nm.get(e.from)} ~~ ${e.fixed !== undefined ? `${e.fixed}*` : ''}${nm.get(e.to)}`)).join(', ')})`,
    `items <- unique(unlist(factors)); d <- data[complete.cases(data[c(items, ${q(o.group!)})]), ]; groups <- length(unique(d[[${q(o.group!)}]]))`,
    'answers <- sapply(items, function(x) length(unique(d[[x]])))',
    'inv.model <- function(equal) {',
    '  each <- function(f) paste0("c(", paste(sapply(seq_len(groups), f), collapse = ","), ")*")',
    '  has <- function(x) x %in% equal; s <- covariances; used <- c()',
    '  for (f in names(factors)) s <- c(s, paste(f, "=~", paste(sapply(seq_along(factors[[f]]), function(i) { x <- factors[[f]][i]; paste0(if (i == 1) each(function(g) 1) else each(function(g) paste0("l_", f, "_", x, if (!has("loadings")) paste0("_", g))), x) }), collapse = " + ")), paste0(f, " ~~ ", f), paste0(f, " ~ ", each(function(g) if (g == 1 || !has("intercepts")) 0 else "NA"), "1"))',
    '  if (length(factors) > 1) for (pair in combn(names(factors), 2, simplify = FALSE)) if (!any(grepl(paste0("^(", pair[1], " ~~ .*", pair[2], "|", pair[2], " ~~ .*", pair[1], ")$"), covariances))) s <- c(s, paste(pair[1], "~~", pair[2]))',
    '  for (x in items) s <- c(s, paste(x, "|", paste(sapply(seq_len(answers[[x]] - 1), function(k) paste0(each(function(g) paste0("t_", x, "_", k, if (!has("thresholds")) paste0("_", g))), "t", k)), collapse = " + ")),',
    '    paste0(x, " ~ ", each(function(g) if (g == 1 || !has("thresholds") || has("intercepts")) 0 else "NA"), "1"),',
    '    if (has("residuals")) paste0(x, " ~~ ", each(function(g) 1), x) else paste0(x, " ~*~ ", each(function(g) if (g == 1 || !has("thresholds")) 1 else "NA"), x))',
    '  s',
    '}',
    `inv <- function(...) lavaan(inv.model(c(...)), data = d, group = ${q(o.group!)}, ordered = items, estimator = "WLSMV", parameterization = if ("residuals" %in% c(...)) "theta" else "delta", observed.information = "h1")`,
    'steps <- if (any(answers == 2)) list(configural = inv(), scalar = inv("thresholds", "loadings", "intercepts"), strict = inv("thresholds", "loadings", "intercepts", "residuals")) else',
    '  list(configural = inv(), thresholds = inv("thresholds"), metric = inv("thresholds", "loadings"), scalar = inv("thresholds", "loadings", "intercepts"), strict = inv("thresholds", "loadings", "intercepts", "residuals"))',
    'sapply(steps, fitMeasures, c("chisq.scaled", "df", "cfi.scaled", "rmsea.scaled", "srmr"))',
    'for (i in seq_along(steps)[-1]) print(lavTestLRT(steps[[i - 1]], steps[[i]], method = "satorra.2000"))',
  ];
}

/** R code that fits exactly the same model in lavaan. */
export function rScript(p: Project, given: Model): string {
  // lavaan has no quoted names: “Perceived Value” becomes Perceived_Value
  const safe = safeNames(given.nodes.map((n) => n.name));
  const m0: Model = { ...given, nodes: given.nodes.map((n) => ({ ...n, name: safe.get(n.name)! })) };
  const renamed = given.nodes.filter((n) => n.kind === 'observed' && safe.get(n.name) !== n.name).map((n) => n.name);
  const o = p.options;
  const q = (s: string) => JSON.stringify(s);
  const file = p.data?.source || 'data.csv';
  const raw = p.data?.kind === 'raw';
  const lines = [`# ${p.name} – ${m0.name}`, `# Exported from Semsmith ${APP_VERSION}; reproduces the analysis with lavaan`, 'library(lavaan)', ''];
  if (p.data?.kind === 'cov') {
    const d = p.data;
    lines.push(`vars <- c(${d.names.map((x) => q(safe.get(x) ?? x)).join(', ')})`, `S <- matrix(c(${d.cov.flat().join(', ')}), ${d.names.length}, dimnames = list(vars, vars))`);
  } else {
    if (/\.z?sav$/i.test(file)) lines.push(`data <- foreign::read.spss(${q(file)}, to.data.frame = TRUE, use.value.labels = FALSE)   # the file must be in the working folder`);
    else if (/\.xlsx$/i.test(file)) lines.push(`data <- as.data.frame(readxl::read_excel(${q(file)}))   # needs the readxl package; the file must be in the working folder`);
    else lines.push(`data <- read.csv(${q(file)}, fileEncoding = "UTF-8-BOM", check.names = FALSE)   # the file must be in the working folder`);
    for (const e of p.data?.edits ?? []) lines.push(`data[${e.row + 1}, ${q(e.column)}] <- ${e.to === null ? 'NA' : typeof e.to === 'number' ? e.to : q(e.to)}   # corrected by hand, was ${e.from === null ? 'empty' : e.from}`);
    if (p.data?.missingCodes.length) lines.push(`data[] <- lapply(data, function(x) if (is.numeric(x)) replace(x, x %in% c(${p.data.missingCodes.join(', ')}), NA) else x)`);
    // Columns made in Semsmith (reverse-scored items)
    for (const c of p.data?.columns ?? []) if (c.reverse) lines.push(`data[[${q(c.name)}]] <- ${c.reverse.low + c.reverse.high} - data[[${q(c.reverse.of)}]]`);
    if (o.omit?.length) lines.push(`data <- data[-c(${o.omit.map((i) => i + 1).join(', ')}), ]   # rows left out by hand`);
    if (o.filter) lines.push(`data <- data[which(data[[${q(o.filter.column)}]] == ${typeof o.filter.value === 'number' || /^-?\d+(\.\d+)?$/.test(String(o.filter.value)) ? o.filter.value : q(String(o.filter.value))}), ]`);
  }
  if (raw) for (const x of renamed) lines.push(`names(data)[names(data) == ${q(x)}] <- ${q(safe.get(x)!)}`);
  // Every specific indirect effect as a defined parameter: unlabelled paths get a label for that
  let m = m0;
  const extra: string[] = [];
  const name = new Map(m.nodes.map((n) => [n.id, n.name]));
  const ind = indicatorIds(m);
  const paths = m.edges.filter((e) => e.kind !== 'cov' && !ind.has(e.to));
  const chains: Edge[][] = [];
  const walk = (c: Edge[]) => {
    if (chains.length > 60) return;
    for (const e of paths) if (e.from === c[c.length - 1].to && !c.some((x) => x.from === e.to)) (chains.push([...c, e]), walk([...c, e]));
  };
  paths.forEach((e) => walk([e]));
  if (chains.length) {
    const used = new Set(m.edges.map((e) => e.label).filter(Boolean));
    const label = new Map<string, string>();
    let k = 1;
    const need = new Set(chains.flat().map((e) => e.id));
    m = { ...m, edges: m.edges.map((e) => {
      if (!need.has(e.id) || e.fixed !== undefined) return e;
      if (!e.label) while (used.has(`p${k}`)) k++;
      const l = e.label ?? `p${k++}`;
      label.set(e.id, l);
      return { ...e, label: l };
    }) };
    const taken = new Set(m.defined.map((d) => d.name));
    chains.forEach((c, i) => {
      let n = `ind${i + 1}`;
      while (taken.has(n)) n += '_';
      extra.push(`${n} := ${c.map((e) => (e.fixed !== undefined ? String(e.fixed) : label.get(e.id)!)).join('*')}   # ${[name.get(c[0].from), ...c.map((e) => name.get(e.to))].join(' -> ')}`);
    });
  }
  lines.push('', "model <- '", ...[...writeSyntax(m, o.scale, o.estimator === 'wlsmv').split('\n'), ...extra].map((l) => '  ' + l), "'", '');
  const base = ['model', raw ? 'data = data' : `sample.cov = S, sample.nobs = ${p.data?.kind === 'cov' ? p.data.n : 0}`, 'auto.var = TRUE', 'fixed.x = FALSE'];
  const args = [...base];
  if (o.estimator === 'mlm') args.push('estimator = "MLM"');
  if (o.estimator === 'wlsmv') {
    const ord = ordinalNames(p, given).filter((x) => x.ordinal).map((x) => safe.get(x.name)!);
    // Covariates that covary only with each other are given, as in a probit regression
    base.splice(base.indexOf('fixed.x = FALSE'), 1, 'fixed.x = TRUE');
    args.splice(0, args.length, ...base, `ordered = c(${ord.map(q).join(', ')})`, 'estimator = "WLSMV"', 'auto.th = TRUE', 'auto.delta = TRUE', 'int.ov.free = TRUE', 'observed.information = "h1"');
    lines.push('# observed.information = "h1" gives the usual standard errors, those of Mplus and of lavaan before 0.7');
  }
  if (o.estimator === 'fiml') args.push('missing = "fiml"', 'int.ov.free = TRUE');
  if (o.likelihood === 'wishart' && o.estimator === 'ml') args.push('likelihood = "wishart"');
  lines.push(`fit <- lavaan(${args.join(',\n              ')})`, 'summary(fit, fit.measures = TRUE, standardized = TRUE, rsquare = TRUE)');
  if (o.bootstrap && raw) {
    const b = [...(o.estimator === 'wlsmv' ? args.filter((x) => !x.startsWith('observed')) : base), ...(o.estimator === 'fiml' ? ['missing = "fiml"', 'int.ov.free = TRUE'] : []), 'se = "bootstrap"', `bootstrap = ${o.bootstrap}`];
    lines.push('', '# Bootstrap intervals; they differ a little between programs because the random samples do', `set.seed(${o.seed})`, `boot <- lavaan(${b.join(',\n               ')})`, `parameterEstimates(boot, boot.ci.type = "bca.simple", level = ${o.ciLevel}, standardized = TRUE)`);
  }
  if (o.group && raw && o.estimator === 'wlsmv' && ordinalScript(p, m0, given)) lines.push(...ordinalScript(p, m0, given)!);
  else if (o.group && raw && m0.edges.some((e) => e.kind === 'load')) {
    const cfa = writeSyntax(measurementPart(m0), 'marker').split('\n').map((l) => '  ' + l);
    lines.push('', `# Measurement invariance across ${o.group}${o.estimator === 'wlsmv' ? ' (maximum likelihood: the items are taken as continuous here)' : ''}`, "cfa.model <- '", ...cfa, "'", `inv <- function(equal) cfa(cfa.model, data = data, auto.fix.first = FALSE, group = ${q(o.group)}, group.equal = equal, meanstructure = TRUE${o.estimator === 'fiml' ? ', missing = "fiml"' : ''})`, 'steps <- list(configural = inv(""), metric = inv("loadings"), scalar = inv(c("loadings", "intercepts")), strict = inv(c("loadings", "intercepts", "residuals")))', 'sapply(steps, fitMeasures, c("chisq", "df", "cfi", "rmsea", "srmr", "bic"))');
  }
  if (o.group && raw && m0.edges.some((e) => e.kind === 'reg')) {
    // Without labels: in lavaan a label would tie the groups together
    const plain = writeSyntax({ ...m0, defined: [], edges: m0.edges.map(({ label: _l, ...e }) => e) }, 'marker').split('\n').map((l) => '  ' + l);
    const eq = m0.edges.some((e) => e.kind === 'load');
    lines.push('', `# Do the paths differ across ${o.group}?${o.estimator === 'wlsmv' ? ' (maximum likelihood)' : ''}`, "paths.model <- '", ...plain, "'", `byg <- function(equal) lavaan(paths.model, data = data, group = ${q(o.group)}, group.equal = equal, meanstructure = TRUE, int.ov.free = TRUE, auto.var = TRUE, fixed.x = FALSE${o.estimator === 'fiml' ? ', missing = "fiml"' : ''})`, `free <- byg(${eq ? '"loadings"' : '""'})`, `same <- byg(c(${eq ? '"loadings", ' : ''}"regressions"))`, 'lavTestLRT(free, same)', 'standardizedSolution(free)[standardizedSolution(free)$op == "~", ]');
  }
  lines.push('', '# modindices(fit, sort. = TRUE, maximum.number = 15)', '');
  return lines.join('\n');
}
