// A moderation analysis as text, tables and a plot, in English or Chinese.
import type { Moderation, ProcessResult, Slope } from './process.ts';
import { num, num1, pText, type Lang, type Table } from './report.ts';
import { escapeXml } from './xml.ts';

const pq = (p: number) => (p < 0.001 ? 'p < .001' : `p = ${num1(p, 3)}`);
const ci = (x: { lo: number; hi: number }, d = 3) => `[${num(x.lo, d)}, ${num(x.hi, d)}]`;
const sig = (x: { lo: number; hi: number }) => Number.isFinite(x.lo) && (x.lo > 0 || x.hi < 0);
const pc = (r: ProcessResult) => String(Math.round(r.level * 1000) / 10);

/** Where on W: "low (mean − 1 SD), 3.64" */
function place(x: { w: number | null; label: Slope['label'] | null }, zh: boolean): string {
  if (x.w === null) return '';
  const v = num(x.w, 2);
  if (x.label === 'value') return v;
  const name = { low: zh ? '低（均值 − 1 SD' : 'low (mean − 1 SD', mean: zh ? '中（均值' : 'average (mean', high: zh ? '高（均值 + 1 SD' : 'high (mean + 1 SD' }[x.label!];
  return zh ? `${name}，${v}）` : `${name}, ${v})`;
}
export const placeName = (w: string | null, x: { w: number | null; label: Slope['label'] | null }, zh: boolean) => (x.w === null ? '' : x.label === 'value' ? `${w} = ${place(x, zh)}` : `${w}${zh ? '' : ' '}${place(x, zh)}`);
export const pathName = (m: Moderation) => `${m.from} → ${m.to}`;

export function processTitle(r: ProcessResult, lang: Lang): string {
  const zh = lang === 'zh', { w, m } = r.names;
  return !m.length ? (zh ? '调节效应' : 'Moderation') : !w ? (zh ? '中介效应' : 'Mediation') : zh ? '有调节的中介' : 'Moderated mediation';
}

