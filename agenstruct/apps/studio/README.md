# Agenstruct Studio

Next.js frontend for Agenstruct: landing page, Build Studio, Run Studio, Evaluation Studio, and deterministic Replay.

## Requirements

- Node.js 20+ (Node 24/npm 10 verified in development)
- npm
- Agenstruct Python core running locally for validation and Studio data

## Run

Start the Python core from the repository root first:

```bash
cd harnesslab
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]" fastapi uvicorn httpx
.venv/bin/harnesslab serve
```

Then start the Studio:

```bash
cd agenstruct/apps/studio
npm install
npm run dev
```

Open http://localhost:3000.

Routes:

- `/` — landing page
- `/studio` — redirects to `/studio/build`
- `/studio/build` — Build Studio
- `/studio/run` — Run Studio
- `/studio/evaluate` — Evaluation Studio and Compare tab
- `/studio/replay/run/[runId]` — recorded run replay
- `/studio/replay/evaluation/[evalId]/[traceId]` — evaluation-case replay

## Core URL

Default Python core URL: `http://127.0.0.1:8000`.

Override before starting Next.js:

```bash
NEXT_PUBLIC_AGENSTRUCT_CORE_URL=http://127.0.0.1:8000 npm run dev
```

Changing Studio origin or core host/port may require updating the Python core CORS allowlist.

## Import a harness.yaml

**Import YAML** in Build Studio opens the `harness.yaml` of an exported package and replaces the current harness. The Python core reads the file (`POST /api/spec/import`), so it must be running.

- Specs from an older schema version are migrated. Newer versions are refused.
- If anything in the file is invalid, every problem is listed and the current harness stays as it is.
- YAML aliases are not supported, and the limit is 1,000,000 bytes.

## Checks

Run the Vitest suite with Node.js 20.19 or later in 20.x, 22.12 or later
in 22.x, or Node.js 24+. Tests run without a Python core or provider keys.

```bash
npx tsc --noEmit
npm test
npm run lint
npm run build
```

## Notes

- Fonts are self-hosted; do not switch to runtime Google Fonts.
- The Python Pydantic schema is authoritative. The committed schema snapshot is only an offline palette/inspector fallback; validation is never faked.
- Mock and dry-run execution must be labelled accurately. Live provider execution requires environment-provided keys in the Python core process and has not yet been verified.
