"""Milestone 5A — evaluation execution + API (PRD §5.18, F17).

Covers: dataset API (CRUD, JSONL import/export), evaluation end to
end through the real API + subprocess (mock + dry-run), fingerprint
validation (spec + dataset), immutability of completed records when
a dataset is edited, timeout/cancellation, restart recovery,
redaction, SSE, and per-case trace retrieval. No test here needs a
real API key; live-provider execution is deliberately untestable in
this suite (no key in the environment).
"""
import json
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from harnesslab.datasets import dataset_fingerprint
from harnesslab.evaluations import reset_evaluation_manager
from harnesslab.package import EXPORTER_VERSION, spec_fingerprint
from harnesslab.primitives import EvalCase, HarnessSpec
from harnesslab.server import app

EXAMPLE = Path(__file__).resolve().parents[1] / "examples" / "support-agent" / "harness.json"

CASES = [
    {"name": "order-status", "prompt": "Where is order #4821?",
     "must_contain": ["order #4821"]},
    {"name": "refund-policy", "prompt": "How do I get a refund?",
     "must_contain": ["refund"]},
    {"name": "unmeetable", "prompt": "What is the weather today?",
     "must_contain": ["sunny"]},
]


@pytest.fixture
def dirs(tmp_path, monkeypatch):
    datasets_dir = tmp_path / "datasets"
    evals_dir = tmp_path / "evaluations"
    monkeypatch.setenv("AGENSTRUCT_DATASETS_DIR", str(datasets_dir))
    monkeypatch.setenv("AGENSTRUCT_EVALUATIONS_DIR", str(evals_dir))
    return datasets_dir, evals_dir


@pytest.fixture
def manager(dirs):
    _, evals_dir = dirs
    mgr = reset_evaluation_manager(evals_dir)
    yield mgr
    reset_evaluation_manager()  # back to the default ~/.agenstruct/evaluations


@pytest.fixture
def client(manager):
    return TestClient(app)


def example_spec() -> HarnessSpec:
    return HarnessSpec.model_validate_json(EXAMPLE.read_text())


def make_dataset(client, cases=None, name="Support cases"):
    res = client.post("/api/datasets", json={
        "name": name, "description": "test dataset", "cases": cases if cases is not None else CASES,
    })
    assert res.status_code == 201, res.text
    return res.json()["dataset"]


def eval_body(spec: HarnessSpec, dataset: dict, mode: str = "mock"):
    return {
        "spec": json.loads(spec.model_dump_json()),
        "spec_hash": spec_fingerprint(spec),
        "exporter_version": EXPORTER_VERSION,
        "dataset_id": dataset["id"],
        "dataset_fingerprint": dataset["fingerprint"],
        "mode": mode,
    }


