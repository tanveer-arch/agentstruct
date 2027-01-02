import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_RUN_HISTORY_FILTERS, filterRunHistory, RUN_HISTORY_LIMIT } from "./history";
import type { RunRecord, RunStatus } from "./types";

function record(run_id: string, extra: Partial<RunRecord> = {}): RunRecord {
  return {
    run_id,
    harness_name: "Support Agent",
    package: "support_agent",
    spec_hash: "fixture",
    exporter_version: "fixture",
    mode: "mock",
    status: "completed",
    prompt: "fixture prompt",
    created_at: "2026-01-01T00:00:00Z",
    started_at: null,
    finished_at: null,
    duration_ms: null,
    cost_usd: null,
    prompt_tokens: null,
    completion_tokens: null,
    total_tokens: null,
    exit_code: null,
    error: null,
    output_lines: [],
    eval_results: [],
    mock: true,
    trace_file: null,
    ...extra,
  };
}

const oldRun = record("ABC-older", { harness_name: "Older Harness", mode: "dry-run-eval", status: "failed" });
const history = Object.freeze([
  ...Array.from({ length: 15 }, (_, i) => Object.freeze(record(`recent-${i}`))),
  Object.freeze(oldRun),
]);

test("unfiltered history preserves ordering and caps the displayed rows", () => {
  const { matchingCount, visibleRuns } = filterRunHistory(history, EMPTY_RUN_HISTORY_FILTERS);
  assert.equal(matchingCount, 16);
  assert.equal(visibleRuns.length, RUN_HISTORY_LIMIT);
  assert.deepEqual(visibleRuns, history.slice(0, RUN_HISTORY_LIMIT));
});

test("search reaches older rows beyond the cap by case-insensitive ID or harness name", () => {
  for (const query of [" abc-OL ", "OLDER harNess"]) {
    const result = filterRunHistory(history, { ...EMPTY_RUN_HISTORY_FILTERS, query });
    assert.equal(result.matchingCount, 1);
    assert.deepEqual(result.visibleRuns, [oldRun]);
  }
});

test("whitespace is equivalent to an empty search and matches are counted before the cap", () => {
  assert.deepEqual(
    filterRunHistory(history, { ...EMPTY_RUN_HISTORY_FILTERS, query: "   " }),
    filterRunHistory(history, EMPTY_RUN_HISTORY_FILTERS),
  );
  const result = filterRunHistory(history, { ...EMPTY_RUN_HISTORY_FILTERS, mode: "mock" });
  assert.equal(result.matchingCount, 15);
  assert.deepEqual(result.visibleRuns, history.slice(0, RUN_HISTORY_LIMIT));
});

test("mode, status and search intersect and no match returns an empty list", () => {
  const filters = { query: "older", mode: "dry-run-eval", status: "failed" } as const;
  assert.deepEqual(filterRunHistory(history, filters).visibleRuns, [oldRun]);
  for (const mismatch of [{ mode: "live" }, { status: "completed" }, { query: "missing" }] as const) {
    assert.deepEqual(filterRunHistory(history, { ...filters, ...mismatch }), {
      matchingCount: 0,
      visibleRuns: [],
    });
  }
});

test("every status matches exactly and empty source remains empty", () => {
  const statuses: RunStatus[] = ["queued", "running", "completed", "failed", "cancelled", "timed_out"];
  const records = statuses.map((status) => record(status, { status }));
  for (const status of statuses) {
    const { visibleRuns } = filterRunHistory(records, { ...EMPTY_RUN_HISTORY_FILTERS, status });
    assert.equal(visibleRuns.length, 1);
    assert.equal(visibleRuns[0].status, status);
  }
  assert.deepEqual(filterRunHistory([], EMPTY_RUN_HISTORY_FILTERS), { matchingCount: 0, visibleRuns: [] });
});

test("filtering preserves record identity, unavailable metrics, and the original history on reset", () => {
  const before = JSON.stringify(history);
  const result = filterRunHistory(history, { ...EMPTY_RUN_HISTORY_FILTERS, query: "older" });
  assert.equal(result.visibleRuns[0], oldRun);
  assert.equal(result.visibleRuns[0].duration_ms, null);
  assert.equal(result.visibleRuns[0].cost_usd, null);
  assert.equal(result.visibleRuns[0].total_tokens, null);
  assert.deepEqual(filterRunHistory(history, EMPTY_RUN_HISTORY_FILTERS).visibleRuns, history.slice(0, RUN_HISTORY_LIMIT));
  assert.equal(JSON.stringify(history), before);
});
