// Right side of the diagram: fit at a glance, or the selected variable or arrow. Settings below.
import type { ReactNode } from 'react';
import { AlertTriangle, Info, OctagonAlert, Trash2, Table2 } from 'lucide-react';
import { DEFAULT_DIAGRAM, coef, starsOf, type DiagramOptions } from '../../core/diagram.ts';
import { ordinalNames, type Estimate, type Result } from '../../core/results.ts';
import { num, num1, pText, verdicts } from '../../core/report.ts';
import type { Options } from '../../core/model.ts';
import { errText, L } from './i18n.ts';
import { NAME } from '../../core/syntax.ts';
import { Check, NumberInput, Section, Segmented, Select, TextInput, toast } from './ui.tsx';
import type { Ctx } from './Workspace.tsx';
import * as E from './edit.ts';

export function Notes({ r, max }: { r: Result; max?: number }) {
  const order = { error: 0, warn: 1, info: 2 };
  const list = [...r.notes].sort((a, b) => order[a.level] - order[b.level]).slice(0, max);
  return (
    <ul className="notes">
      {list.map((n, i) => (
        <li key={i} className={n.level}>
          {n.level === 'error' ? <OctagonAlert size={14} /> : n.level === 'warn' ? <AlertTriangle size={14} /> : <Info size={14} />}
          <span>{L(n.en, n.zh)}</span>
        </li>
      ))}
    </ul>
  );
}

const LEVEL = { good: () => L('good', '良好'), ok: () => L('acceptable', '可接受'), poor: () => L('poor', '欠佳') };

export function FitCard({ r }: { r: Result }) {
  const f = r.fit;
  const s = f.scaled;
  const v = new Map(verdicts(f).map((x) => [x.key, x]));
  if (f.df === 0) return <p className="muted small">{L('Saturated model (df = 0): fit cannot be tested.', '饱和模型（自由度 0）：无法检验拟合。')}</p>;
  const row = (label: string, value: string, key?: 'cfi' | 'tli' | 'rmsea' | 'srmr' | 'chisqDf', extra?: string) => {
    const x = key && v.get(key);
    return (
      <tr key={label}>
        <th>{label}</th>
        <td className="num">{value}</td>
        <td className="extra">{extra ?? (x ? <span className={`verdict ${x.level}`} title={`${L('Usual cut-offs, good / acceptable', '常用标准，良好 / 可接受')}: ${x.rule}`}>{LEVEL[x.level]()}</span> : '')}</td>
      </tr>
    );
  };
  return (
    <table className="fit-card">
      <tbody>
        {row(s && s.shift === undefined ? 'SB χ²' : 'χ²', num(s ? s.chisq : f.chisq, 2), undefined, `df = ${f.df}, p ${pText(s ? s.p : f.p).startsWith('<') ? pText(s ? s.p : f.p) : `= ${pText(s ? s.p : f.p)}`}`)}
        {row('χ²/df', num((s ? s.chisq : f.chisq) / f.df, 2), 'chisqDf')}
        {row('CFI', num1(s ? s.cfi : f.cfi, 3), 'cfi')}
        {row('TLI', num1(s ? s.tli : f.tli, 3), 'tli')}
        {row('RMSEA', num1(s ? s.rmsea : f.rmsea, 3), 'rmsea')}
        {row('SRMR', num1(f.srmr, 3), 'srmr')}
      </tbody>
    </table>
  );
}

function EstimateLines({ e, level, waiting }: { e: Estimate; level: number; waiting: boolean }) {
  const pc = Math.round(level * 100);
  const line = (k: string, v: ReactNode) => (
    <tr>
      <th>{k}</th>
      <td className="num">{v}</td>
    </tr>
  );
  return (
    <table className="fit-card">
      <tbody>
        {line(e.op === '~~' && e.lhs !== e.rhs ? L('Correlation', '相关') : L('Standardised', '标准化'), e.std === null ? '–' : `${coef(e.std, 3)}${e.free ? starsOf(e.p) : ''}`)}
        {line(L('Unstandardised', '非标准化'), num(e.est))}
        {e.free && line('SE', num(e.se))}
        {e.free && line('p', pText(e.p))}
        {e.free && e.lo !== null && line(`${pc}% CI`, `[${num(e.lo)}, ${num(e.hi)}]`)}
        {(e.boot || waiting) && e.free && line(L(`Bootstrap ${pc}%`, `自助法 ${pc}%`), e.boot ? `[${num(e.boot.lo)}, ${num(e.boot.hi)}]` : '…')}
      </tbody>
    </table>
  );
}

