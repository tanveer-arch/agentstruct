# Contributing to Agenstruct

Thanks for helping build Agenstruct. The project is a local-first visual IDE for agent harness engineering. Contributions should strengthen BUILD, INTEGRATE, or RUN & EVALUATE without turning Agenstruct into a generic workflow builder, hosted runtime, or observability-only dashboard.

## Before you start

1. Read `PRD.md`, especially section 0 and the section for your task.
2. Read `AGENTS.md`.
3. Inspect the existing implementation and tests before editing.
4. For larger work, open or claim an issue and agree on scope first.
5. Do not change product direction, public APIs, architecture, or HarnessSpec format without maintainer approval.

## Repository layout

- `agenstruct/apps/studio/` — Next.js landing page and studios.
- `agenstruct/docs/` — implementation, design, workspace, and community docs.
- `harnesslab/src/harnesslab/` — Python core. The package name remains `harnesslab`.
- `harnesslab/tests/` — Python tests.
- `harnesslab/examples/support-agent/` — example harness.

## Development setup

Prerequisites: Python 3.10+, Node.js 20+, npm.

### One-command setup (recommended)

POSIX (macOS / Linux):

```bash
./scripts/dev.sh
```

Windows PowerShell:

```powershell
.\scripts\dev.ps1
```

Both scripts check prerequisites, create `harnesslab/.venv` if needed, install Python core and Studio dependencies, start the Python core (`127.0.0.1:8000` by default) and wait for `/api/health`, then start Studio at http://localhost:3000. Any failure stops immediately and prints the named step that failed. Press `Ctrl+C` to stop both services.

Optional core URL override:

```bash
NEXT_PUBLIC_AGENSTRUCT_CORE_URL=http://127.0.0.1:8000 ./scripts/dev.sh
```

### Manual two-terminal setup

Python core:

```bash
cd harnesslab
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]" fastapi uvicorn httpx
.venv/bin/harnesslab serve
```

Windows PowerShell:

```powershell
cd harnesslab
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]" fastapi uvicorn httpx
.\.venv\Scripts\harnesslab.exe serve
```

Studio:

```bash
cd agenstruct/apps/studio
npm install
npm run dev
```

Open http://localhost:3000. Start the core first; without it, Build Studio validation is disabled and must not be faked.

Optional core URL override:

```bash
NEXT_PUBLIC_AGENSTRUCT_CORE_URL=http://127.0.0.1:8000 npm run dev
```

Changing Studio origin or core host/port may require updating the core CORS allowlist.

## Tests and checks

Python:

```bash
cd harnesslab
.venv/bin/python -m pytest tests/ -q
```

Frontend:

```bash
cd agenstruct/apps/studio
npx tsc --noEmit
npm test
npm run lint
npm run build
```

For unit tests use Node.js 20.19+, 22.12+ on the 22.x line, or 24+.
Place pure TypeScript tests beside the code in `src/lib/**/*.test.ts`.
Import `test` and `expect` from `vitest`. Vitest runs TypeScript directly
in Node, so tests need no separate compilation step, browser, or live core.
Use `npm test -- src/lib/replay` to run a single directory.

Ordinary tests and CI must not require provider API keys. Use mock/dry-run paths and deterministic fixtures.

## Coding conventions

- Keep changes small, coherent, and scoped to the issue.
- Preserve existing behaviour unless the issue explicitly changes it.
- Python schema and validation are authoritative for HarnessSpec.
- Do not create a competing canonical TypeScript HarnessSpec model.
- Keep design tokens in sync between `globals.css` and `src/lib/tokens.ts`.
- Hero labels must remain plain DOM projection; do not reintroduce drei `<Html>` for them.
- Do not add dependencies without explaining why existing tools are insufficient.
- Update documentation when public behaviour changes.
- Never commit secrets, private traces, generated runtime data, or local evaluation output.

## HarnessSpec changes

HarnessSpec is a public contract. Before changing it:

- Explain compatibility impact.
- Add or update Python model, registry, compiler, runtime, frontend, and tests as needed.
- Consider schema versioning and migration.
- Ensure unknown fields are not silently misinterpreted.
- Never put plaintext secrets in a spec.

## Runtime and compiler changes

- Generated packages must remain readable and independently runnable.
- Do not replace the modular package with the legacy single-file exporter.
- Run Studio must execute built artifacts, not drafts.
- Replay must remain read-only.
- Comparison must remain evidence-based and descriptive.
- Subprocess execution must not be described as a hardened sandbox.
- Mock and dry-run results must be labelled accurately.

## Pull requests

Include:

- Linked issue and PRD section.
- Summary of behaviour changed.
- Files/modules touched.
- Tests/checks actually run, with results.
- Screenshots for visible UI changes.
- Known limitations or follow-up work.
- Confirmation that no secrets/runtime artifacts were added.

## Good contribution areas

See `agenstruct/docs/SWOC.md` for scoped starter issues. Beginner-friendly work usually involves documentation, examples, small UI states, accessibility, and focused tests. Architecture work such as BYOA, Runtime Verification, and HarnessSpec migrations requires design discussion first.
