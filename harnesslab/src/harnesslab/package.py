"""Package builder: HarnessSpec -> a modular, self-contained Python package.

Milestone 3 (PRD §5.6, F05/F06/F07). This EXTENDS the existing exporter
(``export.py``) — it does not replace it and does not duplicate its logic:

* ``export_harness`` (single ``harness.py`` string) is preserved unchanged
  for the ``harnesslab export`` CLI and its existing tests.
* The problem with that output as a *package* is its first import line:
  ``from harnesslab import Harness, ...`` — the generated file depends on
  the ``harnesslab`` package itself, which is not published, so the file
  fails on import anywhere the scaffold is not installed. Its docstring
  claim ("Runs with just LiteLLM + Pydantic") is not true of that import.
  It also drops the eval cases entirely.

So ``build_package`` takes the other route the PRD anticipates (§5.6,
Appendix "Compiler approach"): instead of duplicating the runtime logic
in generated templates, it **vendors the real runtime implementation**
— ``primitives.py``, ``runtime.py``, ``evals.py`` and ``lint.py`` — copied
verbatim from the installed ``harnesslab`` sources at export time, with
only a provenance header prepended. The generated package therefore:

* imports nothing from ``harnesslab`` (verified by test: no
  ``import harnesslab`` / ``from harnesslab`` in any generated ``.py``),
* needs only the declared dependencies (pydantic, litellm for live
  calls, pyyaml for ``harness.yaml``),
* runs without the Agenstruct frontend, without the studio, and without
  the scaffold on ``sys.path``,
* carries the spec it was built from as ``harness.yaml`` + ``config.py``,
  so the package is inspectable and editable.

Layout (only files warranted by the spec — no empty imitation files):

    <slug>-harness/
    ├── pyproject.toml            declared dependencies, entry point
    ├── README.md                 generated docs: install, env vars, run/eval
    ├── harness.yaml              the canonical HarnessSpec (YAML)
    ├── src/<slug>/
    │   ├── __init__.py           re-exports + get_harness()
    │   ├── config.py             SPEC dict (deterministic) + load_spec()
    │   ├── primitives.py         vendored verbatim from harnesslab
    │   ├── runtime.py            vendored verbatim (incl. mock mode)
    │   ├── evals.py              vendored verbatim
    │   ├── lint.py               vendored verbatim
    │   └── __main__.py           `python -m <slug> run|eval|lint`
    ├── policies/permissions.yaml guardrails as YAML
    └── evaluations/test_cases.jsonl   only when the spec has eval cases

There is deliberately no one-file-per-primitive module (``context.py``,
``memory.py``, ...): the five primitives are implemented by the vendored
``runtime.py``/``primitives.py``, and splitting them would duplicate that
logic into thin re-export shims. The package is modular — config,
runtime, primitives, evals, lint and CLI are separate modules — just
not one file per primitive. No ``verification.py``: no runtime-verification
primitive exists in the core yet (PRD §5.3), so none is invented.

Determinism: file *contents* are deterministic (no timestamps inside any
generated file); the manifest's ``built_at`` is metadata only. The zip
uses a fixed entry timestamp so identical specs produce identical bytes
except for ``built_at``/``zip_sha256`` metadata. The fingerprint is the
sha256 of the canonical spec JSON.

No secrets are ever written: model credentials come from the environment
(LiteLLM reads provider keys from env vars); the generated README documents
which variables are needed.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import yaml

from .lint import lint_spec
from .primitives import HarnessSpec

EXPORTER_VERSION = "0.1.0"

# Files copied verbatim from the installed harnesslab package. Relative
# imports inside them (``from .primitives import ...``) keep working
# unchanged because they land in the same generated package directory.
VENDORED_MODULES = ("primitives.py", "runtime.py", "evals.py", "lint.py", "verification.py")

# Fixed zip entry timestamp (1980-01-01) so archives are reproducible.
_ZIP_DATE = (1980, 1, 1, 0, 0, 0)


def slugify(name: str) -> str:
    """Harness name -> safe Python package slug (lowercase, underscores)."""
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "harness"
    if slug[0].isdigit():
        slug = f"harness_{slug}"
    return slug


def spec_fingerprint(spec: HarnessSpec) -> str:
    """Deterministic fingerprint: sha256 of the canonical spec JSON."""
    canonical = spec.model_dump_json()
    return hashlib.sha256(canonical.encode()).hexdigest()


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _vendored_source(module: str) -> str:
    """Read a real harnesslab module from disk and prepend provenance."""
    import harnesslab

    src_dir = Path(harnesslab.__file__).resolve().parent
    original = (src_dir / module).read_text(encoding="utf-8")
    header = (
        f"# Vendored from the harnesslab core v{EXPORTER_VERSION} — the real\n"
        "# runtime implementation, copied verbatim at export time. Edit it\n"
        "# here if you want this package to diverge from the harnesslab core.\n"
    )
    return header + original


def _pyproject(package: str) -> str:
    return f"""[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[project]
name = "{package}"
version = "0.1.0"
description = "Agent harness generated by Agenstruct — clean Python you own."
readme = "README.md"
requires-python = ">=3.10"
license = {{ text = "MIT" }}
dependencies = [
    "pydantic>=2.0",
    "litellm>=1.0",
    "pyyaml>=6.0",
]

[project.scripts]
{package.replace("_", "-")} = "{package}.__main__:main"

[tool.hatch.build.targets.wheel]
packages = ["src/{package}"]
"""


def _readme(spec: HarnessSpec, package: str, fingerprint: str) -> str:
    present = [
        ("Context Budget", f"max {spec.context.max_tokens} tokens, compact at {spec.context.compact_at}"),
        ("Memory", f"store={spec.memory.store}, persist={spec.memory.persist or '—'}, forget after {spec.memory.forget_after_days}d"),
        ("Guardrails", f"allowed={spec.guardrails.allowed_tools or '—'}, needs approval={spec.guardrails.needs_approval or '—'}, blocked={spec.guardrails.blocked or '—'}"),
        ("Cost Budget", f"max ${spec.cost.max_usd_per_run:.2f}/run, ${spec.cost.max_usd_per_user_per_day:.2f}/day, on cap: {spec.cost.on_cap}"),
        ("Recovery", f"max {spec.recovery.max_retries} retries, fallback={spec.recovery.fallback_model or 'none'}, stop on loop after {spec.recovery.stop_on_loop}"),
    ]
    rows = "\n".join(f"| {name} | {detail} |" for name, detail in present)
    evals = (
        f"This harness ships with {len(spec.evals)} eval case(s) "
        f"(`evaluations/test_cases.jsonl`)."
        if spec.evals
        else "This harness ships with no eval cases — add some in the Build Studio to measure it."
    )
    return f"""# {spec.name}

Agent harness generated by Agenstruct (exporter v{EXPORTER_VERSION}).
Spec fingerprint: `{fingerprint[:16]}`. Clean Python you own — no Agenstruct
frontend, account or cloud service is needed to run it.

## Primitives

| Primitive | Configuration |
|---|---|
{rows}

{evals}

## Install

```bash
python -m venv .venv && source .venv/bin/activate
pip install -e .
```

Dependencies are declared in `pyproject.toml` (pydantic, litellm, pyyaml).
LiteLLM is only needed for live model calls — `lint` and mock/dry-run
evaluation work without it.

## Credentials (never in source)

Model credentials come from the environment — LiteLLM reads provider keys
from env vars. No API key is stored in this package. For the configured
model `{spec.model}`, set the key its provider expects (for example
`OPENAI_API_KEY` for OpenAI models, `ANTHROPIC_API_KEY` for Claude,
`GEMINI_API_KEY` / `GOOGLE_API_KEY` for Gemini) before a live run.

## Run

```bash
python -m {package} run "Where is order #4821?"
python -m {package} run "Hello" --mock   # offline smoke test, $0, no key
python -m {package} eval --dry-run      # gates + cost estimates only, $0
python -m {package} eval --mock         # full eval loop with mock answers
python -m {package} eval --cases dataset.jsonl --json  # external dataset, machine-readable results
python -m {package} lint                # config lint, no model call
```

Runs write JSONL traces to `traces/` in the working directory.
The harness configuration lives in `harness.yaml` (and `src/{package}/config.py`);
edit either — `config.py` is generated from the same canonical spec.

## Mock mode

`--mock` (or model `mock`, or `HARNESSLAB_MOCK_MODEL=1`) answers with a
canned string after the real cost and guardrail gates. It proves the
harness runs end to end offline; it is not a live model response.
"""


def _config_py(spec: HarnessSpec, fingerprint: str) -> str:
    # The spec is embedded as a *Python* literal, not JSON: JSON's
    # `null`/`true`/`false` are NameErrors in a .py file, so any eval
    # case without a cost cap (max_cost_usd=None, the default) used to
    # break the generated package on import. The example spec never
    # hit this because all its cases set a cap; datasets routinely do
    # not. pprint.pformat keeps the literal readable and sorted.
    import pprint

    spec_py = pprint.pformat(
        json.loads(spec.model_dump_json()), sort_dicts=True, width=100
    )
    return f'''"""Generated configuration for this harness.

SPEC is the canonical HarnessSpec this package was built from (same
content as harness.yaml, as a Python literal). Edit it — or harness.yaml
and re-generate — to change the harness; the runtime reads from here.
"""
from __future__ import annotations

from .primitives import HarnessSpec, load_harness_spec

SPEC_SHA256 = "{fingerprint}"

SPEC = {spec_py}


def load_spec() -> HarnessSpec:
    """The HarnessSpec this package was built from, validated on load."""
    return load_harness_spec(SPEC)
'''


def _init_py(package: str, spec: HarnessSpec) -> str:
    return f'''"""{spec.name} — agent harness generated by Agenstruct.

Own this code: run it with ``python -m {package} run "..."`` or import
``get_harness()`` and call ``harness.run(prompt)``. No Agenstruct
frontend or service is required.
"""
from __future__ import annotations

from .config import SPEC, SPEC_SHA256, load_spec
from .evals import run_all_evals, run_eval
from .lint import lint_spec
from .primitives import (
    ContextBudget,
    CostBudget,
    EvalCase,
    Guardrails,
    HarnessSpec,
    Memory,
    Recovery,
)
from .runtime import Harness

__all__ = [
    "Harness",
    "HarnessSpec",
    "Memory",
    "ContextBudget",
    "Guardrails",
    "CostBudget",
    "Recovery",
    "EvalCase",
    "SPEC",
    "SPEC_SHA256",
    "load_spec",
    "get_harness",
    "lint_spec",
    "run_eval",
    "run_all_evals",
]


def get_harness() -> Harness:
    """A Harness built from this package's generated configuration."""
    return Harness(spec=load_spec())
'''


def _main_py(package: str) -> str:
    return f'''"""CLI for the generated harness: ``python -m {package} run|eval|lint``.

Live runs call the configured model through LiteLLM (provider keys from
the environment). ``--mock`` runs the same gates and loop with a canned
answer — offline, $0, no key — and is labelled mock in its output.
"""
from __future__ import annotations

import argparse
import os
import sys

from .config import load_spec
from .evals import run_all_evals
from .lint import lint_spec
from .runtime import Harness


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="{package}")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run", help="run one prompt through the harness")
    p_run.add_argument("prompt", nargs="?", default="Hello — what can you do?")
    p_run.add_argument("--mock", action="store_true",
                       help="offline smoke test: canned answer, no model call, $0")

    p_eval = sub.add_parser("eval", help="run the eval cases")
    p_eval.add_argument("--dry-run", action="store_true",
                        help="gates + cost estimates only, no model call")
    p_eval.add_argument("--mock", action="store_true",
                        help="full eval loop with mock answers, no model call")
    p_eval.add_argument("--cases", default=None,
                        help="JSONL file of EvalCase records to evaluate "
                        "instead of the harness's embedded cases "
                        "(Milestone 5A: external datasets — the spec "
                        "itself is never modified)")
    p_eval.add_argument("--json", action="store_true",
                        help="emit one JSON object per completed case plus "
                        "a summary line, for machine reading")

    sub.add_parser("lint", help="lint the harness config, no model call")

    args = p.parse_args(argv)
    spec = load_spec()

    if args.cmd == "lint":
        findings = lint_spec(spec)
        if not findings:
            print(f"{{spec.name}}: clean — no lint findings.")
            return 0
        for finding in findings:
            print(str(finding))
        errors = sum(f.severity == "error" for f in findings)
        print(f"{{len(findings)}} finding(s), {{errors}} error(s)")
        return 1 if errors else 0

    harness = Harness(spec=spec)
    if args.cmd == "run":
        if args.mock:
            os.environ["HARNESSLAB_MOCK_MODEL"] = "1"
        answer = harness.run(args.prompt)
        if answer.blocked:
            print("BLOCKED:", answer.block_reason)
            return 1
        print(answer.text)
        print(f"| cost ${{answer.cost_usd:.4f}} | trace: {{answer.trace_path}}")
        return 0

    if args.cmd == "eval":
        if args.mock:
            os.environ["HARNESSLAB_MOCK_MODEL"] = "1"
        cases = None
        if args.cases:
            from .evals import load_cases_jsonl
            try:
                cases = load_cases_jsonl(args.cases)
            except ValueError as exc:
                print(f"Error: {{exc}}", file=sys.stderr)
                return 2
        results = run_all_evals(harness, dry_run=args.dry_run, cases=cases)
        passed = sum(r.passed for r in results)
        if args.json:
            import json
            for r in results:
                print(json.dumps({{"type": "case", **r.to_dict()}}, sort_keys=True))
            print(json.dumps({{
                "type": "summary",
                "passed": passed,
                "failed": sum(1 for r in results if r.status == "failed"),
                "error": sum(1 for r in results if r.status == "error"),
                "total": len(results),
                "total_cost_usd": round(sum(r.cost_usd for r in results), 6),
                "cost_estimated": any(r.cost_estimated for r in results),
                "total_duration_ms": sum(r.duration_ms or 0 for r in results),
            }}, sort_keys=True))
        else:
            for r in results:
                mark = "PASS" if r.passed else "FAIL"
                print(f"[{{mark}}] {{r.name}}  ${{r.cost_usd:.4f}}" + ("" if r.passed else f"  — {{'; '.join(r.failures)}}"))
            print(f"{{passed}}/{{len(results)}} passed, total ${{sum(r.cost_usd for r in results):.4f}}")
        return 0 if passed == len(results) else 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
