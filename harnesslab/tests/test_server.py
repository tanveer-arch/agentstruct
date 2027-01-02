"""Tests for the Build Studio integration boundary (Milestone 2):
the component registry and the local FastAPI service.

These tests prove the studio talks to the real Python core: schemas
come from the live Pydantic models, validation runs Pydantic +
lint_spec, and the canonical spec is what HarnessSpec serializes.
No network, no model key.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from fastapi.testclient import TestClient

from harnesslab.primitives import HarnessSpec
from harnesslab.registry import REGISTRY, components_payload
from harnesslab.server import app, validate_spec_dict

client = TestClient(app)


def test_registry_covers_all_six_prd_categories():
    categories = {entry.category for entry in REGISTRY}
    assert categories == {
        "Context Engineering",
        "Memory Management",
        "Tool Governance",
        "Resource Governance",
        "Reliability & Recovery",
        "Runtime Verification",
    }


def test_registry_schemas_come_from_live_models():
    payload = components_payload()
    by_id = {c["id"]: c for c in payload["components"]}
    # Supported components carry the live Pydantic JSON Schema + defaults.
    assert by_id["context"]["schema"]["properties"]["max_tokens"]["default"] == 8000
    assert by_id["memory"]["schema"]["properties"]["store"]["default"] == "sqlite"
    assert by_id["cost"]["schema"]["properties"]["on_cap"]["default"] == "stop"
    assert by_id["cost"]["schema"]["properties"]["max_usd_per_run"]["default"] == 0.5
    assert by_id["recovery"]["defaults"]["max_retries"] == 2
    # Runtime Verification shipped in schema 1.1: live schema + defaults.
    assert by_id["verification"]["status"] == "supported"
    assert by_id["verification"]["defaults"]["enabled"] is False
    assert "must_contain" in by_id["verification"]["schema"]["properties"]


def test_validate_accepts_valid_spec_and_returns_canonical():
    spec = HarnessSpec(name="t")
    result = validate_spec_dict(spec.model_dump())
    assert result["valid"] is True
    assert result["errors"] == []
    # Canonical spec is what the core serializes (defaults filled).
    assert result["canonical_spec"]["context"]["max_tokens"] == 8000
    assert result["canonical_spec"]["name"] == "t"
    # A fresh default spec has two lint findings: no guardrail at all
    # (empty allowlist + blocklist) and no eval cases.
    assert [f["rule"] for f in result["findings"]] == ["no-guardrail", "no-evals"]


def test_validate_reports_lint_findings_with_component_and_fix():
    spec = HarnessSpec(name="t")
    spec.context.compact_at = 8000  # == max_tokens: compaction never triggers
    spec.guardrails.allowed_tools = ["search_orders"]
    spec.guardrails.blocked = ["search_orders"]  # contradiction
    result = validate_spec_dict(spec.model_dump())
    assert result["valid"] is True  # parses fine; the problems are semantic
    by_rule = {f["rule"]: f for f in result["findings"]}
    assert by_rule["compact_at>=max_tokens"]["primitive"] == "Context Budget"
    assert by_rule["compact_at>=max_tokens"]["severity"] == "error"
    assert "compact_at" in by_rule["compact_at>=max_tokens"]["fix"]
    assert by_rule["allowed-and-blocked"]["primitive"] == "Guardrails"
    assert by_rule["allowed-and-blocked"]["severity"] == "error"


def test_validate_rejects_wrong_types_with_field_locations():
    result = validate_spec_dict({"name": "t", "context": {"max_tokens": "eight thousand"}})
    assert result["valid"] is False
    assert result["canonical_spec"] is None
    assert any(err["loc"] == ["context", "max_tokens"] for err in result["errors"])


def test_validate_fills_defaults_for_absent_primitives():
    # The studio sends a partial draft (only primitives on the canvas).
    result = validate_spec_dict({"name": "partial", "memory": {"store": "json"}})
    assert result["valid"] is True
    assert result["canonical_spec"]["memory"]["store"] == "json"
    assert result["canonical_spec"]["context"]["max_tokens"] == 8000


def test_http_health_and_components():
    assert client.get("/api/health").json()["status"] == "ok"
    payload = client.get("/api/components").json()
    assert payload["version"] == 1
    assert len(payload["components"]) == 6
    assert "gpt-4o-mini" in payload["known_models"]


def test_http_byoa_capabilities_matches_live_matrix():
    from harnesslab.byoa import CAPABILITY_MATRIX

    res = client.get("/api/byoa/capabilities")
    assert res.status_code == 200
    payload = res.json()
    assert payload["source"] == "byoa.CAPABILITY_MATRIX"
    assert payload["integration_level"] == CAPABILITY_MATRIX["integration_level"]
    assert payload["capabilities"] == CAPABILITY_MATRIX


def test_http_validate_round_trip():
    spec = HarnessSpec(name="http-test")
    spec.cost.max_usd_per_run = 0.0
    resp = client.post("/api/validate", json=spec.model_dump())
    assert resp.status_code == 200
    body = resp.json()
    assert body["valid"] is True
    assert any(f["rule"] == "cap<=0" for f in body["findings"])


def test_http_example_spec_is_the_support_agent():
    body = client.get("/api/spec/example").json()
    assert body["name"] == "support-agent"
    assert "delete_account" in body["guardrails"]["blocked"]
    assert len(body["evals"]) == 3


def test_cors_preflight_allows_put_and_delete_for_the_studio():
    """Milestone 5A regression: the dataset editor saves with PUT and
    the library deletes with DELETE. When those methods were missing
    from allow_methods, the browser's preflight failed with a bare
    "Failed to fetch" and no server-side error at all — the save
    silently never happened. A non-studio origin still gets nothing.
    """
    for method in ("PUT", "DELETE"):
        res = client.options(
            "/api/datasets/dataset_0123456789ab",
            headers={
                "Origin": "http://127.0.0.1:3100",
                "Access-Control-Request-Method": method,
            },
        )
        assert res.status_code == 200, (method, res.status_code)
        assert res.headers["access-control-allow-origin"] == "http://127.0.0.1:3100"
        assert method in res.headers["access-control-allow-methods"]
    res = client.options(
        "/api/datasets/dataset_0123456789ab",
        headers={
            "Origin": "http://example.com",
            "Access-Control-Request-Method": "PUT",
        },
    )
    assert "access-control-allow-origin" not in res.headers
