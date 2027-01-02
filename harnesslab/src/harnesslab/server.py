"""Local API for the Agenstruct Build Studio (Milestone 2).

The Python core is the source of truth for HarnessSpec (PRD §5.5, §7.1):
the studio fetches component schemas from here and sends its draft spec
back for validation. Nothing in this module changes the public API of
``primitives``, ``lint``, ``export`` or ``runtime`` — it only exposes them
over HTTP for the local Next.js studio.

Run it with::

    harnesslab serve
    # or
    python -m harnesslab.server

It listens on 127.0.0.1:8000 by default. No auth, no database, no cloud —
it is a local-only service (PRD §7.8). If it is not running, the studio
shows validation as unavailable instead of faking results.

Endpoints
---------
GET  /api/health      — liveness + versions
GET  /api/components  — component registry (schemas straight from the
                        live Pydantic models, so it cannot drift)
POST /api/validate    — validate a draft spec: Pydantic schema errors +
                        semantic lint findings + the canonical spec the
                        core serializes
GET  /api/spec/default — a fresh default HarnessSpec
GET  /api/spec/example — the support-agent example spec
POST /api/spec/import  — read an exported harness.yaml back into a spec
GET  /api/providers/status — which model providers are configured
                              (booleans only — key values never leave here)
POST /api/runs          — start a run of a *built* spec (fingerprint
                          checked against the claimed build)
GET  /api/runs          — run history (persisted in ~/.agenstruct/traces)
GET  /api/runs/{id}     — one run record
GET  /api/runs/{id}/events — Server-Sent Events: live status + output
                          + trace events while the run executes
POST /api/runs/{id}/cancel — terminate a queued/running run
GET  /api/runs/{id}/trace — the stored JSONL trace as parsed events
GET  /api/runs/{id}/trace/download — the raw JSONL trace file
GET  /api/datasets     — dataset library (metadata + case counts)
POST /api/datasets     — create a dataset (name + validated cases)
GET  /api/datasets/{id} — one dataset, cases included
PUT  /api/datasets/{id} — edit a dataset (bumps version + fingerprint)
DELETE /api/datasets/{id} — delete a dataset
POST /api/datasets/{id}/clone — copy a dataset under a new id
POST /api/datasets/{id}/import — append validated JSONL cases
GET  /api/datasets/{id}/export — download the cases as JSONL
POST /api/evaluations  — start an evaluation of a *built* spec against
                         a dataset version (both fingerprints checked)
GET  /api/evaluations  — evaluation history (summaries)
GET  /api/evaluations/{id} — one evaluation, full record
GET  /api/evaluations/{id}/events — Server-Sent Events while it runs
POST /api/evaluations/{id}/cancel — terminate a queued/running evaluation
GET  /api/evaluations/{id}/trace/{trace_id} — one case's stored trace
GET  /api/evaluations/{id}/download — the full evaluation record as JSON
GET  /api/replay/run/{id} — one run's stored trace, validated for
                          deterministic playback (identity + events +
                          sha256 + integrity warnings). Read-only: no
                          provider call, no tool execution, no subprocess.
GET  /api/replay/evaluation/{id}/trace/{trace_id} — one evaluation
                          case's stored trace, validated the same way.

Runs execute the *generated package* in a separate subprocess (see
``runs.py``) — never inside this server process, and never from
arbitrary browser-supplied source. Subprocess execution is not a
hardened OS/container sandbox; see runs.py for the security model.

``--dump-schema PATH`` writes the components payload to a JSON file for
the studio's offline snapshot (used when the service is not running).
The snapshot is generated from these same models, never hand-written.
"""
from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import ValidationError

from .lint import lint_spec
from .package import build_package, package_zip_bytes
from .primitives import HarnessSpec, load_harness_spec
from .registry import components_payload
from .runs import (
    TERMINAL_STATUSES,
    get_manager,
    providers_status,
)
from .spec_import import load_harness_yaml

__version__ = "0.1.0"

app = FastAPI(title="harnesslab-core", version=__version__)

