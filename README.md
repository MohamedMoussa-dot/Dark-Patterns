# Dark Pattern Detector

A research tool that automatically scans live websites for **dark patterns** — deceptive UX/UI techniques that manipulate users into decisions they wouldn't otherwise make (e.g. guilt-tripping cookie banners, pre-checked subscriptions, fake countdown timers). Built as part of a bachelor's thesis on dark pattern detection, with a web dashboard, CLI, REST API, and an evaluation framework for measuring precision/recall against labeled ground-truth data.

## How it works

The detector loads a page with **Puppeteer** and runs a hybrid, multi-layer analysis (`backend/services/detector.js`):

| Layer | Technique | What it catches |
|---|---|---|
| **Text** | Regex/NLP over page text and CTA labels (English + German) | Fake urgency wording, confirmshaming opt-outs |
| **DOM** | Inspects checkboxes, radios, selects, required form fields, modals | Pre-selected options, forced account creation, blocking modals |
| **Dialog** | Cookie/consent dialog-specific heuristics | Missing decline button, reject hidden behind "more options", inverted button labels, low-readability consent text (Flesch–Kincaid) |
| **Visual** | Computed styles: size, color contrast, opacity, font-size | Oversized accept vs. decline buttons, low-contrast/hidden decline options |

Each detection carries a `confidence` score and `severity` (high/medium/low). Findings are deduplicated per pattern type, then combined into an aggregate risk score using an **Impact × Likelihood** model (weights from NIST SP 800-30 / OWASP Risk Rating conventions), which maps to a risk level: `safe → low → medium → high → critical`. A screenshot is captured automatically whenever patterns are found.

### Detected pattern types

Defined declaratively in [`backend/utils/patterns.json`](backend/utils/patterns.json):

- **Fake Urgency** — countdowns, "only X left", "offer ends in..."
- **Confirmshaming** — guilt-inducing decline text ("No, I hate saving money")
- **Preselection** — pre-checked newsletter/insurance/marketing opt-ins
- **Forced Action** — unnecessary required fields, undismissable modals
- **Misdirection** — visually emphasized accept buttons, hidden/tiny decline options, inverted button semantics

## Architecture

```
frontend (EJS + vanilla JS)  ──▶  Express server ──▶  Puppeteer scraper ──▶  Detection engine
        │                              │                                         │
   dashboard / report views      REST API (/api/*)                    SQL.js (file-backed) DB
```

- **Backend**: Node.js (ESM) + Express, EJS templating, SQL.js for persistence (`backend/db/darkpatterns.db`)
- **Scraper**: Puppeteer — extracts text, CTAs, forms, DOM structure, computed styles, and cookie-dialog candidates from the rendered page (`backend/services/scraper.js`)
- **Frontend**: server-rendered dashboard (`frontend/views/`) with charts/filters (`frontend/public/js/`)
- **Reports**: JSON/HTML/PDF report generation and CSV export (`backend/services/reportGenerator.js`, `backend/utils/export.js`)

## Project structure

```
backend/
  cli.js                 CLI entry point for single/batch analysis
  server.js               Express app (dashboard + API)
  dataset-analysis.js      Batch-analyze a curated site list, produce a dataset report
  db/database.js           SQL.js schema + queries
  routes/sites.js          REST API (analyze, sites, reports, export, PDF)
  services/
    scraper.js             Puppeteer page scraping (DOM/visual/dialog extraction)
    detector.js             Hybrid detection engine + risk scoring
    reportGenerator.js       JSON/HTML report + DB persistence
  utils/
    patterns.json           Pattern definitions (regex, severity, category)
    export.js               CSV export helpers
  evaluation/
    evaluator.js             Precision/Recall/F1 evaluation against ground truth
    groundTruth.json          Labeled test cases
    run-evaluation.js         CLI runner for the evaluation suite

frontend/
  views/                  EJS templates (dashboard, report detail)
  public/                 Static CSS/JS (charts, filters, dashboard logic)

data/                     Generated JSON/CSV reports, screenshots, ground-truth datasets
external-datasets/        Python scripts for evaluating against external dark-pattern datasets
tests/test-pages/         Static HTML fixtures, each seeded with a specific dark pattern
```

## Getting started

**Prerequisites**: Node.js ≥ 16, npm ≥ 7 (Puppeteer downloads a bundled Chromium on install).

```bash
npm install
cp env.example .env      # adjust PORT, PUPPETEER_* etc. if needed
npm start                # starts the dashboard at http://127.0.0.1:3000
```

For active development with auto-restart:

```bash
npm run dev
```

## Usage

### Web dashboard

Enter a URL on the homepage to analyze it. Results (score, risk level, per-pattern evidence, screenshot) are saved to the database and viewable per-site under `/report/:id`.

### CLI

```bash
node backend/cli.js https://example.com
node backend/cli.js --batch urls.txt          # one URL per line, or a JSON array
node backend/cli.js --output ./reports https://example.com
node backend/cli.js --no-save https://example.com   # skip DB write, only produce the JSON report
```

npm shortcuts: `npm run analyze -- <url>`, `npm run batch` (reads `data/sites.json`).

### REST API

| Endpoint | Description |
|---|---|
| `POST /api/analyze` | Analyze a single URL |
| `POST /api/batch-analyze` | Analyze multiple URLs |
| `GET /api/sites` / `GET /api/sites/:id` | List analyzed sites / site detail |
| `GET /api/reports` | List all saved reports |
| `GET /api/statistics` | Aggregate stats across all analyses |
| `GET /api/report/:id/html` \| `/pdf` | Rendered HTML or generated PDF report |
| `GET /api/export/csv` \| `csv-detailed` \| `csv-patterns` \| `json` | Export data in various formats |

Analysis of `localhost`/private IPs is blocked outside development mode as a basic SSRF guard (see `isLocalAllowed` in `backend/routes/sites.js`).

### Evaluation (thesis validation)

Runs the detector against labeled ground-truth data and reports Precision/Recall/F1 per pattern type:

```bash
npm run evaluate
```

Ground truth and prior evaluation runs live under `backend/evaluation/groundTruth.json` and `data/ground-truth/`. `external-datasets/` contains Python scripts (`evaluate_detector.py`, `evaluate_with_wayback.py`) for cross-checking against third-party dark-pattern datasets (e.g. Mathur et al.'s cookie-banner dataset), including Wayback Machine snapshots for temporal evaluation.

### Test fixtures

`tests/test-pages/` contains static HTML pages, each hand-crafted to exercise one detector (fake urgency, confirmshaming, preselection, or all combined) — useful for manually verifying detection logic without hitting live sites.

## Tech stack

Express, Puppeteer, EJS, SQL.js, body-parser, csv-stringify, dotenv · Jest for testing · Python (pandas-free scripts) for external dataset evaluation.

## License

MIT