export function processText(r: ProcessResult, lang: Lang): string {
  const zh = lang === 'zh', { x, y, w, m } = r.names, out: string[] = [];
  const cov = r.spec.covariates.map((v) => v.name), L = pc(r);
  const scale = r.means.filter((v) => v.items > 1).map((v) => (zh ? `${v.name}（${v.items} 题，α = ${num1(v.alpha, 2)}）` : `${v.name} (${v.items} items, α = ${num1(v.alpha, 2)})`));
  out.push(zh
    ? `以${x}为自变量、${y}为因变量${m.length ? `、${m.join('、')}为中介变量` : ''}${w ? `、${w}为调节变量` : ''}${cov.length ? `，控制${cov.join('、')}` : ''}，进行回归分析（N = ${r.n}${r.dropped ? `，${r.dropped} 行因缺失值未纳入` : ''}）。${scale.length ? `量表得分为各题的平均：${scale.join('；')}。` : ''}${w && r.spec.center ? '构造乘积项之前，相关变量已中心化。' : ''}${r.spec.robust ? '采用异方差稳健标准误（HC3）。' : ''}`
    : `Regressions were run with ${x} as predictor and ${y} as outcome${m.length ? `, ${m.join(', ')} as mediator${m.length > 1 ? 's' : ''}` : ''}${w ? `, ${w} as moderator` : ''}${cov.length ? `, controlling for ${cov.join(', ')}` : ''} (N = ${r.n}${r.dropped ? `; ${r.dropped} rows with missing values were left out` : ''}). ${scale.length ? `Scale scores are means of the items: ${scale.join('; ')}. ` : ''}${w && r.spec.center ? 'Variables were mean-centred before they were multiplied. ' : ''}${r.spec.robust ? 'Standard errors are robust to unequal variances (HC3).' : ''}`.trim());
  for (const q of r.moderation) {
    const e = r.equations.find((v) => v.outcome === q.to)!, c = e.coefs.find((v) => v.name === `${q.from} × ${w}`)!, add = e.added.find((v) => v.term === c.name)!, yes = c.p < 1 - r.level;
    const each = q.slopes.map((s) => `${placeName(w, s, zh)}${zh ? '：' : ': '}B = ${num(s.b)}, ${L}% CI ${ci(s)}, ${pq(s.p)}`).join(zh ? '；' : '; ');
    out.push((zh
      ? `${w}${yes ? '显著调节' : '没有显著调节'}${q.from}对${q.to}的作用：交互项 B = ${num(c.b)}, SE = ${num(c.se)}, t(${e.df2}) = ${num(c.t, 2)}, ${pq(c.p)}, ΔR² = ${num1(add.dr2, 3)}。${q.from}的作用：${each}。`
      : `${w} ${yes ? 'moderated' : 'did not significantly moderate'} the effect of ${q.from} on ${q.to}: interaction B = ${num(c.b)}, SE = ${num(c.se)}, t(${e.df2}) = ${num(c.t, 2)}, ${pq(c.p)}, ΔR² = ${num1(add.dr2, 3)}. Effect of ${q.from}: ${each}.`) + jnText(r, q, zh));
  }
  if (r.indirect.length) {
    if (r.bootstrap) out.push(zh ? `间接效应用百分位自助法检验（重复抽样 ${r.bootstrap.asked} 次${r.bootstrap.used < r.bootstrap.asked ? `，其中 ${r.bootstrap.used} 次可用` : ''}），区间不包含 0 即为显著。` : `Indirect effects were tested with percentile bootstrap intervals (${r.bootstrap.asked} resamples${r.bootstrap.used < r.bootstrap.asked ? `, ${r.bootstrap.used} of them usable` : ''}); an interval without 0 means a significant effect.`);
    for (const via of [...m, '']) {
      const list = r.indirect.filter((v) => v.via === via), one = r.index.find((v) => v.via === via);
      if (!list.length) continue;
      const name = via ? `${x} → ${via} → ${y}` : zh ? '间接效应合计' : 'Total indirect effect';
      const say = (v: (typeof list)[0]) => `${v.w === null ? '' : `${placeName(w, v, zh)}${zh ? '时，' : ': '}`}${num(v.est)}${Number.isFinite(v.lo) ? `, ${L}% CI ${ci(v)}` : ''}${Number.isFinite(v.lo) ? (sig(v) ? (zh ? '（显著）' : ' (significant)') : zh ? '（不显著）' : ' (not significant)') : ''}`;
      let s = `${name}${zh ? '：' : ': '}${list.map(say).join(zh ? '；' : '; ')}${zh ? '。' : '.'}`;
      if (one) s += zh
        ? `${one.kind === 'index' ? '有调节的中介指数' : '高低两端间接效应之差'}为 ${num(one.est)}${Number.isFinite(one.lo) ? `, ${L}% CI ${ci(one)}，${sig(one) ? `说明这个间接效应随${w}变化` : `不能说明这个间接效应随${w}变化`}` : ''}。`
        : ` ${one.kind === 'index' ? 'Index of moderated mediation' : 'Difference between the two ends'} = ${num(one.est)}${Number.isFinite(one.lo) ? `, ${L}% CI ${ci(one)}: ${sig(one) ? `the indirect effect depends on ${w}` : `no evidence that the indirect effect depends on ${w}`}` : ''}.`;
      out.push(s);
    }
    const d = r.direct;
    if (d.length === 1) out.push(zh ? `直接效应 ${x} → ${y}：B = ${num(d[0].b)}, ${L}% CI ${ci(d[0])}, ${pq(d[0].p)}。` : `Direct effect ${x} → ${y}: B = ${num(d[0].b)}, ${L}% CI ${ci(d[0])}, ${pq(d[0].p)}.`);
  }
  return out.join('\n\n');
}

function jnText(r: ProcessResult, q: Moderation, zh: boolean): string {
  if (r.binary) return '';
  const { w } = r.names, W = r.means.find((v) => v.name === w)!;
  if (!q.jn.length) return zh ? `Johnson–Neyman 法：在${w}的整个取值范围（${num(W.min, 2)} 到 ${num(W.max, 2)}）内，${q.from}的作用${q.startsSignificant ? '都显著' : '都不显著'}。` : ` Johnson–Neyman: over the whole range of ${w} (${num(W.min, 2)} to ${num(W.max, 2)}) the effect of ${q.from} is ${q.startsSignificant ? 'significant' : 'not significant'}.`;
  const edges = [W.min, ...q.jn.map((v) => v.w), W.max], shares = [0, ...q.jn.map((v) => v.below), 1], parts: string[] = [];
  let on = q.startsSignificant;
  for (let i = 0; i + 1 < edges.length; i++, on = !on) if (on) {
    const part = shares[i + 1] - shares[i], share = part < 1 && part > 0.995 ? (zh ? '99% 以上' : 'over 99%') : part > 0 && part < 0.005 ? (zh ? '不到 1%' : 'under 1%') : `${Math.round(part * 100)}%`;
    const span = i === 0 ? (zh ? `低于 ${num(edges[1], 2)}` : `below ${num(edges[1], 2)}`) : i + 2 === edges.length ? (zh ? `高于 ${num(edges[i], 2)}` : `above ${num(edges[i], 2)}`) : zh ? `在 ${num(edges[i], 2)} 到 ${num(edges[i + 1], 2)} 之间` : `between ${num(edges[i], 2)} and ${num(edges[i + 1], 2)}`;
    parts.push(zh ? `${w}${span} 时（${share} 的样本）` : `${w} is ${span} (${share} of the sample)`);
  }
  return zh ? `Johnson–Neyman 法：${parts.join('、')}，${q.from}的作用显著。` : ` Johnson–Neyman: the effect of ${q.from} is significant when ${parts.join(' or ')}.`;
}