# The studio runs on localhost (Next.js dev on :3000, prod on :3100 in
# this workspace). Only local origins are allowed; nothing here is
# exposed beyond the machine. PUT/DELETE are the dataset edit/delete
# methods (Milestone 5A) — omitting them breaks the editor's save and
# the library's delete at the CORS preflight, with a bare
# "Failed to fetch" in the browser and no server-side error at all.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:3000",
        "http://localhost:3000",
        "http://127.0.0.1:3100",
        "http://localhost:3100",
    ],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
    # The studio reads Content-Disposition (download filename) and the
    # X-Export-* headers off the download response — browsers hide them
    # from cross-origin JS unless they are explicitly exposed.
    expose_headers=[
        "Content-Disposition",
        "X-Export-Spec-Hash",
        "X-Export-File-Count",
        "X-Export-Exporter-Version",
    ],
)


def validate_spec_dict(payload: dict) -> dict:
    """Validate a draft spec dict with the real Python core.

    Returns a JSON-serializable dict:
      valid          — False if Pydantic rejects the spec outright
      errors         — Pydantic field errors (loc/msg/type), [] when valid
      findings       — lint_spec() findings (severity/primitive/rule/
                       message/fix); only present when the spec parses
      canonical_spec — the spec as HarnessSpec serializes it (defaults
                       filled, keys sorted); None when invalid
      canonical_json — the same, as a pretty-printed JSON string
    """
    try:
        spec = load_harness_spec(payload)
    except ValidationError as exc:
        return _invalid_spec_payload(_schema_errors(exc))
    return _valid_spec_payload(spec)


def import_spec_yaml(text: str) -> dict:
    """Load harness.yaml text. Same result shape as ``validate_spec_dict``.

    Problems with the file itself (not YAML, unsupported schema version)
    have an empty ``loc``, because they do not belong to one field.
    """
    try:
        spec = load_harness_yaml(text)
    except ValidationError as exc:
        errors = _schema_errors(exc)
        for err in errors:
            if err["type"] == "extra_forbidden":
                err["msg"] = "Unknown field. Check the spelling, or remove it."
        return _invalid_spec_payload(errors)
    except ValueError as exc:
        return _invalid_spec_payload([{"loc": [], "msg": str(exc), "type": "spec_import"}])
    return _valid_spec_payload(spec)


def _schema_errors(exc: ValidationError) -> list[dict]:
    return [
        {"loc": [str(part) for part in err["loc"]], "msg": err["msg"], "type": err["type"]}
        for err in exc.errors()
    ]


def _invalid_spec_payload(errors: list[dict]) -> dict:
    return {
        "valid": False,
        "errors": errors,
        "findings": [],
        "canonical_spec": None,
        "canonical_json": None,
    }


def _valid_spec_payload(spec: HarnessSpec) -> dict:
    findings = lint_spec(spec)
    return {
        "valid": True,
        "errors": [],
        "findings": [
            {
                "severity": f.severity,
                "primitive": f.primitive,
                "rule": f.rule,
                "message": f.message,
                "fix": f.fix,
            }
            for f in findings
        ],
        "canonical_spec": json.loads(spec.model_dump_json()),
        "canonical_json": json.dumps(
            json.loads(spec.model_dump_json()), indent=2, sort_keys=True
        ),
    }


def default_spec_dict() -> dict:
    return json.loads(HarnessSpec(name="untitled-harness").model_dump_json())


def example_spec_dict() -> dict:
    example = Path(__file__).resolve().parents[2] / "examples" / "support-agent" / "harness.json"
    return json.loads(example.read_text())


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "service": "harnesslab-core", "version": __version__}


@app.get("/api/components")
def components() -> dict:
    return components_payload()


@app.post("/api/validate")
def validate(payload: dict) -> dict:
    return validate_spec_dict(payload)


@app.post("/api/spec/import")
def spec_import(payload: dict) -> dict:
    """Read a harness.yaml (``{"yaml": "..."}``) back into a canonical spec.

    Always HTTP 200 with a ``valid`` flag, like ``/api/validate``. Nothing
    is stored: the studio decides what to do with the spec.
    """
    text = payload.get("yaml")
    return import_spec_yaml(text if isinstance(text, str) else "")


@app.get("/api/spec/default")
def default_spec() -> dict:
    return default_spec_dict()


