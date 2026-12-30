"""Reference values for core/process.ts, from statsmodels. Run: uv run --with statsmodels --with pandas python make_process_reference.py"""
import json, numpy as np, pandas as pd, statsmodels.formula.api as smf, statsmodels
from scipy.optimize import brentq
d = pd.read_csv('mediation.csv').dropna()
out = {'statsmodels': statsmodels.__version__, 'n': len(d)}
c = d - d.mean(); c['y'] = d['y']; c['m1'] = d['m1'] - d['m1'].mean(); c['w2'] = (d['w'] > d['w'].median()).astype(int)
def fit(f, data=c, robust=False):
    r = smf.ols(f, data).fit(); r = r.get_robustcov_results('HC3', use_t=True) if robust else r
    ci = np.asarray(r.conf_int())
    return dict(terms=list(r.model.exog_names), b=list(map(float, r.params)), se=list(map(float, r.bse)), t=list(map(float, r.tvalues)), p=list(map(float, r.pvalues)), lo=ci[:, 0].tolist(), hi=ci[:, 1].tolist(), r2=float(r.rsquared), f=float(np.squeeze(r.fvalue)), fp=float(np.squeeze(r.f_pvalue)), df=float(r.df_resid))
out['model1'] = fit('y ~ x + w + x:w'); out['model1_hc3'] = fit('y ~ x + w + x:w', robust=True); out['model1_cov'] = fit('y ~ x + w + x:w + m2')
out['model1_dr2'] = out['model1']['r2'] - fit('y ~ x + w')['r2']
r = smf.ols('y ~ x + w + x:w', c).fit(); sd = float(d['w'].std())
out['slopes'] = [dict(w=v + float(d['w'].mean()), b=float(q.effect[0]), se=float(np.squeeze(q.sd)), p=float(q.pvalue)) for v in (-sd, 0, sd) for q in [r.t_test(f'x + {v}*x:w = 0')]]
from scipy.stats import t as T
crit = T.ppf(.975, r.df_resid); g = lambda v: abs(float(np.squeeze(r.t_test(f'x + {v}*x:w = 0').tvalue))) - crit
grid = np.linspace(c['w'].min(), c['w'].max(), 400); val = [g(v) for v in grid]
out['jn'] = [float(brentq(g, a, b)) + float(d['w'].mean()) for a, b, u, v in zip(grid, grid[1:], val, val[1:]) if u * v < 0]
def boot(stat, reps=5000, seed=1):
    rg = np.random.default_rng(seed); n = len(c); A = c.reset_index(drop=True); s = np.array([stat(A.iloc[rg.integers(0, n, n)]) for _ in range(reps)]); return np.quantile(s, [.025, .975], axis=0).T.tolist()
def ls(y, *X):
    M = np.column_stack([np.ones(len(y)), *X]); return np.linalg.lstsq(M, y, rcond=None)[0]
def m7(q):
    x, w, m, y = (q[k].to_numpy() for k in ('x', 'w', 'm1', 'y')); a = ls(m, x, w, x * w); b = ls(y, x, m)
    return [(a[1] + a[3] * v) * b[2] for v in (-sd, 0, sd)] + [a[3] * b[2]]
def m14(q):
    x, w, m, y = (q[k].to_numpy() for k in ('x', 'w', 'm1', 'y')); a = ls(m, x); b = ls(y, x, m, w, m * w)
    return [a[1] * (b[2] + b[4] * v) for v in (-sd, 0, sd)] + [a[1] * b[4]]
def m58(q):
    x, w, m, y = (q[k].to_numpy() for k in ('x', 'w', 'm1', 'y')); a = ls(m, x, w, x * w); b = ls(y, x, m, w, m * w); e = [(a[1] + a[3] * v) * (b[2] + b[4] * v) for v in (-sd, 0, sd)]
    return e + [e[2] - e[0]]
def m4(q):
    x, m, k, y = (q[z].to_numpy() for z in ('x', 'm1', 'm2', 'y')); a = ls(m, x)[1]; a2 = ls(k, x)[1]; b = ls(y, x, m, k); return [a * b[2], a2 * b[3], a * b[2] + a2 * b[3]]
for name, f in dict(model7=m7, model14=m14, model58=m58, model4=m4).items(): out[name] = dict(est=[float(v) for v in f(c)], ci=boot(f))
json.dump(out, open('process_reference.json', 'w'), indent=1); print(out['n'], out['jn'], out['model7'])