export function processTables(r: ProcessResult, lang: Lang): Table[] {
  const zh = lang === 'zh', { w, x, y } = r.names, L = `${pc(r)}% CI`, out: Table[] = [];
  out.push({
    title: zh ? '变量' : 'Variables', sheet: zh ? '变量' : 'Variables',
    rows: [[zh ? '变量' : 'Variable', zh ? '题数' : 'Items', 'α', zh ? '均值' : 'M', 'SD', zh ? '最小' : 'Min', zh ? '最大' : 'Max'], ...r.means.map((v) => [v.name, String(v.items), v.alpha === null ? '–' : num1(v.alpha, 2), num(v.mean, 2), num(v.sd, 2), num(v.min, 2), num(v.max, 2)])],
    note: `N = ${r.n}`,
  });
  for (const e of r.equations) out.push({
    title: zh ? `回归：${e.outcome}` : `Regression: ${e.outcome}`, sheet: zh ? `回归 ${e.outcome}` : `Regression ${e.outcome}`,
    rows: [[zh ? '预测变量' : 'Predictor', 'B', 'SE', 't', 'p', L], ...e.coefs.map((c) => [c.name || (zh ? '常数' : 'Constant'), num(c.b), num(c.se), num(c.t, 2), pText(c.p), ci(c)])],
    note: `R² = ${num1(e.r2, 3)}, F(${e.df1}, ${e.df2}) = ${num(e.f, 2)}, ${pq(e.p)}${e.added.map((a) => `; ${a.term}: ΔR² = ${num1(a.dr2, 3)}, F(1, ${a.df2}) = ${num(a.f, 2)}, ${pq(a.p)}`).join('')}${r.spec.robust ? (zh ? '。HC3 稳健标准误' : '. HC3 standard errors') : ''}`,
  });
  for (const q of r.moderation) out.push({
    title: zh ? `简单斜率：${pathName(q)}` : `Simple slopes: ${pathName(q)}`, sheet: zh ? `斜率 ${pathName(q)}` : `Slopes ${pathName(q)}`,
    rows: [[w!, 'B', 'SE', 't', 'p', L], ...q.slopes.map((s) => [place(s, zh), num(s.b), num(s.se), num(s.t, 2), pText(s.p), ci(s)])],
    note: jnText(r, q, zh).trim() || undefined,
  });
  if (r.indirect.length) out.push({
    title: zh ? '间接效应和直接效应' : 'Indirect and direct effects', sheet: zh ? '间接效应' : 'Indirect effects',
    rows: [[zh ? '路径' : 'Path', ...(w ? [w] : []), zh ? '估计值' : 'Estimate', 'SE', L],
      ...r.indirect.map((v) => [v.via ? `${x} → ${v.via} → ${y}` : zh ? '间接效应合计' : 'Total indirect', ...(w ? [v.w === null ? '' : place(v, zh)] : []), num(v.est), num(v.se), Number.isFinite(v.lo) ? ci(v) : '–']),
      ...r.index.map((v) => [`${x} → ${v.via} → ${y}`, ...(w ? [v.kind === 'index' ? (zh ? '有调节的中介指数' : 'Index of moderated mediation') : zh ? '高 − 低' : 'High − low'] : []), num(v.est), num(v.se), Number.isFinite(v.lo) ? ci(v) : '–']),
      ...r.direct.map((s) => [`${x} → ${y}${zh ? '（直接）' : ' (direct)'}`, ...(w ? [r.direct.length > 1 ? place(s, zh) : ''] : []), num(s.b), num(s.se), ci(s)])],
    note: r.bootstrap ? (zh ? `间接效应：百分位自助法区间，${r.bootstrap.used} 次重复抽样` : `Indirect effects: percentile bootstrap intervals, ${r.bootstrap.used} resamples`) : undefined,
  });
  return out;
}

