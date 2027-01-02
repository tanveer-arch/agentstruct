import type { RunMode, RunRecord, RunStatus } from "./types";

export const RUN_HISTORY_LIMIT = 12;

export type RunHistoryFilters = {
  query: string;
  mode: RunMode | "all";
  status: RunStatus | "all";
};

export const EMPTY_RUN_HISTORY_FILTERS: RunHistoryFilters = {
  query: "",
  mode: "all",
  status: "all",
};

/** Filter the full server history before limiting the display. Keep its
 * original order and records, including unavailable metrics. */
export function filterRunHistory(
  runs: readonly RunRecord[],
  filters: RunHistoryFilters,
): { matchingCount: number; visibleRuns: RunRecord[] } {
  const query = filters.query.trim().toLowerCase();
  const matches = runs.filter((run) => (
    (!query || run.run_id.toLowerCase().includes(query) ||
      run.harness_name.toLowerCase().includes(query)) &&
    (filters.mode === "all" || run.mode === filters.mode) &&
    (filters.status === "all" || run.status === filters.status)
  ));
  return {
    matchingCount: matches.length,
    visibleRuns: matches.slice(0, RUN_HISTORY_LIMIT),
  };
}