@app.get("/api/spec/example")
def example_spec() -> dict:
    return example_spec_dict()


def _exportable_spec(payload: dict) -> tuple[HarnessSpec | None, dict]:
    """Parse + lint a spec for export. Returns (spec, error-payload).

    A spec is exportable only when it parses (no Pydantic errors) AND has
    no lint *errors*. Lint warnings are allowed — they travel with the
    build so the studio can show them. The error payload mirrors
    ``validate_spec_dict`` so the studio renders it the same way.
    """
    try:
        spec = load_harness_spec(payload)
    except ValidationError as exc:
        return None, {
            "valid": False,
            "errors": [
                {"loc": [str(part) for part in err["loc"]], "msg": err["msg"], "type": err["type"]}
                for err in exc.errors()
            ],
            "findings": [],
        }
    findings = lint_spec(spec)
    errors = [f for f in findings if f.severity == "error"]
    if errors:
        return None, {
            "valid": False,
            "errors": [],
            "findings": [
                {"severity": f.severity, "primitive": f.primitive, "rule": f.rule,
                 "message": f.message, "fix": f.fix}
                for f in findings
            ],
            "blocked_by": [f.rule for f in errors],
        }
    return spec, {}


@app.post("/api/export/preview")
def export_preview(payload: dict) -> dict:
    """Validate the spec and build the package; return manifest + sources.

    Always HTTP 200 with a ``valid`` flag (same convention as
    ``/api/validate``) so the studio can show the actual errors instead
    of a bare status code. On success the response carries the full
    manifest and every generated file's content for inspection.
    """
    spec, error_payload = _exportable_spec(payload)
    if spec is None:
        return {**error_payload, "manifest": None, "files": []}
    build = build_package(spec)
    return {"valid": True, "errors": [], **build.to_dict()}


@app.post("/api/export/download")
def export_download(payload: dict):
    """Same validation as preview, then the package as a zip download.

    The zip is built in memory; nothing is written to disk and no
    filesystem path is exposed. Invalid specs get HTTP 422 with the
    same error payload the preview returns (a browser download cannot
    render a 200-with-valid:false body usefully).
    """
    from fastapi import HTTPException

    spec, error_payload = _exportable_spec(payload)
    if spec is None:
        raise HTTPException(status_code=422, detail=error_payload)
    build = build_package(spec)
    data = package_zip_bytes(build)
    filename = f"{build.root_dir}.zip"
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Export-Spec-Hash": build.spec_hash,
            "X-Export-File-Count": str(len(build.files)),
            "X-Export-Exporter-Version": build.exporter_version,
        },
    )


# ---------------------------------------------------------------------------
# Run Studio (Milestone 4) — execution is in runs.py; these endpoints are
# only the HTTP surface. See runs.py for the security model.
# ---------------------------------------------------------------------------

@app.get("/api/providers/status")
def providers() -> dict:
    """Which providers the core service can reach — booleans only.

    No key value is ever returned; a provider is "configured" when one
    of its env vars is set in the server process. The studio shows the
    matching env var name when a live run needs one.
    """
    return {"providers": providers_status()}


@app.post("/api/runs", status_code=202)
def create_run(payload: dict):
    """Start a run of a built harness. Returns 202 + the run record.

    The body must carry the *built* spec plus the fingerprint and
    exporter version of the build it claims to be. The manager
    recomputes the fingerprint and refuses (422) on any mismatch, so
    a draft can never be silently substituted for a build.
    """
    from fastapi import HTTPException

    manager = get_manager()
    try:
        spec = load_harness_spec(payload.get("spec") or {})
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail={
            "errors": [
                {"loc": [str(p) for p in e["loc"]], "msg": e["msg"], "type": e["type"]}
                for e in exc.errors()
            ],
        })
    rec, error = manager.create_run(
        spec=spec,
        spec_hash=str(payload.get("spec_hash") or ""),
        exporter_version=str(payload.get("exporter_version") or ""),
        mode=str(payload.get("mode") or "mock"),
        prompt=str(payload.get("prompt") or ""),
        timeout_s=int(payload.get("timeout_s") or 120),
    )
    if rec is None:
        raise HTTPException(status_code=422, detail={"error": error})
    return {"run_id": rec.run_id, "status": rec.status, "run": rec.to_dict()}