/** Simple slopes as a plot: one line for each value of W. */
export function slopesPlot(r: ProcessResult, q: Moderation, lang: Lang): string {
  const zh = lang === 'zh', w = 560;
  // Legend: entries side by side, in a second or third row when the names are long
  const wide = (t: string) => [...t].reduce((a, c) => a + (c > '\u2e7f' ? 13 : /[A-Z−+=%MW]/.test(c) ? 8.7 : 7), 0), cutName = [...r.names.w!].length > 24 ? [...r.names.w!].slice(0, 23).join('') + '…' : r.names.w!;
  const names = q.lines.map((l) => `${cutName}${{ low: zh ? '低（−1 SD）' : ' low (−1 SD)', mean: zh ? '中（均值）' : ' mean', high: zh ? '高（+1 SD）' : ' high (+1 SD)', value: ` = ${num(l.w, 2)}` }[l.label]}`);
  const spots: { x: number; row: number }[] = [];
  let [x0, rows] = [0, 1];
  for (const n of names) { const k = 32 + wide(n); if (x0 && x0 + k > w - 40) { x0 = 0; rows++; } spots.push({ x: x0, row: rows - 1 }); x0 += k + 22; }
  for (let i = 0; i < rows; i++) { const l = spots.filter((v) => v.row === i), k = l.at(-1)!.x + 32 + wide(names[spots.indexOf(l.at(-1)!)]); for (const v of l) v.x += Math.max(12, (w - k) / 2); }
  const h = 361 + rows * 19, box = { l: 70, r: 20, t: 18, b: 73 + rows * 19 }, W = w - box.l - box.r, H = h - box.t - box.b;
  const all = q.lines.flatMap((l) => l.y), lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo || 1) * 0.25;
  const raw = (hi - lo + 2 * pad) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw)!;
  const y0 = Math.floor((lo - pad) / step) * step, y1 = Math.ceil((hi + pad) / step) * step, Y = (v: number) => box.t + H - ((v - y0) / (y1 - y0)) * H, X = [box.l + W * 0.18, box.l + W * 0.82];
  const digits = Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9) + (/2\.5/.test(String(step / mag)) ? 1 : 0)));
  const look = q.lines.length === 2 ? [['#0072B2', '6 4'], ['#D55E00', '']] : [['#0072B2', '6 4'], ['#6b6b6b', '2 3'], ['#D55E00', '']];
  const text = (x: number, y: number, s: string, o = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${o}>${escapeXml(s)}</text>`;
  const ends = q.at.map((v, i) => (new Set(q.at.map((u) => u.toFixed(2))).size && r.means.find((m) => m.name === q.from)!.min === q.at[0] && r.means.find((m) => m.name === q.from)!.max === q.at[1] ? num(v, 2) : i ? (zh ? `高（+1 SD，${num(v, 2)}）` : `High (+1 SD, ${num(v, 2)})`) : zh ? `低（−1 SD，${num(v, 2)}）` : `Low (−1 SD, ${num(v, 2)})`));
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="13" fill="#1d1d1f"><rect width="${w}" height="${h}" fill="#fff"/>`;
  for (let v = y0; v <= y1 + step / 2; v += step) s += `<line x1="${box.l - 5}" x2="${box.l}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="#1d1d1f"/>${text(box.l - 9, Y(v) + 4.5, num(Math.abs(v) < step / 1e6 ? 0 : v, digits), 'text-anchor="end"')}`;
  s += `<path d="M${box.l} ${box.t}V${box.t + H}H${w - box.r}" fill="none" stroke="#1d1d1f"/>`;
  X.forEach((x, i) => (s += `<line x1="${x}" x2="${x}" y1="${box.t + H}" y2="${box.t + H + 5}" stroke="#1d1d1f"/>${text(x, box.t + H + 21, ends[i], 'text-anchor="middle"')}`));
  s += text(box.l + W / 2, box.t + H + 43, q.from, 'text-anchor="middle" font-size="14"') + `<text transform="translate(18 ${box.t + H / 2}) rotate(-90)" text-anchor="middle" font-size="14">${escapeXml(q.to)}</text>`;
  q.lines.forEach((l, i) => {
    const [c, dash] = look[i], d = dash ? ` stroke-dasharray="${dash}"` : '';
    s += `<line x1="${X[0]}" y1="${Y(l.y[0]).toFixed(1)}" x2="${X[1]}" y2="${Y(l.y[1]).toFixed(1)}" stroke="${c}" stroke-width="2"${d}/>` + X.map((x, k) => `<circle cx="${x}" cy="${Y(l.y[k]).toFixed(1)}" r="4" fill="${c}"/>`).join('');
    const [lx, ly] = [spots[i].x, h - 14 - (rows - 1 - spots[i].row) * 19];
    s += `<line x1="${lx.toFixed(1)}" x2="${(lx + 26).toFixed(1)}" y1="${ly - 4.5}" y2="${ly - 4.5}" stroke="${c}" stroke-width="2"${d}/>${text(lx + 32, ly, names[i])}`;
  });
  return s + '</svg>';
}
