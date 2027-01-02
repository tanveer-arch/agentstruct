import assert from "node:assert/strict";
import { test } from "vitest";
import { getRunHistoryViewState } from "./view-state";
import type { RunRecord } from "./types";

const run = {
  run_id: "test-run",
} as RunRecord;

test("checking core takes precedence over empty history", () => {
  assert.equal(
    getRunHistoryViewState({ core: "checking", runs: [], visibleRuns: [] }),
    "checking",
  );
});

test("offline core takes precedence over empty history", () => {
  assert.equal(
    getRunHistoryViewState({ core: "offline", runs: [], visibleRuns: [] }),
    "offline",
  );
});

test("online core with no runs is empty", () => {
  assert.equal(
    getRunHistoryViewState({ core: "online", runs: [], visibleRuns: [] }),
    "empty",
  );
});

test("online core with runs and visible results is populated", () => {
  assert.equal(
    getRunHistoryViewState({ core: "online", runs: [run], visibleRuns: [run] }),
    "populated",
  );
});

test("online core with runs but no visible results has no matches", () => {
  assert.equal(
    getRunHistoryViewState({ core: "online", runs: [run], visibleRuns: [] }),
    "no-matches",
  );
});
