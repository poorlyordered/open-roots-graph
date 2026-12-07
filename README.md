# Open Roots Graph

Open Roots Graph is a local-first genealogy cleanup and research workspace for GEDCOM exports. It imports family tree data into Neo4j, helps inspect people, families, places, evidence claims, conflicts, migration patterns, timelines, and research priorities, and can optionally use an LLM for read-only research assistance.

This project is designed for private local use. Your genealogy data can contain living people, family relationships, locations, source notes, and other sensitive information. Do not publish your real GEDCOM files, generated `data/` outputs, `.env` files, or database dumps.

## Features

- Import GEDCOM data into a Neo4j graph.
- Browse individuals, families, places, timelines, pedigree charts, and relationship graphs.
- Track evidence claims, source records, conflicts, research tasks, and data quality issues.
- Score research priorities for direct and collateral relatives.
- Export cleaned GEDCOM data from Neo4j.
- Optionally ask an AI research assistant to generate sanitized read-only Cypher queries.

## Stack

- Backend: Python, FastAPI, Neo4j driver
- Frontend: Next.js, React, Tailwind CSS, D3.js, Leaflet
- Database: Neo4j 5
- Local orchestration: Podman-compatible `pod.sh`

## Quick Start

### 1. Configure

```bash
cp .env.example .env
```

Edit `.env` and set at least:

- `NEO4J_PASSWORD`
- `GEDCOM_PATH` if you want to import your own GEDCOM file
- `RESEARCH_METHOD_DIR` only if you want research runs: the folder holding the GRA method (`SKILL.md` and `references/`), which is not part of this repository

### 2. Start services

```bash
chmod +x pod.sh
./pod.sh build
./pod.sh start
```

Services:

- Frontend: http://localhost:3000
- API docs: http://localhost:8000/docs
- Neo4j Browser: http://localhost:7474

### 3. Import data

Use the synthetic fixture first:

```bash
cd backend
python3 scripts/import_tree.py --clear
```

Then set `GEDCOM_PATH` in `.env` to your private GEDCOM export and run the same command again when you are ready to import your own tree.

After importing data into Neo4j, seed the evidence layer:

```bash
python3 scripts/seed_evidence_schema.py
python3 scripts/migrate_legacy_claims.py
```

## Run the app against an existing local database

Keep the imported database running and configure its credentials in the private `.env`.
Start the API from `backend/` with `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log`.
From `frontend/`, run `npm ci`, `NEXT_TELEMETRY_DISABLED=1 npm run build`, then `NEXT_TELEMETRY_DISABLED=1 npm start -- --hostname 127.0.0.1 --port 3000`.

Open http://127.0.0.1:3000 on the same computer. The frontend proxies `/api` to the local API, so no public API address is needed. Browser resources stay on the same origin; external map tiles are disabled. Starting these services does not import, clear, or migrate database data.

## Genealogy Research Bot

The Research Assistant page (`/assistant`) researches selected deceased ancestors from your real tree. It uses the locally signed-in Codex subscription with selectable model and reasoning effort, a context preview, findings notebook, source register, reviewed edit proposals, and audit history with undo. Real-tree edits require checking the original cited records and explicitly approving the exact change. See [the research bot guide](docs/research-bot.md) for privacy boundaries, supported edits, and validation.

## Privacy

The repository intentionally ignores `data/`, `.env`, GEDCOM files, ZIP exports, and generated audit files. Keep real genealogy exports outside Git. The included `examples/sample-tree.ged` is synthetic and exists only as a small public fixture.

## Development

Backend:

```bash
cd backend
pip install -e ".[dev]"
python3 -m compileall app scripts
pytest
```

Frontend:

```bash
cd frontend
npm ci
npm run lint
npm run build
```

## Data Quality Checks

See [docs/data-quality-checks.md](docs/data-quality-checks.md) for the reusable check taxonomy used to classify chronology, duplicate, source, place, topology, and privacy issues.

Run the current Python quality engine against a GEDCOM file:

```bash
cd backend
python3 -m scripts.quality_report --gedcom ../examples/sample-tree.ged --out ../data/quality_report.json
```

The report includes structured findings plus automatic and review-only fix proposals. Automatic proposals are intended for safe normalizations such as date syntax, place casing, and duplicate place components. Relationship changes and duplicate-person merges are review-only.

## webtrees Integration

webtrees holds the decided family tree; open-roots-graph is the research workspace. [webtrees-module/](webtrees-module/README.md) is a webtrees module that gives open-roots-graph token-protected, read-only JSON access to webtrees records, with Ancestry IDs kept.

To connect the backend, set `WEBTREES_URL` (the webtrees base address, for example `http://127.0.0.1:18084`) and `WEBTREES_API_TOKEN` (the module's token). The backend then serves read-only `/api/webtrees/...` routes: `status`, `trees`, `trees/{tree}`, `trees/{tree}/search?q=`, and single individuals, families and sources. `/api/webtrees/status` reports whether webtrees is configured and reachable.

## Project Structure

```text
backend/            FastAPI app, Neo4j repositories, scripts
frontend/           Next.js app
webtrees-module/    webtrees module with a read-only JSON API (see its README)
docs/               Public design and data-quality guidance
examples/           Synthetic public fixtures
pod.sh              Local Podman orchestration
.env.example        Safe configuration template
```

## License

MIT