@app.get("/api/runs")
def list_runs() -> dict:
    """Run history, most recent first. Persists across server restarts
    (``~/.agenstruct/traces/runs.json``); the frontend does not own it."""
    return {"runs": [r.to_dict() for r in get_manager().list_runs()]}


@app.get("/api/runs/{run_id}")
def get_run(run_id: str) -> dict:
    from fastapi import HTTPException

    rec = get_manager().get_run(run_id)
    if rec is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown run: {run_id}"})
    return {"run": rec.to_dict()}


@app.get("/api/runs/{run_id}/events")
def run_events(run_id: str):
    """Server-Sent Events while a run executes.

    Polls the manager's live state (status, new stdout lines, new trace
    events) and yields them as JSON SSE messages; closes once the run
    reaches a terminal status. The frontend falls back to polling
    GET /api/runs/{id} if EventSource is unavailable.
    """
    import asyncio

    from fastapi import HTTPException

    manager = get_manager()
    if manager.get_run(run_id) is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown run: {run_id}"})

    async def generate():
        sent_lines = 0
        sent_events = 0
        while True:
            rec = manager.get_run(run_id)
            if rec is None:
                break
            events = manager.get_trace(run_id)
            payload = {
                "type": "update",
                "run": rec.to_dict(),
                "output_lines": rec.output_lines[sent_lines:],
                "events": events[sent_events:],
                "event_count": len(events),
            }
            sent_lines = len(rec.output_lines)
            sent_events = len(events)
            yield f"data: {json.dumps(payload)}\n\n"
            if rec.status in TERMINAL_STATUSES:
                break
            await asyncio.sleep(0.5)
        yield "data: {\"type\": \"done\"}\n\n"

    return StreamingResponse(generate(), media_type="text/event-stream")


@app.post("/api/runs/{run_id}/cancel")
def cancel_run(run_id: str) -> dict:
    from fastapi import HTTPException

    if not get_manager().cancel_run(run_id):
        raise HTTPException(
            status_code=404,
            detail={"error": f"unknown run, or run {run_id} is already finished"},
        )
    return {"run_id": run_id, "status": "cancelled"}


@app.get("/api/runs/{run_id}/trace")
def get_trace(run_id: str) -> dict:
    """The stored JSONL trace for a run, as parsed events + raw text.

    The raw text is exactly what the Python runtime wrote (or, for a
    dry-run eval, what the server recorded from the eval command's
    real output) — the viewer never re-renders a different file.
    """
    from fastapi import HTTPException

    manager = get_manager()
    if manager.get_run(run_id) is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown run: {run_id}"})
    raw = manager.trace_raw(run_id)
    if raw is None:
        return {"run_id": run_id, "events": [], "raw": None,
                "error": "No trace was captured for this run."}
    return {"run_id": run_id, "events": manager.get_trace(run_id), "raw": raw}


@app.get("/api/runs/{run_id}/trace/download")
def download_trace(run_id: str):
    from fastapi import HTTPException

    manager = get_manager()
    if manager.get_run(run_id) is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown run: {run_id}"})
    raw = manager.trace_raw(run_id)
    if raw is None:
        raise HTTPException(
            status_code=404, detail={"error": "No trace was captured for this run."}
        )
    return StreamingResponse(
        io.BytesIO(raw.encode()),
        media_type="application/jsonl",
        headers={
            "Content-Disposition": f'attachment; filename="{run_id}.jsonl"',
        },
    )


# ---------------------------------------------------------------------------
# Evaluation Studio (Milestone 5A, PRD §5.18, F17) — datasets + evaluations.
# Datasets live under ~/.agenstruct/datasets/ (see datasets.py);
# evaluation records under ~/.agenstruct/evaluations/ (see
# evaluations.py). Both are owned by the Python core; the frontend
# never keeps its own copy of the truth. Evaluations execute the
# generated package in a separate subprocess, exactly like runs.
# ---------------------------------------------------------------------------

