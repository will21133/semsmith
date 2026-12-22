// The path diagram as shapes. The interface draws these shapes and adds interaction; exports write them as SVG.
import { endogenous, indicatorIds, type Model, type Node } from './model.ts';
import { autoCovariances } from './spec.ts';
import { nodeSize, textWidth } from './layout.ts';
import type { Estimate, Result } from './results.ts';

export interface DiagramOptions {
  show: 'std' | 'est' | 'none';
  stars: boolean;
  /** Error terms as small circles */
  errors: boolean;
  /** Explained variance under the names of outcomes */
  r2: boolean;
  /** Automatic covariances between exogenous variables */
  autoCov: boolean;
  /** Digits after the decimal point */
  digits: number;
}
export const DEFAULT_DIAGRAM: DiagramOptions = { show: 'std', stars: true, errors: false, r2: true, autoCov: true, digits: 2 };

export interface NodeShape {
  id: string;
  kind: Node['kind'];
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  sub?: string;
}
export interface EdgeShape {
  id: string;
  kind: 'load' | 'reg' | 'cov' | 'auto' | 'error';
  from: string;
  to: string;
  d: string;
  /** Arrowheads as polygon points */
  heads: string[];
  label?: string;
  lx: number;
  ly: number;
  /** Not significant at .05, drawn dashed */
  ns?: boolean;
  fixed?: boolean;
}
export interface Scene {
  nodes: NodeShape[];
  edges: EdgeShape[];
  errors: { node: string; x: number; y: number; r: number }[];
  box: { x: number; y: number; w: number; h: number };
}

/** Where a ray from the centre in direction (dx, dy) leaves the shape. */
export function border(n: { x: number; y: number; w: number; h: number; kind: Node['kind'] }, dx: number, dy: number): { x: number; y: number } {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  if (n.kind === 'latent') {
    const k = 1 / Math.sqrt((ux / (n.w / 2)) ** 2 + (uy / (n.h / 2)) ** 2);
    return { x: n.x + ux * k, y: n.y + uy * k };
  }
  const k = Math.min(ux ? n.w / 2 / Math.abs(ux) : Infinity, uy ? n.h / 2 / Math.abs(uy) : Infinity);
  return { x: n.x + ux * k, y: n.y + uy * k };
}

const f1 = (v: number) => (Math.round(v * 10) / 10).toString();
function head(x: number, y: number, ux: number, uy: number, s = 8): string {
  const bx = x - ux * s;
  const by = y - uy * s;
  const w = s * 0.42;
  return `${f1(x)},${f1(y)} ${f1(bx - uy * w)},${f1(by + ux * w)} ${f1(bx + uy * w)},${f1(by - ux * w)}`;
}

/** Number in journal style for coefficients: two decimals, a real minus sign. */
export function coef(v: number, digits: number): string {
  const s = Math.abs(v).toFixed(digits);
  return (v < 0 && Number(s) !== 0 ? '−' : '') + s;
}
export const starsOf = (p: number | null) => (p === null ? '' : p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : '');

