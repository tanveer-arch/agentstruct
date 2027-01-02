"""Run Studio execution service (Milestone 4, PRD §5.15–§5.17, F07/F08/F16/F17).

The studio never executes a harness inside the FastAPI server process:
every run rebuilds the generated package from the *immutable built spec*
and executes it in a **separate Python subprocess** (``python -m <pkg>
run|eval``), exactly as the generated package's own CLI does. The server
only supervises that process — timeout, cancellation, stdout/stderr
capture, exit-code tracking — and collects the JSONL trace it wrote.

Security model (PRD §10.3, §11 — read this before changing anything):

* The service binds 127.0.0.1 only (see server.py). Execution endpoints
  are local-only; there is no auth because there is no network exposure.
* Only artifacts built by the trusted local exporter run here. The
  caller posts a spec + its fingerprint + exporter version; the server
  recomputes the fingerprint and refuses (422) on any mismatch, so a
  tampered or stale spec cannot be executed as if it were the build.
  Arbitrary source files from the browser are never accepted as input.
* No ``shell=True``, no command strings: argv is a fixed list built
  here. The only caller-controlled values are the prompt text (passed
  as one argv element) and the mode (an enum).
* The subprocess environment is built from an explicit allowlist —
  provider keys are passed through from the server process env when
  present, and are never logged, traced, or returned to the frontend.
  Nothing else from the server's environment leaks in.
* Subprocess execution is **not** a hardened OS/container sandbox:
  the generated package runs as the same OS user with the same
  filesystem/network access the developer has. PRD §7.7/§11 require
  that limitation to be stated, not hidden — the studio shows it.
* Traces and run records live under ``~/.agenstruct/traces/``
  (``AGENSTRUCT_RUNS_DIR`` overrides it, used by the tests). No
  database: one ``runs.json`` index (atomic write) + one
  ``<run_id>.jsonl`` trace per run.

Trace format: the runtime's own JSONL events (see ``runtime.py`` —
``run_started`` / ``estimate`` / ``tool_check`` / ``model_request`` /
``model_response`` / ``done`` / ``error`` / ``recovery`` / ``blocked`` /
``run_completed`` / ``run_failed``). The server merges every
``traces/*.jsonl`` the subprocess wrote (a fallback retry starts a
second trace file) and sorts by timestamp. Dry-run evals write no
runtime trace — the server records the eval command's *real* stdout
as ``eval_case`` events, labelled as server-observed eval output, so
an eval trace is never mistaken for a model run.
"""
from __future__ import annotations

import json
import os
import re
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import queue 
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path



from .package import EXPORTER_VERSION, build_package, spec_fingerprint
from .primitives import HarnessSpec
from .runtime import redact_text

# ---------------------------------------------------------------------------
# Provider configuration (never the values — only booleans leave here)
# ---------------------------------------------------------------------------

# Model prefix -> provider. LiteLLM accepts these model families; the
# pricing table in runtime.py covers the same five families.
MODEL_PROVIDERS: dict[str, dict] = {
    "openai": {
        "env_vars": ["OPENAI_API_KEY"],
        "prefixes": ("gpt-", "o1-", "o3-"),
        "label": "OpenAI",
    },
    "anthropic": {
        "env_vars": ["ANTHROPIC_API_KEY"],
        "prefixes": ("claude-",),
        "label": "Anthropic",
    },
    "google": {
        "env_vars": ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
        "prefixes": ("gemini-",),
        "label": "Google Gemini",
    },
}

# Env vars the subprocess may see. Provider keys are passed through when
# present in the server process; everything else is fixed. Mock runs get
# HARNESSLAB_MOCK_MODEL=1; live runs never do.
_SUBPROCESS_ENV_ALLOWLIST = (
    "PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL",
    "PYTHONUNBUFFERED", "PYTHONIOENCODING",
)
_PROVIDER_ENV_VARS = (
    "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY",
)

MAX_CONCURRENT_RUNS = 2
DEFAULT_TIMEOUT_S = 120
MAX_TIMEOUT_S = 600
MAX_OUTPUT_LINES = 500  # stdout/stderr lines kept per run record

def _terminate_proc(proc: subprocess.Popen, force: bool = False) -> None:
    if hasattr(os, "killpg"):
        sig = signal.SIGKILL if force else signal.SIGTERM
        try:
            os.killpg(proc.pid, sig)
            return
        except (ProcessLookupError, PermissionError, OSError):
            pass
    proc.kill() if force else proc.terminate()

