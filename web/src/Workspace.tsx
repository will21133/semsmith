// The project: variables on the left, model tabs, the diagram and its results.
import { Boundary } from './Boundary.tsx';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Undo2, Redo2, Download, Plus, Search, Languages, Home as HomeIcon, Network, Table2, GitCompareArrows, Users, Database, Code2, Shuffle, X, FileUp, Circle, Plug, Bot } from 'lucide-react';
import { emptyModel, newId, type Change, type Data, type Model, type Options, type Project } from '../../core/model.ts';
import { suspectCodes } from '../../core/sample.ts';
import { DEFAULT_DIAGRAM, diagramSvg, type DiagramOptions } from '../../core/diagram.ts';
import type { Invariance } from '../../core/invariance.ts';
import type { PathComparison } from '../../core/groups.ts';
import { api, fileBase64 } from './api.ts';
import { errText, getLang, L, setLang, t, useLang } from './i18n.ts';
import { clearToasts, Confirm, Menu, Modal, toast } from './ui.tsx';
import { useProject, useProjectState, type ProjectState } from './state.ts';
import { AIDialog, Logo, savedToast } from './dialogs.tsx';
import { Canvas, type Tool } from './Canvas.tsx';
import { Inspector } from './Inspector.tsx';
import { Engine, modelKey, useFit, type Fitted } from './analysis.ts';
import { ComparePage, DataPage, GroupsPage, ResultsPage, SyntaxPage } from './Pages.tsx';
import { ModerationPage } from './Moderation.tsx';
import { MatrixDialog, type PendingMatrix } from './MatrixDialog.tsx';
import * as E from './edit.ts';
import { DesktopLink, ONLINE } from './online.tsx';

type View = 'diagram' | 'results' | 'process' | 'compare' | 'groups' | 'data' | 'syntax';

export interface Ctx {
  s: ProjectState;
  p: Project;
  m: Model | undefined;
  fit: Fitted;
  apply: (c: Change, label?: string, merge?: string) => boolean;
  change: (m: Model, label: string, merge?: string) => void;
  setOptions: (o: Partial<Options>, merge?: string) => void;
  dialog: (d: ReactNode) => void;
  exportFile: (kind: string) => void;
  importFile: () => void;
}

export function Workspace({ id, onClose }: { id: string; onClose: () => void }) {
  useLang();
  const { state, error } = useProjectState(id);
  if (error)
    return (
      <div className="center-msg">
        <p className="error">{error}</p>
        <button type="button" className="btn" onClick={onClose}>
          {L('All projects', '所有项目')}
        </button>
      </div>
    );
  if (!state) return <div className="center-msg muted">{L('Loading…', '载入中…')}</div>;
  return <Loaded s={state} onClose={onClose} />;
}

const diagramKey = 'semsmith.diagram';
function savedDiagram(): DiagramOptions {
  try {
    return { ...DEFAULT_DIAGRAM, ...JSON.parse(localStorage.getItem(diagramKey) ?? '{}') };
  } catch {
    return DEFAULT_DIAGRAM;
  }
}

