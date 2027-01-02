"""Milestone 4 — Run Studio execution service + API (PRD §5.15–§5.17).

Covers: mock execution, dry-run eval, provider detection (no key
values ever leave the server), fingerprint/version validation, timeout,
cancellation, non-zero exits, trace persistence/retrieval, redaction,
run-history persistence across a manager restart, and the concurrency
limit. No test here needs a real API key; live-provider execution is
deliberately untestable in this suite (no key in the environment).
"""
import json
import os
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from harnesslab.package import EXPORTER_VERSION, spec_fingerprint
from harnesslab.primitives import HarnessSpec
from harnesslab.runs import (
    RunManager,
    parse_eval_stdout,
    providers_status,
    reset_manager,
    summarize_trace,
)
from harnesslab.server import app

EXAMPLE = Path(__file__).resolve().parents[1] / "examples" / "support-agent" / "harness.json"


@pytest.fixture
def runs_dir(tmp_path):
    return tmp_path / "traces"


@pytest.fixture
def manager(runs_dir):
    mgr = reset_manager(runs_dir)
    yield mgr
    reset_manager()  # back to the default ~/.agenstruct/traces


@pytest.fixture
def client(manager):
    return TestClient(app)


def example_spec() -> HarnessSpec:
    return HarnessSpec.model_validate_json(EXAMPLE.read_text())


def run_body(spec: HarnessSpec, mode: str = "mock", prompt: str = "Where is order #4821?"):
    return {
        "spec": json.loads(spec.model_dump_json()),
        "spec_hash": spec_fingerprint(spec),
        "exporter_version": EXPORTER_VERSION,
        "mode": mode,
        "prompt": prompt,
    }


