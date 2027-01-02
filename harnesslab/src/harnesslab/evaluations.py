"""Evaluation execution service (Milestone 5A, PRD §5.18, F17).

An *evaluation* runs one immutable built harness against one versioned
dataset and records per-case results. It reuses the Milestone 4
execution model, not a new one:

* The harness is executed in a **separate Python subprocess** — the
  generated package's own ``eval`` command, rebuilt from the immutable
  built spec at evaluation time (``runs.py`` pattern). The server only
  supervises: timeout, cancellation, stdout capture, exit code, trace
  collection. No ``shell=True``, no command strings, no arbitrary code
  from the browser. Subprocess execution is **not** a hardened sandbox
  (same limitation as runs.py — the package runs as the developer's
  own user); nothing here may claim otherwise.
* The external dataset reaches the real evaluator through the
  generated package's ``eval --cases <file> --json`` (see package.py):
  the server writes the *stored* dataset's cases into the temp workdir
  and passes the filename as a fixed argv element. The built spec's
  embedded eval cases are never overwritten — ``run_all_evals`` takes
  the external cases as an argument, so harness config and dataset
  stay separate artifacts.
* Every evaluation records both fingerprints — harness spec and dataset
  — plus the exact cases it ran (embedded in the record), so editing a
  dataset can never rewrite history. A later evaluation of the edited
  dataset is provably a different dataset version.

Modes (same three as Run Studio, same honesty rules):
``dry-run`` — cost-gate estimates only, no model call, cost is an
estimate and the result is never a model-quality score; ``mock`` — the
real eval loop with canned answers, $0, labelled mock; ``live`` — the
real provider via env-configured credentials (refused when the
provider is unconfigured, naming the env var, never its value).

Storage: ``~/.agenstruct/evaluations/<eval_id>/`` (``AGENSTRUCT_EVALUATIONS_DIR``
overrides it, used by the tests) — ``record.json`` (the full record,
atomic write) plus ``traces/<run_id>.jsonl`` (one per case that ran).
No database, no index file to go stale: history is the directory
listing, sorted by creation time. A run interrupted by a server
restart is marked failed on load, never resurrected.
"""
from __future__ import annotations
import queue
import copy
import json
import os
import re
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from .datasets import get_dataset
from .package import EXPORTER_VERSION, build_package, spec_fingerprint
from .primitives import EvalCase, HarnessSpec
from .runs import (
    MAX_OUTPUT_LINES,
    MAX_TIMEOUT_S,
    required_env_var_for_model,
)
from .runtime import redact_text

# Env vars the subprocess may see — mirrors runs.py exactly (the same
# security model: provider keys pass through from the server process
# when present, nothing else leaks in). Mock evals get
# HARNESSLAB_MOCK_MODEL=1; live evals never do.
_SUBPROCESS_ENV_ALLOWLIST = (
    "PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL",
    "PYTHONUNBUFFERED", "PYTHONIOENCODING",
)
_PROVIDER_ENV_VARS = (
    "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY",
)

EVAL_MODES = ("dry-run", "mock", "live")
EVAL_STATUSES = (
    "queued", "running", "completed", "failed", "cancelled", "timed_out",
)
TERMINAL_EVAL_STATUSES = ("completed", "failed", "cancelled", "timed_out")
MAX_CONCURRENT_EVALUATIONS = 2
DEFAULT_EVAL_TIMEOUT_S = 300
MAX_EVAL_TIMEOUT_S = 600
_TRACE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")

def _terminate_proc(proc: subprocess.Popen, force: bool = False) -> None:
    if hasattr(os, "killpg"):
        sig = signal.SIGKILL if force else signal.SIGTERM
        try:
            os.killpg(proc.pid, sig)
            return
        except (ProcessLookupError, PermissionError, OSError):
            pass
    proc.kill() if force else proc.terminate()

def get_evaluations_dir() -> Path:
    """Local evaluation-record directory (PRD §5.18: local persistence)."""
    override = os.environ.get("AGENSTRUCT_EVALUATIONS_DIR")
    if override:
        return Path(override)
    return Path.home() / ".agenstruct" / "evaluations"


