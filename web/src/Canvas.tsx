// The path diagram: draw and edit variables and arrows, with the estimates on them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MousePointer2, MoveRight, Spline, Circle, ZoomIn, ZoomOut, Maximize, LayoutGrid } from 'lucide-react';
import type { Model } from '../../core/model.ts';
import { scene, type DiagramOptions, type EdgeShape, type NodeShape } from '../../core/diagram.ts';
import { textWidth } from '../../core/layout.ts';
import type { Result } from '../../core/results.ts';
import { L } from './i18n.ts';
import { toast } from './ui.tsx';
import * as E from './edit.ts';

export type Tool = 'select' | 'path' | 'cov' | 'factor';

export interface CanvasProps {
  model: Model;
  result: Result | null;
  stale: boolean;
  options: DiagramOptions;
  tool: Tool;
  setTool: (t: Tool) => void;
  selected: Set<string>;
  select: (ids: Set<string>) => void;
  change: (m: Model, label: string, merge?: string) => void;
  /** Variables dropped from the list */
  onDrop: (names: string[], x: number, y: number, on: string | null) => void;
  /** Increase to fit the view */
  fitKey: number;
  unknown: Set<string>;
}

interface View {
  x: number;
  y: number;
  k: number;
}

export function Canvas(p: CanvasProps) {
  const { model, options, tool, selected } = p;
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const [link, setLink] = useState<{ from: string; x: number; y: number; cov: boolean } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const drag = useRef<{ kind: 'pan' | 'move' | 'box'; sx: number; sy: number; ox: number; oy: number; ids?: Set<string>; base?: Model; moved?: boolean } | null>(null);
  const s = useMemo(() => scene(model, p.result, options), [model, p.result, options]);
  const nodes = useMemo(() => new Map(s.nodes.map((n) => [n.id, n])), [s]);

  const toWorld = (cx: number, cy: number) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };
  const nodeAt = (x: number, y: number): NodeShape | null => {
    for (let i = s.nodes.length - 1; i >= 0; i--) {
      const n = s.nodes[i];
      const dx = Math.abs(x - n.x);
      const dy = Math.abs(y - n.y);
      if (n.kind === 'latent' ? (dx / (n.w / 2)) ** 2 + (dy / (n.h / 2)) ** 2 <= 1.1 : dx <= n.w / 2 + 2 && dy <= n.h / 2 + 2) return n;
    }
    return null;
  };

  const own = useRef(false);
  const fitView = () => {
    own.current = false;
    const el = svg.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !s.nodes.length) return setView({ x: r.width / 2 - 200, y: 60, k: 1 });
    const pad = 46;
    const k = Math.min(1.35, Math.max(0.2, Math.min((r.width - 2 * pad) / Math.max(1, s.box.w), (r.height - 2 * pad - 30) / Math.max(1, s.box.h))));
    setView({ k, x: r.width / 2 - (s.box.x + s.box.w / 2) * k, y: (r.height + 30) / 2 - (s.box.y + s.box.h / 2) * k });
  };
  const fitRef = useRef(fitView);
  fitRef.current = fitView;
  useLayoutEffect(() => fitRef.current(), [p.fitKey, model.id]);
  const told = useRef(false);
  // Follow the window until the person zooms or moves the view
  useEffect(() => {
    const o = new ResizeObserver(() => !own.current && fitRef.current());
    o.observe(svg.current!);
    return () => o.disconnect();
  }, []);
  const zoom = (f: number, cx?: number, cy?: number) =>
    setView((v) => {
      const r = svg.current!.getBoundingClientRect();
      const px = cx ?? r.width / 2;
      const py = cy ?? r.height / 2;
      const k = Math.min(3, Math.max(0.15, v.k * f));
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  // Wheel must not be passive to keep the page from scrolling
  useEffect(() => {
    const el = svg.current!;
    const f = (e: WheelEvent) => {
      e.preventDefault();
      own.current = true;
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', f, { passive: false });
    return () => el.removeEventListener('wheel', f);
  }, []);

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // Text being typed in the side panel belongs to what is selected now: save it before the selection moves
    (document.activeElement as HTMLElement | null)?.blur?.();
    const w = toWorld(e.clientX, e.clientY);
    const target = (e.target as Element).closest('[data-node],[data-edge],[data-handle]') as HTMLElement | null;
    const id = target?.dataset.node ?? target?.dataset.handle;
    svg.current!.setPointerCapture(e.pointerId);
    if (tool === 'factor') return;
    if (id && (target?.dataset.handle || tool === 'path' || tool === 'cov')) {
      setLink({ from: id, x: w.x, y: w.y, cov: tool === 'cov' || e.altKey });
      return;
    }
    if (id) {
      let sel = selected;
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        sel = new Set(selected);
        if (sel.has(id)) sel.delete(id);
        else sel.add(id);
        p.select(sel);
      } else if (!selected.has(id)) {
        sel = new Set([id]);
        p.select(sel);
      }
      // A factor carries its indicators along, unless several things were picked by hand
      const ids = new Set([...sel].filter((x) => nodes.has(x)));
      if (ids.size === 1 && !e.altKey) for (const ed of model.edges) if (ed.kind === 'load' && ed.from === id && nodes.get(ed.to)?.kind === 'observed') ids.add(ed.to);
      drag.current = { kind: 'move', sx: w.x, sy: w.y, ox: 0, oy: 0, ids, base: model };
      return;
    }
    if (target?.dataset.edge) {
      p.select(new Set([target.dataset.edge]));
      return;
    }
    if (e.shiftKey) {
      drag.current = { kind: 'box', sx: w.x, sy: w.y, ox: 0, oy: 0 };
      setBox({ x0: w.x, y0: w.y, x1: w.x, y1: w.y });
    } else {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
    }
  };
  const move = (e: React.PointerEvent) => {
    const w = toWorld(e.clientX, e.clientY);
    if (link) {
      setLink({ ...link, x: w.x, y: w.y });
      setHover(nodeAt(w.x, w.y)?.id ?? null);
      return;
    }
    const d = drag.current;
    if (!d) return setHover(nodeAt(w.x, w.y)?.id ?? null);
    if (d.kind === 'pan') {
      if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) d.moved = own.current = true;
      setView((v) => ({ ...v, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }));
    } else if (d.kind === 'box') setBox({ x0: d.sx, y0: d.sy, x1: w.x, y1: w.y });
    else {
      const dx = Math.round((w.x - d.sx) / 5) * 5;
      const dy = Math.round((w.y - d.sy) / 5) * 5;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
      d.moved = true;
      const base = new Map(d.base!.nodes.map((n) => [n.id, n]));
      p.change({ ...model, nodes: model.nodes.map((n) => (d.ids!.has(n.id) && base.has(n.id) ? { ...n, x: base.get(n.id)!.x + dx, y: base.get(n.id)!.y + dy } : n)) }, L('Move', '移动'), `move:${d.sx},${d.sy}`);
    }
  };
  const up = (e: React.PointerEvent) => {
    const w = toWorld(e.clientX, e.clientY);
    if (tool === 'factor') {
      const name = E.uniqueName(model, L('Factor', '因子'));
      const r = E.addFactor(model, name, []);
      p.change(E.updateNode(r.m, r.id, (n) => ({ ...n, x: Math.round(w.x), y: Math.round(w.y) })), L('Add factor', '添加潜变量'));
      p.select(new Set([r.id]));
      p.setTool('select');
      setRenaming(r.id);
      return;
    }
    if (link) {
      const to = nodeAt(w.x, w.y);
      if (to && to.id !== link.from) {
        const next = E.connect(model, link.from, to.id, link.cov ? 'cov' : 'path');
        if (next) {
          p.change(next, link.cov ? L('Add covariance', '添加协方差') : L('Add path', '添加路径'));
          p.select(new Set([next.edges[next.edges.length - 1].id]));
          if (next.nodes !== model.nodes) {
            requestAnimationFrame(() => fitRef.current());
            if (!told.current) toast(L('Arranged again so that every path can be seen. Move something by hand and the arrangement stays as it is.', '已重新排列，让每条路径都看得见。手动移动任意图形后，排列就不再自动改变。'));
            told.current = true;
          }
        }
      }
      setLink(null);
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'box' && box) {
      const [a, b] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
      const [c, f] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
      p.select(new Set(s.nodes.filter((n) => n.x >= a && n.x <= b && n.y >= c && n.y <= f).map((n) => n.id)));
      setBox(null);
    } else if (d?.kind === 'pan' && !d.moved) p.select(new Set());
  };

  const from = link ? nodes.get(link.from) : null;
  const edges = [...s.edges].sort((a, b) => Number(selected.has(a.id)) - Number(selected.has(b.id)));
  const rn = renaming ? nodes.get(renaming) : null;
  const rename = (v: string) => {
    const name = v.trim();
    if (rn && name && name !== rn.name) {
      if (model.nodes.some((n) => n.name === name && n.id !== rn.id)) return setRenaming(null);
      p.change(E.updateNode(model, rn.id, (n) => ({ ...n, name: name.replace(/"/g, '').slice(0, 200) })), L('Rename', '重命名'));
    }
    setRenaming(null);
  };

  return (
    <div className={`canvas tool-${tool}`}>
      <div className="canvas-tools" role="toolbar" aria-label={L('Drawing tools', '绘图工具')}>
        {(
          [
            ['select', <MousePointer2 size={15} />, L('Select and move (V)', '选择和移动（V）'), ''],
            ['factor', <Circle size={15} />, L('Add a factor (F): click where it goes', '添加潜变量（F）：在图上点一下'), L('Factor', '潜变量')],
            ['path', <MoveRight size={15} />, L('Path (P): drag from cause to effect', '路径（P）：从原因拖到结果'), L('Path', '路径')],
            ['cov', <Spline size={15} />, L('Covariance (C): drag between two variables', '协方差（C）：在两个变量之间拖动'), L('Covariance', '协方差')],
          ] as const
        ).map(([id, icon, title, label]) => (
          <button key={id} type="button" className={`tool${tool === id ? ' on' : ''}`} aria-pressed={tool === id} title={title} aria-label={title} onClick={() => p.setTool(id)}>
            {icon}
            {label && <span>{label}</span>}
          </button>
        ))}
        <span className="sep" />
        <button type="button" className="tool" title={L('Arrange automatically', '自动排列')} aria-label={L('Arrange automatically', '自动排列')} onClick={() => (p.change(E.arrange(model), L('Arrange', '自动排列')), requestAnimationFrame(() => fitRef.current()))}>
          <LayoutGrid size={15} />
        </button>
        <button type="button" className="tool" title={L('Zoom out', '缩小')} aria-label={L('Zoom out', '缩小')} onClick={() => ((own.current = true), zoom(1 / 1.2))}>
          <ZoomOut size={15} />
        </button>
        <button type="button" className="tool" title={L('Zoom in', '放大')} aria-label={L('Zoom in', '放大')} onClick={() => ((own.current = true), zoom(1.2))}>
          <ZoomIn size={15} />
        </button>
        <button type="button" className="tool" title={L('Fit to window', '适应窗口')} aria-label={L('Fit to window', '适应窗口')} onClick={fitView}>
          <Maximize size={15} />
        </button>
      </div>
      <svg
        ref={svg}
        className="diagram"
        role="application"
        aria-label={L('Path diagram', '路径图')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          // The pointer is captured by the drawing, so look the factor up by position
          const w = toWorld(e.clientX, e.clientY);
          const n = nodeAt(w.x, w.y);
          if (n?.kind === 'latent') setRenaming(n.id);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('application/x-semsmith-vars')) return;
          e.preventDefault();
          const w = toWorld(e.clientX, e.clientY);
          setDropOn(nodeAt(w.x, w.y)?.id ?? null);
        }}
        onDragLeave={() => setDropOn(null)}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData('application/x-semsmith-vars');
          if (!raw) return;
          e.preventDefault();
          const w = toWorld(e.clientX, e.clientY);
          p.onDrop(JSON.parse(raw), w.x, w.y, nodeAt(w.x, w.y)?.id ?? null);
          setDropOn(null);
        }}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`} className={p.stale ? 'stale' : ''}>
          {edges.map((e) => (
            <EdgeView key={e.id} e={e} on={selected.has(e.id)} />
          ))}
          {s.errors.map((e) => (
            <g key={e.node} className="err">
              <circle cx={e.x} cy={e.y} r={e.r} />
              <text x={e.x} y={e.y + 3.5} textAnchor="middle">
                e
              </text>
            </g>
          ))}
          {s.nodes.map((n) => (
            <g key={n.id} data-node={n.id} className={`node ${n.kind}${selected.has(n.id) ? ' on' : ''}${dropOn === n.id || (link && hover === n.id && link.from !== n.id) ? ' target' : ''}${p.unknown.has(n.id) ? ' unknown' : ''}`}>
              {n.kind === 'latent' ? <ellipse cx={n.x} cy={n.y} rx={n.w / 2} ry={n.h / 2} /> : <rect x={n.x - n.w / 2} y={n.y - n.h / 2} width={n.w} height={n.h} rx={2} />}
              <text x={n.x} y={n.sub ? n.y : n.y + 4.5} textAnchor="middle" className="name">
                {n.name}
              </text>
              {n.sub && (
                <text x={n.x} y={n.y + 14} textAnchor="middle" className="sub">
                  {n.sub}
                </text>
              )}
              {p.unknown.has(n.id) && <title>{L('This variable is not in the data', '数据里没有这个变量')}</title>}
            </g>
          ))}
          {edges.map((e) => e.label && <EdgeLabel key={e.id} e={e} on={selected.has(e.id)} />)}
          {tool === 'select' && hover && !link && !drag.current && nodes.has(hover) && <Handle n={nodes.get(hover)!} />}
          {link && from && <path className="linking" d={link.cov ? `M${from.x} ${from.y}Q${(from.x + link.x) / 2 + 40} ${(from.y + link.y) / 2 - 40} ${link.x} ${link.y}` : `M${from.x} ${from.y}L${link.x} ${link.y}`} />}
          {box && <rect className="marquee" x={Math.min(box.x0, box.x1)} y={Math.min(box.y0, box.y1)} width={Math.abs(box.x1 - box.x0)} height={Math.abs(box.y1 - box.y0)} />}
        </g>
      </svg>
      {model.nodes.length > 1 && selected.size < 2 && <p className="canvas-hint">{L('Shift-click or Shift-drag: select several · Double-click a factor: rename · Drag the background: move the view', '按住 Shift 点击或拖动：多选 · 双击潜变量：重命名 · 拖动空白处：移动视图')}</p>}
      {rn && (
        <input
          className="input rename"
          autoFocus
          defaultValue={rn.name}
          style={{ left: view.x + (rn.x - rn.w / 2) * view.k, top: view.y + rn.y * view.k - 14, width: Math.max(90, rn.w * view.k) }}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setRenaming(null);
            e.stopPropagation();
          }}
        />
      )}
    </div>
  );
}

function EdgeView({ e, on }: { e: EdgeShape; on: boolean }) {
  return (
    <g data-edge={e.kind === 'error' ? undefined : e.id} className={`edge ${e.kind}${on ? ' on' : ''}${e.ns ? ' ns' : ''}${e.fixed ? ' fixed' : ''}`}>
      <path className="hit" d={e.d} />
      <path className="line" d={e.d} />
      {e.heads.map((h, i) => (
        <polygon key={i} points={h} />
      ))}
    </g>
  );
}

function EdgeLabel({ e, on }: { e: EdgeShape; on: boolean }) {
  const w = textWidth(e.label!, 11.5) + 6;
  return (
    <g data-edge={e.id} className={`edge-label${on ? ' on' : ''}${e.ns ? ' ns' : ''}`}>
      <rect x={e.lx - w / 2} y={e.ly - 8} width={w} height={16} rx={2} />
      <text x={e.lx} y={e.ly + 4} textAnchor="middle">
        {e.label}
      </text>
    </g>
  );
}

/** Small handle on the side of a variable: drag it to another variable to draw a path. */
function Handle({ n }: { n: NodeShape }) {
  const x = n.x + n.w / 2;
  return (
    <g data-handle={n.id} className="handle">
      <circle cx={x} cy={n.y} r={9} />
      <path d={`M${x - 4} ${n.y}h7m-3 -3l3 3l-3 3`} />
      <title>{L('Drag to another variable to draw a path (Alt: covariance)', '拖到另一个变量画路径（按住 Alt 画协方差）')}</title>
    </g>
  );
}
