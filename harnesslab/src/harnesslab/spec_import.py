"""Import an exported ``harness.yaml`` (PRD §5.14, "Import supported
HarnessSpec files").

This module only turns YAML text into plain data. Migration, defaults and
validation stay in ``load_harness_spec``, so an imported spec is held to
exactly the same rules as any other. It is separate from ``primitives.py``
because that file is copied into every generated package.
"""
from __future__ import annotations

import json

import yaml

from .primitives import HarnessSpec, load_harness_spec

MAX_SPEC_BYTES = 1_000_000


class SpecImportError(ValueError):
    """The file is not a harness.yaml this build can read."""


class _SpecLoader(yaml.SafeLoader):
    """SafeLoader without aliases.

    The exporter never writes them, and a few nested ones can make a tiny
    file expand to gigabytes once the spec is serialized.
    """

    def compose_node(self, parent, index):
        if self.check_event(yaml.events.AliasEvent):
            line = self.peek_event().start_mark.line + 1
            raise SpecImportError(
                f"Line {line}: YAML aliases (*name) are not supported. "
                "Write the value out instead.")
        return super().compose_node(parent, index)


def load_harness_yaml(text: str) -> HarnessSpec:
    """Parse harness.yaml text and load it through ``load_harness_spec``.

    Raises ``ValueError`` with a message that can be shown to the user. For
    schema errors that is pydantic's ``ValidationError``, which has the
    location of each problem.
    """
    if len(text.encode("utf-8", "replace")) > MAX_SPEC_BYTES:
        raise SpecImportError(
            f"The file is too large. The limit is {MAX_SPEC_BYTES:,} bytes.")
    try:
        data = yaml.load(text, Loader=_SpecLoader)
    except yaml.MarkedYAMLError as exc:
        mark = exc.problem_mark or exc.context_mark
        where = f"Line {mark.line + 1}, column {mark.column + 1}: " if mark else ""
        raise SpecImportError(
            f"{where}not valid YAML ({exc.problem or exc.context}).") from exc
    except yaml.YAMLError as exc:
        raise SpecImportError(f"Not valid YAML ({exc}).") from exc
    except RecursionError as exc:
        raise SpecImportError("The file is nested too deeply.") from exc

    if data is None:
        raise SpecImportError("The file is empty.")
    if not isinstance(data, dict):
        # Checked here because load_harness_spec would parse a string as JSON.
        raise SpecImportError(
            f"The file must contain the fields of a harness, not a {type(data).__name__}.")
    version = data.get("schema_version")
    if version is not None and not isinstance(version, str):
        # Without quotes YAML reads a number, and then 1.10 would become 1.1.
        raise SpecImportError(
            "schema_version must be in quotes, for example schema_version: '1.1'.")

    spec = load_harness_spec(data)
    try:
        json.dumps(spec.model_dump(), allow_nan=False)
    except ValueError as exc:
        # JSON has no infinity, so the studio would receive null instead.
        raise SpecImportError("Numbers must be finite: .inf and .nan are not supported.") from exc
    return spec
