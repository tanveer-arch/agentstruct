/**
 * Run Studio — run history (Milestone 4).
 *
 * History comes from the server (GET /api/runs), which persists it in
 * ~/.agenstruct/traces/runs.json — it survives page reloads and server
 * restarts. Selecting a run loads its stored trace in the explorer.
 */
"use client";

import { useState } from "react";
import { EMPTY_RUN_HISTORY_FILTERS, filterRunHistory, type RunHistoryFilters } from "@/lib/run/history";
import { useRun } from "@/lib/run/store";
import { getRunHistoryViewState } from "@/lib/run/view-state";

const STATUS_DOT: Record<string, string> = {
  completed: "bg-aqua",
  failed: "bg-pink",
  timed_out: "bg-pink",
  cancelled: "bg-amber-300",
  running: "bg-aqua animate-pulse",
  queued: "bg-mist-faint",
};

const MODE_BADGE: Record<string, string> = {
  mock: "border-aqua/30 bg-aqua/10 text-aqua",
  live: "border-pink/30 bg-pink/10 text-pink",
  "dry-run-eval": "border-white/15 bg-white/5 text-mist-dim",
};

const FILTER_CONTROL = "mt-1 block w-full min-w-0 rounded-xl border border-line bg-ink px-3 py-2 text-sm text-mist [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua";

export function RunHistory() {
  const { state, selectRun } = useRun();
  const runs = state.history;
  const [filters, setFilters] = useState<RunHistoryFilters>(EMPTY_RUN_HISTORY_FILTERS);
  const { matchingCount, visibleRuns } = filterRunHistory(runs, filters);
  const hasFilters = filters.query.trim() !== "" || filters.mode !== "all" || filters.status !== "all";
    const viewState = getRunHistoryViewState({
    core: state.core,
    runs,
    visibleRuns,
  });
  const canClear = hasFilters || filters.query !== "";
  return (
    <section aria-labelledby="run-history-heading" className="rounded-3xl border border-line bg-panel/70 p-5 shadow-panel">
      <div className="flex items-center justify-between">
        <h2 id="run-history-heading" className="text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
          Run history
        </h2>
        {state.core === "online" && (
          <span className="text-xs text-mist-faint">{runs.length} run{runs.length === 1 ? "" : "s"}</span>
        )}
      </div>
      {viewState === "checking" || viewState === "offline" ? (
        <p className="mt-4 text-sm text-mist-dim">
          History lives on the Python core — start it to see past runs.
        </p>
      ) : viewState === "empty" ? (
        <p className="mt-4 text-sm leading-relaxed text-mist-dim">
          No runs yet. Your executions will appear here with their status,
          cost and trace — and stay here after a reload.
        </p>
      ) : (
        <>
          <div className="mt-4 space-y-3">
            <label className="block text-xs font-semibold text-mist-dim">
              Search runs
              <input
                type="search"
                value={filters.query}
                onChange={(event) => setFilters((current) => ({ ...current, query: event.target.value }))}
                placeholder="Run ID or harness name"
                className={FILTER_CONTROL}
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
              <label className="block min-w-0 text-xs font-semibold text-mist-dim">
                Mode
                <select
                  value={filters.mode}
                  onChange={(event) => setFilters((current) => ({ ...current, mode: event.target.value as RunHistoryFilters["mode"] }))}
                  className={FILTER_CONTROL}
                >
                  <option value="all">All modes</option>
                  <option value="mock">Mock</option>
                  <option value="live">Live</option>
                  <option value="dry-run-eval">Dry-run evaluation</option>
                </select>
              </label>
              <label className="block min-w-0 text-xs font-semibold text-mist-dim">
                Status
                <select
                  value={filters.status}
                  onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value as RunHistoryFilters["status"] }))}
                  className={FILTER_CONTROL}
                >
                  <option value="all">All statuses</option>
                  <option value="queued">Queued</option>
                  <option value="running">Running</option>
                  <option value="completed">Completed</option>
                  <option value="failed">Failed</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="timed_out">Timed out</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className="text-xs text-mist-dim">
                Showing {visibleRuns.length} of {matchingCount} {hasFilters ? "matches" : "runs"}
                {hasFilters && ` · ${runs.length} total`}
              </p>
              <button
                type="button"
                disabled={!canClear}
                onClick={() => setFilters(EMPTY_RUN_HISTORY_FILTERS)}
                className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold text-mist-dim hover:border-aqua/40 hover:text-mist focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua disabled:cursor-not-allowed disabled:opacity-50"
              >
                Clear filters
              </button>
            </div>
          </div>
          {viewState === "no-matches" ? (
            <p className="mt-4 text-sm leading-relaxed text-mist-dim">
              No runs match these filters. Try a different search or clear the filters.
            </p>
          ) : (
            <ul className="mt-4 space-y-2">
              {visibleRuns.map((run) => {
                const selected = state.selectedRunId === run.run_id;
                return (
                  <li key={run.run_id}>
                    <button
                      type="button"
                      onClick={() => void selectRun(run.run_id)}
                      aria-current={selected ? "true" : undefined}
                      className={`block w-full min-w-0 rounded-2xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua ${
                        selected
                          ? "border-aqua/50 bg-aqua/10"
                          : "border-line bg-white/[0.02] hover:border-aqua/30"
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[run.status] ?? "bg-mist-faint"}`}
                            aria-hidden
                          />
                          <span className="truncate text-sm font-semibold text-mist">
                            {run.harness_name}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${MODE_BADGE[run.mode] ?? MODE_BADGE.mock}`}
                        >
                          {run.mode}
                        </span>
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-mist-dim">
                        <span className="min-w-0 break-all font-mono">{run.run_id}</span>
                        <span>{run.status}</span>
                        <span>
                          {new Date(run.created_at).toLocaleString()}
                        </span>
                        {run.duration_ms != null && <span>{run.duration_ms} ms</span>}
                        {run.cost_usd != null && <span>${run.cost_usd.toFixed(4)}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