/** The diagram as PNG (white background) for Word and for saving. */
async function toPng(svg: string, scale = 3): Promise<{ data: string; w: number; h: number }> {
  const [, w, h] = svg.match(/width="([\d.]+)" height="([\d.]+)"/)!.map(Number);
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const k = Math.min(scale, 8000 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/png').split(',')[1], w, h };
}

function Loaded({ s, onClose }: { s: ProjectState; onClose: () => void }) {
  useProject(s);
  const p = s.project;
  // Page and model survive a reload
  const where = useMemo((): { view?: View; mid?: string } => { try { return JSON.parse(sessionStorage.getItem(`where:${s.id}`) ?? '{}'); } catch { return {}; } }, [s.id]);
  const [view, setView] = useState<View>(() => (p.data ? (where.view ?? 'diagram') : 'data'));
  const [mid, setMid] = useState<string | null>(where.mid ?? null);
  useEffect(() => {
    try {
      sessionStorage.setItem(`where:${s.id}`, JSON.stringify({ view, mid }));
    } catch {
      /* not important */
    }
    clearToasts();
  }, [s.id, view, mid]);
  const [tool, setTool] = useState<Tool>('select');
  const [selected, select] = useState<Set<string>>(new Set());
  const [diagram, setDiagramState] = useState<DiagramOptions>(savedDiagram);
  const [dialogNode, dialog] = useState<ReactNode>(null);
  const [fitKey, setFitKey] = useState(0);
  const [inv, setInv] = useState<{ key: string; data: unknown; v?: Invariance; paths?: PathComparison } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const m = p.models.find((x) => x.id === mid) ?? p.models[0];
  const fit = useFit(p, m);
  // Group comparisons belong to one state of the model, the data and the options
  const groupKey = m ? `${modelKey(m)}|${JSON.stringify(p.options)}` : '';
  const byGroup = inv && inv.key === groupKey && inv.data === p.data ? inv : null;

  useEffect(() => {
    s.onExternal = () => toast(L('Updated by an AI assistant or another window', '已由 AI 助手或另一个窗口更新'));
    return () => {
      s.onExternal = undefined;
    };
  }, [s]);
  // Selected things can disappear through undo or an assistant
  useEffect(() => {
    if (!m || !selected.size) return;
    const have = new Set([...m.nodes.map((n) => n.id), ...m.edges.map((e) => e.id)]);
    const keep = [...selected].filter((x) => have.has(x) || x.startsWith('auto:'));
    if (keep.length !== selected.size) select(new Set(keep));
  }, [m, selected]);

  const setDiagram = (o: Partial<DiagramOptions>) => {
    const n = { ...diagram, ...o };
    setDiagramState(n);
    try {
      localStorage.setItem(diagramKey, JSON.stringify(n));
    } catch {
      /* ignore */
    }
  };
  const apply = useCallback((c: Change, label = '', merge?: string) => s.apply(c, label, merge), [s]);
  const change = useCallback((x: Model, label: string, merge?: string) => void s.apply({ upsert: [x] }, label, merge), [s]);
  const setOptions = useCallback((o: Partial<Options>, merge?: string) => void s.apply({ set: { options: { ...s.project.options, ...o } } }, L('Settings', '设置'), merge), [s]);

  const vars = useMemo(() => (p.data ? (p.data.kind === 'raw' ? p.data.columns.map((c) => c.name) : p.data.names) : []), [p.data]);
  const unknown = useMemo(() => new Set(p.data && m ? m.nodes.filter((n) => n.kind === 'observed' && !vars.includes(n.name)).map((n) => n.id) : []), [p.data, m, vars]);

  const exportFile = useCallback(
    async (kind: string) => {
      if (!m) return;
      try {
        const svg = diagramSvg(m, fit.result, diagram);
        if (kind === 'png') return savedToast(await api.saveImage({ fileName: `${p.name} ${m.name}`, png: (await toPng(svg)).data }));
        if (['docx', 'xlsx', 'report-txt'].includes(kind) && (!fit.result || fit.running)) return toast(fit.running ? L('Wait for the calculation to finish.', '请等计算完成。') : L('There are no results to export yet.', '还没有可导出的结果。'), 'error');
        const png = kind === 'docx' && m.nodes.length ? await toPng(svg) : undefined;
        // A grouping variable was chosen: its comparisons belong in the report, also when the Groups page was not opened
        let g = byGroup;
        const group = p.options.group;
        if (['docx', 'xlsx'].includes(kind) && group && p.data?.kind === 'raw') {
          const e = new Engine();
          const none = () => undefined;
          const v = g?.v ?? (m.edges.some((x) => x.kind === 'load') ? await e.invariance(p.data, m, p.options, group).catch(none) : undefined);
          const paths = g?.paths ?? (m.edges.some((x) => x.kind === 'reg' && x.fixed === undefined) ? await e.paths(p.data, m, p.options, group).catch(none) : undefined);
          e.stop();
          g = { key: groupKey, data: p.data, v, paths };
        }
        savedToast(await api.export(s.id, { kind, lang: getLang(), model: m.id, result: fit.result ? { ...fit.result, nest: undefined } : undefined, invariance: g?.v, paths: g?.paths, diagram, png }));
      } catch (e) {
        toast(errText(e), 'error');
      }
    },
    [s.id, m, fit, diagram, p.name, p.options, p.data, byGroup, groupKey],
  );

  const setData = (data: Data) => {
    // A project that has no name of its own yet takes that of the file
    const own = /^(New project|新项目|新建项目)( \(?\d+\)?)?$/.test(p.name) ? { name: data.source.replace(/\.[^.]+$/, '').slice(0, 200) || p.name } : {};
    // Row numbers of the old file mean nothing in the new one
    const { omit: _o, ...options } = p.options;
    apply({ set: { data, options, ...own } }, L('Import data', '导入数据'));
    const sus = data.kind === 'raw' ? suspectCodes(data, data.columns.map((c) => c.name)) : [];
    if (sus.length) {
      setView('data');
      return toast(L(`Check first: ${sus.map((x) => x.code).join(', ')} may be a code for missing values`, `请先检查：${sus.map((x) => x.code).join('、')} 可能是缺失值代码`), 'error');
    }
    toast(data.kind === 'raw' ? L(`${data.columns[0]?.values.length} rows, ${data.columns.length} variables`, `${data.columns[0]?.values.length} 行，${data.columns.length} 个变量`) : L(`Covariance matrix of ${data.names.length} variables`, `${data.names.length} 个变量的协方差矩阵`));
    if (!p.models.some((x) => x.nodes.length)) setView('diagram');
  };
  const importData = async (f: File) => {
    try {
      const r = await api.readData(f.name, await fileBase64(f));
      if (r.matrix) dialog(<MatrixDialog source={f.name} matrix={r.matrix as PendingMatrix} onClose={() => dialog(null)} onDone={(d) => (dialog(null), setData(d))} />);
      else setData(r.data!);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const ctx: Ctx = { s, p, m, fit, apply, change, setOptions, dialog, exportFile, importFile: () => fileRef.current?.click() };

  const remove = () => {
    if (!m || !selected.size) return;
    change(E.removeItems(m, selected), L('Delete', '删除'));
    select(new Set());
  };
  useEffect(() => {
    const cmd = (c: string) => {
      if (c === 'undo') s.undo();
      else if (c === 'redo') s.redo();
      else if (c === 'import') fileRef.current?.click();
      else if (c === 'exportResults') void exportFile('docx');
      else if (c === 'exportProject') void exportFile('project');
    };
    (window as any).__semsmithEditor = cmd;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || document.querySelector('.modal')) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') (e.preventDefault(), e.shiftKey ? s.redo() : s.undo());
      else if (mod && k === 'y') (e.preventDefault(), s.redo());
      else if (mod || view !== 'diagram' || !m) return;
      else if (e.key === 'Delete' || e.key === 'Backspace') (e.preventDefault(), remove());
      else if (e.key === 'Escape') (select(new Set()), setTool('select'));
      else if (k === 'v') setTool('select');
      else if (k === 'p') setTool('path');
      else if (k === 'c') setTool('cov');
      else if (k === 'f') setTool('factor');
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      (window as any).__semsmithEditor = undefined;
    };
  });

  const dropVars = (names: string[], x: number, y: number, on: string | null) => {
    if (!m) return;
    const target = on ? m.nodes.find((n) => n.id === on) : null;
    if (target?.kind === 'latent') change(E.addIndicators(m, target.id, names), L('Add indicators', '添加指标'));
    else {
      let next = m;
      names.forEach((n, i) => (next = E.addObserved(next, n, x, y + i * 46).m));
      change(next, L('Add variables', '添加变量'));
    }
  };
  const newFactor = (items: string[]) => {
    if (!m) return;
    // A common stem of the item names (T1, T2, T3 → T) is a good first guess
    const stem = items.length > 1 ? items.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }).replace(/[\d_.\-\s]+$/, '') : '';
    const r = E.addFactor(m, E.uniqueName(m, stem.length > 1 ? stem : L('Factor', '因子'), vars), items);
    change(r.m, L('Add factor', '添加潜变量'));
    select(new Set([r.id]));
    setView('diagram');
    setFitKey((k) => k + 1);
  };

  const tabs: { id: View; label: string; icon: ReactNode }[] = [
    { id: 'diagram', label: L('Diagram', '路径图'), icon: <Network size={14} /> },
    { id: 'results', label: L('Results', '结果'), icon: <Table2 size={14} /> },
    { id: 'compare', label: L('Compare models', '模型比较'), icon: <GitCompareArrows size={14} /> },
    { id: 'groups', label: L('Groups', '多组比较'), icon: <Users size={14} /> },
    { id: 'process', label: L('Moderation', '调节和中介'), icon: <Shuffle size={14} /> },
    { id: 'data', label: L('Data', '数据'), icon: <Database size={14} /> },
    { id: 'syntax', label: L('Syntax', '语法'), icon: <Code2 size={14} /> },
  ];

  return (
    <div
      className="ws"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void importData(e.dataTransfer.files[0]);
      }}
    >
      <header className="topbar">
        <button type="button" className="icon-btn" title={L('All projects', '所有项目')} aria-label={L('All projects', '所有项目')} onClick={onClose}>
          <HomeIcon size={15} />
        </button>
        <Logo small />
        <ProjectName p={p} apply={apply} />
        <button type="button" className="icon-btn" title={`${L('Undo', '撤销')}${s.undoLabel ? ': ' + s.undoLabel : ''}`} aria-label={L('Undo', '撤销')} disabled={!s.canUndo} onClick={() => s.undo()}>
          <Undo2 size={15} />
        </button>
        <button type="button" className="icon-btn" title={L('Redo', '重做')} aria-label={L('Redo', '重做')} disabled={!s.canRedo} onClick={() => s.redo()}>
          <Redo2 size={15} />
        </button>
        <span className={`save-status ${s.status}`}>{s.status === 'saving' ? L('Saving…', '保存中…') : s.status === 'error' ? t('saveFailed') : L('Saved', '已保存')}</span>
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="semsmith" className="btn ghost" size={14} /> : (<button type="button" className="btn ghost" onClick={() => dialog(<AIDialog onClose={() => dialog(null)} />)}>
          <Plug size={14} /> {L('Connect AI', '连接 AI')}
        </button>)}
        <Menu
          align="right"
          trigger={(open) => (
            <button type="button" className="btn ghost" onClick={open}>
              <Download size={14} /> {L('Export', '导出')}
            </button>
          )}
          items={[
            { label: L('Report with tables and diagram (Word)', '报告：文字、表格和路径图（Word）'), run: () => void exportFile('docx') },
            { label: L('All tables (Excel)', '所有表格（Excel）'), run: () => void exportFile('xlsx') },
            { label: L('Diagram (PNG, high resolution)', '路径图（PNG，高分辨率）'), run: () => void exportFile('png') },
            { label: L('Diagram (SVG, editable)', '路径图（SVG，可编辑）'), run: () => void exportFile('svg') },
            { label: L('R script (lavaan)', 'R 脚本（lavaan）'), run: () => void exportFile('r') },
            { label: L('Project file (.semsmith)', '项目文件（.semsmith）'), run: () => void exportFile('project') },
          ]}
        />
        <button type="button" className="icon-btn" title={L('Language: 中文', '语言：English')} aria-label={L('Language', '语言')} onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          <Languages size={15} />
        </button>
      </header>
      <div className="ws-body">
        <VariableList p={p} m={m} vars={vars} onImport={ctx.importFile} onAdd={(names) => { setView('diagram'); dropVars(names, Math.min(0, ...(m?.nodes.map((n) => n.x) ?? [0])), Math.max(0, ...(m?.nodes.map((n) => n.y + 60) ?? [0])), [...selected].find((x) => m?.nodes.some((n) => n.id === x && n.kind === 'latent')) ?? null); }} onFactor={newFactor} />
        <main className="main">
          <nav className="tabs" role="tablist">
            {tabs.map((x) => (
              <button key={x.id} type="button" role="tab" aria-selected={view === x.id} className={`tab${view === x.id ? ' on' : ''}`} onClick={() => setView(x.id)}>
                {x.icon}
                {x.label}
              </button>
            ))}
          </nav>
          {(view === 'diagram' || view === 'results' || view === 'groups' || view === 'syntax') && <ModelBar p={p} m={m} apply={apply} pick={(id) => (setMid(id), select(new Set()))} dialog={dialog} />}
          <div className="view">
            <Boundary key={`${view}${m?.id}`}>
            {view === 'process' && <ModerationPage ctx={ctx} />}
            {view === 'diagram' && m && (
              <div className="diagram-view">
                <div className="canvas-wrap">
                  <Canvas model={m} result={fit.result} stale={fit.stale} options={diagram} tool={tool} setTool={setTool} selected={selected} select={select} change={change} onDrop={dropVars} fitKey={fitKey} unknown={unknown} />
                  {!m.nodes.length && (
                    <div className="canvas-empty">
                      {p.data ? (
                        <>
                          <h2>{L('Draw your model', '画出你的模型')}</h2>
                          <ol>
                            <li>{L('Tick the items that measure one concept on the left, then press “New factor”.', '在左边勾选测量同一概念的题目，然后点“新建潜变量”。')}</li>
                            <li>{L('Repeat for each concept. Drag single variables onto the canvas if they are measured directly.', '每个概念重复一次。直接测量的变量可以拖到画布上。')}</li>
                            <li>{L('Point at a variable and drag its arrow to another to draw a path. Results appear at once.', '把鼠标移到变量上，拖动出现的箭头到另一个变量，就画出一条路径。结果会立刻显示。')}</li>
                          </ol>
                          <button type="button" className="btn small" onClick={() => setView('syntax')}>
                            <Code2 size={13} /> {L('Or type lavaan syntax', '或者输入 lavaan 语法')}
                          </button>
                        </>
                      ) : (
                        <>
                          <h2>{L('Start with your data', '先导入数据')}</h2>
                          <p>{L('Excel, CSV or SPSS (.sav): one row per person, variable names in the first row.', 'Excel、CSV 或 SPSS（.sav）：每人一行，第一行是变量名。')}</p>
                          <button type="button" className="btn primary" onClick={ctx.importFile}>
                            <FileUp size={14} /> {L('Import data', '导入数据')}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <Inspector ctx={ctx} selected={selected} select={select} diagram={diagram} setDiagram={setDiagram} remove={remove} openResults={() => setView('results')} />
              </div>
            )}
            {view === 'results' && m && <ResultsPage ctx={ctx} />}
            {view === 'compare' && <ComparePage ctx={ctx} />}
            {view === 'groups' && m && <GroupsPage key={m.id} ctx={ctx} value={byGroup?.v ?? null} paths={byGroup?.paths ?? null} onResult={(x) => setInv({ ...(byGroup ?? {}), ...x, key: groupKey, data: p.data })} />}
            {view === 'data' && <DataPage ctx={ctx} />}
            {view === 'syntax' && m && <SyntaxPage key={m.id} ctx={ctx} />}
            </Boundary>
            {!m && view !== 'data' && view !== 'compare' && (
              <div className="empty-view">
                <button type="button" className="btn primary" onClick={() => apply({ upsert: [emptyModel(L('Model 1', '模型 1'))] }, L('New model', '新建模型'))}>
                  <Plus size={14} /> {L('New model', '新建模型')}
                </button>
              </div>
            )}
          </div>
        </main>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,.sav,.zsav"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importData(f);
        }}
      />
      {dialogNode}
    </div>
  );
}