def wait_terminal(client, eval_id: str, timeout_s: float = 60.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        res = client.get(f"/api/evaluations/{eval_id}")
        assert res.status_code == 200, res.text
        evaluation = res.json()["evaluation"]
        if evaluation["status"] in ("completed", "failed", "cancelled", "timed_out"):
            return evaluation
        time.sleep(0.2)
    raise AssertionError(f"evaluation {eval_id} did not finish within {timeout_s}s")


# ---------------------------------------------------------------------------
# Dataset API
# ---------------------------------------------------------------------------

def test_dataset_crud_via_api(client):
    ds = make_dataset(client, cases=CASES[:2])
    assert ds["version"] == 1 and ds["case_count"] == 2
    assert ds["fingerprint"]

    listed = client.get("/api/datasets").json()["datasets"]
    assert [d["id"] for d in listed] == [ds["id"]]

    detail = client.get(f"/api/datasets/{ds['id']}").json()["dataset"]
    assert [c["name"] for c in detail["cases"]] == ["order-status", "refund-policy"]

    updated = client.put(f"/api/datasets/{ds['id']}", json={
        "name": "Support cases v2", "cases": CASES,
    }).json()["dataset"]
    assert updated["version"] == 2 and updated["case_count"] == 3
    assert updated["fingerprint"] != ds["fingerprint"]

    clone = client.post(f"/api/datasets/{ds['id']}/clone").json()["dataset"]
    assert clone["id"] != ds["id"] and clone["version"] == 1
    assert clone["name"] == "Support cases v2 (copy)"

    res = client.delete(f"/api/datasets/{clone['id']}")
    assert res.status_code == 200 and res.json()["deleted"] is True
    assert client.get(f"/api/datasets/{clone['id']}").status_code == 404
    assert client.get("/api/datasets/dataset_0123456789ab").status_code == 404
    assert client.get("/api/datasets/../../etc/passwd").status_code in (404, 422)


def test_dataset_create_rejects_duplicate_case_names(client):
    res = client.post("/api/datasets", json={
        "name": "Dup", "cases": [CASES[0], CASES[0]],
    })
    assert res.status_code == 422
    assert "duplicate" in res.text


def test_dataset_import_mixed_jsonl_via_api(client):
    ds = make_dataset(client, cases=[CASES[0]])
    text = "\n".join([
        json.dumps(CASES[1]),
        "not json",
        json.dumps({"name": "no-prompt"}),
        json.dumps(CASES[2]),
        json.dumps(CASES[1]),
        json.dumps(CASES[0]),
    ])
    res = client.post(f"/api/datasets/{ds['id']}/import", json={"jsonl": text})
    assert res.status_code == 200, res.text
    summary = res.json()
    assert summary["imported"] == 2, summary
    assert summary["rejected"] == 4, summary
    assert any(e["line"] == 2 for e in summary["errors"])
    detail = client.get(f"/api/datasets/{ds['id']}").json()["dataset"]
    assert [c["name"] for c in detail["cases"]] == [
        "order-status", "refund-policy", "unmeetable",
    ]


def test_dataset_export_round_trip_via_api(client):
    ds = make_dataset(client)
    res = client.get(f"/api/datasets/{ds['id']}/export")
    assert res.status_code == 200
    assert res.headers["content-disposition"].endswith('.jsonl"')
    lines = [json.loads(line) for line in res.text.splitlines() if line.strip()]
    assert [c["name"] for c in lines] == [c["name"] for c in CASES]


# ---------------------------------------------------------------------------
# Evaluation end to end (mock + dry-run, through the real API + subprocess)
# ---------------------------------------------------------------------------

def test_mock_evaluation_end_to_end(client, dirs):
    _, evals_dir = dirs
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    assert res.status_code == 202, res.text
    eval_id = res.json()["evaluation_id"]
    evaluation = wait_terminal(client, eval_id)

    assert evaluation["status"] == "completed", evaluation
    assert evaluation["mode"] == "mock"
    assert evaluation["harness_name"] == "support-agent"
    assert evaluation["spec_hash"] == spec_fingerprint(spec)
    assert evaluation["dataset_id"] == dataset["id"]
    assert evaluation["dataset_fingerprint"] == dataset["fingerprint"]
    assert evaluation["dataset_version"] == 1
    assert evaluation["model"] == spec.model

    metrics = evaluation["metrics"]
    assert metrics["total"] == 3
    assert metrics["passed"] == 2 and metrics["failed"] == 1 and metrics["error"] == 0
    assert metrics["success_rate"] == pytest.approx(2 / 3)
    assert metrics["total_cost_usd"] == 0.0
    assert metrics["cost_estimated"] is False
    assert metrics["tokens_available"] is False  # mock runs make no model call
    assert metrics["duration_ms"] is not None

    by_name = {r["name"]: r for r in evaluation["results"]}
    assert by_name["order-status"]["passed"] is True
    assert by_name["order-status"]["status"] == "passed"
    assert "[mock]" in (by_name["order-status"]["output"] or "")
    assert by_name["order-status"]["duration_ms"] is not None
    assert by_name["order-status"]["trace_id"]
    assert by_name["unmeetable"]["passed"] is False
    assert any("missing" in f for f in by_name["unmeetable"]["failures"])

    # The record embeds the exact cases it ran.
    assert [c["name"] for c in evaluation["cases"]] == [c["name"] for c in CASES]

    # Per-case traces were collected into the evaluation's directory.
    trace_id = by_name["order-status"]["trace_id"]
    assert f"{trace_id}.jsonl" in evaluation["trace_files"]
    trace_path = evals_dir / eval_id / "traces" / f"{trace_id}.jsonl"
    assert trace_path.exists()
    events = json.loads(trace_path.read_text().splitlines()[0])
    assert events["event"] == "run_started"

    # The trace is fetchable through the API — and only for this evaluation.
    res = client.get(f"/api/evaluations/{eval_id}/trace/{trace_id}")
    assert res.status_code == 200
    names = [e["event"] for e in res.json()["events"]]
    assert "run_started" in names and "run_completed" in names
    assert client.get(f"/api/evaluations/{eval_id}/trace/nope").status_code == 404
    assert client.get(f"/api/evaluations/{eval_id}/trace/..%2Frecord").status_code == 404


def test_dry_run_evaluation_is_estimates_only(client):
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "dry-run"))
    assert res.status_code == 202, res.text
    evaluation = wait_terminal(client, res.json()["evaluation_id"])

    assert evaluation["status"] == "completed", evaluation
    assert evaluation["mode"] == "dry-run"
    metrics = evaluation["metrics"]
    assert metrics["total"] == 3 and metrics["passed"] == 3
    assert metrics["cost_estimated"] is True
    assert metrics["total_cost_usd"] > 0  # estimates, not measured cost
    assert metrics["tokens_available"] is False
    for result in evaluation["results"]:
        assert result["cost_estimated"] is True
        assert result["output"] is None
        assert result["total_tokens"] is None


