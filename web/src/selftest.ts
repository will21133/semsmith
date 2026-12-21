// Self-test of an installed app (CI): example project, estimation in the worker, files.
import { api } from './api.ts';
import { Engine } from './analysis.ts';

export async function runSelftest() {
  const out: Record<string, unknown> = {};
  try {
    const { id } = await api.example('en');
    const { project } = await api.get(id);
    const m = project.models[0];
    const r = await new Engine().fit(project.data, m, { ...project.options, bootstrap: 200 });
    out.chisq = r.fit.chisq;
    out.df = r.fit.df;
    out.boot = r.bootstrap?.used;
    const png = document.createElement('canvas').toDataURL('image/png').split(',')[1];
    out.docx = (await api.export(id, { kind: 'docx', lang: 'en', model: m.id, result: r, png: { data: png, w: 300, h: 150 } })).name;
    out.xlsx = (await api.export(id, { kind: 'xlsx', lang: 'zh', model: m.id, result: r })).name;
    out.ok = r.converged && out.df === 72 && Math.abs(r.fit.chisq - 78.3) < 0.1 && out.boot === 200;
    out.step = 'done';
  } catch (e) {
    out.ok = false;
    out.step = 'error';
    out.error = String((e as Error)?.message ?? e);
  }
  await api.selftest(out).catch(() => {});
}
