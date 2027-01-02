<p align="center"><img src="assets/demo.gif" alt="Agenstruct — agents fail outside the model, engineer the harness around it" width="100%"></p>

<p align="center">
<img src="https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white">
<img src="https://img.shields.io/badge/tests-227_passing-7c3aed?style=for-the-badge">
<img src="https://img.shields.io/badge/license-MIT-111827?style=for-the-badge">
<img src="https://img.shields.io/badge/SWOC-Season_7-0f766e?style=for-the-badge">
<img src="https://img.shields.io/github/stars/tanveer-arch/agentstruct?style=for-the-badge&color=f59e0b">
</p>

<p align="center"><b>Quick Start</b> · <b>Demo</b> · <b>Architecture</b> · <b>Contributing</b> · <b>SWOC Issues</b></p>

**Agents fail outside the model. Engineer the harness around it.**

Agenstruct is a local-first visual IDE for building, integrating, running and evaluating AI agent harnesses: context, memory, tool permissions, cost, recovery and verification. Compose visually, compile to readable Python you own, run locally, prove changes with traces and evaluations. No cloud account, no API key needed for first mock run.

## Quick start (5 minutes)

```bash
git clone https://github.com/tanveer-arch/agentstruct.git
cd agentstruct
# follow setup in CONTRIBUTING.md, then open the studio locally
```

First success: Build Studio opens, six harness categories on canvas, mock run produces trace events at $0.

## Why Agenstruct

| Capability | What it changes |
|---|---|
| Visual harness builder | Architecture visible, not buried in prompts |
| Compile to Python | Code you own, no lock-in |
| BYOA adapter | Wrap existing agent, no rewrite |
| Guardrails + cost caps | Tools and budget enforced before damage |
| Traces, replay, A/B | Evidence, not vibes |
| Honest status | Mock, dry-run and live clearly separated |

## Architecture overview

```mermaid
flowchart LR
  Studio[Next.js Studio] --> Core[FastAPI Python core]
  Core --> Spec[HarnessSpec]
  Spec --> Pkg[Generated Python package]
  Pkg --> Evidence[Traces / Evaluations / Replay]
```

## Contribute (SWOC Season 7)

New contributors welcome. Pick a good-first-issue, share a brief plan, get assigned, open PR. Maintainer reviews leniently: nitpicks never block a merge, guidance is exact and beginner-friendly. See CONTRIBUTING.md.

---

## The problem

Most agent projects connect a model to tools and stop there. Reliability depends on the harness around the model: what context is kept, what memory persists, which tools are allowed, what needs approval, how much a run may cost, how failures recover, and whether changes actually improve results.

Agenstruct treats that harness as engineering infrastructure. You compose it visually, compile it into readable Python you own, run it locally, inspect structured traces, evaluate it against reusable datasets, replay recorded executions, and compare versions from recorded evidence.

## Three pillars

### BUILD

Visually compose harness architecture in Build Studio, configure policies through schema-driven controls, validate against the real Python core, and compile the design into a modular Python package.

Implemented today: hub-and-spoke canvas, six live primitives, HarnessSpec validation, Harness Lint, source inspector, package download, draft autosave.

### INTEGRATE

Bring existing agents, frameworks, model providers, tools, and custom components into Agenstruct without forcing a rewrite.

Implemented today: generic Python callable BYOA adapter (Level 1 outer wrapper, honest enforcement contract), LiteLLM-based provider configuration through environment variables, and a CLI. Planned: public Python SDK, Custom Component SDK, MCP integration, and framework adapters. Adapters must state honestly what they can observe and enforce; black-box integration must not claim internal policy enforcement without hooks.

### RUN & EVALUATE

Execute a built harness locally, capture JSONL traces, inspect events, run datasets, replay recorded executions, and compare harness versions.

Implemented today: Run Studio, mock runs, dry-run evaluation, Trace Explorer, datasets, evaluation records, deterministic read-only replay, and evidence-based A/B comparison.

## Six harness categories

- Context Engineering — implemented
- Memory Management — implemented
- Tool Governance — implemented
- Resource Governance — implemented
- Reliability & Recovery — implemented
- Runtime Verification — implemented (schema 1.1)

## Genuine product evidence

![Run Studio local mock execution](agenstruct/apps/studio/public/run-studio-trace.webp)

The screenshot above is the real Run Studio after a local **mock** execution (`797ef8e3a8ba`, four trace events). It is not a live model run and not a benchmark.