export function scene(m: Model, r: Result | null, o: DiagramOptions): Scene {
  const nodes: NodeShape[] = m.nodes.map((n) => ({ id: n.id, kind: n.kind, name: n.name, x: n.x, y: n.y, ...nodeSize(n) }));
  const at = new Map(nodes.map((n) => [n.id, n]));
  const ind = indicatorIds(m);
  const endo = endogenous(m);
  if (r && o.r2)
    for (const n of nodes) {
      const v = r.r2.find((x) => x.name === n.name);
      if (v && !ind.has(n.id)) n.sub = `R² = ${coef(v.r2, o.digits).replace(/^(−?)0\./, '$1.')}`;
    }
  const byEdge = new Map<string, Estimate>();
  const byPair = new Map<string, Estimate>();
  for (const e of r?.estimates ?? []) {
    if (e.group) continue;
    if (e.edge) byEdge.set(e.edge, e);
    else if (e.auto) byPair.set([e.lhs, e.rhs].sort().join('|'), e);
  }
  const labelOf = (e: Estimate | undefined, x?: { fixed?: number; label?: string }): { label?: string; ns?: boolean } => {
    if (e && o.show !== 'none') {
      const v = o.show === 'std' ? e.std : e.est;
      if (v === null) return {};
      // Standardised values are written like correlations: .36
      return { label: (o.show === 'std' && Math.abs(v) < 1 ? coef(v, o.digits).replace(/^(−?)0\./, '$1.') : coef(v, o.digits)) + (o.stars && e.free ? starsOf(e.p) : ''), ns: e.free && e.p !== null && e.p >= 0.05 };
    }
    if (x?.fixed !== undefined) return { label: String(x.fixed) };
    if (x?.label) return { label: x.label };
    return {};
  };
  const edges: EdgeShape[] = [];
  const pairs = new Set(m.edges.filter((e) => e.kind !== 'cov').map((e) => `${e.from}>${e.to}`));
  // Away from the indicators (or the factor, for covariances between indicators)
  const neighbours = new Map<string, NodeShape[]>();
  for (const e of m.edges) {
    if (e.kind !== 'load') continue;
    const a = at.get(e.from)!;
    const b = at.get(e.to)!;
    neighbours.set(e.from, [...(neighbours.get(e.from) ?? []), b]);
    neighbours.set(e.to, [...(neighbours.get(e.to) ?? []), a]);
  }
  const curve = (a: NodeShape, b: NodeShape) => {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    let nx = -dy / d;
    let ny = dx / d;
    let s = 0;
    for (const n of [...(neighbours.get(a.id) ?? []), ...(neighbours.get(b.id) ?? [])]) s += (n.x - mx) * nx + (n.y - my) * ny;
    // No indicators: away from the outcomes, which are on the right
    if (Math.abs(s) < 1) s = nx + ny * 0.01;
    if (s > 0) (nx = -nx), (ny = -ny);
    const bulge = Math.min(170, 26 + d * 0.32);
    const cx = mx + nx * bulge * 1.35;
    const cy = my + ny * bulge * 1.35;
    const p = border(a, cx - a.x, cy - a.y);
    const q = border(b, cx - b.x, cy - b.y);
    const la = Math.hypot(p.x - cx, p.y - cy) || 1;
    const lb = Math.hypot(q.x - cx, q.y - cy) || 1;
    return {
      d: `M${f1(p.x)} ${f1(p.y)}Q${f1(cx)} ${f1(cy)} ${f1(q.x)} ${f1(q.y)}`,
      heads: [head(p.x, p.y, (p.x - cx) / la, (p.y - cy) / la, 7), head(q.x, q.y, (q.x - cx) / lb, (q.y - cy) / lb, 7)],
      lx: (p.x + 2 * cx + q.x) / 4,
      ly: (p.y + 2 * cy + q.y) / 4,
    };
  };
  for (const e of m.edges) {
    const a = at.get(e.from)!;
    const b = at.get(e.to)!;
    const l = labelOf(byEdge.get(e.id), e);
    if (e.kind === 'cov') {
      edges.push({ id: e.id, kind: 'cov', from: e.from, to: e.to, ...curve(a, b), ...l, ...(e.fixed !== undefined ? { fixed: true } : {}) });
      continue;
    }
    let ox = 0;
    let oy = 0;
    if (pairs.has(`${e.to}>${e.from}`)) {
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      ox = (-(b.y - a.y) / d) * 9;
      oy = ((b.x - a.x) / d) * 9;
    }
    const p0 = border(a, b.x - a.x, b.y - a.y);
    const q0 = border(b, a.x - b.x, a.y - b.y);
    const p = { x: p0.x + ox, y: p0.y + oy };
    const q = { x: q0.x + ox, y: q0.y + oy };
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const ux = (q.x - p.x) / len;
    const uy = (q.y - p.y) / len;
    // Loadings are labelled near their indicator so that a fan of arrows stays readable
    const w = e.kind === 'load' && ind.has(e.to) ? 0.62 : 0.5;
    edges.push({
      id: e.id,
      kind: e.kind,
      from: e.from,
      to: e.to,
      d: `M${f1(p.x)} ${f1(p.y)}L${f1(q.x - ux * 6)} ${f1(q.y - uy * 6)}`,
      heads: [head(q.x, q.y, ux, uy)],
      lx: p.x + (q.x - p.x) * w,
      ly: p.y + (q.y - p.y) * w,
      ...l,
      ...(e.fixed !== undefined ? { fixed: true } : {}),
    });
  }
  if (o.autoCov)
    for (const [x, y] of autoCovariances(m)) {
      const a = at.get(x)!;
      const b = at.get(y)!;
      edges.push({ id: `auto:${x}|${y}`, kind: 'auto', from: x, to: y, ...curve(a, b), ...labelOf(byPair.get([a.name, b.name].sort().join('|'))) });
    }
  spreadLabels(edges, nodes);
  const errors: Scene['errors'] = [];
  if (o.errors)
    for (const n of nodes) {
      if (!endo.has(n.id)) continue;
      // The direction with the most free space between the arrows and curves of this node
      const used: number[] = [];
      for (const e of edges) {
        if (e.from !== n.id && e.to !== n.id) continue;
        const o2 = at.get(e.from === n.id ? e.to : e.from)!;
        used.push(e.kind === 'cov' || e.kind === 'auto' ? Math.atan2(e.ly - n.y, e.lx - n.x) : Math.atan2(o2.y - n.y, o2.x - n.x));
      }
      let sx = 0;
      let sy = -1;
      let gap = -1;
      for (const deg of [-90, 180, 0, 90, -135, -45, 135, 45]) {
        const t = (deg * Math.PI) / 180;
        const g = Math.min(Math.PI, ...used.map((u) => Math.abs(Math.atan2(Math.sin(u - t), Math.cos(u - t)))));
        if (g > gap + 0.05) (gap = g), (sx = Math.cos(t)), (sy = Math.sin(t));
      }
      const l = Math.hypot(sx, sy) || 1;
      const b = border(n, sx, sy);
      const x = b.x + (sx / l) * 32;
      const y = b.y + (sy / l) * 32;
      errors.push({ node: n.id, x, y, r: 9 });
      const px = b.x + (sx / l) * 23;
      const py = b.y + (sy / l) * 23;
      edges.push({ id: `err:${n.id}`, kind: 'error', from: n.id, to: n.id, d: `M${f1(px)} ${f1(py)}L${f1(b.x + (sx / l) * 5)} ${f1(b.y + (sy / l) * 5)}`, heads: [head(b.x, b.y, -sx / l, -sy / l, 6)], lx: 0, ly: 0 });
    }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const grow = (x: number, y: number, w = 0, h = 0) => {
    x0 = Math.min(x0, x - w);
    y0 = Math.min(y0, y - h);
    x1 = Math.max(x1, x + w);
    y1 = Math.max(y1, y + h);
  };
  for (const n of nodes) grow(n.x, n.y, n.w / 2, n.h / 2);
  for (const e of errors) grow(e.x, e.y, e.r, e.r);
  for (const e of edges) if (e.kind === 'cov' || e.kind === 'auto') grow(e.lx, e.ly, 24, 10);
  if (!nodes.length) (x0 = 0), (y0 = 0), (x1 = 400), (y1 = 300);
  return { nodes, edges, errors, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

/** Move labels along their straight arrow when they would cover another label or a variable. */
function spreadLabels(edges: EdgeShape[], nodes: NodeShape[]) {
  const placed: { x: number; y: number; w: number; h: number }[] = nodes.map((n) => ({ x: n.x, y: n.y, w: n.w / 2, h: n.h / 2 }));
  const hit = (x: number, y: number, w: number) => placed.reduce((s, b) => s + (Math.abs(b.x - x) < b.w + w && Math.abs(b.y - y) < b.h + 8 ? 1 : 0), 0);
  for (const e of edges) {
    if (!e.label) continue;
    const w = textWidth(e.label, 11.5) / 2 + 2;
    const m = e.d.match(/^M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)$/);
    if (m) {
      const [x1, y1, x2, y2] = m.slice(1).map(Number);
      const base = (e.lx - x1) / (x2 - x1 || 1) || (e.ly - y1) / (y2 - y1 || 1) || 0.5;
      let best = { s: Infinity, x: e.lx, y: e.ly };
      for (const k of [0, 0.08, -0.08, 0.16, -0.16, 0.24, -0.24, 0.32, -0.32]) {
        const t = base + k;
        if (t < 0.12 || t > 0.9) continue;
        const x = x1 + (x2 - x1) * t;
        const y = y1 + (y2 - y1) * t;
        const s = hit(x, y, w);
        if (s < best.s) best = { s, x, y };
        if (!s) break;
      }
      e.lx = best.x;
      e.ly = best.y;
    }
    placed.push({ x: e.lx, y: e.ly, w, h: 8 });
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Black-and-white SVG for papers. */
export function diagramSvg(m: Model, r: Result | null, o: DiagramOptions): string {
  const s = scene(m, r, o);
  const pad = 16;
  const { x, y, w, h } = { x: s.box.x - pad, y: s.box.y - pad, w: s.box.w + 2 * pad, h: s.box.h + 2 * pad };
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f1(x)} ${f1(y)} ${f1(w)} ${f1(h)}" width="${f1(w)}" height="${f1(h)}" font-family="Arial, Helvetica, 'PingFang SC', 'Microsoft YaHei', sans-serif">`);
  out.push(`<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="#ffffff"/>`);
  for (const e of s.edges) {
    out.push(`<path d="${e.d}" fill="none" stroke="#222222" stroke-width="1.1"${e.ns ? ' stroke-dasharray="5 3"' : ''}/>`);
    for (const p of e.heads) out.push(`<polygon points="${p}" fill="#222222"/>`);
  }
  for (const e of s.errors) out.push(`<circle cx="${f1(e.x)}" cy="${f1(e.y)}" r="${e.r}" fill="#ffffff" stroke="#222222" stroke-width="1"/>`, `<text x="${f1(e.x)}" y="${f1(e.y + 3.5)}" text-anchor="middle" font-size="10">e</text>`);
  for (const n of s.nodes) {
    if (n.kind === 'latent') out.push(`<ellipse cx="${f1(n.x)}" cy="${f1(n.y)}" rx="${f1(n.w / 2)}" ry="${f1(n.h / 2)}" fill="#ffffff" stroke="#222222" stroke-width="1.3"/>`);
    else out.push(`<rect x="${f1(n.x - n.w / 2)}" y="${f1(n.y - n.h / 2)}" width="${f1(n.w)}" height="${f1(n.h)}" fill="#ffffff" stroke="#222222" stroke-width="1.1"/>`);
    const ty = n.sub ? n.y : n.y + 4.5;
    out.push(`<text x="${f1(n.x)}" y="${f1(ty)}" text-anchor="middle" font-size="13" fill="#111111">${esc(n.name)}</text>`);
    if (n.sub) out.push(`<text x="${f1(n.x)}" y="${f1(n.y + 14)}" text-anchor="middle" font-size="10.5" fill="#444444">${esc(n.sub)}</text>`);
  }
  for (const e of s.edges) {
    if (!e.label) continue;
    const tw = textWidth(e.label, 11.5) + 5;
    out.push(`<rect x="${f1(e.lx - tw / 2)}" y="${f1(e.ly - 8)}" width="${f1(tw)}" height="16" fill="#ffffff"/>`);
    out.push(`<text x="${f1(e.lx)}" y="${f1(e.ly + 4)}" text-anchor="middle" font-size="11.5" fill="#111111">${esc(e.label)}</text>`);
  }
  out.push('</svg>');
  return out.join('\n');
}
