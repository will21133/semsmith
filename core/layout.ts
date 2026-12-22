// Automatic layout of a path diagram: causes on the left, outcomes on the right, indicators on the outside.
import { indicatorIds, type Model, type Node } from './model.ts';

export const SIZE = { latent: { w: 132, h: 66 }, observed: { w: 88, h: 34 } };

/** Rough width of a name at 13 px (CJK characters are full width). */
export function textWidth(s: string, size = 13): number {
  let w = 0;
  for (const c of s) w += /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(c) ? 1 : /[ilj.,:;|'I]/.test(c) ? 0.32 : /[A-Zmw]/.test(c) ? 0.72 : 0.56;
  return w * size;
}
export function nodeSize(n: Pick<Node, 'name' | 'kind'>): { w: number; h: number } {
  const s = SIZE[n.kind];
  const w = textWidth(n.name) + (n.kind === 'latent' ? 48 : 22);
  return { w: Math.round(Math.min(n.kind === 'latent' ? 220 : 190, Math.max(s.w, w))), h: s.h };
}
const ROW = 46;

export function layout(m: Model): Node[] {
  const ind = indicatorIds(m);
  const kind = new Map(m.nodes.map((n) => [n.id, n.kind]));
  const struct = m.nodes.filter((n) => !ind.has(n.id));
  // Rank = longest path from a cause (cycles are cut)
  const rank = new Map<string, number>();
  const into = new Map<string, string[]>();
  for (const e of m.edges) if (e.kind !== 'cov' && !ind.has(e.to)) into.set(e.to, [...(into.get(e.to) ?? []), e.from]);
  const visit = (id: string, stack: Set<string>): number => {
    if (rank.has(id)) return rank.get(id)!;
    if (stack.has(id)) return 0;
    stack.add(id);
    const r = Math.max(0, ...(into.get(id) ?? []).map((f) => visit(f, stack) + 1));
    stack.delete(id);
    rank.set(id, r);
    return r;
  };
  struct.forEach((n) => visit(n.id, new Set()));
  const maxRank = Math.max(0, ...struct.map((n) => rank.get(n.id)!));
  const items = new Map<string, string[]>();
  const owner = new Set<string>();
  for (const e of m.edges)
    if (e.kind === 'load' && ind.has(e.to) && !owner.has(e.to)) {
      owner.add(e.to);
      items.set(e.from, [...(items.get(e.from) ?? []), e.to]);
    }
  const pos = new Map<string, { x: number; y: number }>();
  const boxW = Math.max(SIZE.observed.w, ...m.nodes.filter((n) => ind.has(n.id)).map((n) => nodeSize(n).w));
  const cols = Array.from({ length: maxRank + 1 }, (_, r) => struct.filter((n) => rank.get(n.id) === r));
  const side = (r: number) => (r === 0 ? 'left' : r === maxRank ? 'right' : 'row');
  const height = (n: Node, r: number) => {
    const k = items.get(n.id)?.length ?? 0;
    const own = kind.get(n.id) === 'latent' ? 92 : 58;
    return side(r) === 'row' ? own + (k ? 86 : 30) : Math.max(own, k * ROW) + 26;
  };
  const heights = cols.map((c, r) => c.reduce((s, n) => s + height(n, r), 0));
  const H = Math.max(...heights, 1);
  // An arrow that jumps over a column would run through a node in its middle: move it out of the way
  const skippedAt = (r: number) => m.edges.some((e) => e.kind !== 'cov' && rank.has(e.from) && rank.has(e.to) && rank.get(e.from)! < r && rank.get(e.to)! > r);
  const stagger = (r: number) => r > 0 && r < maxRank && cols[r].length === 1 && skippedAt(r);
  let x = 0;
  let before = 0;
  let up = false;
  cols.forEach((c, r) => {
    const widest = side(r) === 'row' ? Math.max(0, ...c.map((n) => (items.get(n.id)?.length ?? 0) * (boxW + 10))) : 0;
    x += r === 0 ? (c.some((n) => items.get(n.id)) ? 218 + boxW / 2 + 10 : 80) : stagger(r) && stagger(r - 1) ? 236 : (stagger(r) || stagger(r - 1)) && widest < 480 && before < 240 ? 252 : Math.max(250, before + Math.max(widest / 2, 66) + (widest && before > 70 ? 34 : 84));
    before = Math.max(66, widest / 2);
    let y = (H - heights[r]) / 2;
    const skipped = skippedAt(r);
    // Alternating above and below keeps serial mediators apart and the arrows uncrossed
    if (skipped && c.length === 1) {
      up = !up;
      y += (up ? -1 : 1) * (items.get(c[0].id)?.length ? 112 : 96);
    } else if (skipped && c.length % 2) y -= heights[r] / c.length / 2;
    c.forEach((n, k) => {
      const h = height(n, r);
      const its = items.get(n.id) ?? [];
      const cy = y + h / 2;
      if (side(r) === 'row' && its.length) {
        const above = skipped && c.length === 1 ? up : k < c.length / 2;
        const ny = above ? cy + 32 : cy - 32;
        pos.set(n.id, { x, y: ny });
        its.forEach((id, j) => pos.set(id, { x: x + (j - (its.length - 1) / 2) * (boxW + 10), y: ny + (above ? -88 : 88) }));
      } else {
        pos.set(n.id, { x, y: cy });
        const dx = (side(r) === 'right' ? 1 : -1) * (130 + boxW / 2 + 44);
        its.forEach((id, j) => pos.set(id, { x: x + dx, y: cy + (j - (its.length - 1) / 2) * ROW }));
      }
      y += h;
    });
  });
  const top = Math.min(0, ...[...pos.values()].map((v) => v.y - 20));
  for (const v of pos.values()) v.y -= top;
  return m.nodes.map((n) => {
    const p = pos.get(n.id) ?? { x: 80, y: 40 };
    return { ...n, x: Math.round(p.x), y: Math.round(p.y) };
  });
}