Run history searches the full local history by run ID or harness name (case-insensitive) and filters by execution mode and status. The newest 12 matching runs are displayed, with a matching count; clear the filters to return to recent runs. Filtering does not change persisted records or the selected trace.

Execution modes are deliberately distinct:

- **Mock run:** real guardrail/cost gates, canned `[mock]` answer, $0, no provider key.
- **Dry-run evaluation:** estimates only, no model call.
- **Live run:** provider call through LiteLLM using environment-provided keys. Code exists; live verification is still pending.

## Architecture

```text
Next.js Studio
  Landing · Build Studio · Run Studio · Evaluation Studio · Replay
        |
        | local HTTP, default http://127.0.0.1:8000
        v
FastAPI Python core (harnesslab)
  HarnessSpec · registry · validation · lint · compiler
  runs · datasets · evaluations · replay · comparisons
        |
        | rebuilds and supervises generated package in a subprocess
        v
Generated Python package
  readable source · vendored runtime · harness.yaml · eval cases
        |
        v
Local evidence in ~/.agenstruct/
  traces · datasets · evaluations · comparisons
```

Key decisions:

- The Python Pydantic schema is authoritative for HarnessSpec.
- The frontend never fakes validation from its offline schema snapshot.
- Build Studio uses hub-and-spoke semantics, not generic workflow edges.
- Run Studio executes only a successfully built artifact, never a draft.
- Generated packages vendor the runtime and import nothing from `harnesslab`.
- Replay is read-only recorded-event playback; it never re-runs tools or providers.
- Comparison is descriptive and evidence-based; it does not claim statistical significance or a universal winner.
- Subprocess execution is a process boundary, **not** a hardened OS/container sandbox.

## Technology stack

Frontend: Next.js 15.5.4, React 19, TypeScript, Tailwind CSS v4, React Flow/XYFlow, Three.js, React Three Fiber, GSAP, Framer Motion, lucide-react, npm.

Python core: Python 3.10+, Pydantic, FastAPI, Uvicorn, LiteLLM, PyYAML, Hatchling, pytest, pip/venv.

Persistence: local files under `~/.agenstruct/`; no database and no mandatory cloud account.

## Repository structure

```text
.
├── README.md
├── PRD.md                  # canonical product specification
├── AGENTS.md               # instructions for AI coding agents
├── CONTRIBUTING.md
├── SECURITY.md
├── CHANGELOG.md
├── .github/                # CI, issue templates, PR template
├── agenstruct/
│   ├── apps/studio/        # Next.js landing page and studios
│   └── docs/               # implementation, design, workspace and SWOC docs
└── harnesslab/
    ├── src/harnesslab/     # Python core; package name remains harnesslab
    ├── tests/
    └── examples/support-agent/
```

## Quickstart

Prerequisites: Python 3.10+, Node.js 20+ (Node 24/npm 10 verified in development), npm.

Start the Python core first.

### Linux / macOS

Terminal 1 — Python core:

```bash
cd harnesslab
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]" fastapi uvicorn httpx
.venv/bin/harnesslab serve
```

Terminal 2 — Studio:

```bash
cd agenstruct/apps/studio
npm install
npm run dev
```

Open <http://localhost:3000>. Routes: `/`, `/studio/build`, `/studio/run`, `/studio/evaluate`. `/studio` redirects to `/studio/build`.

Production frontend alternative:

```bash
cd agenstruct/apps/studio
npm run build
npx next start -p 3100
```

### Windows PowerShell

Terminal 1 — Python core:

```powershell
cd harnesslab
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]" fastapi uvicorn httpx
.\.venv\Scripts\harnesslab.exe serve
```

Terminal 2 — Studio:

```powershell
cd agenstruct\apps\studio
npm install
npm run dev
```

Open <http://localhost:3000>.

Do not use `python -m harnesslab serve`; the package has no `__main__.py`. Use the `harnesslab` console script.

### Core URL configuration

The Studio defaults to `http://127.0.0.1:8000`. To use another local core address, set this before starting Next.js:

```bash
NEXT_PUBLIC_AGENSTRUCT_CORE_URL=http://127.0.0.1:8000 npm run dev
```

If you change the Studio origin or core host/port, the Python core CORS allowlist may also need updating. The default core allows localhost Studio origins on ports 3000 and 3100.

## Create and run an example harness

In the Studio:

1. Start the Python core.
2. Open `/studio/build`.
3. Load the support-agent example or compose a harness.
4. Validate it against the Python core.
5. Build the package and inspect/download the generated source.
6. Open `/studio/run` and choose **Mock run**.
7. Inspect the JSONL trace in Trace Explorer.
8. Open `/studio/evaluate`, create or import a dataset, and run a dry-run or mock evaluation.
9. Replay a recorded trace or compare two compatible evaluation records.

From the command line:

```bash
cd harnesslab
.venv/bin/harnesslab build examples/support-agent --out /tmp/out
cd /tmp/out/support-agent-harness
pip install -e .
python -m support_agent run "Where is order #4821?" --mock
python -m support_agent eval --dry-run
python -m support_agent lint
```

## Generated Python package

A valid support-agent build currently generates 13 files:

```text
support-agent-harness/
├── pyproject.toml
├── README.md
├── harness.yaml
├── policies/permissions.yaml
├── evaluations/test_cases.jsonl
└── src/support_agent/
    ├── __init__.py
    ├── config.py
    ├── primitives.py
    ├── runtime.py
    ├── evals.py
    ├── lint.py
    ├── verification.py
    └── __main__.py
```

The package vendors the runtime at export time, so later core fixes require re-export. It is readable and editable; the Studio is not required to run it.

## Implemented versus planned

| Area | Implemented | Planned / not yet verified |
|---|---|---|
| BUILD | Visual canvas, six primitives, validation, lint, compiler, source inspector, package download | Custom Component SDK, templates/Harness Packs |
| INTEGRATE | BYOA Level 1 callable adapter, LiteLLM provider configuration, CLI, package export | SDK, Custom Component SDK, MCP, framework adapters, spec import |
| RUN | Mock run, dry-run, subprocess execution, traces, history, Trace Explorer | Live provider verification, checkpoint/resume, hardened sandbox |
| EVALUATE | Datasets, evaluations, metrics, replay, A/B comparison, Failure Autopsy CLI | Repeated-run statistics, GitHub Actions eval workflows, scorecard |

## Tests

Python:

```bash
cd harnesslab
.venv/bin/python -m pytest tests/ -q
```

Frontend:

```bash
cd agenstruct/apps/studio
npx tsc --noEmit
npm run lint
npm run build
```

CI runs the same checks without provider API keys. For an example workflow that runs harness lint, build, and dry-run/mock evaluations in CI (and how dry-run/mock differs from live evaluations), see [agenstruct/docs/CI_EVALS.md](agenstruct/docs/CI_EVALS.md) and [examples/github-actions/harness-evals.yml](examples/github-actions/harness-evals.yml).

## Known limitations

- Live provider run/evaluation/comparison has not been verified.
- Framework adapters, MCP, public SDK, and Custom Component SDK are planned. BYOA is Level 1 only: internal agent tool/model calls are not intercepted.
- HarnessSpec is versioned (`schema_version: "1.1"`) with legacy migration from unversioned / `1.0` specs; the Studio frontend does not send the field yet (server migrates).
- Subprocess execution is not a hardened sandbox.
- Generated packages need re-export after core runtime fixes.
- Run history search and mode/status filtering are implemented (newest 12 matching runs shown); full pagination is still incomplete.
- Large traces have not been load-tested in the browser.
- The name Agenstruct is a working name; final brand/domain/trademark clearance is not complete.

## Roadmap

1. ~~Public repository and SWOC readiness~~ — done 2026-12-27.
2. ~~Generic Python callable adapter with an honest enforcement contract~~ — done 2026-12-27 (Level 1).
3. ~~HarnessSpec versioning and migrations~~ — done 2026-12-27 (schema 1.0, migrated to 1.1 below).
4. ~~Runtime Verification primitive~~ — done 2026-12-27 (schema 1.1).
5. Live provider verification.
6. Python SDK, Custom Component SDK, MCP, and one framework adapter.
7. Evaluation scorecard, GitHub Actions workflows, and Harness Packs.

See [PRD.md](PRD.md) for the authoritative roadmap and
[agenstruct/docs/SWOC.md](agenstruct/docs/SWOC.md) for contributor-ready work.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and the relevant PRD sections before changing architecture, public APIs, or HarnessSpec.

## Security

Do not post vulnerabilities publicly. See [SECURITY.md](SECURITY.md). Never commit API keys, private traces, or local runtime data.

## License

Agenstruct is licensed under the [MIT License](LICENSE).