def compute_metrics(
    results: list[dict], duration_ms: int | None, mode: str
) -> dict:
    """Aggregate metrics from *actual* persisted case results only.

    A metric is None (unavailable) when no case produced the underlying
    data — dry-run cases have no tokens or duration, mock cases have no
    tokens — never zero. ``cost_estimated`` is True whenever any cost
    in the total is an estimate rather than a measured provider cost.
    """
    total = len(results)
    passed = sum(1 for r in results if r.get("status") == "passed")
    failed = sum(1 for r in results if r.get("status") == "failed")
    errors = sum(1 for r in results if r.get("status") == "error")
    durations = [
        r["duration_ms"] for r in results
        if isinstance(r.get("duration_ms"), (int, float))
    ]
    token_totals = [
        r["total_tokens"] for r in results
        if isinstance(r.get("total_tokens"), (int, float))
    ]
    total_cost = round(sum(float(r.get("cost_usd") or 0) for r in results), 6)
    return {
        "total": total,
        "passed": passed,
        "failed": failed,
        "error": errors,
        "success_rate": (passed / total) if total else None,
        "failure_rate": ((failed + errors) / total) if total else None,
        "total_cost_usd": total_cost,
        # Dry-run costs are estimates by construction; any case flagged
        # cost_estimated makes the aggregate an estimate too.
        "cost_estimated": mode == "dry-run"
        or any(r.get("cost_estimated") for r in results),
        "avg_duration_ms": (sum(durations) // len(durations)) if durations else None,
        "total_case_duration_ms": sum(durations) if durations else None,
        "duration_ms": duration_ms,
        "avg_total_tokens": (sum(token_totals) // len(token_totals)) if token_totals else None,
        "total_tokens": sum(token_totals) if token_totals else None,
        "tokens_available": bool(token_totals),
    }


@dataclass
class EvalRecord:
    eval_id: str
    harness_name: str
    package: str
    spec_hash: str
    exporter_version: str
    dataset_id: str
    dataset_name: str
    dataset_fingerprint: str
    dataset_version: int
    mode: str  # "dry-run" | "mock" | "live"
    model: str
    status: str
    created_at: str = ""
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    timeout_s: int = DEFAULT_EVAL_TIMEOUT_S
    # The exact cases evaluated (a snapshot — editing the dataset later
    # cannot change what this record says it ran).
    cases: list[dict] = field(default_factory=list)
    results: list[dict] = field(default_factory=list)
    metrics: dict = field(default_factory=dict)
    error: str | None = None
    output_lines: list[str] = field(default_factory=list)
    trace_files: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "eval_id": self.eval_id,
            "harness_name": self.harness_name,
            "package": self.package,
            "spec_hash": self.spec_hash,
            "exporter_version": self.exporter_version,
            "dataset_id": self.dataset_id,
            "dataset_name": self.dataset_name,
            "dataset_fingerprint": self.dataset_fingerprint,
            "dataset_version": self.dataset_version,
            "mode": self.mode,
            "model": self.model,
            "status": self.status,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "duration_ms": self.duration_ms,
            "timeout_s": self.timeout_s,
            "cases": self.cases,
            "results": self.results,
            "metrics": self.metrics,
            "error": self.error,
            "output_lines": self.output_lines,
            "trace_files": self.trace_files,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "EvalRecord":
        return cls(
            eval_id=data["eval_id"],
            harness_name=data.get("harness_name", ""),
            package=data.get("package", ""),
            spec_hash=data.get("spec_hash", ""),
            exporter_version=data.get("exporter_version", ""),
            dataset_id=data.get("dataset_id", ""),
            dataset_name=data.get("dataset_name", ""),
            dataset_fingerprint=data.get("dataset_fingerprint", ""),
            dataset_version=int(data.get("dataset_version", 1)),
            mode=data.get("mode", "dry-run"),
            model=data.get("model", ""),
            status=data.get("status", "failed"),
            created_at=data.get("created_at", ""),
            started_at=data.get("started_at"),
            finished_at=data.get("finished_at"),
            duration_ms=data.get("duration_ms"),
            timeout_s=int(data.get("timeout_s", DEFAULT_EVAL_TIMEOUT_S)),
            cases=data.get("cases", []),
            results=data.get("results", []),
            metrics=data.get("metrics", {}),
            error=data.get("error"),
            output_lines=data.get("output_lines", []),
            trace_files=data.get("trace_files", []),
        )

    def summary(self) -> dict:
        """List-view shape: everything except the embedded cases and
        per-case results (the detail endpoint returns the full record)."""
        data = self.to_dict()
        data.pop("cases")
        data.pop("results")
        data.pop("output_lines")
        return data


def _clean_case_result(raw: dict) -> dict:
    """One per-case result from the eval subprocess, normalised +
    redacted. Only fields the evaluator actually produced are kept;
    anything absent stays absent (the UI labels it unavailable)."""
    out = {
        "name": str(raw.get("name", "")),
        "passed": bool(raw.get("passed", False)),
        "status": str(raw.get("status") or ("passed" if raw.get("passed") else "failed")),
        "cost_usd": float(raw.get("cost_usd") or 0.0),
        "cost_estimated": bool(raw.get("cost_estimated", False)),
        "failures": [redact_text(str(f)) for f in (raw.get("failures") or [])],
        "output": redact_text(str(raw["output"])) if raw.get("output") else None,
        "duration_ms": raw.get("duration_ms"),
        "prompt_tokens": raw.get("prompt_tokens"),
        "completion_tokens": raw.get("completion_tokens"),
        "total_tokens": raw.get("total_tokens"),
        "trace_id": raw.get("trace_id"),
    }
    return out


class _Cancelled(Exception):
    """Internal: the user cancelled the evaluation while it ran."""


class EvaluationManager:
    """Owns evaluation records, the concurrency limit and subprocess
    supervision. Mirrors runs.RunManager (same security model, same
    timeout/cancel/timeout semantics) — the two managers are separate
    because a run and an evaluation have different records, modes and
    outputs, but neither executes generated code in the server process.
    """

    def __init__(
        self,
        evaluations_dir: Path | None = None,
        max_concurrent: int = MAX_CONCURRENT_EVALUATIONS,
        command_builder=None,
    ) -> None:
        self.evaluations_dir = evaluations_dir or get_evaluations_dir()
        self.evaluations_dir.mkdir(parents=True, exist_ok=True)
        self._max_concurrent = max_concurrent
        self._command_builder = command_builder
        self._lock = threading.Lock()
        self._records: dict[str, EvalRecord] = {}
        self._cancel: dict[str, bool] = {}
        self._procs: dict[str, subprocess.Popen] = {}
        self._semaphore = threading.Semaphore(max_concurrent)
        self._load_records()

    # -- persistence -----------------------------------------------------

    def _record_dir(self, eval_id: str) -> Path:
        return self.evaluations_dir / eval_id

    def _load_records(self) -> None:
        if not self.evaluations_dir.is_dir():
            return
        for child in sorted(self.evaluations_dir.iterdir(), key=lambda p: p.name):
            if not child.is_dir():
                continue
            record_path = child / "record.json"
            try:
                rec = EvalRecord.from_dict(json.loads(record_path.read_text()))
            except (FileNotFoundError, json.JSONDecodeError, KeyError, TypeError):
                continue
            if rec.status in ("queued", "running"):
                rec.status = "failed"
                rec.error = "Evaluation was interrupted by a server restart."
                rec.finished_at = rec.finished_at or datetime.now(timezone.utc).isoformat()
                self._save_record(rec)
            self._records[rec.eval_id] = rec

    def _save_record(self, rec: EvalRecord) -> None:
        record_dir = self._record_dir(rec.eval_id)
        record_dir.mkdir(parents=True, exist_ok=True)
        # Unique temp file so overlapping writes (e.g. a retiring worker
        # thread racing with restart recovery on the same directory)
        # never clobber or unlink each other's .tmp file.
        fd, tmp_name = tempfile.mkstemp(
            dir=record_dir, prefix="record.", suffix=".tmp"
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(rec.to_dict(), indent=2))
            os.replace(tmp_name, record_dir / "record.json")
        except BaseException:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise

    def _update(self, rec: EvalRecord) -> None:
        with self._lock:
            self._records[rec.eval_id] = rec
            self._save_record(rec)

    # -- queries ---------------------------------------------------------

    def list_evaluations(self) -> list[EvalRecord]:
        with self._lock:
            return sorted(
                self._records.values(), key=lambda r: r.created_at, reverse=True
            )

    def get_evaluation(self, eval_id: str) -> EvalRecord | None:
        with self._lock:
            return self._records.get(eval_id)

    def get_trace(self, eval_id: str, trace_id: str) -> list[dict] | None:
        """Parsed events for one case's trace file, or None when the
        trace does not belong to this evaluation (unknown id, bad
        trace id, or a path outside the evaluation's own directory)."""
        if not _TRACE_ID_RE.match(trace_id):
            return None
        rec = self.get_evaluation(eval_id)
        if rec is None or f"{trace_id}.jsonl" not in rec.trace_files:
            return None
        trace_path = (self._record_dir(eval_id) / "traces" / f"{trace_id}.jsonl").resolve()
        base = (self._record_dir(eval_id) / "traces").resolve()
        if base not in trace_path.parents:
            return None
        try:
            return [
                json.loads(line)
                for line in trace_path.read_text().splitlines()
                if line.strip()
            ]
        except (FileNotFoundError, json.JSONDecodeError, OSError):
            return None

    def trace_raw(self, eval_id: str, trace_id: str) -> str | None:
        if not _TRACE_ID_RE.match(trace_id):
            return None
        rec = self.get_evaluation(eval_id)
        if rec is None or f"{trace_id}.jsonl" not in rec.trace_files:
            return None
        trace_path = (self._record_dir(eval_id) / "traces" / f"{trace_id}.jsonl").resolve()
        base = (self._record_dir(eval_id) / "traces").resolve()
        if base not in trace_path.parents:
            return None
        try:
            return trace_path.read_bytes().decode("utf-8")
        except OSError:
            return None

    # -- creation + validation -------------------------------------------

    def create_evaluation(
        self, spec: HarnessSpec, spec_hash: str, exporter_version: str,
        dataset_id: str, dataset_fingerprint: str, mode: str,
        timeout_s: int = DEFAULT_EVAL_TIMEOUT_S,
    ) -> tuple[EvalRecord | None, str | None]:
        """Validate the built artifact + dataset, then queue an evaluation.

        Returns (record, None) or (None, error message). Both
        fingerprints are recomputed here from the stored artifacts, so
        a caller cannot evaluate a spec or dataset that does not match
        the build/dataset it claims to be.
        """
        if mode not in EVAL_MODES:
            return None, f"unknown evaluation mode: {mode!r}"
        if exporter_version != EXPORTER_VERSION:
            return None, (
                f"exporter version mismatch: build used {exporter_version}, "
                f"core has {EXPORTER_VERSION} — rebuild the harness."
            )
        actual_hash = spec_fingerprint(spec)
        if actual_hash != spec_hash:
            return None, (
                "spec fingerprint mismatch — the built spec does not match "
                "the claimed build. Rebuild the harness in the Build Studio."
            )
        dataset = get_dataset(dataset_id)
        if dataset is None:
            return None, f"unknown dataset: {dataset_id}"
        if dataset.fingerprint != dataset_fingerprint:
            return None, (
                "dataset fingerprint mismatch — the dataset changed since "
                "the setup page loaded it. Re-select the dataset and start again."
            )
        if not dataset.cases:
            return None, "this dataset has no cases — add cases before evaluating."
        if mode == "live":
            if spec.model == "mock":
                return None, (
                    "cannot live-evaluate a harness whose model is 'mock' — "
                    "set a real model in the Build Studio and rebuild."
                )
            missing = required_env_var_for_model(spec.model)
            if missing:
                return None, (
                    f"provider not configured for model {spec.model!r}: "
                    f"set {missing} in the environment of the Python core "
                    f"service and restart it. No key value is ever shown."
                )
        timeout_s = max(5, min(int(timeout_s), MAX_EVAL_TIMEOUT_S))

        build = build_package(spec)
        now = datetime.now(timezone.utc).isoformat()
        rec = EvalRecord(
            eval_id=uuid.uuid4().hex[:12],
            harness_name=spec.name,
            package=build.package,
            spec_hash=spec_hash,
            exporter_version=exporter_version,
            dataset_id=dataset.id,
            dataset_name=dataset.name,
            dataset_fingerprint=dataset.fingerprint,
            dataset_version=dataset.version,
            mode=mode,
            model=spec.model,
            status="queued",
            created_at=now,
            timeout_s=timeout_s,
            # Metrics start as the zero-case aggregate, not an empty
            # dict: the record is served (and rendered) while the run
            # is still queued, and a missing total_cost_usd crashed
            # the studio's formatter (undefined.toFixed) in browser
            # verification. Recomputed at the end with real results.
            metrics=compute_metrics([], None, mode),
            # The embedded case snapshot is redacted like RunRecord
            # prompts: a pasted credential in a case prompt must never
            # reach a persisted (and downloadable) evaluation record.
            # The exact unredacted cases stay in the dataset store,
            # pinned by dataset_id + fingerprint + version below.
            cases=[
                {
                    "name": c.name,
                    "prompt": redact_text(c.prompt),
                    "must_contain": [redact_text(x) for x in c.must_contain],
                    "must_not_contain": [redact_text(x) for x in c.must_not_contain],
                    "max_cost_usd": c.max_cost_usd,
                }
                for c in dataset.cases
            ],
        )
        thread = threading.Thread(
            target=self._execute,
            args=(rec, spec, build, dataset, timeout_s),
            daemon=True,
            name=f"eval-{rec.eval_id}",
        )
        with self._lock:
            self._records[rec.eval_id] = rec
            self._save_record(rec)
            # Snapshot before starting the worker thread so the caller
            # (e.g. POST /api/evaluations) always serializes the initial
            # queued record with zero-case metrics even if _execute
            # mutates `rec` before the HTTP response is built.
            initial = copy.deepcopy(rec)
        thread.start()
        return initial, None

    def cancel_evaluation(self, eval_id: str) -> bool:
        """Ask a queued/running evaluation to stop. False if unknown or
        already terminal."""
        with self._lock:
            rec = self._records.get(eval_id)
            if rec is None or rec.status in TERMINAL_EVAL_STATUSES:
                return False
            self._cancel[eval_id] = True
            proc = self._procs.get(eval_id)
        if proc is not None and proc.poll() is None:
            try:
                _terminate_proc(proc, force=False)
            except (ProcessLookupError, PermissionError):
                proc.terminate()
        return True

    # -- execution ---------------------------------------------------------

    def _default_command(
        self, package: str, mode: str, workdir: Path,
    ) -> list[str]:
        argv = [sys.executable, "-m", package, "eval",
                "--cases", "dataset_cases.jsonl", "--json"]
        if mode == "dry-run":
            argv.append("--dry-run")
        elif mode == "mock":
            argv.append("--mock")
        return argv

    def _subprocess_env(self, package_src: Path, mode: str) -> dict[str, str]:
        env = {
            k: os.environ[k]
            for k in _SUBPROCESS_ENV_ALLOWLIST
            if k in os.environ
        }
        env["PYTHONPATH"] = str(package_src)
        env["PYTHONUNBUFFERED"] = "1"
        if mode == "mock":
            env["HARNESSLAB_MOCK_MODEL"] = "1"
        for var in _PROVIDER_ENV_VARS:
            if var in os.environ:
                env[var] = os.environ[var]
        return env

    def _append_output(self, rec: EvalRecord, line: str) -> None:
        clean = redact_text(line.rstrip("\n"))
        if not clean:
            return
        rec.output_lines.append(clean)
        if len(rec.output_lines) > MAX_OUTPUT_LINES:
            rec.output_lines = rec.output_lines[-MAX_OUTPUT_LINES:]

    def _execute(
        self, rec: EvalRecord, spec: HarnessSpec, build, dataset, timeout_s: int,
    ) -> None:
        from .package import write_package

        started = time.monotonic()
        rec.started_at = datetime.now(timezone.utc).isoformat()
        rec.status = "queued"
        self._update(rec)
        acquired = self._semaphore.acquire(timeout=MAX_TIMEOUT_S)
        if not acquired or self._cancel.get(rec.eval_id):
            rec.status = "cancelled" if self._cancel.get(rec.eval_id) else "timed_out"
            rec.finished_at = datetime.now(timezone.utc).isoformat()
            rec.duration_ms = int((time.monotonic() - started) * 1000)
            rec.error = (
                "Evaluation cancelled while queued."
                if self._cancel.get(rec.eval_id)
                else "Timed out waiting for a free execution slot."
            )
            self._update(rec)
            return
        workdir = Path(tempfile.mkdtemp(prefix=f"agenstruct-eval-{rec.eval_id}-"))
        summary: dict | None = None
        try:
            rec.status = "running"
            self._update(rec)
            write_package(spec, workdir)
            pkg_dir = workdir / build.root_dir
            pkg_src = pkg_dir / "src"
            # The dataset file the subprocess reads is written by the
            # server from the *stored* dataset — never from browser
            # input — so the eval command can only ever see validated
            # cases.
            (pkg_dir / "dataset_cases.jsonl").write_text(
                "".join(
                    json.dumps(json.loads(c.model_dump_json()), sort_keys=True) + "\n"
                    for c in dataset.cases
                )
            )
            if self._command_builder is not None:
                argv = self._command_builder(rec, spec, build, workdir)
            else:
                argv = self._default_command(build.package, rec.mode, workdir)
            proc = subprocess.Popen(
                argv,
                cwd=str(pkg_dir),
                env=self._subprocess_env(pkg_src, rec.mode),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                start_new_session=True,
            )
            with self._lock:
                self._procs[rec.eval_id] = proc
            lines: list[str] = []
            try:
                assert proc.stdout is not None
                out_q: queue.Queue[str | None] = queue.Queue()

                def _reader() -> None:
                    try:
                        for raw_line in iter(proc.stdout.readline, ""):
                            out_q.put(raw_line)
                    finally:
                        out_q.put(None)

                reader = threading.Thread(target=_reader, daemon=True)
                reader.start()

                deadline = time.monotonic() + timeout_s

                def _consume_line(line: str) -> None:
                    lines.append(line)
                    self._append_output(rec, line)

                    # Live per-case progress.
                    try:
                        payload = json.loads(line)
                    except json.JSONDecodeError:
                        payload = None

                    if isinstance(payload, dict) and payload.get("type") == "case":
                        rec.results.append(_clean_case_result(payload))
                        self._update(rec)
                    elif isinstance(payload, dict) and payload.get("type") == "summary":
                        nonlocal summary
                        summary = payload

                while True:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise subprocess.TimeoutExpired(argv, timeout_s)

                    if self._cancel.get(rec.eval_id):
                        raise _Cancelled()

                    try:
                        line = out_q.get(timeout=min(0.5, remaining))
                    except queue.Empty:
                        if (
                            proc.poll() is not None
                            and not reader.is_alive()
                            and out_q.empty()
                        ):
                            break
                        continue

                    if line is None:
                        break

                    _consume_line(line)

                exit_code = proc.wait(timeout=max(0.0, deadline - time.monotonic()))
                reader.join(timeout=2.0)

                while True:
                    try:
                        line = out_q.get_nowait()
                    except queue.Empty:
                        break
                    if line is None:
                        continue
                    _consume_line(line)

            except subprocess.TimeoutExpired:
                _terminate_proc(proc, force=True)
                try:
                    proc.wait(timeout=5.0)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
                rec.status = "timed_out"
                rec.exit_code = None
                rec.error = (
                    f"Run exceeded the {timeout_s}s timeout and was terminated."
                )
            except _Cancelled:
                try:
                    _terminate_proc(proc, force=False)
                except (ProcessLookupError, PermissionError):
                    proc.terminate()
                proc.wait()
                rec.status = "cancelled"
                rec.error = "Evaluation cancelled by the user."
            else:
                if self._cancel.get(rec.eval_id):
                    rec.status = "cancelled"
                    rec.error = "Evaluation cancelled by the user."
                elif summary is not None:
                    # A summary means the evaluator ran to completion:
                    # cases may have failed, but the *evaluation*
                    # succeeded. (The eval command exits 1 when any
                    # case fails — that is a result, not a crash.)
                    rec.status = "completed"
                elif exit_code != 0:
                    rec.status = "failed"
                    rec.error = self._failure_reason(lines, exit_code)
                else:
                    rec.status = "failed"
                    rec.error = "Evaluation produced no results."
            finally:
                with self._lock:
                    self._procs.pop(rec.eval_id, None)

            # Trace collection: every case that ran wrote
            # traces/<run_id>.jsonl in the package workdir. Copy them
            # into this evaluation's own directory, keyed by the
            # trace_id each result carries.
            traces_dir = pkg_dir / "traces"
            record_traces = self._record_dir(rec.eval_id) / "traces"
            if traces_dir.is_dir():
                record_traces.mkdir(parents=True, exist_ok=True)
                for path in sorted(traces_dir.glob("*.jsonl")):
                    try:
                        shutil.copyfile(path, record_traces / path.name)
                        rec.trace_files.append(path.name)
                    except OSError:
                        continue
            rec.trace_files = sorted(set(rec.trace_files))
        except Exception as exc:  # noqa: BLE001 - a manager crash must not lose the record
            rec.status = "failed"
            rec.error = f"Evaluation service error: {redact_text(str(exc))}"
        finally:
            if rec.status in ("queued", "running"):
                rec.status = "failed"
                rec.error = rec.error or "Evaluation ended without a terminal status."
            rec.finished_at = datetime.now(timezone.utc).isoformat()
            if rec.duration_ms is None:
                rec.duration_ms = int((time.monotonic() - started) * 1000)
            # Metrics are computed once, here, so they see the final
            # wall-clock duration and every result recorded.
            rec.metrics = compute_metrics(rec.results, rec.duration_ms, rec.mode)
            shutil.rmtree(workdir, ignore_errors=True)
            self._semaphore.release()
            self._update(rec)

    def _failure_reason(self, lines: list[str], exit_code: int) -> str:
        """The actual failure, from the process output — never invented."""
        for line in reversed(lines):
            text = line.strip()
            if text.startswith("Traceback"):
                for candidate in reversed(lines):
                    c = candidate.strip()
                    if c and not c.startswith((" ", "File ", "Traceback")):
                        return redact_text(c)
                return "Python traceback (see output)."
            if text.startswith("Error") or text.startswith("error"):
                return redact_text(text)
        if lines:
            return redact_text(lines[-1].strip())
        return f"Process exited with code {exit_code}."


# Module-level manager (one per server process). Tests replace it via
# reset_manager() with temp dirs.
_manager: EvaluationManager | None = None
_manager_lock = threading.Lock()


def get_evaluation_manager() -> EvaluationManager:
    global _manager
    with _manager_lock:
        if _manager is None:
            _manager = EvaluationManager()
        return _manager


def reset_evaluation_manager(
    evaluations_dir: Path | None = None, **kwargs
) -> EvaluationManager:
    """Test seam: drop the cached manager (a fresh one reads the records
    from ``evaluations_dir`` — used to prove history survives a restart)."""
    global _manager
    with _manager_lock:
        _manager = EvaluationManager(evaluations_dir=evaluations_dir, **kwargs)
        return _manager