@app.get("/api/datasets")
def datasets_list() -> dict:
    """All datasets (metadata + case count; cases come from the detail
    endpoint). Newest first."""
    from .datasets import list_datasets

    return {"datasets": [d.to_dict() for d in list_datasets()]}


@app.post("/api/datasets", status_code=201)
def dataset_create(payload: dict) -> dict:
    """Create a dataset from a name + optional case list. Case names
    must be unique; every case is validated against the EvalCase model
    before anything is stored."""
    from fastapi import HTTPException

    from .datasets import create_dataset
    from .primitives import EvalCase

    try:
        cases = [
            EvalCase.model_validate(c) for c in (payload.get("cases") or [])
        ]
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail={
            "errors": [
                {"loc": [str(p) for p in e["loc"]], "msg": e["msg"], "type": e["type"]}
                for e in exc.errors()
            ],
        })
    dataset, error = create_dataset(
        name=str(payload.get("name") or ""),
        description=str(payload.get("description") or ""),
        cases=cases,
    )
    if dataset is None:
        raise HTTPException(status_code=422, detail={"error": error})
    return {"dataset": dataset.to_dict()}


@app.get("/api/datasets/{dataset_id}")
def dataset_get(dataset_id: str) -> dict:
    """One dataset, cases included."""
    from fastapi import HTTPException

    from .datasets import get_dataset

    dataset = get_dataset(dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown dataset: {dataset_id}"})
    return {"dataset": dataset.to_dict()}


@app.put("/api/datasets/{dataset_id}")
def dataset_update(dataset_id: str, payload: dict) -> dict:
    """Edit name / description / cases. Bumps the dataset version and
    recomputes its fingerprint — evaluations that ran the old version
    stay provably different (their records embed the old cases)."""
    from fastapi import HTTPException

    from .datasets import update_dataset
    from .primitives import EvalCase

    cases = None
    if "cases" in payload:
        try:
            cases = [
                EvalCase.model_validate(c) for c in (payload.get("cases") or [])
            ]
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail={
                "errors": [
                    {"loc": [str(p) for p in e["loc"]], "msg": e["msg"], "type": e["type"]}
                    for e in exc.errors()
                ],
            })
    dataset, error = update_dataset(
        dataset_id,
        name=payload.get("name") if "name" in payload else None,
        description=payload.get("description") if "description" in payload else None,
        cases=cases,
    )
    if dataset is None:
        raise HTTPException(status_code=404, detail={"error": error})
    return {"dataset": dataset.to_dict()}


@app.delete("/api/datasets/{dataset_id}")
def dataset_delete(dataset_id: str) -> dict:
    from fastapi import HTTPException

    from .datasets import delete_dataset

    if not delete_dataset(dataset_id):
        raise HTTPException(status_code=404, detail={"error": f"unknown dataset: {dataset_id}"})
    return {"deleted": True, "dataset_id": dataset_id}


@app.post("/api/datasets/{dataset_id}/clone")
def dataset_clone(dataset_id: str) -> dict:
    """Copy a dataset under a new id (version 1). The clone is
    independent — later edits to either do not affect the other."""
    from fastapi import HTTPException

    from .datasets import clone_dataset

    dataset, error = clone_dataset(dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail={"error": error})
    return {"dataset": dataset.to_dict()}


@app.post("/api/datasets/{dataset_id}/import")
def dataset_import(dataset_id: str, payload: dict) -> dict:
    """Append the valid records from a JSONL body to the dataset.

    Returns the import summary — how many records were imported and
    rejected, with a per-line error for every rejected record. Valid
    records are never discarded because a later line is bad; rejected
    records are never silently dropped. Duplicate names (in the file
    or already in the dataset) are rejected, not merged.
    """
    from fastapi import HTTPException

    from .datasets import import_cases_jsonl

    summary, error = import_cases_jsonl(dataset_id, str(payload.get("jsonl") or ""))
    if summary is None:
        raise HTTPException(status_code=404, detail={"error": error})
    return summary


