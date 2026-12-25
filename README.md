# Semsmith

**Free, open-source structural equation modelling (SEM) for Mac and Windows.** Draw a path diagram and see the estimates and fit at once. A modern alternative to IBM SPSS Amos, with results that match the R package lavaan, and an MCP server so AI assistants can work with you.

[Download](https://github.com/will21133/semsmith/releases/latest) · [中文说明](docs/README.zh-CN.md) · [Connect an AI assistant](#use-it-with-an-ai-assistant-mcp) · [FAQ](#faq)

![Semsmith: a structural equation model with standardised estimates on the path diagram and fit indices beside it](docs/images/screenshot.jpg)

## Why

Amos runs only on Windows and is rented by the year. The free route is the R package lavaan, which is excellent but means writing code. Semsmith puts the two together: you draw, it computes the way lavaan does, and it gives you the tables, the diagram and the text for your paper.

It is made for students and researchers in psychology, education, management, marketing, sociology, communication and information systems.

## What it does

- **Draw or type.** Tick the items of a scale and press *New factor*. Drag from one variable to another to draw a path. Or type lavaan syntax: diagram and syntax are two views of the same model.
- **Immediate results.** Every change is estimated in milliseconds; standardised or unstandardised estimates appear on the arrows.
- **Models**: confirmatory factor analysis (CFA), second-order factors, path analysis, mediation (several and serial mediators), full SEM, equality constraints, defined parameters such as `ab := a*b`.
- **Estimators**: maximum likelihood; robust ML with the Satorra–Bentler χ²; FIML for data with missing values. χ² with N (lavaan, Mplus) or N − 1 (Amos, LISREL).
- **Bootstrap** intervals for every estimate and for direct, indirect and total effects.
- **Fit**: χ², CFI, TLI, RMSEA with 90% CI and *p* of close fit, SRMR, GFI, NFI, AIC, BIC, with the usual cut-offs marked as what they are: conventions.
- **Scale quality**: Cronbach's α, composite reliability (CR), AVE, Fornell–Larcker, HTMT.
- **Groups**: do the paths differ between, say, men and women? Every path is compared, as well as all of them together.
- **Measurement invariance** across groups (configural, metric, scalar, strict) with ΔCFI and ΔRMSEA, and factor mean differences.
- **Model comparison** with χ² difference tests for nested models; modification indices; residual correlations.
- **Honest warnings** in plain language: not identified, not converged, negative variances, factors that cannot be told apart, small samples, rows lost to missing values, missing-value codes left in the data, reversed items, unusual rows (Mahalanobis distance), non-normal data.
- **Data**: Excel, CSV and **SPSS .sav** files, or a covariance or correlation matrix from a paper.
- **For your paper**: Word file with text, three-line tables and the diagram; Excel tables; diagram as PNG or SVG; an R script that reproduces the analysis in lavaan.

Works offline, in English and Chinese. Your data stays on your computer.

## Download

| | |
|---|---|
| Mac with Apple silicon (M1 or later) | `Semsmith_…_arm64.dmg` |
| Mac with Intel | `Semsmith_…_x86_64.dmg` |
| Windows 10 / 11 | `Semsmith_…_x64-setup.exe` |

Get them from the [latest release](https://github.com/will21133/semsmith/releases/latest). The apps are not signed with a paid certificate. On a Mac, the first time, open **System Settings → Privacy & Security** and choose **Open Anyway**. On Windows choose **More info → Run anyway**.

## A first model in three steps

1. **Open your data** (or *Try the example*). One row per person, variable names in the first row.
2. **Make the factors.** Tick the items of one scale on the left, press *New factor*, name it. Repeat.
3. **Draw the paths.** Point at a factor, drag its arrow to another. Read the fit on the right; open *Results* for the tables and the text.

For mediation, choose 5000 samples under *Bootstrap*; indirect effects appear in *Results*.

## Use it with an AI assistant (MCP)

Semsmith includes a [Model Context Protocol](https://modelcontextprotocol.io) server. An assistant such as Claude can import a file, build a model, check it, compare alternatives and write up the result, with the numbers coming from Semsmith's engine and not from the language model. You see the same project in the app and can check every step.

In the app, choose **Connect AI** and copy the configuration. From source:

```json
{
  "mcpServers": {
    "semsmith": { "command": "node", "args": ["/path/to/semsmith/mcp/main.ts"] }
  }
}
```

Then ask, for example:

> Create a Semsmith project from ~/Downloads/survey.sav. Trust is measured by T1–T4, Satisfaction by S1–S3, Loyalty by L1–L3. Check the measurement model first.

> Does satisfaction mediate the effect of trust on loyalty? Use 5000 bootstrap samples and write the results paragraph.

| Tool | What it does |
|---|---|
| `list_projects`, `create_project`, `get_project` | Projects, and every model as lavaan syntax |
| `import_data`, `import_covariance`, `describe_data`, `reverse_items`, `correct_values` | Excel, CSV, SPSS files; a matrix from a paper; descriptives, correlations, normality, outliers; reverse-worded items; typing errors |
| `set_model`, `delete_model` | A model from lavaan syntax, drawn as a diagram |
| `fit_model` | Estimates, fit indices and warnings (ML, robust ML, FIML, bootstrap) |
| `effects` | Direct, indirect, specific and total effects with intervals |
| `modification_indices`, `reliability` | Where the model misfits; α, CR, AVE, HTMT |
| `compare_models`, `test_invariance`, `compare_paths` | χ² differences, AIC, BIC; invariance across groups; do paths differ between groups |
| `report`, `export` | Journal-style text and tables; Word, Excel, R, SVG |

The assistant receives variable names, summary statistics and results, never the rows of your data.

## Accuracy

The test suite compares Semsmith with **lavaan 0.7** on classic data sets (Holzinger & Swineford 1939; Bollen's political democracy) and others: CFA, second-order factors, SEM with equality constraints and correlated residuals, path models with defined parameters, robust ML, FIML with missing data, and invariance models. Estimates and standard errors agree within 0.0002, χ² within 0.001 and fit indices within 0.0001. The reference values are made by [`make_reference.R`](tests/fixtures/make_reference.R), so anyone can repeat the comparison.

## FAQ

**Is Semsmith a free alternative to Amos?** Yes. It draws path diagrams and estimates CFA, path and SEM models with maximum likelihood, bootstrap and groups, on Mac as well as Windows. It does not open `.amw` files: redraw the model (it takes minutes), or type it as syntax.

**Will I get the same numbers as Amos or lavaan?** The same as lavaan by default. Amos multiplies by N − 1 when it computes χ²; choose *N − 1* under *Estimation* to follow it. CFI and TLI for models with observed predictors can differ slightly, because programs define the baseline model differently.

**Can I use Likert items?** Yes, treated as continuous, as Amos does; with five or more categories this is common practice. Use robust ML or bootstrap if they are skewed. WLSMV for ordinal data is not available yet.

**What does it not do?** Formative factors, latent interactions, multilevel models, growth-curve templates and ordinal estimators (WLSMV). For PLS-SEM use other software.

**How big should my sample be?** To plan the sample size, see [Powersmith](https://github.com/will21133/powersmith). Semsmith warns below 100 cases or 5 cases per parameter.

**Can I cite it?** See [CITATION.cff](CITATION.cff). Please cite lavaan as well if you use the exported R script.

## Run from source

Node.js 22.18 or later:

```bash
git clone https://github.com/will21133/semsmith.git
cd semsmith
npm install
npm run app
```

`npm test` runs the tests. `npm run desktop` builds the Mac app, `npm run desktop:win` the Windows installer (Rust needed). The engine is in `core/` (TypeScript, no dependencies), the local service in `app/`, the MCP server in `mcp/`, the interface in `web/`.

## Related tools

From the same author, all free and open source ([website](https://will21133.github.io)): [Plotsmith](https://github.com/will21133/plotsmith) (scientific figures and curve fitting) · [Qualsmith](https://github.com/will21133/qualsmith) (interviews and qualitative coding) · [Powersmith](https://github.com/will21133/powersmith) (sample size and power) · [DOEsmith](https://github.com/will21133/doesmith) (design of experiments, response surfaces) · [Effismith](https://github.com/will21133/effismith) (efficiency analysis, DEA) · [Tidysmith](https://github.com/will21133/tidysmith) (data cleaning) · [Tracesmith](https://github.com/will21133/tracesmith) (numbers from chart images) · [Phylo Studio](https://github.com/will21133/phylo-studio) (phylogenetic trees).

## Licence

GPL-3.0-or-later.