export function Inspector({ ctx, selected, select, diagram, setDiagram, remove, openResults }: { ctx: Ctx; selected: Set<string>; select: (s: Set<string>) => void; diagram: DiagramOptions; setDiagram: (o: Partial<DiagramOptions>) => void; remove: () => void; openResults: () => void }) {
  const { p, m, fit, change } = ctx;
  const r = fit.result;
  if (!m) return null;
  const one = selected.size === 1 ? [...selected][0] : null;
  const node = one ? m.nodes.find((n) => n.id === one) : undefined;
  const edge = one ? m.edges.find((e) => e.id === one) : undefined;
  const auto = one?.startsWith('auto:') ? one.slice(5).split('|') : null;
  const nameOf = (id: string) => m.nodes.find((n) => n.id === id)?.name ?? '';
  const endo = node && m.edges.some((e) => e.kind !== 'cov' && e.to === node.id);

  let body: ReactNode = null;
  if (selected.size > 1)
    body = (
      <div className="insp-body">
        <h3>{L(`${selected.size} selected`, `已选 ${selected.size} 项`)}</h3>
        <button type="button" className="btn small" onClick={remove}>
          <Trash2 size={13} /> {L('Remove from the diagram', '从图中移除')}
        </button>
      </div>
    );
  else if (node) {
    const est = r?.estimates.find((e) => e.op === '~~' && e.lhs === node.name && e.rhs === node.name);
    const r2 = r?.r2.find((x) => x.name === node.name);
    const rel = r?.reliability.find((x) => x.factor === node.name);
    body = (
      <div className="insp-body">
        <h3>{node.kind === 'latent' ? L('Factor (latent variable)', '潜变量') : L('Observed variable', '观测变量')}</h3>
        {node.kind === 'latent' ? (
          <label className="row">
            <span className="row-label">{L('Name', '名称')}</span>
            <span className="row-control">
              <TextInput value={node.name} onChange={(v) => v.trim() && !m.nodes.some((n) => n.name === v.trim()) && change(E.updateNode(m, node.id, (n) => ({ ...n, name: v.trim().replace(/"/g, '').slice(0, 200) || n.name })), L('Rename', '重命名'))} />
            </span>
          </label>
        ) : (
          <p className="big-name">{node.name}</p>
        )}
        {(rel?.cr || r2) && (
          <table className="fit-card">
            <tbody>
              {r2 && (
                <tr>
                  <th>R²</th>
                  <td className="num">{num1(r2.r2, 3)}</td>
                </tr>
              )}
              {rel && rel.alpha !== null && (
                <tr>
                  <th>{r?.ordinal ? L('Ordinal α', '有序 α') : 'Cronbach α'}</th>
                  <td className="num">{num1(rel.alpha, 3)}</td>
                </tr>
              )}
              {rel && rel.cr !== null && (
                <tr>
                  <th>CR</th>
                  <td className="num">{num1(rel.cr, 3)}</td>
                </tr>
              )}
              {rel && rel.ave !== null && (
                <tr>
                  <th>AVE</th>
                  <td className="num">{num1(rel.ave, 3)}</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        <h4>{endo ? L('Residual variance', '残差方差') : L('Variance', '方差')}</h4>
        {est && !node.varFixed && <p className="small muted">{est.free ? `${num(est.est)} (SE ${num(est.se)})` : L('Fixed to give the factor its scale', '已固定，用来确定潜变量的单位')}</p>}
        <label className="row">
          <span className="row-label">{L('Fix at', '固定为')}</span>
          <span className="row-control">
            <NumberInput value={node.varFixed ?? null} nullable placeholder={L('free', '自由估计')} onChange={(v) => change(E.updateNode(m, node.id, ({ varFixed: _x, ...n }) => (v === null ? n : { ...n, varFixed: v })), L('Fix variance', '固定方差'))} />
          </span>
        </label>
        <button type="button" className="btn small" onClick={remove}>
          <Trash2 size={13} /> {L('Remove from the diagram', '从图中移除')}
        </button>
      </div>
    );
  } else if (edge || auto) {
    const kind = edge?.kind ?? 'cov';
    const [a, b] = edge ? [edge.from, edge.to] : auto!;
    const est = edge ? r?.estimates.find((e) => e.edge === edge.id) : r?.estimates.find((e) => e.auto && [e.lhs, e.rhs].sort().join('|') === [nameOf(a), nameOf(b)].sort().join('|'));
    const from = m.nodes.find((n) => n.id === a);
    const set = (patch: { fixed?: number | null; label?: string }) => {
      const f = <T extends { fixed?: number; label?: string }>(e: T): T => {
        const { fixed: _f, label: _l, ...rest } = e;
        const fixed = patch.fixed === undefined ? e.fixed : (patch.fixed ?? undefined);
        const label = patch.label === undefined ? e.label : patch.label || undefined;
        return { ...rest, ...(fixed !== undefined ? { fixed } : {}), ...(label ? { label } : {}) } as T;
      };
      if (edge) change(E.updateEdge(m, edge.id, f), L('Change arrow', '修改箭头'));
      else {
        const x = E.materialise(m, one!, f({} as { fixed?: number; label?: string }));
        change(x.m, L('Change covariance', '修改协方差'));
        select(new Set([x.id]));
      }
    };
    const outcome = m.edges.some((e) => e.kind !== 'cov' && e.to === a) || m.edges.some((e) => e.kind !== 'cov' && e.to === b);
    body = (
      <div className="insp-body">
        <h3>{kind === 'load' ? L('Loading', '载荷') : kind === 'reg' ? L('Path', '路径') : outcome ? L('Covariance of residuals', '残差协方差') : L('Covariance', '协方差')}</h3>
        <p className="big-name">
          {nameOf(a)} {kind === 'cov' ? '↔' : '→'} {nameOf(b)}
        </p>
        {est && <EstimateLines e={est} level={r!.ciLevel} waiting={fit.running && p.options.bootstrap > 0} />}
        {est && !est.free && edge?.fixed === undefined && kind === 'load' && <p className="small muted">{L('Fixed at 1 to give the factor its scale. Its standardised value is estimated.', '固定为 1，用来确定潜变量的单位；标准化值照常估计。')}</p>}
        <label className="row">
          <span className="row-label">{L('Label', '标签')}</span>
          <span className="row-control">
            <TextInput value={edge?.label ?? ''} placeholder={L('e.g. a', '例如 a')} onChange={(v) => {
                const x = v.trim().replace(/[^\p{L}\p{N}_.]/gu, '');
                if (x && !NAME.test(x)) return toast(L('A label must start with a letter, for example a or path1.', '标签必须以字母开头，例如 a 或 path1。'), 'error');
                set({ label: x });
              }} />
          </span>
        </label>
        <p className="small muted">{L('Arrows with the same label are held equal. Labels are also used in defined parameters.', '标签相同的箭头设为相等；标签也用于自定义参数。')}</p>
        <label className="row">
          <span className="row-label">{L('Fix at', '固定为')}</span>
          <span className="row-control">
            <NumberInput value={edge?.fixed ?? null} nullable placeholder={L('free', '自由估计')} onChange={(v) => set({ fixed: v })} />
          </span>
        </label>
        {edge && kind !== 'cov' && from?.kind === 'latent' && (
          <Segmented
            value={edge.kind as 'load' | 'reg'}
            options={[
              { value: 'load', label: L('Is measured by it', '是它的题目') },
              { value: 'reg', label: L('Is predicted by it', '受它影响') },
            ]}
            onChange={(k) => change(E.updateEdge(m, edge.id, (e) => ({ ...e, kind: k })), L('Change arrow', '修改箭头'))}
          />
        )}
        <button type="button" className="btn small" onClick={remove}>
          <Trash2 size={13} /> {auto ? L('Fix at 0 (no covariance)', '固定为 0（不相关）') : L('Delete', '删除')}
        </button>
      </div>
    );
  } else {
    body = (
      <div className="insp-body">
        <h3>
          {L('Model fit', '模型拟合')}
          {fit.running && <span className="spinner" aria-label={L('Calculating', '计算中')} />}
          {fit.progress !== null && (
            <span className="small muted progress">
              {L('Bootstrap', '自助法')} {Math.round(fit.progress * 100)}%
            </span>
          )}
        </h3>
        {fit.error && (
          <ul className="notes">
            <li className="error">
              <OctagonAlert size={14} />
              <span>{errText(fit.error)}</span>
            </li>
          </ul>
        )}
        {!fit.error && !r && !fit.running && <p className="muted small">{p.data ? L('Results appear here as you draw.', '画图的同时，结果会显示在这里。') : L('Import data to see results.', '导入数据后显示结果。')}</p>}
        {r && (
          <div className={fit.stale ? 'stale' : ''}>
            {(r.converged || r.fit.df > 0) && <FitCard r={r} />}
            {r.filter && <p className="small"><span className="tag">{L(`only rows with ${r.filter}`, `仅使用 ${r.filter} 的行`)}</span></p>}
            <p className="small muted">{L(`N = ${r.n}, ${r.fit.q} free parameters`, `N = ${r.n}，${r.fit.q} 个自由参数`)}</p>
            <Notes r={r} max={4} />
            <button type="button" className="btn small" onClick={openResults}>
              <Table2 size={13} /> {L('All results', '全部结果')}
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <aside className="inspector">
      {/* The key gives every object its own fields: text typed for one never lands on another */}
      {fit.error && (one || selected.size > 1) && (
        <ul className="notes" style={{ margin: '10px 14px 0' }}>
          <li className="error">
            <OctagonAlert size={14} />
            <span>{errText(fit.error)}</span>
          </li>
        </ul>
      )}
      <div key={one ?? 'none'}>{body}</div>
      <EstimationSettings ctx={ctx} />
      <Section title={L('Defined parameters', '自定义参数')} open={m.defined.length > 0}>
        <DefinedList ctx={ctx} />
      </Section>
      <Section title={L('Diagram', '图的显示')} open={false}>
        <label className="row">
          <span className="row-label">{L('Numbers', '数字')}</span>
          <span className="row-control">
            <Select
              value={diagram.show}
              options={[
                { value: 'std', label: L('Standardised', '标准化') },
                { value: 'est', label: L('Unstandardised', '非标准化') },
                { value: 'none', label: L('None', '不显示') },
              ]}
              onChange={(show) => setDiagram({ show })}
            />
          </span>
        </label>
        <div className="checks column">
          <Check checked={diagram.stars} onChange={(stars) => setDiagram({ stars })} label={L('Significance stars', '显著性星号')} />
          <Check checked={diagram.r2} onChange={(r2) => setDiagram({ r2 })} label="R²" />
          <Check checked={diagram.errors} onChange={(errors) => setDiagram({ errors })} label={L('Error terms', '误差项')} />
          <Check checked={diagram.autoCov} onChange={(autoCov) => setDiagram({ autoCov })} label={L('Covariances between predictors', '自变量之间的协方差')} />
          <Check checked={m.autoCov} onChange={(autoCov) => change({ ...m, autoCov }, L('Predictors covary', '自变量相关'))} label={L('Let predictors covary (recommended)', '允许自变量相关（推荐）')} />
        </div>
        {JSON.stringify(diagram) !== JSON.stringify(DEFAULT_DIAGRAM) && (
          <button type="button" className="link small" onClick={() => setDiagram(DEFAULT_DIAGRAM)}>
            {L('Reset', '恢复默认')}
          </button>
        )}
      </Section>
    </aside>
  );
}

/** Which variables WLSMV takes as ordinal; a click changes one. */
function OrdinalList({ ctx }: { ctx: Ctx }) {
  const { p, m, setOptions } = ctx;
  const list = m ? ordinalNames(p, m) : [];
  if (!list.length) return null;
  const n = list.filter((x) => x.ordinal).length;
  return (
    <div className="ordinal-list">
      <p className="small muted">{L(`Treated as ordinal: ${n} of ${list.length}. Click a variable to change it.`, `按有序选项处理：${n} / ${list.length}。点一下可以更改。`)}</p>
      <div className="toggles">
        {list.map((x) => (
          <button key={x.name} type="button" className={x.ordinal ? 'toggle on' : 'toggle'} aria-pressed={x.ordinal} title={L(`${x.categories > 50 ? 'More than 50' : x.categories} different values; ${x.ordinal ? 'ordinal' : 'continuous'}`, `${x.categories > 50 ? '50 个以上' : `${x.categories} 个`}不同取值；${x.ordinal ? '有序' : '连续'}`)} onClick={() => setOptions({ measure: { ...p.options.measure, [x.name]: x.ordinal ? 'continuous' : 'ordinal' } })}>
            {x.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function EstimationSettings({ ctx }: { ctx: Ctx }) {
  const { p, setOptions } = ctx;
  const o = p.options;
  const raw = p.data?.kind === 'raw';
  return (
    <Section title={L('Estimation (all models)', '估计方法（所有模型）')}>
      <label className="row">
        <span className="row-label">{L('Method', '方法')}</span>
        <span className="row-control">
          <Select<Options['estimator']>
            value={o.estimator}
            options={[
              { value: 'ml', label: L('Maximum likelihood', '最大似然（ML）') },
              ...(raw
                ? [
                    { value: 'mlm' as const, label: L('Robust ML (non-normal data)', '稳健 ML（非正态数据）') },
                    { value: 'fiml' as const, label: L('FIML (missing data)', 'FIML（有缺失）') },
                    { value: 'wlsmv' as const, label: L('Ordinal (WLSMV)', '有序选项（WLSMV）') },
                  ]
                : []),
            ]}
            onChange={(estimator) => setOptions({ estimator })}
          />
        </span>
      </label>
      {raw && o.estimator === 'wlsmv' && <OrdinalList ctx={ctx} />}
      {raw && (
        <label className="row" title={L('Resamples for confidence intervals, recommended for indirect effects', '用于置信区间的重复抽样次数，间接效应建议使用')}>
          <span className="row-label">{L('Bootstrap', '自助法')}</span>
          <span className="row-control">
            <Select
              value={String(o.bootstrap)}
              options={[...new Set([0, 1000, 2000, 5000, 10000, o.bootstrap])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: n ? L(`${n} samples`, `${n} 次`) : L('Off', '关') }))}
              onChange={(v) => setOptions({ bootstrap: Number(v) })}
            />
          </span>
        </label>
      )}
      {o.estimator === 'ml' && (
        <label className="row" title={L('Amos and LISREL multiply by N − 1, lavaan and Mplus by N. The difference is tiny.', 'Amos 和 LISREL 用 N − 1，lavaan 和 Mplus 用 N，差别很小。')}>
          <span className="row-label">χ²</span>
          <span className="row-control">
            <Select<Options['likelihood']>
              value={o.likelihood}
              options={[
                { value: 'normal', label: L('N (lavaan, Mplus)', 'N（lavaan、Mplus）') },
                { value: 'wishart', label: L('N − 1 (Amos, LISREL)', 'N − 1（Amos、LISREL）') },
              ]}
              onChange={(likelihood) => setOptions({ likelihood })}
            />
          </span>
        </label>
      )}
    </Section>
  );
}

function DefinedList({ ctx }: { ctx: Ctx }) {
  const { m, change, fit } = ctx;
  if (!m) return null;
  const labels = [...new Set(m.edges.map((e) => e.label).filter(Boolean))];
  return (
    <div className="defined">
      <p className="small muted">{labels.length ? L(`Labels in the model: ${labels.join(', ')}. Example: ab := a*b`, `模型里的标签：${labels.join('、')}。例如 ab := a*b`) : L('Label the arrows first, then combine them, e.g. a*b. Indirect effects are calculated anyway.', '先给箭头加标签，再组合，例如 a*b。间接效应会自动计算。')}</p>
      {m.defined.map((d) => {
        const e = fit.result?.effects.find((x) => x.key === `def:${d.id}`);
        const set = (patch: Partial<typeof d>) => change({ ...m, defined: m.defined.map((x) => (x.id === d.id ? { ...x, ...patch } : x)) }, L('Defined parameter', '自定义参数'));
        return (
          <div key={d.id} className="def-row">
            <TextInput value={d.name} onChange={(v) => v.trim() && set({ name: v.trim().replace(/[^\p{L}\p{N}_.]/gu, '') || d.name })} />
            <span>:=</span>
            <TextInput value={d.expr} onChange={(v) => v.trim() && set({ expr: v.trim() })} />
            <button type="button" className="icon-btn" aria-label={L('Delete', '删除')} onClick={() => change({ ...m, defined: m.defined.filter((x) => x.id !== d.id) }, L('Delete', '删除'))}>
              <Trash2 size={12} />
            </button>
            {e && <span className="def-val small muted">= {num(e.est)}, p {pText(e.p)}</span>}
          </div>
        );
      })}
      <button
        type="button"
        className="btn small"
        disabled={!labels.length}
        onClick={() => {
          let k = 1;
          while (m.defined.some((d) => d.name === `d${k}`)) k++;
          change({ ...m, defined: [...m.defined, { id: crypto.randomUUID().slice(0, 13), name: `d${k}`, expr: labels.slice(0, 2).join('*') }] }, L('Defined parameter', '自定义参数'));
        }}
      >
        + {L('Add', '添加')}
      </button>
    </div>
  );
}