def test_evaluation_list_returns_summaries_only(client):
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    eval_id = res.json()["evaluation_id"]
    wait_terminal(client, eval_id)
    listed = client.get("/api/evaluations").json()["evaluations"]
    assert len(listed) == 1
    assert listed[0]["eval_id"] == eval_id
    assert "cases" not in listed[0] and "results" not in listed[0]
    assert listed[0]["metrics"]["total"] == 3


def test_completed_record_is_immutable_when_the_dataset_is_edited(client):
    spec = example_spec()
    dataset = make_dataset(client, cases=CASES[:2])
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    eval_id = res.json()["evaluation_id"]
    before = wait_terminal(client, eval_id)
    assert before["metrics"]["total"] == 2

    # Edit the dataset: add a case, bump the version, new fingerprint.
    updated = client.put(f"/api/datasets/{dataset['id']}", json={"cases": CASES}).json()["dataset"]
    assert updated["version"] == 2
    assert updated["fingerprint"] != dataset["fingerprint"]

    after = client.get(f"/api/evaluations/{eval_id}").json()["evaluation"]
    assert after["metrics"]["total"] == 2  # the old results did not change
    assert [c["name"] for c in after["cases"]] == ["order-status", "refund-policy"]
    assert after["dataset_fingerprint"] == dataset["fingerprint"]
    assert after["dataset_version"] == 1


def test_evaluation_download_contains_provenance(client):
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    eval_id = res.json()["evaluation_id"]
    wait_terminal(client, eval_id)
    res = client.get(f"/api/evaluations/{eval_id}/download")
    assert res.status_code == 200
    record = json.loads(res.text)
    assert record["spec_hash"] == spec_fingerprint(spec)
    assert record["dataset_fingerprint"] == dataset["fingerprint"]
    assert len(record["results"]) == 3


# ---------------------------------------------------------------------------
# Refusals
# ---------------------------------------------------------------------------

def test_evaluation_refusals(client, monkeypatch):
    spec = example_spec()
    dataset = make_dataset(client)
    base = eval_body(spec, dataset, "mock")

    wrong = dict(base, spec_hash="0" * 64)
    assert client.post("/api/evaluations", json=wrong).status_code == 422

    wrong = dict(base, dataset_fingerprint="0" * 64)
    res = client.post("/api/evaluations", json=wrong)
    assert res.status_code == 422 and "dataset fingerprint" in res.text

    wrong = dict(base, dataset_id="dataset_0123456789ab")
    assert client.post("/api/evaluations", json=wrong).status_code == 422

    wrong = dict(base, mode="explode")
    assert client.post("/api/evaluations", json=wrong).status_code == 422

    wrong = dict(base, exporter_version="9.9.9")
    assert client.post("/api/evaluations", json=wrong).status_code == 422

    empty = make_dataset(client, cases=[], name="Empty")
    res = client.post("/api/evaluations", json=eval_body(spec, empty, "mock"))
    assert res.status_code == 422 and "no cases" in res.text

    for var in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "live"))
    assert res.status_code == 422 and "OPENAI_API_KEY" in res.text


# ---------------------------------------------------------------------------
# Timeout, cancellation, restart, redaction, SSE
# ---------------------------------------------------------------------------

def _sleep_builder(seconds: int):
    def build(rec, spec, build, workdir):
        return [sys.executable, "-c", f"import time; time.sleep({seconds})"]
    return build


def test_evaluation_timeout(client, dirs):
    _, evals_dir = dirs
    from harnesslab.evaluations import reset_evaluation_manager as reset_eval

    reset_eval(evals_dir, command_builder=_sleep_builder(30))
    try:
        spec = example_spec()
        dataset = make_dataset(client)
        body = eval_body(spec, dataset, "mock")
        body["timeout_s"] = 5
        res = client.post("/api/evaluations", json=body)
        assert res.status_code == 202, res.text
        evaluation = wait_terminal(client, res.json()["evaluation_id"], timeout_s=30)
        assert evaluation["status"] == "timed_out"
        assert "timeout" in (evaluation["error"] or "").lower()
    finally:
        reset_eval(evals_dir)


def test_evaluation_cancel(client, dirs):
    _, evals_dir = dirs
    from harnesslab.evaluations import reset_evaluation_manager as reset_eval

    reset_eval(evals_dir, command_builder=_sleep_builder(30))
    try:
        spec = example_spec()
        dataset = make_dataset(client)
        res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
        eval_id = res.json()["evaluation_id"]
        time.sleep(0.5)
        cancel = client.post(f"/api/evaluations/{eval_id}/cancel")
        assert cancel.status_code == 200
        evaluation = wait_terminal(client, eval_id, timeout_s=30)
        assert evaluation["status"] == "cancelled"
        # Cancelling again is a 404 — it is already terminal.
        assert client.post(f"/api/evaluations/{eval_id}/cancel").status_code == 404
    finally:
        reset_eval(evals_dir)


