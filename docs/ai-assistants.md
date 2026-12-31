# Using Semsmith with an AI assistant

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
| `fit_model` | Estimates, fit indices and warnings (ML, robust ML, FIML, WLSMV for ordinal items, bootstrap) |
| `effects` | Direct, indirect, specific and total effects with intervals |
| `modification_indices`, `reliability` | Where the model misfits; α, CR, AVE, HTMT |
| `compare_models`, `test_invariance`, `compare_paths` | χ² differences, AIC, BIC; invariance across groups; do paths differ between groups |
| `moderation` | Moderation, mediation and moderated mediation with scale scores |
| `report`, `export` | Journal-style text and tables; Word, Excel, R, SVG |

The assistant receives variable names, summary statistics and results, never the rows of your data.
