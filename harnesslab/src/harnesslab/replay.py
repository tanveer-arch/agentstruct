"""Deterministic trace replay (Milestone 5B-1, PRD §5.19, F18).

Read-only validation + normalization of stored JSONL traces. This
module never executes anything: no model calls, no tool invocations,
no subprocesses, no writes to the trace store. It turns the exact
bytes the runtime wrote into a playback-ready event sequence, and
reports honestly when the stored trace is incomplete or malformed.

Playback contract
------------------
- The stored file is the authority. Events are replayed in timestamp
  order (stable: ties keep stored order), never in a re-invented
  order. Each replayed event carries ``_line`` (its 1-based line in
  the stored file) and ``_offset_ms`` (milliseconds from the earliest
  recorded timestamp), so the UI can always show where an event came
  from.
- A line that is not a JSON object, or an object without an ``event``
  type, is an invalid line: it is reported (line number + raw text +
  reason) and excluded, and the replay is flagged incomplete. Valid
  events are still playable — partial recovery is safe because the
  invalid lines carry no event data at all.
- An event without a usable timestamp (no numeric ``t`` and no
  parseable ISO ``ts``) keeps its stored position but gets
  ``_offset_ms: None``. If no event has a timestamp, playback timing
  is unavailable: the UI must fall back to manual stepping and say
  so, never invent timestamps.
- Nothing here mutates the input: events are copied before the
  ``_line``/``_offset_ms`` annotations are added, and the raw text is
  returned untouched (its sha256 is the integrity fingerprint).
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime


@dataclass
class InvalidLine:
    """One stored line that could not be parsed into a trace event."""

    line: int  # 1-based line number in the stored file
    raw: str  # the line itself, truncated for payload safety
    error: str

    def to_dict(self) -> dict:
        return {"line": self.line, "raw": self.raw, "error": self.error}


@dataclass
class ReplayTrace:
    """A validated, playback-ready view of one stored JSONL trace."""

    sha256: str  # sha256 of the exact stored bytes
    raw: str  # the stored file, byte-for-byte
    events: list[dict] = field(default_factory=list)
    invalid_lines: list[InvalidLine] = field(default_factory=list)
    total_lines: int = 0  # non-blank lines in the stored file
    missing_timestamps: int = 0
    out_of_order: int = 0  # adjacent inversions in stored order
    reordered: bool = False  # playback order differs from stored order
    timing_available: bool = False
    duration_ms: int | None = None
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "sha256": self.sha256,
            "raw": self.raw,
            "events": self.events,
            "invalid_lines": [item.to_dict() for item in self.invalid_lines],
            "total_lines": self.total_lines,
            "valid_events": len(self.events),
            "missing_timestamps": self.missing_timestamps,
            "out_of_order": self.out_of_order,
            "reordered": self.reordered,
            "timing_available": self.timing_available,
            "duration_ms": self.duration_ms,
            "warnings": self.warnings,
        }


def _event_timestamp(event: dict) -> float | None:
    """Usable timestamp for an event: numeric ``t`` first, else an
    ISO ``ts``. Returns None when neither is usable — the caller
    counts it as a missing timestamp, it never invents one."""
    t = event.get("t")
    if isinstance(t, (int, float)) and not isinstance(t, bool):
        return float(t)
    ts = event.get("ts")
    if isinstance(ts, str) and ts:
        try:
            return datetime.fromisoformat(ts).timestamp()
        except ValueError:
            return None
    return None


def validate_trace_text(raw: str) -> ReplayTrace:
    """Parse + validate stored JSONL text into a playback-ready trace.

    Pure function: no I/O, no mutation of the input. The returned
    ``events`` are in playback order (stable timestamp order) with
    ``_line`` and ``_offset_ms`` annotations; ``raw`` is untouched.
    """
    sha = hashlib.sha256(raw.encode()).hexdigest()
    parsed: list[tuple[int, dict]] = []  # (1-based line, event)
    invalid: list[InvalidLine] = []

    for lineno, line in enumerate(raw.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            value = json.loads(line)
        except json.JSONDecodeError as exc:
            invalid.append(InvalidLine(
                line=lineno, raw=line[:500],
                error=f"invalid JSON: {exc.msg}",
            ))
            continue
        if not isinstance(value, dict):
            invalid.append(InvalidLine(
                line=lineno, raw=line[:500],
                error="not a JSON object",
            ))
            continue
        if not isinstance(value.get("event"), str) or not value["event"]:
            invalid.append(InvalidLine(
                line=lineno, raw=line[:500],
                error="missing event type",
            ))
            continue
        parsed.append((lineno, value))

    # Stable timestamp order: ties and timestamp-less events keep
    # stored order (Python's sort is stable). Timestamp-less events
    # sort last (infinite key) so they never jump ahead of timed ones.
    timestamps = [_event_timestamp(ev) for _, ev in parsed]
    missing = sum(1 for ts in timestamps if ts is None)
    # Adjacent inversions in stored order — the honest "out of order"
    # count. A single late event counts once; a fully reversed file
    # counts once per inversion.
    out_of_order = 0
    prev: float | None = None
    for ts in timestamps:
        if ts is not None and prev is not None and ts < prev:
            out_of_order += 1
        if ts is not None:
            prev = ts

    ordered = sorted(
        range(len(parsed)),
        key=lambda i: (timestamps[i] if timestamps[i] is not None else float("inf"), i),
    )
    reordered = [parsed[i][0] for i in ordered] != [line for line, _ in parsed]

    usable = [ts for ts in timestamps if ts is not None]
    timing_available = len(usable) > 0
    t0 = min(usable) if usable else None
    events: list[dict] = []
    for i in ordered:
        lineno, event = parsed[i]
        ts = timestamps[i]
        annotated = dict(event)
        annotated["_line"] = lineno
        annotated["_offset_ms"] = (
            int(round((ts - t0) * 1000)) if ts is not None and t0 is not None else None
        )
        events.append(annotated)
    duration_ms = None
    if usable and t0 is not None:
        duration_ms = int(round((max(usable) - t0) * 1000))

    warnings: list[str] = []
    if not parsed:
        warnings.append("Trace is empty — no events to replay.")
    if invalid:
        warnings.append(
            f"Replay is incomplete: {len(invalid)} stored line(s) could "
            "not be parsed into events and were excluded."
        )
    if missing:
        warnings.append(
            f"{missing} event(s) have no usable timestamp — playback "
            "timing is unavailable for them; use manual stepping."
        )
    if reordered:
        warnings.append(
            "Events are out of order in the stored file — replayed in "
            "timestamp order; the raw view keeps the stored order."
        )

    return ReplayTrace(
        sha256=sha,
        raw=raw,
        events=events,
        invalid_lines=invalid,
        total_lines=len(parsed) + len(invalid),
        missing_timestamps=missing,
        out_of_order=out_of_order,
        reordered=reordered,
        timing_available=timing_available,
        duration_ms=duration_ms,
        warnings=warnings,
    )


def build_replay_trace(raw) -> dict:
    """Validated replay payload for one stored trace (JSON-ready)."""
    return validate_trace_text(raw).to_dict()
