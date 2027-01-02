"""Import of an exported harness.yaml (PRD §5.14): round trip + refusals."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import pytest
import yaml
from fastapi.testclient import TestClient
from pydantic import ValidationError

from harnesslab import spec_import
from harnesslab.package import build_package
from harnesslab.primitives import (
    CURRENT_SCHEMA_VERSION,
    HarnessSpec,
    Verification,
    load_harness_spec,
)
from harnesslab.server import app, example_spec_dict
from harnesslab.spec_import import SpecImportError, load_harness_yaml

client = TestClient(app)


def exported_yaml(spec: HarnessSpec) -> str:
    return next(f.content for f in build_package(spec).files if f.path == "harness.yaml")


def import_api(text: object) -> dict:
    response = client.post("/api/spec/import", json={"yaml": text})
    assert response.status_code == 200
    return response.json()


def test_support_agent_round_trip_is_identical():
    spec = load_harness_spec(example_spec_dict())
    text = exported_yaml(spec)

    result = import_api(text)
    assert result["valid"] is True
    assert result["errors"] == []
    assert result["canonical_spec"] == spec.model_dump()

    # Exporting what was imported gives the same file and the same fingerprint.
    again = load_harness_spec(result["canonical_spec"])
    assert exported_yaml(again) == text
    assert build_package(again).manifest()["spec_hash"] == build_package(spec).manifest()["spec_hash"]


def test_round_trip_keeps_values_yaml_could_misread():
    spec = HarnessSpec(
        name="no", model="1.0",
        verification=Verification(
            enabled=True, must_contain=["yes", "null", "2026-01-01", "₹ 500", "a: b # c", "two\nlines"]),
    )
    assert load_harness_yaml(exported_yaml(spec)) == spec


def test_import_returns_the_same_result_as_validate():
    spec = example_spec_dict()
    assert import_api(yaml.safe_dump(spec)) == client.post("/api/validate", json=spec).json()


@pytest.mark.parametrize("version", ["", "schema_version: '1.0'\n"])
def test_older_specs_are_migrated(version):
    result = import_api(f"{version}name: old\nguardrails:\n  blocked: [delete_account]\n")
    assert result["valid"] is True
    assert result["canonical_spec"]["schema_version"] == CURRENT_SCHEMA_VERSION
    assert result["canonical_spec"]["guardrails"]["blocked"] == ["delete_account"]


@pytest.mark.parametrize(("text", "message"), [
    ("name: x\nschema_version: '2.0'\n", "newer than this build supports"),
    ("name: x\nschema_version: '0.5'\n", "no migration path from schema_version 0.5"),
    ("name: x\nschema_version: latest\n", "malformed schema_version"),
    ("name: x\nschema_version: 1.1\n", "schema_version must be in quotes"),
    ("name: x\nmemory: [unclosed\n", "Line 3, column 1: not valid YAML"),
    ("name: x\nmemory:\n\tstore: json\n", "Line 3, column 1: not valid YAML"),
    ("name: \x07\n", "Not valid YAML"),
    ("- a\n- list\n", "must contain the fields of a harness, not a list"),
    ("just text", "must contain the fields of a harness, not a str"),
    ("'{\"name\": \"x\"}'", "must contain the fields of a harness, not a str"),
    ("", "The file is empty"),
    ("# only a comment\n", "The file is empty"),
    ("name: a\n---\nname: b\n", "Line 2, column 1: not valid YAML (but found another document)"),
    ("name: !!python/object/apply:os.getcwd []\n", "could not determine a constructor"),
    ("name: x\ncost:\n  max_usd_per_run: .inf\n", "Numbers must be finite"),
    ("a: &a [x]\nb: *a\n", "Line 2: YAML aliases"),
    ("[" * 20_000, "nested too deeply"),
])
def test_unreadable_files_are_refused_with_a_reason(text, message):
    result = import_api(text)
    assert result["valid"] is False
    assert result["canonical_spec"] is None
    [error] = result["errors"]
    assert error["loc"] == []
    assert message in error["msg"]


def test_every_invalid_field_is_reported_with_its_location():
    result = import_api("name: x\nsurprise: 1\nmemory:\n  forget: 3\ncontext:\n  max_tokens: many\n")
    assert result["valid"] is False
    assert [e["loc"] for e in result["errors"]] == [["memory", "forget"], ["context", "max_tokens"], ["surprise"]]
    unknown = "Unknown field. Check the spelling, or remove it."
    assert [e["msg"] == unknown for e in result["errors"]] == [True, False, True]


def test_missing_name_is_reported():
    assert [e["loc"] for e in import_api("model: mock\n")["errors"]] == [["name"]]


@pytest.mark.parametrize("payload", [{}, {"yaml": None}, {"yaml": ["name: x"]}])
def test_missing_text_is_refused(payload):
    response = client.post("/api/spec/import", json=payload)
    assert response.status_code == 200
    assert response.json()["valid"] is False


def test_size_limit_counts_bytes(monkeypatch):
    text = "name: ₹₹\n"
    monkeypatch.setattr(spec_import, "MAX_SPEC_BYTES", len(text.encode("utf-8")))
    assert load_harness_yaml(text).name == "₹₹"
    monkeypatch.setattr(spec_import, "MAX_SPEC_BYTES", len(text.encode("utf-8")) - 1)
    with pytest.raises(SpecImportError, match="too large"):
        load_harness_yaml(text)


def test_loading_goes_through_load_harness_spec(monkeypatch):
    seen = []
    monkeypatch.setattr(spec_import, "load_harness_spec", lambda data: seen.append(data) or load_harness_spec(data))
    load_harness_yaml("name: x\n")
    assert seen == [{"name": "x"}]


def test_schema_errors_keep_their_type():
    with pytest.raises(ValidationError, match="surprise"):
        load_harness_yaml("name: x\nsurprise: 1\n")