def get_runs_dir() -> Path:
    """Local trace + run-history directory (PRD §5.17: local persistence)."""
    override = os.environ.get("AGENSTRUCT_RUNS_DIR")
    if override:
        return Path(override)
    return Path.home() / ".agenstruct" / "traces"


def provider_for_model(model: str) -> str | None:
    """Which provider a model name belongs to, by prefix; None if unknown."""
    for name, info in MODEL_PROVIDERS.items():
        if any(model.startswith(p) for p in info["prefixes"]):
            return name
    return None


def providers_status() -> dict:
    """Configured/supported booleans only — key *values* never leave here.

    A provider counts as configured when any of its env vars is set and
    non-empty in the server process. Unknown models report under
    ``"unknown"`` with supported=True (LiteLLM may still handle them)
    and configured=False, so the UI can say which key is expected
    without ever seeing a value.
    """
    out: dict[str, dict] = {}
    for name, info in MODEL_PROVIDERS.items():
        configured = any(
            os.environ.get(var) for var in info["env_vars"]
        )
        out[name] = {
            "label": info["label"],
            "configured": bool(configured),
            "supported": True,
            "env_vars": list(info["env_vars"]),
        }
    out["unknown"] = {
        "label": "Other LiteLLM model",
        "configured": False,
        "supported": True,
        "env_vars": ["OPENAI_API_KEY"],
    }
    return out


def required_env_var_for_model(model: str) -> str | None:
    """The env var a live run of this model needs, or None if configured."""
    provider = provider_for_model(model)
    if provider is None:
        return "OPENAI_API_KEY"  # LiteLLM's default key for unknown models
    info = MODEL_PROVIDERS[provider]
    if any(os.environ.get(var) for var in info["env_vars"]):
        return None
    return info["env_vars"][0]


# ---------------------------------------------------------------------------
# Run records
# ---------------------------------------------------------------------------

RUN_STATUSES = (
    "queued", "running", "completed", "failed", "cancelled", "timed_out",
)
TERMINAL_STATUSES = ("completed", "failed", "cancelled", "timed_out")