def wait_terminal(client, run_id: str, timeout_s: float = 30.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        res = client.get(f"/api/runs/{run_id}")
        assert res.status_code == 200, res.text
        run = res.json()["run"]
        if run["status"] in ("completed", "failed", "cancelled", "timed_out"):
            return run
        time.sleep(0.2)
    raise AssertionError(f"run {run_id} did not finish within {timeout_s}s")


# ---------------------------------------------------------------------------
# Providers
# ---------------------------------------------------------------------------

def test_providers_status_reports_booleans_only(monkeypatch):
    for var in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    status = providers_status()
    assert status["openai"]["configured"] is False
    assert status["openai"]["supported"] is True
    assert "OPENAI_API_KEY" in status["openai"]["env_vars"]

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-SECRET-VALUE")
    status = providers_status()
    assert status["openai"]["configured"] is True
    # The value must never appear in the payload.
    assert "sk-test-SECRET-VALUE" not in json.dumps(status)


def test_providers_status_endpoint_never_leaks_values(client, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-SECRET-VALUE")
    res = client.get("/api/providers/status")
    assert res.status_code == 200
    assert "sk-test-SECRET-VALUE" not in res.text
    assert res.json()["providers"]["openai"]["configured"] is True


# ---------------------------------------------------------------------------
# Mock execution end to end (through the real API + subprocess)
# ---------------------------------------------------------------------------

def test_mock_run_end_to_end(client, runs_dir):
    spec = example_spec()
    res = client.post("/api/runs", json=run_body(spec))
    assert res.status_code == 202, res.text
    run_id = res.json()["run_id"]
    run = wait_terminal(client, run_id)
    assert run["status"] == "completed", run
    assert run["mode"] == "mock"
    assert run["mock"] is True
    assert run["cost_usd"] == 0.0
    assert run["exit_code"] == 0
    assert run["harness_name"] == "support-agent"
    assert run["spec_hash"] == spec_fingerprint(spec)
    assert any("[mock]" in line for line in run["output_lines"])

    # Trace: real runtime events, persisted under the API run id.
    trace_path = runs_dir / f"{run_id}.jsonl"
    assert trace_path.exists()
    trace = client.get(f"/api/runs/{run_id}/trace")
    assert trace.status_code == 200
    events = trace.json()["events"]
    names = [e["event"] for e in events]
    assert "run_started" in names
    assert "done" in names
    assert "run_completed" in names
    assert trace.json()["raw"] == trace_path.read_bytes().decode("utf-8")

    # History survives a manager restart (same runs dir, fresh manager).
    reset_manager(runs_dir)
    again = client.get("/api/runs")
    assert any(r["run_id"] == run_id for r in again.json()["runs"])


def test_dry_run_eval_end_to_end(client):
    spec = example_spec()
    res = client.post("/api/runs", json=run_body(spec, mode="dry-run-eval", prompt=""))
    assert res.status_code == 202, res.text
    run = wait_terminal(client, res.json()["run_id"])
    assert run["status"] == "completed", run
    assert run["mode"] == "dry-run-eval"
    assert len(run["eval_results"]) == 3
    assert all("passed" in r for r in run["eval_results"])
    trace = client.get(f"/api/runs/{run['run_id']}/trace").json()
    assert any(e["event"] == "eval_case" for e in trace["events"])
    assert any(e["event"] == "run_completed" for e in trace["events"])


def test_blocked_mock_run_is_failed_with_trace(client):
    spec = example_spec()
    # The example's guardrails block delete_account; asking for it via
    # the prompt alone does not trigger the tool gate (no tool calls are
    # passed), so instead force the cost gate: $0 cap blocks everything.
    spec.cost.max_usd_per_run = 0.0
    res = client.post("/api/runs", json=run_body(spec))
    assert res.status_code == 202, res.text
    run = wait_terminal(client, res.json()["run_id"])
    assert run["status"] == "failed", run
    assert "exceeds" in (run["error"] or "")
    trace = client.get(f"/api/runs/{run['run_id']}/trace").json()
    assert any(e["event"] == "run_failed" for e in trace["events"])


# ---------------------------------------------------------------------------
# Refusals (422) — fingerprint, version, mode, credentials
# ---------------------------------------------------------------------------

def test_fingerprint_mismatch_is_refused(client):
    spec = example_spec()
    body = run_body(spec)
    body["spec_hash"] = "0" * 64
    res = client.post("/api/runs", json=body)
    assert res.status_code == 422
    assert "fingerprint" in res.json()["detail"]["error"]


def test_exporter_version_mismatch_is_refused(client):
    spec = example_spec()
    body = run_body(spec)
    body["exporter_version"] = "99.0.0"
    res = client.post("/api/runs", json=body)
    assert res.status_code == 422
    assert "exporter version" in res.json()["detail"]["error"]


def test_live_run_without_key_is_refused_and_names_the_var(client, monkeypatch):
    for var in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    spec = example_spec()  # model gpt-4o-mini -> OpenAI
    res = client.post("/api/runs", json=run_body(spec, mode="live"))
    assert res.status_code == 422
    assert "OPENAI_API_KEY" in res.json()["detail"]["error"]


def test_live_run_with_mock_model_is_refused(client):
    spec = example_spec()
    spec.model = "mock"
    res = client.post("/api/runs", json=run_body(spec, mode="live"))
    assert res.status_code == 422
    assert "mock" in res.json()["detail"]["error"]


def test_empty_prompt_and_unknown_mode_are_refused(client):
    spec = example_spec()
    res = client.post("/api/runs", json=run_body(spec, prompt="   "))
    assert res.status_code == 422
    res = client.post("/api/runs", json=run_body(spec, mode="turbo"))
    assert res.status_code == 422


def test_dry_run_eval_without_cases_is_refused(client):
    spec = example_spec()
    spec.evals = []
    res = client.post("/api/runs", json=run_body(spec, mode="dry-run-eval", prompt=""))
    assert res.status_code == 422


# ---------------------------------------------------------------------------
# Timeout, cancellation, non-zero exit, redaction, concurrency
# ---------------------------------------------------------------------------

def _sleep_builder(seconds: float):
    def build(rec, spec, package_build, workdir):
        return [sys.executable, "-c", f"import time; time.sleep({seconds})"]
    return build


def test_timeout_marks_run_timed_out(tmp_path):
    mgr = RunManager(runs_dir=tmp_path, command_builder=_sleep_builder(30))
    spec = example_spec()
    rec, error = mgr.create_run(spec, spec_fingerprint(spec), EXPORTER_VERSION,
                                "mock", "hi", timeout_s=5)
    assert error is None
    deadline = time.monotonic() + 20
    while mgr.get_run(rec.run_id).status not in ("timed_out", "failed", "cancelled"):
        assert time.monotonic() < deadline
        time.sleep(0.2)
    final = mgr.get_run(rec.run_id)
    assert final.status == "timed_out", final.to_dict()
    assert "timeout" in (final.error or "").lower()


def test_cancel_marks_run_cancelled(client, tmp_path):
    mgr = reset_manager(tmp_path, command_builder=_sleep_builder(30))
    spec = example_spec()
    rec, error = mgr.create_run(spec, spec_fingerprint(spec), EXPORTER_VERSION,
                                "mock", "hi")
    assert error is None
    time.sleep(0.5)
    res = client.post(f"/api/runs/{rec.run_id}/cancel")
    assert res.status_code == 200
    deadline = time.monotonic() + 10
    while mgr.get_run(rec.run_id).status not in ("cancelled",):
        assert time.monotonic() < deadline
        time.sleep(0.2)
    assert mgr.get_run(rec.run_id).status == "cancelled"


def test_cancel_unknown_run_is_404(client):
    assert client.post("/api/runs/does-not-exist/cancel").status_code == 404
    assert client.get("/api/runs/does-not-exist").status_code == 404
    assert client.get("/api/runs/does-not-exist/trace").status_code == 404


def test_nonzero_exit_is_failed_with_exit_code(tmp_path):
    def fail_builder(rec, spec, package_build, workdir):
        return [sys.executable, "-c", "import sys; sys.exit(3)"]
    mgr = RunManager(runs_dir=tmp_path, command_builder=fail_builder)
    spec = example_spec()
    rec, error = mgr.create_run(spec, spec_fingerprint(spec), EXPORTER_VERSION,
                                "mock", "hi")
    assert error is None
    deadline = time.monotonic() + 15
    while mgr.get_run(rec.run_id).status not in ("failed", "completed"):
        assert time.monotonic() < deadline
        time.sleep(0.2)
    final = mgr.get_run(rec.run_id)
    assert final.status == "failed"
    assert final.exit_code == 3


def test_secret_in_prompt_is_redacted_from_stored_output(client):
    spec = example_spec()
    fake_key = "sk-FAKEKEY1234567890"
    res = client.post("/api/runs", json=run_body(spec, prompt=f"my key is {fake_key}"))
    assert res.status_code == 202, res.text
    run = wait_terminal(client, res.json()["run_id"])
    assert run["status"] == "completed"
    assert fake_key not in json.dumps(run["output_lines"])
    assert fake_key not in run["prompt"]
    trace = client.get(f"/api/runs/{run['run_id']}/trace").json()
    assert fake_key not in (trace["raw"] or "")


def test_concurrent_limit_queues_the_third_run(tmp_path):
    mgr = RunManager(runs_dir=tmp_path, max_concurrent=1,
                     command_builder=_sleep_builder(10))
    spec = example_spec()
    first, _ = mgr.create_run(spec, spec_fingerprint(spec), EXPORTER_VERSION, "mock", "one")
    second, _ = mgr.create_run(spec, spec_fingerprint(spec), EXPORTER_VERSION, "mock", "two")
    time.sleep(1.0)
    assert mgr.get_run(first.run_id).status == "running"
    assert mgr.get_run(second.run_id).status == "queued"
    mgr.cancel_run(first.run_id)
    mgr.cancel_run(second.run_id)


def test_interrupted_run_is_marked_failed_on_restart(tmp_path):
    index = tmp_path / "runs.json"
    index.write_text(json.dumps([{
        "run_id": "abc123", "harness_name": "x", "package": "x",
        "spec_hash": "0" * 64, "exporter_version": EXPORTER_VERSION,
        "mode": "mock", "status": "running", "created_at": "2026-12-09T00:00:00+00:00",
    }]))
    mgr = RunManager(runs_dir=tmp_path)
    rec = mgr.get_run("abc123")
    assert rec is not None
    assert rec.status == "failed"
    assert "restart" in (rec.error or "")


def test_deleted_runs_dir_does_not_break_run_creation(tmp_path):
    """The traces dir can disappear under a running server (user
    deletes it, a cleaner sweeps it). Creating a run must recreate it
    instead of 500ing with FileNotFoundError."""
    import shutil

    mgr = RunManager(runs_dir=tmp_path)
    shutil.rmtree(tmp_path)
    assert not tmp_path.exists()
    spec = example_spec()
    rec, error = mgr.create_run(spec, spec_fingerprint(spec), EXPORTER_VERSION,
                                "mock", "hi")
    assert error is None, error
    assert rec is not None
    assert tmp_path.is_dir()
    assert (tmp_path / "runs.json").exists()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def test_parse_eval_stdout():
    lines = [
        "[PASS] happy-path  $0.0001",
        "[FAIL] refund  $0.0002  — missing: 'approval'",
        "2/3 passed, total $0.0003",
    ]
    results = parse_eval_stdout(lines)
    assert len(results) == 2
    assert results[0] == {"name": "happy-path", "passed": True,
                          "cost_usd": 0.0001, "failures": []}
    assert results[1]["passed"] is False
    assert "approval" in results[1]["failures"][0]


def test_summarize_trace_uses_only_real_measurements():
    events = [
        {"event": "run_started"},
        {"event": "model_response", "prompt_tokens": 120,
         "completion_tokens": 40, "total_tokens": 160, "cost_usd": 0.0001},
        {"event": "error", "attempt": 0},
        {"event": "run_completed", "cost_usd": 0.0001, "duration_ms": 900},
    ]
    summary = summarize_trace(events)
    assert summary["prompt_tokens"] == 120
    assert summary["total_tokens"] == 160
    assert summary["cost_usd"] == 0.0001
    assert summary["duration_ms"] == 900
    assert summary["retries"] == 0  # the error was attempt 0, not a retry

    # A mock/blocked run has no token events — tokens stay None
    # (the UI must label them unavailable, never zero).
    mock = summarize_trace([
        {"event": "run_started"},
        {"event": "done", "cost_usd": 0.0, "mock": True},
        {"event": "run_completed", "cost_usd": 0.0, "mock": True, "duration_ms": 5},
    ])
    assert mock["prompt_tokens"] is None
    assert mock["total_tokens"] is None
    assert mock["cost_usd"] == 0.0
    assert mock["mock"] is True


def test_sse_endpoint_streams_final_update_for_finished_run(client):
    spec = example_spec()
    res = client.post("/api/runs", json=run_body(spec))
    run_id = res.json()["run_id"]
    wait_terminal(client, run_id)
    with client.stream("GET", f"/api/runs/{run_id}/events") as stream:
        assert stream.status_code == 200
        text = "".join(stream.iter_text())
    assert '"type": "update"' in text
    assert '"type": "done"' in text
    assert run_id in text