@app.get("/api/datasets/{dataset_id}/export")
def dataset_export(dataset_id: str):
    """Download the dataset's cases as JSONL (the import format)."""
    from fastapi import HTTPException

    from .datasets import export_cases_jsonl, get_dataset

    dataset = get_dataset(dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown dataset: {dataset_id}"})
    return StreamingResponse(
        io.BytesIO(export_cases_jsonl(dataset).encode()),
        media_type="application/jsonl",
        headers={
            "Content-Disposition": f'attachment; filename="{dataset_id}.jsonl"',
        },
    )


@app.post("/api/evaluations", status_code=202)
def create_evaluation(payload: dict):
    """Start an evaluation of a built harness against a dataset.

    The body must carry the *built* spec plus its fingerprint and
    exporter version (same rule as POST /api/runs), the dataset id
    plus the fingerprint of the dataset version it claims to be, and
    the mode ("dry-run" | "mock" | "live"). The manager recomputes
    both fingerprints and refuses (422) on any mismatch, so a draft
    or an edited dataset can never be silently substituted.
    """
    from fastapi import HTTPException

    from .evaluations import get_evaluation_manager

    manager = get_evaluation_manager()
    try:
        spec = load_harness_spec(payload.get("spec") or {})
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail={
            "errors": [
                {"loc": [str(p) for p in e["loc"]], "msg": e["msg"], "type": e["type"]}
                for e in exc.errors()
            ],
        })
    rec, error = manager.create_evaluation(
        spec=spec,
        spec_hash=str(payload.get("spec_hash") or ""),
        exporter_version=str(payload.get("exporter_version") or ""),
        dataset_id=str(payload.get("dataset_id") or ""),
        dataset_fingerprint=str(payload.get("dataset_fingerprint") or ""),
        mode=str(payload.get("mode") or "dry-run"),
        timeout_s=int(payload.get("timeout_s") or 300),
    )
    if rec is None:
        raise HTTPException(status_code=422, detail={"error": error})
    return {"evaluation_id": rec.eval_id, "status": rec.status, "evaluation": rec.to_dict()}


@app.get("/api/evaluations")
def list_evaluations() -> dict:
    """Evaluation history, most recent first. Summaries only (no
    embedded cases/results) — the detail endpoint returns the full
    record. Persists across server restarts (``~/.agenstruct/
    evaluations/``); the frontend does not own it."""
    from .evaluations import get_evaluation_manager

    return {
        "evaluations": [
            r.summary() for r in get_evaluation_manager().list_evaluations()
        ]
    }


@app.get("/api/evaluations/{eval_id}")
def get_evaluation(eval_id: str) -> dict:
    """One evaluation, full record: fingerprints, metrics, embedded
    case snapshot and per-case results."""
    from fastapi import HTTPException

    from .evaluations import get_evaluation_manager

    rec = get_evaluation_manager().get_evaluation(eval_id)
    if rec is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown evaluation: {eval_id}"})
    return {"evaluation": rec.to_dict()}


@app.get("/api/evaluations/{eval_id}/events")
def evaluation_events(eval_id: str):
    """Server-Sent Events while an evaluation executes. Same shape as
    GET /api/runs/{id}/events: polls the manager and yields the
    current record, closing once the evaluation reaches a terminal
    status. The frontend falls back to polling GET /api/evaluations/
    {id} if EventSource is unavailable."""
    import asyncio

    from fastapi import HTTPException

    from .evaluations import TERMINAL_EVAL_STATUSES, get_evaluation_manager

    manager = get_evaluation_manager()
    if manager.get_evaluation(eval_id) is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown evaluation: {eval_id}"})

    async def generate():
        while True:
            rec = manager.get_evaluation(eval_id)
            if rec is None:
                break
            yield f"data: {json.dumps({'type': 'update', 'evaluation': rec.to_dict()})}\n\n"
            if rec.status in TERMINAL_EVAL_STATUSES:
                break
            await asyncio.sleep(0.5)
        yield "data: {\"type\": \"done\"}\n\n"

    return StreamingResponse(generate(), media_type="text/event-stream")


@app.post("/api/evaluations/{eval_id}/cancel")
def cancel_evaluation(eval_id: str) -> dict:
    from fastapi import HTTPException

    from .evaluations import get_evaluation_manager

    if not get_evaluation_manager().cancel_evaluation(eval_id):
        raise HTTPException(
            status_code=404,
            detail={"error": f"unknown evaluation, or evaluation {eval_id} is already finished"},
        )
    return {"evaluation_id": eval_id, "status": "cancelled"}