'''


@dataclass
class ExportFile:
    path: str
    content: str

    @property
    def size_bytes(self) -> int:
        return len(self.content.encode())

    @property
    def sha256(self) -> str:
        return _sha256(self.content)


@dataclass
class PackageBuild:
    """Everything the studio / CLI / tests need about one export."""

    package: str  # python slug, e.g. "support_agent"
    root_dir: str  # top-level folder inside the zip, e.g. "support-agent-harness"
    files: list[ExportFile]
    spec_hash: str
    exporter_version: str = EXPORTER_VERSION
    built_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    warnings: list[dict] = field(default_factory=list)

    @property
    def total_bytes(self) -> int:
        return sum(f.size_bytes for f in self.files)

    def manifest(self) -> dict:
        return {
            "package": self.package,
            "root_dir": self.root_dir,
            "exporter_version": self.exporter_version,
            "spec_hash": self.spec_hash,
            "built_at": self.built_at,
            "file_count": len(self.files),
            "total_bytes": self.total_bytes,
            "zip_sha256": zip_sha256(self),
            "files": [
                {"path": f.path, "size_bytes": f.size_bytes, "sha256": f.sha256}
                for f in self.files
            ],
        }

    def to_dict(self) -> dict:
        """JSON payload for the studio: manifest + every file's content."""
        return {
            "manifest": self.manifest(),
            "files": [
                {"path": f.path, "content": f.content, "size_bytes": f.size_bytes, "sha256": f.sha256}
                for f in self.files
            ],
            "warnings": self.warnings,
        }


def build_package(spec: HarnessSpec) -> PackageBuild:
    """Build the modular package for a (Pydantic-valid) spec, in memory.

    Nothing is written to disk. Lint *warnings* are returned with the
    build; lint *errors* are the caller's responsibility to refuse
    (``export_preview_dict`` in server.py does that) — this function is
    also used by the CLI, which checks the same rule.
    """
    package = slugify(spec.name)
    root = f"{spec.name.lower().replace('_', '-')}-harness"
    root = re.sub(r"[^a-z0-9-]+", "-", root).strip("-") or "harness"
    fingerprint = spec_fingerprint(spec)
    canonical = json.loads(spec.model_dump_json())

    files: list[ExportFile] = []
    files.append(ExportFile("pyproject.toml", _pyproject(package)))
    files.append(ExportFile("README.md", _readme(spec, package, fingerprint)))
    files.append(ExportFile("harness.yaml", yaml.safe_dump(canonical, sort_keys=True)))
    files.append(ExportFile(f"src/{package}/__init__.py", _init_py(package, spec)))
    files.append(ExportFile(f"src/{package}/config.py", _config_py(spec, fingerprint)))
    for module in VENDORED_MODULES:
        files.append(ExportFile(f"src/{package}/{module}", _vendored_source(module)))
    files.append(ExportFile(f"src/{package}/__main__.py", _main_py(package)))
    files.append(ExportFile(
        "policies/permissions.yaml",
        yaml.safe_dump(
            {
                "allowed_tools": spec.guardrails.allowed_tools,
                "needs_approval": spec.guardrails.needs_approval,
                "blocked": spec.guardrails.blocked,
            },
            sort_keys=True,
        ),
    ))
    if spec.evals:
        cases = "\n".join(
            json.dumps(json.loads(case.model_dump_json()), sort_keys=True)
            for case in spec.evals
        ) + "\n"
        files.append(ExportFile("evaluations/test_cases.jsonl", cases))

    files.sort(key=lambda f: f.path)
    warnings = [
        {"severity": f.severity, "primitive": f.primitive, "rule": f.rule,
         "message": f.message, "fix": f.fix}
        for f in lint_spec(spec)
    ]
    return PackageBuild(
        package=package, root_dir=root, files=files,
        spec_hash=fingerprint, warnings=warnings,
    )


def package_zip_bytes(build: PackageBuild) -> bytes:
    """The whole package as a zip archive (in memory, reproducible)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in build.files:
            info = zipfile.ZipInfo(f"{build.root_dir}/{f.path}", date_time=_ZIP_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, f.content)
    return buf.getvalue()


def zip_sha256(build: PackageBuild) -> str:
    return hashlib.sha256(package_zip_bytes(build)).hexdigest()


def write_package(spec: HarnessSpec, out_dir: Path) -> PackageBuild:
    """Write the package to ``out_dir/<root_dir>/`` and return the build."""
    build = build_package(spec)
    dest = out_dir / build.root_dir
    dest.mkdir(parents=True, exist_ok=True)
    for f in build.files:
        target = dest / f.path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f.content,encoding="utf-8")
    return build