def test_evaluation_restart_recovery(client, dirs):
    _, evals_dir = dirs
    from harnesslab.evaluations import reset_evaluation_manager as reset_eval

    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    eval_id = res.json()["evaluation_id"]
    wait_terminal(client, eval_id)

    # Fabricate an interrupted record: a "running" record must be
    # marked failed on load, never resurrected as running.
    record_dir = evals_dir / "restarttest01"
    record_dir.mkdir(parents=True, exist_ok=True)
    record = client.get(f"/api/evaluations/{eval_id}").json()["evaluation"]
    record["eval_id"] = "restarttest01"
    record["status"] = "running"
    (record_dir / "record.json").write_text(json.dumps(record))
    reset_eval(evals_dir)
    reloaded = client.get("/api/evaluations/restarttest01").json()["evaluation"]
    assert reloaded["status"] == "failed"
    assert "server restart" in (reloaded["error"] or "")


def test_evaluation_output_is_redacted(client):
    secret = "sk-test-SECRET-VALUE-1234567890"
    spec = example_spec()
    dataset = make_dataset(client, cases=[
        {"name": "leak", "prompt": f"my key is {secret}", "must_contain": ["key"]},
    ])
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    assert res.status_code == 202, res.text
    evaluation = wait_terminal(client, res.json()["evaluation_id"])
    assert evaluation["status"] == "completed"
    blob = json.dumps(evaluation)
    assert secret not in blob
    assert "[REDACTED]" in blob
    result = evaluation["results"][0]
    assert result["output"] is not None and "[REDACTED]" in result["output"]


def test_evaluation_sse_streams_final_update(client):
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    eval_id = res.json()["evaluation_id"]
    wait_terminal(client, eval_id)
    with client.stream("GET", f"/api/evaluations/{eval_id}/events") as stream:
        assert stream.status_code == 200
        first = next(stream.iter_lines())
        assert first.startswith("data: ")
        payload = json.loads(first[len("data: "):])
        assert payload["type"] == "update"
        assert payload["evaluation"]["eval_id"] == eval_id
        assert payload["evaluation"]["status"] == "completed"


def test_create_response_carries_full_metrics_shape(client):
    """Milestone 5A regression: the record was created with
    ``metrics={}`` and only gained real metrics at the end of the run.
    The studio renders the create response immediately (it switches to
    the Results tab on start), so a missing ``total_cost_usd`` crashed
    the page with ``undefined.toFixed`` before the first case finished.
    The initial record must carry the zero-case aggregate.
    """
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    assert res.status_code == 202, res.text
    initial = res.json()["evaluation"]
    metrics = initial["metrics"]
    assert metrics["total"] == 0
    assert metrics["passed"] == 0
    assert metrics["failed"] == 0
    assert metrics["error"] == 0
    assert metrics["success_rate"] is None
    assert metrics["total_cost_usd"] == 0
    assert metrics["cost_estimated"] is False
    assert metrics["total_tokens"] is None
    assert metrics["avg_duration_ms"] is None
    # And the run still completes with real metrics afterwards.
    evaluation = wait_terminal(client, res.json()["evaluation_id"])
    assert evaluation["metrics"]["total"] == 3


def test_create_response_isolated_from_fast_worker_thread(client, monkeypatch):
    """Regression: even if the background evaluation thread completes
    synchronously before create_evaluation() returns to the API handler,
    the HTTP 202 response must still contain the immutable initial queued
    snapshot with zero-case metrics instead of racing with _execute()."""
    real_start = __import__("threading").Thread.start

    def start_synchronously(self):
        if self.name.startswith("eval-"):
            self.run()
        else:
            real_start(self)

    monkeypatch.setattr(__import__("threading").Thread, "start", start_synchronously)
    spec = example_spec()
    dataset = make_dataset(client)
    res = client.post("/api/evaluations", json=eval_body(spec, dataset, "mock"))
    monkeypatch.setattr(__import__("threading").Thread, "start", real_start)

    assert res.status_code == 202, res.text
    initial = res.json()["evaluation"]
    assert initial["status"] == "queued"
    assert initial["metrics"]["total"] == 0
    assert initial["metrics"]["success_rate"] is None
    assert initial["metrics"]["total_cost_usd"] == 0
    assert initial["metrics"]["cost_estimated"] is False

    evaluation = client.get(f"/api/evaluations/{res.json()['evaluation_id']}").json()["evaluation"]
    assert evaluation["status"] == "completed"
    assert evaluation["metrics"]["total"] == 3