@app.get("/api/evaluations/{eval_id}/trace/{trace_id}")
def get_evaluation_trace(eval_id: str, trace_id: str) -> dict:
    """One case's stored JSONL trace, as parsed events + raw text.
    The trace_id must belong to this evaluation (it is recorded on the
    case result) — a trace from another evaluation or run cannot be
    fetched through this endpoint."""
    from fastapi import HTTPException

    from .evaluations import get_evaluation_manager

    manager = get_evaluation_manager()
    events = manager.get_trace(eval_id, trace_id)
    if events is None:
        raise HTTPException(
            status_code=404,
            detail={"error": f"no trace {trace_id} for evaluation {eval_id}"},
        )
    return {
        "evaluation_id": eval_id,
        "trace_id": trace_id,
        "events": events,
        "raw": manager.trace_raw(eval_id, trace_id),
    }


@app.get("/api/evaluations/{eval_id}/download")
def download_evaluation(eval_id: str):
    """Download the full evaluation record as JSON (provenance: both
    fingerprints, the embedded case snapshot, metrics, per-case
    results)."""
    from fastapi import HTTPException

    from .evaluations import get_evaluation_manager

    rec = get_evaluation_manager().get_evaluation(eval_id)
    if rec is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown evaluation: {eval_id}"})
    return StreamingResponse(
        io.BytesIO(json.dumps(rec.to_dict(), indent=2).encode()),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="evaluation-{eval_id}.json"',
        },
    )


# ---------------------------------------------------------------------------
# Deterministic replay (Milestone 5B-1, PRD §5.19, F18) — read-only.
#
# These endpoints return a stored trace validated for playback
# (see replay.py): identity, events in playback order with their
# original line numbers and relative offsets, the raw file text, its
# sha256, and integrity warnings. They never execute anything — no
# provider call, no tool execution, no subprocess, no writes. A
# replay that fetches here cannot re-run the agent, by construction.
# ---------------------------------------------------------------------------

@app.get("/api/replay/run/{run_id}")
def replay_run(run_id: str) -> dict:
    """One run's stored trace, validated for deterministic playback."""
    from fastapi import HTTPException

    from .replay import build_replay_trace

    manager = get_manager()
    rec = manager.get_run(run_id)
    if rec is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown run: {run_id}"})
    raw = manager.trace_raw(run_id)
    if raw is None:
        raise HTTPException(
            status_code=404, detail={"error": f"no trace was captured for run {run_id}"}
        )
    return {
        "kind": "run",
        "run_id": rec.run_id,
        "harness_name": rec.harness_name,
        "package": rec.package,
        "spec_hash": rec.spec_hash,
        "exporter_version": rec.exporter_version,
        "mode": rec.mode,
        "status": rec.status,
        "created_at": rec.created_at,
        "finished_at": rec.finished_at,
        "trace": build_replay_trace(raw),
    }


@app.get("/api/replay/evaluation/{eval_id}/trace/{trace_id}")
def replay_evaluation_trace(eval_id: str, trace_id: str) -> dict:
    """One evaluation case's stored trace, validated for playback.

    The trace_id must belong to this evaluation (recorded on the case
    result) — a trace from another evaluation or run cannot be fetched
    through this endpoint."""
    from fastapi import HTTPException

    from .evaluations import get_evaluation_manager
    from .replay import build_replay_trace

    manager = get_evaluation_manager()
    rec = manager.get_evaluation(eval_id)
    if rec is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown evaluation: {eval_id}"})
    raw = manager.trace_raw(eval_id, trace_id)
    if raw is None:
        raise HTTPException(
            status_code=404,
            detail={"error": f"no trace {trace_id} for evaluation {eval_id}"},
        )
    result = next(
        (r for r in rec.results if isinstance(r, dict) and r.get("trace_id") == trace_id),
        None,
    )
    return {
        "kind": "evaluation",
        "evaluation_id": rec.eval_id,
        "case_name": result.get("name") if result else trace_id,
        "case_status": result.get("status") if result else None,
        "harness_name": rec.harness_name,
        "package": rec.package,
        "spec_hash": rec.spec_hash,
        "exporter_version": rec.exporter_version,
        "dataset_id": rec.dataset_id,
        "dataset_name": rec.dataset_name,
        "dataset_fingerprint": rec.dataset_fingerprint,
        "dataset_version": rec.dataset_version,
        "mode": rec.mode,
        "model": rec.model,
        "status": rec.status,
        "created_at": rec.created_at,
        "finished_at": rec.finished_at,
        "trace": build_replay_trace(raw),
    }