@dataclass
class RunRecord:
    run_id: str
    harness_name: str
    package: str
    spec_hash: str
    exporter_version: str
    mode: str  # "mock" | "live" | "dry-run-eval"
    status: str
    prompt: str = ""
    created_at: str = ""
    started_at: str | None = None
    finished_at: str | None = None
    duration_ms: int | None = None
    cost_usd: float | None = None
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None
    exit_code: int | None = None
    error: str | None = None
    output_lines: list[str] = field(default_factory=list)
    eval_results: list[dict] = field(default_factory=list)
    mock: bool = False
    trace_file: str | None = None

    def to_dict(self) -> dict:
        return {
            "run_id": self.run_id,
            "harness_name": self.harness_name,
            "package": self.package,
            "spec_hash": self.spec_hash,
            "exporter_version": self.exporter_version,
            "mode": self.mode,
            "status": self.status,
            "prompt": self.prompt,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "duration_ms": self.duration_ms,
            "cost_usd": self.cost_usd,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
            "exit_code": self.exit_code,
            "error": self.error,
            "output_lines": self.output_lines,
            "eval_results": self.eval_results,
            "mock": self.mock,
            "trace_file": self.trace_file,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "RunRecord":
        return cls(
            run_id=data["run_id"],
            harness_name=data.get("harness_name", ""),
            package=data.get("package", ""),
            spec_hash=data.get("spec_hash", ""),
            exporter_version=data.get("exporter_version", ""),
            mode=data.get("mode", "mock"),
            status=data.get("status", "failed"),
            prompt=data.get("prompt", ""),
            created_at=data.get("created_at", ""),
            started_at=data.get("started_at"),
            finished_at=data.get("finished_at"),
            duration_ms=data.get("duration_ms"),
            cost_usd=data.get("cost_usd"),
            prompt_tokens=data.get("prompt_tokens"),
            completion_tokens=data.get("completion_tokens"),
            total_tokens=data.get("total_tokens"),
            exit_code=data.get("exit_code"),
            error=data.get("error"),
            output_lines=data.get("output_lines", []),
            eval_results=data.get("eval_results", []),
            mock=bool(data.get("mock", False)),
            trace_file=data.get("trace_file"),
        )


_EVAL_LINE_RE = re.compile(
    r"^\[(PASS|FAIL)\]\s+(.+?)\s+\$([0-9.]+)(?:\s+—\s+(.*))?$"
)


def parse_eval_stdout(lines: list[str]) -> list[dict]:
    """Parse `python -m <pkg> eval` stdout into per-case results.

    The lines are the generated package's real output — nothing here is
    invented. A line that does not match is ignored (the summary line
    and the per-case lines are the only structured ones).
    """
    results: list[dict] = []
    for line in lines:
        m = _EVAL_LINE_RE.match(line.strip())
        if not m:
            continue
        status, name, cost, failures = m.groups()
        results.append({
            "name": name.strip(),
            "passed": status == "PASS",
            "cost_usd": float(cost),
            "failures": [failures] if failures else [],
        })
    return results


def summarize_trace(events: list[dict]) -> dict:
    """Measured resource numbers from real trace events (never estimates).

    Tokens come only from a `model_response` event; cost only from a
    `done`/`run_completed` event. When the run was mock/blocked, tokens
    are None — the caller must label them unavailable, not zero.
    """
    summary: dict = {
        "cost_usd": None, "prompt_tokens": None,
        "completion_tokens": None, "total_tokens": None,
        "duration_ms": None, "retries": 0, "mock": False,
    }
    for ev in events:
        name = ev.get("event")
        if name == "model_response":
            summary["prompt_tokens"] = ev.get("prompt_tokens")
            summary["completion_tokens"] = ev.get("completion_tokens")
            summary["total_tokens"] = ev.get("total_tokens")
            summary["cost_usd"] = ev.get("cost_usd")
        elif name == "done" and summary["cost_usd"] is None:
            summary["cost_usd"] = ev.get("cost_usd")
        elif name == "run_completed":
            summary["duration_ms"] = ev.get("duration_ms")
            if summary["cost_usd"] is None:
                summary["cost_usd"] = ev.get("cost_usd")
            summary["mock"] = bool(ev.get("mock", False))
        elif name == "run_failed":
            summary["duration_ms"] = ev.get("duration_ms")
        elif name == "error":
            summary["retries"] = max(summary["retries"], int(ev.get("attempt", 0)))
    if summary["cost_usd"] is None:
        summary["cost_usd"] = 0.0
    return summary


# ---------------------------------------------------------------------------
# Execution manager
# ---------------------------------------------------------------------------

class RunManager:
    """Owns run records, the concurrency limit and subprocess supervision.

    ``command_builder`` is a test seam only: tests inject a command that
    sleeps or exits non-zero to exercise timeout / cancellation /
    failure paths without a model. Production always uses the generated
    package's own CLI (``_default_command``).
    """

    def __init__(
        self,
        runs_dir: Path | None = None,
        max_concurrent: int = MAX_CONCURRENT_RUNS,
        command_builder=None,
    ) -> None:
        self.runs_dir = runs_dir or get_runs_dir()
        self.runs_dir.mkdir(parents=True, exist_ok=True)
        self._index_path = self.runs_dir / "runs.json"
        self._max_concurrent = max_concurrent
        self._command_builder = command_builder
        self._lock = threading.Lock()
        self._records: dict[str, RunRecord] = {}
        self._events: dict[str, list[dict]] = {}  # run_id -> live trace events
        self._cancel: dict[str, bool] = {}
        self._procs: dict[str, subprocess.Popen] = {}
        self._semaphore = threading.Semaphore(max_concurrent)
        self._load_index()

    # -- persistence -----------------------------------------------------

    def _load_index(self) -> None:
        try:
            data = json.loads(self._index_path.read_text())
        except (FileNotFoundError, json.JSONDecodeError):
            return
        for item in data if isinstance(data, list) else []:
            try:
                rec = RunRecord.from_dict(item)
                # A server restart must not resurrect a "running" run:
                # its process is gone, so it failed.
                if rec.status in ("queued", "running"):
                    rec.status = "failed"
                    rec.error = "Run was interrupted by a server restart."
                    rec.finished_at = rec.finished_at or datetime.now(timezone.utc).isoformat()
                self._records[rec.run_id] = rec
            except (KeyError, TypeError):
                continue

    def _save_index(self) -> None:
        # The runs dir can disappear under a running server (the user
        # deletes ~/.agenstruct/traces, a cleaner sweeps it, …). Recreate
        # it before writing — a missing directory must never 500 a run
        # creation or lose an in-flight run's record.
        self.runs_dir.mkdir(parents=True, exist_ok=True)
        records = [r.to_dict() for r in sorted(
            self._records.values(), key=lambda r: r.created_at, reverse=True
        )]
        tmp = self._index_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(records, indent=2))
        os.replace(tmp, self._index_path)

    def _update(self, rec: RunRecord) -> None:
        with self._lock:
            self._records[rec.run_id] = rec
            self._save_index()

    # -- queries ---------------------------------------------------------

    def list_runs(self) -> list[RunRecord]:
        with self._lock:
            return sorted(
                self._records.values(), key=lambda r: r.created_at, reverse=True
            )

    def get_run(self, run_id: str) -> RunRecord | None:
        with self._lock:
            return self._records.get(run_id)

    def get_trace(self, run_id: str) -> list[dict]:
        """Trace events for a run: live buffer first, else the stored file."""
        with self._lock:
            if run_id in self._events:
                return list(self._events[run_id])
        trace_path = self.runs_dir / f"{run_id}.jsonl"
        try:
            return [
                json.loads(line)
                for line in trace_path.read_text().splitlines()
                if line.strip()
            ]
        except FileNotFoundError:
            return []

    def trace_raw(self, run_id: str) -> str | None:
        trace_path = self.runs_dir / f"{run_id}.jsonl"
        try:
            return trace_path.read_bytes().decode("utf-8")

        except FileNotFoundError:
            return None

    # -- creation + validation -------------------------------------------

    def create_run(
        self, spec: HarnessSpec, spec_hash: str, exporter_version: str,
        mode: str, prompt: str, timeout_s: int = DEFAULT_TIMEOUT_S,
    ) -> tuple[RunRecord | None, str | None]:
        """Validate the built artifact, then queue a run.

        Returns (record, None) on success or (None, error message) on
        refusal. The fingerprint and exporter version are recomputed
        from the spec here — a caller cannot execute a spec that does
        not match the build it claims to be.
        """
        if mode not in ("mock", "live", "dry-run-eval"):
            return None, f"unknown execution mode: {mode!r}"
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
        if mode in ("mock", "live") and not prompt.strip():
            return None, "a task prompt is required for a run."
        if mode == "live":
            if spec.model == "mock":
                return None, (
                    "cannot live-run a harness whose model is 'mock' — "
                    "set a real model in the Build Studio and rebuild."
                )
            missing = required_env_var_for_model(spec.model)
            if missing:
                return None, (
                    f"provider not configured for model {spec.model!r}: "
                    f"set {missing} in the environment of the Python core "
                    f"service and restart it. No key value is ever shown."
                )
        if mode == "dry-run-eval" and not spec.evals:
            return None, "this harness has no eval cases — add some in the Build Studio."
        timeout_s = max(5, min(int(timeout_s), MAX_TIMEOUT_S))

        build = build_package(spec)
        now = datetime.now(timezone.utc).isoformat()
        rec = RunRecord(
            run_id=uuid.uuid4().hex[:12],
            harness_name=spec.name,
            package=build.package,
            spec_hash=spec_hash,
            exporter_version=exporter_version,
            mode=mode,
            status="queued",
            prompt=redact_text(prompt),
            created_at=now,
            mock=(mode == "mock"),
        )
        thread = threading.Thread(
            target=self._execute,
            args=(rec, spec, build, timeout_s),
            daemon=True,
            name=f"run-{rec.run_id}",
        )
        with self._lock:
            self._records[rec.run_id] = rec
            self._save_index()
        thread.start()
        return rec, None

    def cancel_run(self, run_id: str) -> bool:
        """Ask a queued/running run to stop. Returns False if unknown or
        already terminal."""
        with self._lock:
            rec = self._records.get(run_id)
            if rec is None or rec.status in TERMINAL_STATUSES:
                return False
            self._cancel[run_id] = True
            proc = self._procs.get(run_id)
        if proc is not None and proc.poll() is None:
            try:
                _terminate_proc(proc, force=False)

            except (ProcessLookupError, PermissionError):
                proc.terminate()
        return True

    # -- execution ---------------------------------------------------------

    def _default_command(
        self, package: str, mode: str, prompt: str, workdir: Path,
    ) -> list[str]:
        if mode == "dry-run-eval":
            return [sys.executable, "-m", package, "eval", "--dry-run"]
        argv = [sys.executable, "-m", package, "run", prompt]
        if mode == "mock":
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

    def _append_output(self, rec: RunRecord, line: str) -> None:
        clean = redact_text(line.rstrip("\n"))
        if not clean:
            return
        rec.output_lines.append(clean)
        if len(rec.output_lines) > MAX_OUTPUT_LINES:
            rec.output_lines = rec.output_lines[-MAX_OUTPUT_LINES:]

    def _read_trace_dir(self, workdir: Path) -> list[dict]:
        """Merge every trace file the subprocess wrote, sorted by time.

        A fallback retry starts a second trace file, so there can be
        more than one; sorting by the event timestamp keeps the timeline
        chronological.
        """
        events: list[dict] = []
        traces_dir = workdir / "traces"
        if traces_dir.is_dir():
            for path in sorted(traces_dir.glob("*.jsonl")):
                try:
                    for line in path.read_text().splitlines():
                        if line.strip():
                            events.append(json.loads(line))
                except (OSError, json.JSONDecodeError):
                    continue
        events.sort(key=lambda e: e.get("t", 0))
        return events

    def _execute(self, rec: RunRecord, spec: HarnessSpec, build, timeout_s: int) -> None:
        started = time.monotonic()
        rec.started_at = datetime.now(timezone.utc).isoformat()
        rec.status = "queued"
        self._update(rec)
        # Wait for a concurrency slot; a queued run is cancelled while
        # waiting if the user cancels it first.
        acquired = self._semaphore.acquire(timeout=MAX_TIMEOUT_S)
        if not acquired or self._cancel.get(rec.run_id):
            rec.status = "cancelled" if self._cancel.get(rec.run_id) else "timed_out"
            rec.finished_at = datetime.now(timezone.utc).isoformat()
            rec.duration_ms = int((time.monotonic() - started) * 1000)
            rec.error = (
                "Run cancelled while queued."
                if self._cancel.get(rec.run_id)
                else "Timed out waiting for a free execution slot."
            )
            self._update(rec)
            return
        workdir = Path(tempfile.mkdtemp(prefix=f"agenstruct-run-{rec.run_id}-"))
        try:
            rec.status = "running"
            self._update(rec)
            from .package import write_package

            write_package(spec, workdir)
            pkg_dir = workdir / build.root_dir
            pkg_src = pkg_dir / "src"
            if self._command_builder is not None:
                argv = self._command_builder(rec, spec, build, workdir)
            else:
                argv = self._default_command(build.package, rec.mode, rec.prompt, workdir)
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
                self._procs[rec.run_id] = proc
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
                lines: list[str] = []
                while True:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise subprocess.TimeoutExpired(argv, timeout_s)
                    if self._cancel.get(rec.run_id):
                        raise _Cancelled()
                    try:
                        line = out_q.get(timeout=min(0.5, remaining))
                    except queue.Empty:
                        if proc.poll() is not None and not reader.is_alive() and out_q.empty():
                            break
                        continue
                    if line is None:
                        break
                    lines.append(line)
                    self._append_output(rec, line)
                    # Live trace tail: the runtime appends events as it
                    # runs; surface them while the run is still going.
                    live = self._read_trace_dir(pkg_dir)
                    with self._lock:
                        self._events[rec.run_id] = live
                    self._update(rec)
                exit_code = proc.wait(timeout=max(0.0, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                _terminate_proc(proc, force=True)
                proc.wait()
                rec.status = "timed_out"
                rec.exit_code = None
                rec.error = (
                    f"Run exceeded the {timeout_s}s timeout and was terminated."
                )
            except _Cancelled:
                _terminate_proc(proc, force=False)

                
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
                rec.exit_code = None
                rec.error = "Run cancelled by the user."
            else:
                rec.exit_code = exit_code
                if self._cancel.get(rec.run_id):
                    # The process may already have been killed by
                    # cancel_run() and exited the read loop via poll()
                    # before the loop saw the flag — a user-cancelled run
                    # is cancelled, whatever its exit code was.
                    rec.status = "cancelled"
                    rec.exit_code = None
                    rec.error = "Run cancelled by the user."
                elif exit_code != 0:
                    # A blocked run exits 1 with a real reason on stdout
                    # — that is a failed run with a trace, not a crash.
                    rec.status = "failed"
                    rec.error = self._failure_reason(rec, lines)
                else:
                    rec.status = "completed"
            finally:
                with self._lock:
                    self._procs.pop(rec.run_id, None)

            # Final trace collection: merge every trace file the process
            # wrote and persist it under the API run id.
            events = self._read_trace_dir(pkg_dir)
            with self._lock:
                self._events[rec.run_id] = events
            trace_path = self.runs_dir / f"{rec.run_id}.jsonl"
            if rec.mode == "dry-run-eval":
                events = self._eval_trace_events(rec, lines)
                with self._lock:
                    self._events[rec.run_id] = events
            if events:
                # Same deleted-directory hazard as _save_index: recreate
                # the dir before writing the trace file.
                self.runs_dir.mkdir(parents=True, exist_ok=True)
                trace_path.write_text(
                    "".join(json.dumps(e) + "\n" for e in events)
                )
                rec.trace_file = trace_path.name
            else:
                rec.trace_file = None
                if rec.status == "completed":
                    rec.error = "Trace capture failed — the run produced no trace events."
            if rec.mode == "dry-run-eval":
                rec.eval_results = parse_eval_stdout(lines)
            summary = summarize_trace(events)
            rec.cost_usd = summary["cost_usd"]
            rec.prompt_tokens = summary["prompt_tokens"]
            rec.completion_tokens = summary["completion_tokens"]
            rec.total_tokens = summary["total_tokens"]
            if summary["duration_ms"] is not None:
                rec.duration_ms = summary["duration_ms"]
        except Exception as exc:  # noqa: BLE001 - a manager crash must not lose the run
            rec.status = "failed"
            rec.error = f"Execution service error: {redact_text(str(exc))}"
        finally:
            if rec.status in ("queued", "running"):
                rec.status = "failed"
                rec.error = rec.error or "Run ended without a terminal status."
            rec.finished_at = datetime.now(timezone.utc).isoformat()
            if rec.duration_ms is None:
                rec.duration_ms = int((time.monotonic() - started) * 1000)
            shutil.rmtree(workdir, ignore_errors=True)
            self._semaphore.release()
            self._update(rec)

    def _failure_reason(self, rec: RunRecord, lines: list[str]) -> str:
        """The actual failure, from the process output — never invented."""
        for line in reversed(lines):
            text = line.strip()
            if text.startswith("BLOCKED:"):
                return text
            if text.startswith("Traceback"):
                # Keep the last exception line, not the whole traceback.
                for candidate in reversed(lines):
                    c = candidate.strip()
                    if c and not c.startswith((" ", "File ", "Traceback")):
                        return redact_text(c)
                return "Python traceback (see output)."
        return f"Process exited with code {rec.exit_code}."

    def _eval_trace_events(self, rec: RunRecord, lines: list[str]) -> list[dict]:
        """Server-observed eval trace: the eval command's real output,
        recorded as events. Labelled as eval output — these are not
        model-run events, and the viewer says so."""
        now = datetime.now(timezone.utc).isoformat()
        base = time.time()
        events: list[dict] = [{
            "id": uuid.uuid4().hex[:12],
            "run_id": rec.run_id,
            "t": base,
            "ts": now,
            "event": "run_started",
            "mode": "dry-run-eval",
            "model": "dry-run (no model call)",
            "prompt": "",
            "prompt_chars": 0,
        }]
        results = parse_eval_stdout(lines)
        for i, r in enumerate(results):
            events.append({
                "id": uuid.uuid4().hex[:12],
                "run_id": rec.run_id,
                "t": base + (i + 1) * 0.001,
                "ts": now,
                "event": "eval_case",
                "case": r["name"],
                "passed": r["passed"],
                "cost_usd": r["cost_usd"],
                "failures": r["failures"],
                "source": "eval stdout",
            })
        events.append({
            "id": uuid.uuid4().hex[:12],
            "run_id": rec.run_id,
            "t": base + (len(results) + 1) * 0.001,
            "ts": now,
            "event": "run_completed",
            "passed": sum(1 for r in results if r["passed"]),
            "total": len(results),
            "cost_usd": round(sum(r["cost_usd"] for r in results), 6),
            "mode": "dry-run-eval",
        })
        return events


class _Cancelled(Exception):
    """Internal: the user cancelled the run while it was executing."""


# Module-level manager (one per server process). Tests replace it via
# reset_manager() with a temp runs dir.
_manager: RunManager | None = None
_manager_lock = threading.Lock()


def get_manager() -> RunManager:
    global _manager
    with _manager_lock:
        if _manager is None:
            _manager = RunManager()
        return _manager


def reset_manager(runs_dir: Path | None = None, **kwargs) -> RunManager:
    """Test seam: drop the cached manager (a fresh one reads the index
    from ``runs_dir`` — used to prove history survives a restart)."""
    global _manager
    with _manager_lock:
        _manager = RunManager(runs_dir=runs_dir, **kwargs)
        return _manager
