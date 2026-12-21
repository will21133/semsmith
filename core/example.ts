// Example project: an invented survey about a course app (technology acceptance), 340 students, 7-point items.
import { emptyProject, type Project } from './model.ts';
import { parseSyntax } from './syntax.ts';
import { rng } from './results.ts';
import { qnorm } from './dist.ts';

export function exampleProject(lang: 'en' | 'zh'): Project {
  const zh = lang === 'zh';
  const rand = rng(20261222);
  const z = () => qnorm(Math.min(1 - 1e-9, Math.max(1e-9, rand())));
  const n = 340;
  const F = zh ? { e: '易用性', u: '有用性', a: '态度', b: '使用意愿' } : { e: 'EaseOfUse', u: 'Usefulness', a: 'Attitude', b: 'Intention' };
  const items: Record<string, [string, number][]> = {
    e: [['EU1', 0.82], ['EU2', 0.76], ['EU3', 0.84], ['EU4', 0.7]],
    u: [['PU1', 0.8], ['PU2', 0.85], ['PU3', 0.78], ['PU4', 0.74]],
    a: [['AT1', 0.83], ['AT2', 0.8], ['AT3', 0.72]],
    b: [['BI1', 0.88], ['BI2', 0.84], ['BI3', 0.79]],
  };
  const names = Object.values(items).flat().map(([k]) => k);
  const cols = new Map<string, (number | string | null)[]>(['id', zh ? '年级' : 'Year', ...names].map((k) => [k, []]));
  const years = zh ? ['一年级', '二年级'] : ['First year', 'Second year'];
  for (let i = 0; i < n; i++) {
    const e = z();
    const u = 0.5 * e + Math.sqrt(1 - 0.25) * z();
    const a = 0.25 * e + 0.45 * u + 0.78 * z();
    const b = 0.3 * u + 0.45 * a + 0.72 * z();
    const f: Record<string, number> = { e, u, a, b };
    cols.get('id')!.push(i + 1);
    cols.get(zh ? '年级' : 'Year')!.push(years[rand() < 0.52 ? 0 : 1]);
    for (const [k, list] of Object.entries(items))
      for (const [name, l] of list) {
        const x = 4.6 + 1.25 * (l * f[k] + Math.sqrt(1 - l * l) * z());
        // A few skipped questions, as in any survey
        cols.get(name)!.push(rand() < 0.004 ? null : Math.min(7, Math.max(1, Math.round(x))));
      }
  }
  const measure = Object.entries(items).map(([k, list]) => `${F[k as keyof typeof F]} =~ ${list.map(([x]) => x).join(' + ')}`).join('\n');
  const cfa = parseSyntax(measure);
  const sem = parseSyntax(`${measure}
${F.u} ~ a1*${F.e}
${F.a} ~ a2*${F.e} + d*${F.u}
${F.b} ~ b1*${F.u} + b2*${F.a}
${zh ? '链式中介' : 'chain'} := a1*d*b2`);
  const full = parseSyntax(`${measure}
${F.u} ~ ${F.e}
${F.a} ~ ${F.e} + ${F.u}
${F.b} ~ ${F.u} + ${F.a} + ${F.e}`);
  const p = emptyProject(zh ? '示例：课程 App 使用意愿' : 'Example: intention to use a course app');
  return {
    ...p,
    notes: zh ? '虚构数据，仅用于演示。' : 'Invented data, for demonstration only.',
    data: { kind: 'raw', source: 'example.csv', missingCodes: [], columns: [...cols].map(([name, values]) => ({ name, values })) },
    models: [
      { ...sem, name: zh ? '结构模型' : 'Structural model' },
      { ...full, name: zh ? '加直接路径' : 'With direct path' },
      { ...cfa, name: zh ? '测量模型（CFA）' : 'Measurement model (CFA)' },
    ],
  };
}