# ---------------------------------------------------------------------------
# Harness A/B comparison (Milestone 5B-2, PRD §5.20, F19) — deterministic
# local computation over persisted evaluation records (see comparisons.py).
#
# Creating a comparison never executes a harness, never calls a
# provider, never starts a subprocess and never mutates an evaluation
# record, a trace, a dataset or a spec. It only reads two stored
# records, checks they are comparable, and writes one new immutable
# record in its own directory.
# ---------------------------------------------------------------------------

@app.post("/api/comparisons", status_code=201)
def create_comparison(payload: dict):
    """Create a comparison of two existing evaluations.

    Body: {"baseline_eval_id": ..., "candidate_eval_id": ...}.
    404 unknown evaluation, 422 invalid id or incompatible records
    (with the failed checks in the detail so the studio can explain
    why), 201 with the persisted record on success.
    """
    from fastapi import HTTPException

    from .comparisons import get_comparison_manager

    record, error = get_comparison_manager().create_comparison(
        str(payload.get("baseline_eval_id") or ""),
        str(payload.get("candidate_eval_id") or ""),
    )
    if record is None:
        assert error is not None
        status = 404 if error.get("code") == "not_found" else 422
        raise HTTPException(status_code=status, detail=error)
    return {"comparison": record}


@app.post("/api/comparisons/preview")
def preview_comparison(payload: dict):
    """Compatibility feedback without persisting anything: the checks,
    plus — when compatible — the warnings and metrics the created
    comparison would carry. The studio calls this as the user picks
    the two evaluations; the create endpoint re-runs the same checks,
    so a preview can never authorise a comparison the core would
    refuse."""
    from fastapi import HTTPException

    from .comparisons import get_comparison_manager

    preview, error = get_comparison_manager().preview(
        str(payload.get("baseline_eval_id") or ""),
        str(payload.get("candidate_eval_id") or ""),
    )
    if preview is None:
        assert error is not None
        status = 404 if error.get("code") == "not_found" else 422
        raise HTTPException(status_code=status, detail=error)
    return preview


@app.get("/api/comparisons")
def list_comparisons() -> dict:
    """Comparison history, most recent first. Summaries only (no
    per-case table) — the detail endpoint returns the full record.
    Persists across server restarts (``~/.agenstruct/comparisons/``);
    the frontend does not own it."""
    from .comparisons import ComparisonManager, get_comparison_manager

    return {
        "comparisons": [
            ComparisonManager.summary(r)
            for r in get_comparison_manager().list_comparisons()
        ]
    }


@app.get("/api/comparisons/{comparison_id}")
def get_comparison(comparison_id: str) -> dict:
    """One comparison, full record: identity, warnings, notes,
    per-case comparisons and aggregate metrics."""
    from fastapi import HTTPException

    from .comparisons import get_comparison_manager

    record = get_comparison_manager().get_comparison(comparison_id)
    if record is None:
        raise HTTPException(status_code=404, detail={"error": f"unknown comparison: {comparison_id}"})
    return {"comparison": record}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="harnesslab.server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--dump-schema", type=Path, default=None,
                        help="Write the components payload to PATH and exit.")
    args = parser.parse_args(argv)
    if args.dump_schema is not None:
        args.dump_schema.parent.mkdir(parents=True, exist_ok=True)
        args.dump_schema.write_text(json.dumps(components_payload(), indent=2, sort_keys=True))
        print(f"wrote {args.dump_schema}")
        return 0
    import uvicorn

    print(f"harnesslab-core {__version__} on http://{args.host}:{args.port} (local only)")
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
