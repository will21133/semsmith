# Semsmith: structural equation models you draw

Structural equation models for people who do not want to write code. Draw the model, and the estimates and fit appear on it. Free, in the browser or on Mac, Windows and Linux.

[**Use it in the browser**](https://will21133.github.io/semsmith/online/) · [**Download**](https://github.com/will21133/semsmith/releases/latest) · [How the numbers are checked](https://will21133.github.io/checks/) · [中文](docs/README.zh-CN.md)

![A path diagram with estimates, the results as text for a paper, and three models compared](docs/images/demo.gif)

Amos has done this for decades, but only on Windows and for a yearly fee. The free alternative, lavaan, is excellent and needs R. Semsmith is in between: you draw as in Amos, and it calculates as lavaan does.

A first model takes three steps:

1. Open your data: Excel, CSV or SPSS, one row per person.
2. Tick the items of a scale and click **New factor**. Repeat for every scale.
3. Drag arrows between the factors.

Items with only a few answers, or yes and no? Choose *Ordinal (WLSMV)* under *Estimation*. It works with the answer categories themselves instead of treating them as measurements.

Look at the measurement model before the arrows. If the items do not measure what they should, the paths mean nothing, and the *Results* page tells you so with loadings, reliability, AVE and HTMT. For mediation, switch on the bootstrap and read the interval of the indirect effect.

Is an effect stronger for some people than for others? The page *Moderation* answers that with the regressions known from the PROCESS macro for SPSS: interaction, simple slopes with a plot, Johnson–Neyman region, and moderated mediation with its index.

## Same numbers as lavaan

The tests run classic data sets (Holzinger and Swineford 1939, Bollen's democracy data and others) through both programs. Estimates and standard errors agree within 0.0002, χ² within 0.001. [The script that makes the reference values](tests/fixtures/make_reference.R) is here, so you can repeat it. It has not been compared with Amos directly; Amos uses N − 1 for χ², which you can choose under *Estimation*. For ordinal items, sixteen models were compared with lavaan's WLSMV, from yes/no answers to mixtures with continuous variables and covariates: estimates and χ² agree to four or more significant digits ([script](tests/fixtures/make_ordinal.R)). The standard errors are the usual ones, those of `observed.information = "h1"`; lavaan 0.7 uses another formula by default, and its values can differ by several per cent. Measurement invariance of ordinal items (thresholds, loadings, intercepts, residuals, after Wu and Estabrook 2016) and χ² difference tests were compared with lavaan as well ([script](tests/fixtures/make_ordinal_groups.R)). None of this has been compared with Mplus. The moderation page is [checked against statsmodels](tests/fixtures/make_process_reference.py); it has not been compared with PROCESS itself.

## What it cannot do

PLS-SEM, formative factors, latent interactions (moderation works with scale scores, and with one moderator), serial mediators together with a moderator, multilevel models. With WLSMV, rows with missing values are left out, and paths between groups are compared by maximum likelihood; so are groups in which nobody chose one of the answers. The page says so each time. It cannot open `.amw` files. JASP and jamovi are free as well, and lavaan can do nearly everything if you are willing to write a few lines; Semsmith exports an R script to help you cross over.

## Install

[Download](https://github.com/will21133/semsmith/releases/latest) `arm64.dmg` for a Mac with an M-series chip, `x86_64.dmg` for a Mac with Intel, or `x64-setup.exe` for Windows 10 or 11. For Linux there is a `.deb` (Ubuntu 22.04 or newer) and an `.AppImage`.

The first start brings a warning, because I have not bought a developer certificate. Mac: **System Settings → Privacy & Security → Open Anyway**. Windows: **More info → Run anyway**. The installers are built in public by [GitHub Actions](https://github.com/will21133/semsmith/actions) from the code here. It works offline and has no account. It goes online only when you ask it to check for a new version, and then it asks GitHub for the version number and nothing more.

## With an AI assistant

If you use Claude or another assistant that supports MCP, it can build and check models with you. It sees variable names and summary statistics, not the rows of your data, and the numbers come from Semsmith, not from the language model. [How to connect it](docs/ai-assistants.md). Everything works without one.

## FAQ

**Can I use Likert items?** Yes. With five or more categories, treating them as continuous as Amos does is common practice; use robust ML or bootstrap if they are skewed. With fewer categories, or yes/no answers, choose WLSMV: maximum likelihood underestimates their loadings, and Semsmith warns you.

**How big should my sample be?** To plan the sample size, see [Powersmith](https://github.com/will21133/powersmith). Semsmith warns below 100 cases or 5 cases per parameter.

<details>
<summary><b>Everything it can do, in detail</b></summary>

- **Draw or type.** Tick the items of a scale and press *New factor*. Drag from one variable to another to draw a path. Or type lavaan syntax: diagram and syntax are two views of the same model.
- **Immediate results.** Every change is estimated in milliseconds; standardised or unstandardised estimates appear on the arrows.
- **Models**: confirmatory factor analysis (CFA), second-order factors, path analysis, mediation (several and serial mediators), full SEM, equality constraints, defined parameters such as `ab := a*b`.
- **Estimators**: maximum likelihood; robust ML with the Satorra–Bentler χ²; FIML for data with missing values; WLSMV for ordinal items (polychoric correlations, thresholds, robust standard errors, mean- and variance-adjusted χ²). χ² with N (lavaan, Mplus) or N − 1 (Amos, LISREL).
- **Bootstrap** intervals for every estimate and for direct, indirect and total effects.
- **Fit**: χ², CFI, TLI, RMSEA with 90% CI and *p* of close fit, SRMR, GFI, NFI, AIC, BIC, with the usual cut-offs marked as what they are: conventions.
- **Scale quality**: Cronbach's α, composite reliability (CR), AVE, Fornell–Larcker, HTMT.
- **Groups**: do the paths differ between, say, men and women? Every path is compared, as well as all of them together.
- **Moderation, mediation, moderated mediation** with scale scores: ΔR² of the interaction, simple slopes at −1 SD, mean and +1 SD or for both groups, Johnson–Neyman region, conditional indirect effects and the index of moderated mediation with bootstrap intervals, control variables, robust standard errors (HC3).
- **Measurement invariance** across groups (configural, metric, scalar, strict; for ordinal items also thresholds, with WLSMV) with ΔCFI and ΔRMSEA, and factor mean differences.
- **Model comparison** with χ² difference tests for nested models (scaled for robust ML, and for WLSMV by the method of Satorra 2000); modification indices; residual correlations.
- **Honest warnings** in plain language: not identified, not converged, negative variances, factors that cannot be told apart, small samples, rows lost to missing values, missing-value codes left in the data, reversed items, unusual rows (Mahalanobis distance), non-normal data.
- **Data**: Excel, CSV and **SPSS .sav** files, or a covariance or correlation matrix from a paper.
- **For your paper**: Word file with text, three-line tables and the diagram; Excel tables; diagram as PNG or SVG; an R script that reproduces the analysis in lavaan.

Works offline, in English and Chinese. Your data stays on your computer.

</details>

## Running from source

Node.js 22.18 or newer.

```bash
git clone https://github.com/will21133/semsmith.git
cd semsmith && npm install
npm run app     # opens in your browser
npm test
```

## How it was made

I am a student and wrote this with a lot of help from AI coding tools; the commit history shows it. The statistics are not taken on trust: every estimator is tested against lavaan.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Licence

GPL-3.0-or-later. To cite Semsmith, use the [citation file](CITATION.cff).