function ProjectName({ p, apply }: { p: Project; apply: Ctx['apply'] }) {
  const [v, setV] = useState(p.name);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setV(p.name);
  }, [p.name, editing]);
  return (
    <input
      className="project-title"
      value={v}
      aria-label={L('Project name', '项目名称')}
      title={p.name}
      style={{ width: `calc(${Math.min(48, Math.max(10, [...v].reduce((n, ch) => n + (/[　-鿿＀-￯]/.test(ch) ? 2 : 1), 0) + 2))}ch + 12px)` }}
      onFocus={() => setEditing(true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const n = v.trim();
        if (n && n !== p.name) apply({ set: { name: n.slice(0, 200) } }, L('Rename', '重命名'));
        else setV(p.name);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

// ---------- Models ----------

function ModelBar({ p, m, apply, pick, dialog }: { p: Project; m: Model | undefined; apply: Ctx['apply']; pick: (id: string) => void; dialog: (d: ReactNode) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const free = (base: string) => {
    for (let k = 1; ; k++) if (!p.models.some((x) => x.name === `${base} ${k}`)) return `${base} ${k}`;
  };
  const add = () => {
    const x = emptyModel(free(L('Model', '模型')));
    apply({ upsert: [x] }, L('New model', '新建模型'));
    pick(x.id);
    setRenaming(x.id);
  };
  const copy = (x: Model) => {
    let name = `${x.name} ${L('copy', '副本')}`;
    for (let k = 2; p.models.some((y) => y.name === name); k++) name = `${x.name} ${L('copy', '副本')} ${k}`;
    const y = { ...x, id: newId(), name };
    apply({ upsert: [y] }, L('Duplicate model', '复制模型'));
    pick(y.id);
    setRenaming(y.id);
  };
  return (
    <div className="model-bar">
      {p.models.map((x) =>
        renaming === x.id ? (
          <input
            key={x.id}
            className="input model-name"
            autoFocus
            defaultValue={x.name}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              const n = e.target.value.trim();
              setRenaming(null);
              if (n && n !== x.name) {
                if (p.models.some((y) => y.name === n)) toast(L('Another model has this name.', '已有同名模型。'), 'error');
                else apply({ upsert: [{ ...x, name: n.slice(0, 200) }] }, L('Rename', '重命名'));
              }
            }}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <span key={x.id} className={`model-tab${x.id === m?.id ? ' on' : ''}`}>
            <button type="button" className="model-pick" onClick={() => pick(x.id)} onDoubleClick={() => setRenaming(x.id)} title={x.createdBy ? `${x.name} · ${x.createdBy}` : x.name}>
              {x.name}
              {x.createdBy && <Bot size={11} className="ai-ico" />}
            </button>
            {x.id === m?.id && (
              <Menu
                trigger={(open) => (
                  <button type="button" className="icon-btn tiny" aria-label={L('Model options', '模型选项')} onClick={open}>
                    <ChevronDown size={12} />
                  </button>
                )}
                items={[
                  { label: L('Duplicate, to try a change', '复制一份再改'), run: () => copy(x) },
                  { label: L('Rename', '重命名'), run: () => setRenaming(x.id) },
                  { label: t('delete'), danger: true, run: () => dialog(<Confirm title={L(`Delete “${x.name}”?`, `删除“${x.name}”？`)} danger onClose={() => dialog(null)} onConfirm={() => apply({ remove: [x.id] }, L('Delete model', '删除模型'))} />) },
                ]}
              />
            )}
          </span>
        ),
      )}
      <button type="button" className="icon-btn" title={L('New model', '新建模型')} aria-label={L('New model', '新建模型')} onClick={add}>
        <Plus size={14} />
      </button>
    </div>
  );
}

// ---------- Variables ----------

function VariableList({ p, m, vars, onImport, onAdd, onFactor }: { p: Project; m: Model | undefined; vars: string[]; onImport: () => void; onAdd: (names: string[]) => void; onFactor: (names: string[]) => void }) {
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const last = useRef<string | null>(null);
  const text = useMemo(() => new Set(p.data?.kind === 'raw' ? p.data.columns.filter((c) => c.values.some((v) => typeof v === 'string')).map((c) => c.name) : []), [p.data]);
  const used = new Set(m?.nodes.filter((n) => n.kind === 'observed').map((n) => n.name));
  const f = filter.trim().toLowerCase();
  const shown = vars.filter((v) => !f || v.toLowerCase().includes(f));
  const toggle = (v: string, shift: boolean) => {
    if (shift && last.current && shown.includes(last.current)) {
      const [a, b] = [shown.indexOf(last.current), shown.indexOf(v)].sort((x, y) => x - y);
      const range = shown.slice(a, b + 1).filter((x) => !text.has(x));
      setPicked([...picked.filter((x) => !range.includes(x)), ...range]);
    } else setPicked(picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]);
    last.current = v;
  };
  const act = (g: (names: string[]) => void) => {
    g(vars.filter((v) => picked.includes(v)));
    setPicked([]);
  };
  return (
    <aside className="sidebar">
      <section className="side-section codes">
        <header className="side-head">
          <span>{L('Variables', '变量')}</span>
          <span className="muted small">{vars.length || ''}</span>
          <span className="spacer" />
          <button type="button" className="icon-btn" title={p.data ? L('Replace the data', '更换数据') : L('Import data', '导入数据')} aria-label={L('Import data', '导入数据')} onClick={onImport}>
            <FileUp size={14} />
          </button>
        </header>
        {vars.length > 10 && (
          <div className="side-search">
            <Search size={13} className="muted" />
            <input className="input bare" placeholder={L('Find a variable', '查找变量')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        )}
        <ul className="side-list vars">
          {!vars.length && (
            <li className="side-empty">
              <button type="button" className="link" onClick={onImport}>
                {L('Import data', '导入数据')}
              </button>
              <span className="muted small">{L('.xlsx, .csv or SPSS .sav', '.xlsx、.csv 或 SPSS .sav')}</span>
            </li>
          )}
          {shown.map((v) => (
            <li key={v} className={`var${used.has(v) ? ' used' : ''}${picked.includes(v) ? ' on' : ''}${text.has(v) ? ' text' : ''}`} title={text.has(v) ? L('Text: can define groups, not a measured variable', '文字列：可以用来分组，不能作为观测变量') : used.has(v) ? L('In the model', '已在模型里') : L('Drag onto the diagram, or tick several and make a factor', '拖到图上，或勾选几个新建潜变量')}>
              <label
                draggable={!text.has(v)}
                onDragStart={(e) => {
                  const names = picked.includes(v) ? vars.filter((x) => picked.includes(x)) : [v];
                  e.dataTransfer.setData('application/x-semsmith-vars', JSON.stringify(names));
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onDragEnd={() => setPicked([])}
              >
                <input type="checkbox" disabled={text.has(v)} checked={picked.includes(v)} onClick={(e) => toggle(v, e.shiftKey)} onChange={() => {}} />
                <span className="side-name">{v}</span>
                {text.has(v) && <span className="tag">{L('text', '文字')}</span>}
              </label>
            </li>
          ))}
        </ul>
        {picked.length > 0 && (
          <div className="var-actions">
            <button type="button" className="btn small primary" onClick={() => act(onFactor)}>
              <Circle size={12} /> {L(`New factor (${picked.length})`, `新建潜变量（${picked.length}）`)}
            </button>
            <button type="button" className="btn small" title={L('To the selected factor, or as separate variables', '加到选中的潜变量，或作为单独变量')} onClick={() => act(onAdd)}>
              <Plus size={12} /> {L('Add', '加入')}
            </button>
            <button type="button" className="icon-btn" aria-label={L('Clear', '清除')} onClick={() => setPicked([])}>
              <X size={13} />
            </button>
          </div>
        )}
      </section>
    </aside>
  );
}

export { Modal };
