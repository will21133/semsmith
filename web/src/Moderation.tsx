// Moderation, mediation and moderated mediation: choose the variables, read the result.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, X as Cross } from 'lucide-react';
import { choices, processSchema, type ProcessResult, type ProcessSpec, type Variable } from '../../core/process.ts';
import { pathName, processTables, processText, processTitle, slopesPlot } from '../../core/processReport.ts';
import { Engine } from './analysis.ts';
import { errText, getLang, L, t } from './i18n.ts';
import { Check, Menu, Modal, Select, TextInput, toast } from './ui.tsx';
import { Empty, TableView } from './Pages.tsx';
import type { Ctx } from './Workspace.tsx';
import { api } from './api.ts';
import { savedToast } from './dialogs.tsx';

const MEAN = '\u0000mean';
const EMPTY: ProcessSpec = processSchema.parse({});

/** The plot as a picture for Word */
async function png(svg: string): Promise<{ data: string; w: number; h: number }> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement('canvas');
  [c.width, c.height] = [img.naturalWidth * 3, img.naturalHeight * 3];
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/png').split(',')[1], w: img.naturalWidth, h: img.naturalHeight };
}

function MeanDialog({ columns, onDone, onClose }: { columns: string[]; onDone: (v: Variable) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [items, setItems] = useState<string[]>([]);
  const ok = name.trim() && items.length > 1;
  return (
    <Modal title={L('Mean of several items', '几道题取平均')} onClose={onClose} width={440} footer={<><button type="button" className="btn" onClick={onClose}>{L('Cancel', '取消')}</button><button type="button" className="btn primary" disabled={!ok} onClick={() => onDone({ name: name.trim(), items })}>{L('Use', '使用')}</button></>}>
      <TextInput live autoFocus value={name} onChange={setName} placeholder={L('Name, for example Satisfaction', '名称，例如 满意度')} />
      <p className="muted small">{L('Tick the items that measure it. Reverse-coded items must be turned round first, on the Data page.', '勾选测量它的题目。反向计分的题请先在“数据”页反转。')}</p>
      <div className="proc-items">
        {columns.map((c) => (
          <Check key={c} checked={items.includes(c)} label={c} onChange={(on) => setItems(on ? [...items, c] : items.filter((x) => x !== c))} />
        ))}
      </div>
    </Modal>
  );
}

export function ModerationPage({ ctx }: { ctx: Ctx }) {
  const { p, s: project, setOptions, dialog } = ctx;
  const spec = p.options.process ?? EMPTY;
  const list = useMemo(() => choices(p), [p.data, p.models]);
  const [r, setR] = useState<ProcessResult | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const engine = useRef<Engine | null>(null);
  const lang = getLang();
  useEffect(() => () => engine.current?.stop(), []);
  const own = [spec.x, spec.y, spec.w, ...spec.m, ...spec.covariates].filter((v): v is Variable => !!v && !list.some((c) => c.name === v.name));
  const all = [...own, ...list];
  const ready = !!spec.x && !!spec.y && (!!spec.w || spec.m.length > 0);
  // The items of a factor can change in the diagram: the score follows them
  const fresh = (v: Variable) => list.find((c) => c.name === v.name) ?? v;
  const now = useMemo<ProcessSpec>(() => ({ ...spec, x: spec.x && fresh(spec.x), y: spec.y && fresh(spec.y), w: spec.w && fresh(spec.w), m: spec.m.map(fresh), covariates: spec.covariates.map(fresh) }), [spec, list]);
  const key = JSON.stringify([now, p.options.filter, p.options.omit, p.options.ciLevel, p.options.seed]);

  useEffect(() => {
    setErr('');
    if (!ready || p.data?.kind !== 'raw') return setR(null);
    let live = true;
    setBusy(true);
    const e = (engine.current ??= new Engine());
    const run = async () => {
      // The regressions at once, then the intervals of the indirect effects
      if (now.m.length && now.boot) { const quick = await e.process(p.data, { ...now, boot: 0 }, p.options); if (live) setR(quick); }
      const full = await e.process(p.data, now, p.options);
      if (live) setR(full);
    };
    run().catch((x) => live && (setR(null), setErr(errText(x)))).finally(() => live && setBusy(false));
    return () => {
      live = false;
      if (e.busy) { e.stop(); engine.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, p.data]);

  if (p.data?.kind !== 'raw') return <Empty text={p.data ? L('Moderation needs raw data, not a covariance matrix.', '调节效应需要原始数据，不能用协方差矩阵。') : L('Import data first.', '请先导入数据。')} />;
  const set = (o: Partial<ProcessSpec>) => setOptions({ process: { ...now, ...o } });
  const taken = new Set([now.x, now.y, now.w, ...now.m, ...now.covariates].filter(Boolean).map((v) => v!.name));
  const label = (v: Variable) => (v.items.length > 1 ? L(`${v.name} (mean of ${v.items.length} items)`, `${v.name}（${v.items.length} 题平均）`) : v.name);
  const texts = new Set(p.data.columns.filter((c) => c.values.some((v) => typeof v === 'string' && v.trim() !== '' && !Number.isFinite(Number(v)))).map((c) => c.name));
  const options = (cur: Variable | undefined, none: string) => [{ value: '', label: none }, ...all.filter((v) => v.name === cur?.name || (!taken.has(v.name) && !texts.has(v.name))).map((v) => ({ value: v.name, label: label(v) })), { value: MEAN, label: L('Mean of several items…', '几道题取平均……') }];
  const pick = (name: string, use: (v: Variable | undefined) => void) => {
    if (name !== MEAN) return use(all.find((v) => v.name === name));
    dialog(<MeanDialog columns={(p.data as { columns: { name: string }[] }).columns.map((c) => c.name).filter((c) => !texts.has(c))} onClose={() => dialog(null)} onDone={(v) => (dialog(null), use(v))} />);
  };
  const role = (title: string, hint: string, cur: Variable | undefined, none: string, use: (v: Variable | undefined) => void) => (
    <label className="proc-role">
      <span>{title}</span>
      <Select value={cur?.name ?? ''} options={options(cur, none)} onChange={(v) => pick(v, use)} />
      <small className="muted">{hint}</small>
    </label>
  );
  const many = (title: string, hint: string, k: 'm' | 'covariates', none: string) => (
    <div className="proc-role">
      <span>{title}</span>
      {now[k].map((v) => (
        <span key={v.name} className="proc-chip" title={v.items.join(', ')}>
          {label(v)}
          <button type="button" aria-label={L(`Remove ${v.name}`, `去掉 ${v.name}`)} onClick={() => { const rest = now[k].filter((x) => x !== v); set({ [k]: rest, ...(k === 'm' && !rest.length ? { on: ['c'] as ProcessSpec['on'] } : {}) }); }}>
            <Cross size={12} />
          </button>
        </span>
      ))}
      <Select value="" options={options(undefined, none)} onChange={(n) => pick(n, (v) => v && set({ [k]: [...now[k], v], ...(k === 'm' && !now.m.length && now.w ? { on: ['a'] as ProcessSpec['on'] } : {}) }))} />
      <small className="muted">{hint}</small>
    </div>
  );
  const on = (k: 'a' | 'b' | 'c', text: string) => <Check key={k} checked={now.on.includes(k)} label={text} onChange={(v) => set({ on: v ? [...now.on, k] : now.on.filter((x) => x !== k) })} />;
  const X = now.x?.name ?? 'X', Y = now.y?.name ?? 'Y', M = now.m.length > 1 ? L('mediators', '各中介') : (now.m[0]?.name ?? 'M');
  const text = r ? processText(r, lang) : '';
  const save = async (kind: string) => {
    if (!r) return;
    try {
      const plots = kind === 'process-docx' ? await Promise.all(r.moderation.map((q) => png(slopesPlot(r, q, lang)))) : undefined;
      savedToast(await api.export(project.id, { kind, lang, model: ctx.m?.id ?? '', process: r, plots }));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  const savePlot = async (i: number, kind: 'svg' | 'png') => {
    const svg = slopesPlot(r!, r!.moderation[i], lang), fileName = `${p.name} ${pathName(r!.moderation[i]).replace('→', '-')}`;
    try {
      savedToast(await api.saveImage(kind === 'svg' ? { fileName, svg } : { fileName, png: (await png(svg)).data }));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <h2>{r ? processTitle(r, lang) : L('Moderation and mediation', '调节和中介')}</h2>
        {r && !busy && (
          <Menu align="right" trigger={(open) => <button type="button" className="btn small" onClick={open}><Download size={13} /> {L('Save this analysis', '保存这个分析')}</button>} items={[{ label: L('Report with tables and plots (Word)', '报告：文字、表格和图（Word）'), run: () => void save('process-docx') }, { label: L('All tables (Excel)', '所有表格（Excel）'), run: () => void save('process-xlsx') }]} />
        )}
      </div>
      <p className="muted small">{L('Regressions on scale scores, as the PROCESS macro for SPSS does them. A factor from your diagram can be chosen as the mean of its items.', '用量表得分做回归，和 SPSS 的 PROCESS 插件做法相同。路径图里的潜变量可以直接选，会取各题的平均。')}</p>
      <div className="proc-form">
        {role(L('Predictor X', '自变量 X'), '', now.x, L('Choose…', '请选择……'), (v) => set({ x: v }))}
        {role(L('Outcome Y', '因变量 Y'), '', now.y, L('Choose…', '请选择……'), (v) => set({ y: v }))}
        {role(L('Moderator W', '调节变量 W'), L('changes how strong an effect is', '改变作用的强弱'), now.w, L('None', '不选'), (v) => set({ w: v, ...(v && !now.on.length ? { on: ['c'] } : {}) }))}
        {many(L('Mediators M', '中介变量 M'), L('carry the effect from X to Y', '把 X 的作用传给 Y'), 'm', now.m.length ? L('Add another…', '再加一个……') : L('None', '不选'))}
        {many(L('Control variables', '控制变量'), '', 'covariates', now.covariates.length ? L('Add another…', '再加一个……') : L('None', '不选'))}
        {now.w && now.m.length > 0 && (
          <div className="proc-role">
            <span>{L(`${now.w.name} changes`, `${now.w.name} 影响哪条路径`)}</span>
            {on('a', `${X} → ${M}`)}
            {on('b', `${M} → ${Y}`)}
            {on('c', `${X} → ${Y}`)}
          </div>
        )}
        <div className="proc-role">
          <span>{L('Options', '选项')}</span>
          {now.w && <Check checked={now.center} label={L('Centre before multiplying', '相乘前先中心化')} onChange={(v) => set({ center: v })} />}
          <Check checked={now.robust} label={L('Robust standard errors (HC3)', '稳健标准误（HC3）')} onChange={(v) => set({ robust: v })} />
          {now.m.length > 0 && <Select value={String(now.boot)} options={[1000, 5000, 10000].map((n) => ({ value: String(n), label: L(`Bootstrap: ${n} resamples`, `自助法：${n} 次`) }))} onChange={(v) => set({ boot: Number(v) })} />}
        </div>
      </div>
      {!ready && <p className="muted">{L('Choose X, Y and a moderator or a mediator.', '选好 X、Y，再选一个调节变量或中介变量，结果就会出现。')}</p>}
      {err && <p className="error">{err}</p>}
      {r && ready && (
        <>
          <section className="proc-text">
            <button type="button" className="icon-btn" title={L('Copy the text', '复制文字')} aria-label={L('Copy the text', '复制文字')} onClick={() => navigator.clipboard?.writeText(text).then(() => toast(t('copied')), () => toast(t('copyFailed'), 'error'))}>
              <Copy size={13} />
            </button>
            {text.split('\n\n').map((x, i) => (
              <p key={i}>{x}</p>
            ))}
            {busy && <p className="muted small">{L('Calculating the bootstrap intervals…', '正在计算自助法区间……')}</p>}
          </section>
          {r.moderation.length > 0 && (
            <div className="proc-plots">
              {r.moderation.map((q, i) => (
                <figure key={i}>
                  <div dangerouslySetInnerHTML={{ __html: slopesPlot(r, q, lang) }} />
                  <Menu align="right" trigger={(open) => <button type="button" className="icon-btn" title={L('Save the plot', '保存这张图')} aria-label={L('Save the plot', '保存这张图')} onClick={open}><Download size={14} /></button>} items={[{ label: 'PNG', run: () => void savePlot(i, 'png') }, { label: 'SVG', run: () => void savePlot(i, 'svg') }]} />
                </figure>
              ))}
            </div>
          )}
          {processTables(r, lang).map((x) => (
            <TableView key={x.title} x={x} />
          ))}
        </>
      )}
    </div>
  );
}
