/**
 * Evaluation Studio — Evaluation Setup + Evaluation History
 * (Milestone 5A, PRD §5.18, F17).
 *
 * Setup selects a built harness (never a draft), a dataset version
 * and an execution mode, shows the exact summary before anything
 * runs, and starts the evaluation on the Python core. History is the
 * server's persisted record — it survives reloads and restarts.
 */
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { FlaskConical, Hammer, Play, Search } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useEvaluate } from "@/lib/evaluate/store";
import {
  EMPTY_HISTORY_FILTERS,
  deriveHistoryFilterOptions,
  filterEvaluations,
  hasActiveHistoryFilters,
  type EvaluationHistoryFilters,
} from "@/lib/evaluate/historyFilter";
import { providerForModel, type ProvidersStatus } from "@/lib/run/types";
import {
  EVAL_MODE_DESCRIPTIONS,
  EVAL_MODE_LABELS,
  evalStatusTone,
  formatUsd,
  shortHash,
  type EvalMode,
} from "@/lib/evaluate/types";
import { cn } from "@/lib/utils";

const MODES: EvalMode[] = ["dry-run", "mock", "live"];

function BuiltHarnessCard() {
  const { state } = useEvaluate();
  const build = state.build;
  if (!build) {
    return (
      <div className="rounded-2xl border border-line bg-white/[0.02] px-4 py-3.5">
        <p className="text-sm font-semibold text-mist">No successful build yet</p>
        <p className="mt-1 text-xs leading-relaxed text-mist-dim">
          Evaluations run against a built harness, never a draft. Build
          the harness in the Build Studio first.
        </p>
        <Link
          href="/studio/build"
          className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-aqua hover:text-mist"
        >
          <Hammer className="h-3.5 w-3.5" aria-hidden /> Open Build Studio
        </Link>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-line bg-white/[0.02] px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-mist">{build.manifest.package}</span>
        <Badge tone={state.buildOutdated ? "pink" : "aqua"}>
          {state.buildOutdated ? "Build outdated" : "Current build"}
        </Badge>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <dt className="text-mist-faint">Harness</dt>
        <dd className="text-right font-mono text-mist-dim">{build.builtSpec.name as string}</dd>
        <dt className="text-mist-faint">Spec fingerprint</dt>
        <dd className="text-right font-mono text-mist-dim">{shortHash(build.manifest.spec_hash)}</dd>
        <dt className="text-mist-faint">Exporter</dt>
        <dd className="text-right font-mono text-mist-dim">v{build.manifest.exporter_version}</dd>
        <dt className="text-mist-faint">Built</dt>
        <dd className="text-right text-mist-dim">
          {new Date(build.manifest.built_at).toLocaleString()}
        </dd>
      </dl>
      {state.buildOutdated && (
        <p className="mt-2 text-xs leading-relaxed text-pink">
          The draft changed since this build — rebuild in the Build
          Studio before evaluating. The old build is preserved, never
          silently replaced.
        </p>
      )}
    </div>
  );
}

function ProviderStatus({ providers, model }: { providers: ProvidersStatus | null; model: string }) {
  if (!providers) {
    return <p className="text-xs text-mist-dim">Provider status unavailable — is the core online?</p>;
  }
  const key = providerForModel(model);
  const info = providers[key];
  if (!info) return null;
  return (
    <p className="text-xs leading-relaxed text-mist-dim">
      {info.label}:{" "}
      {info.configured ? (
        <span className="font-semibold text-aqua">configured</span>
      ) : (
        <span className="font-semibold text-pink">
          not configured — set {info.env_vars[0]} in the core service&apos;s environment
        </span>
      )}{" "}
      for model <span className="font-mono">{model}</span>.
    </p>
  );
}

export function EvaluationSetup() {
  const { state, dispatch, startEvaluation, cancelActiveEvaluation } = useEvaluate();
  const active = state.activeEvaluation;
  const running =
    active !== null && !["completed", "failed", "cancelled", "timed_out"].includes(active.status);
  const setupDataset = state.datasets.find((d) => d.id === state.setupDatasetId) ?? null;
  const model = (state.build?.builtSpec.model as string | undefined) ?? "gpt-4o-mini";

  return (
    <section className="rounded-3xl border border-line bg-panel/70 p-5 shadow-panel">
      <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
        <FlaskConical className="h-4 w-4 text-aqua" aria-hidden />
        Evaluation setup
      </h2>

      <div className="mt-4">
        <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-mist-faint">
          Built harness
        </p>
        <BuiltHarnessCard />
      </div>

      <div className="mt-4">
        <label className="mb-1 block text-xs font-semibold uppercase tracking-[0.12em] text-mist-faint" htmlFor="eval-dataset">
          Dataset
        </label>
        <select
          id="eval-dataset"
          value={state.setupDatasetId ?? ""}
          onChange={(e) =>
            dispatch({ type: "setup-dataset", datasetId: e.target.value || null })
          }
          className="w-full rounded-xl border border-line-soft bg-ink/60 px-3 py-2.5 text-sm text-mist focus:border-aqua/50 focus:outline-none"
        >
          <option value="">Select a dataset…</option>
          {state.datasets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} — {d.case_count} case{d.case_count === 1 ? "" : "s"} · v{d.version}
            </option>
          ))}
        </select>
        {setupDataset && (
          <p className="mt-1.5 text-xs leading-relaxed text-mist-dim">
            {setupDataset.description || "No description."}{" "}
            <span className="font-mono">fingerprint {shortHash(setupDataset.fingerprint)}</span> ·{" "}
            <button
              type="button"
              className="font-semibold text-aqua hover:text-mist"
              onClick={() => {
                dispatch({ type: "tab", tab: "datasets" });
              }}
            >
              Inspect in the Datasets tab
            </button>
          </p>
        )}
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-mist-faint">
          Execution mode
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Execution mode">
          {MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={state.mode === mode}
              onClick={() => dispatch({ type: "mode", mode })}
              className={cn(
                "rounded-2xl border px-3.5 py-3 text-left transition-colors",
                state.mode === mode
                  ? mode === "live"
                    ? "border-pink/50 bg-pink/10"
                    : "border-aqua/50 bg-aqua/10"
                  : "border-line bg-white/[0.02] hover:border-aqua/30",
              )}
            >
              <span className="block text-sm font-semibold text-mist">{EVAL_MODE_LABELS[mode]}</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-mist-dim">
                {EVAL_MODE_DESCRIPTIONS[mode]}
              </span>
            </button>
          ))}
        </div>
        {state.mode === "live" && (
          <div className="mt-3 rounded-2xl border border-pink/30 bg-pink/10 px-4 py-3">
            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-mist">
              <input
                type="checkbox"
                checked={state.liveAck}
                onChange={(e) => dispatch({ type: "live-ack", value: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-[#ff81d1]"
              />
              <span>
                I understand this calls a real provider and can consume API
                credits. The provider key lives in the core service&apos;s
                environment — it is never sent to the browser.
              </span>
            </label>
            <div className="mt-2">
              <ProviderStatus providers={state.providers} model={model} />
            </div>
          </div>
        )}
        {state.mode !== "live" && (
          <div className="mt-2">
            <ProviderStatus providers={state.providers} model={model} />
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="text-xs text-mist-dim" htmlFor="eval-timeout">
          Timeout (s)
        </label>
        <input
          id="eval-timeout"
          type="number"
          min={5}
          max={600}
          step={30}
          value={state.timeoutS}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isFinite(value)) dispatch({ type: "timeout", value });
          }}
          className="w-24 rounded-xl border border-line-soft bg-ink/60 px-2.5 py-2 font-mono text-xs text-mist focus:border-aqua/50 focus:outline-none"
        />
        <span className="text-xs text-mist-faint">5–600 s, default 300 s.</span>
      </div>

      {setupDataset && state.build && !state.buildOutdated && (
        <div className="mt-4 rounded-2xl border border-line bg-white/[0.02] px-4 py-3 text-xs leading-relaxed text-mist-dim">
          <span className="font-semibold text-mist">Summary: </span>
          evaluate <span className="font-mono text-mist">{state.build.manifest.package}</span>{" "}
          ({shortHash(state.build.manifest.spec_hash)}) against{" "}
          <span className="font-semibold text-mist">{setupDataset.name}</span> v
          {setupDataset.version} ({setupDataset.case_count} case
          {setupDataset.case_count === 1 ? "" : "s"}) in{" "}
          <span className="font-semibold text-mist">{EVAL_MODE_LABELS[state.mode]}</span> mode.
          {state.mode === "dry-run" &&
            " No model call is made; costs are estimates and this is not a model-quality score."}
          {state.mode === "mock" &&
            " Canned answers, $0 — this exercises the real harness and evaluator, but it is not a benchmark."}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="md"
          disabled={
            state.starting ||
            running ||
            state.core !== "online" ||
            !state.build ||
            state.buildOutdated ||
            !setupDataset
          }
          onClick={() => void startEvaluation()}
          title={
            state.core !== "online"
              ? "Start the Python core first: harnesslab serve"
              : !state.build
                ? "Build the harness in the Build Studio first"
                : state.buildOutdated
                  ? "Rebuild the harness first — the draft changed"
                  : !setupDataset
                    ? "Select a dataset first"
                    : "Run the evaluation on the Python core"
          }
        >
          <Play size={15} /> {state.starting ? "Starting…" : "Run evaluation"}
        </Button>
        {running && (
          <Button variant="ghost" size="md" onClick={() => void cancelActiveEvaluation()}>
            Cancel
          </Button>
        )}
        {active && (
          <span className="flex items-center gap-2 text-xs text-mist-dim">
            <Badge tone={active.status === "completed" ? "aqua" : active.status === "failed" ? "pink" : "neutral"}>
              {active.status}
            </Badge>
            {active.results.length} / {active.cases.length} cases
            {active.metrics?.total
              ? ` · ${active.metrics.passed} passed`
              : ""}
          </span>
        )}
      </div>

      {running && active && (
        <div className="mt-4">
          <div className="h-2 overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-aqua transition-all duration-500"
              style={{
                width: `${active.cases.length ? Math.round((active.results.length / active.cases.length) * 100) : 0}%`,
              }}
            />
          </div>
          <p className="mt-1.5 text-xs text-mist-faint">
            {active.results.length} of {active.cases.length} cases reported so
            far — results stream in as each case completes.
          </p>
        </div>
      )}
    </section>
  );
}

const historySelectClass =
  "w-full rounded-xl border border-line-soft bg-ink/60 px-2.5 py-2 text-xs text-mist focus:border-aqua/50 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua";
const historyLabelClass =
  "mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mist-faint";

export function EvaluationHistory() {
  const { state, selectEvaluation, dispatch } = useEvaluate();
  const evaluations = state.evaluations;
  const [filters, setFilters] = useState<EvaluationHistoryFilters>(EMPTY_HISTORY_FILTERS);

  const options = useMemo(() => deriveHistoryFilterOptions(evaluations), [evaluations]);
  const active = hasActiveHistoryFilters(filters);
  const filtered = useMemo(
    () => filterEvaluations(evaluations, filters),
    [evaluations, filters],
  );
  const visible = active ? filtered : evaluations.slice(0, 12);

  const clearFilters = () => setFilters(EMPTY_HISTORY_FILTERS);

  return (
    <section className="rounded-3xl border border-line bg-panel/70 p-5 shadow-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
          Evaluation history
        </h2>
        <span
          className="text-xs text-mist-faint"
          aria-live="polite"
          aria-atomic="true"
        >
          {state.core === "online" && evaluations.length > 0 && active
            ? `${filtered.length} of ${evaluations.length} run${evaluations.length === 1 ? "" : "s"}`
            : `${evaluations.length} run${evaluations.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {state.core !== "online" ? (
        <p className="mt-4 text-sm text-mist-dim">
          History lives on the Python core — start it to see past evaluations.
        </p>
      ) : evaluations.length === 0 ? (
        <p className="mt-4 text-sm leading-relaxed text-mist-dim">
          No evaluations yet. Run one from the setup panel — results persist
          here across reloads and restarts, and editing a dataset never
          changes a completed record.
        </p>
      ) : (
        <>
          <div
            role="search"
            aria-label="Filter evaluation history"
            className="mt-4 space-y-2.5"
          >
            <div className="relative">
              <label htmlFor="eval-history-search" className="sr-only">
                Search evaluation history
              </label>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-faint"
                aria-hidden
              />
              <input
                id="eval-history-search"
                type="search"
                value={filters.query}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, query: e.target.value }))
                }
                placeholder="Search harness, dataset, id, model…"
                className="w-full rounded-xl border border-line-soft bg-ink/60 px-3 py-2 pl-9 text-sm text-mist placeholder:text-mist-faint focus:border-aqua/50 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua"
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="eval-history-dataset" className={historyLabelClass}>
                  Dataset
                </label>
                <select
                  id="eval-history-dataset"
                  value={filters.dataset}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, dataset: e.target.value }))
                  }
                  className={historySelectClass}
                >
                  <option value="">All datasets</option>
                  {options.datasets.map((dataset) => (
                    <option key={dataset} value={dataset}>
                      {dataset}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="eval-history-harness" className={historyLabelClass}>
                  Harness
                </label>
                <select
                  id="eval-history-harness"
                  value={filters.harness}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, harness: e.target.value }))
                  }
                  className={historySelectClass}
                >
                  <option value="">All harnesses</option>
                  {options.harnesses.map((harness) => (
                    <option key={harness} value={harness}>
                      {harness}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="eval-history-mode" className={historyLabelClass}>
                  Mode
                </label>
                <select
                  id="eval-history-mode"
                  value={filters.mode}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, mode: e.target.value }))
                  }
                  className={historySelectClass}
                >
                  <option value="">All modes</option>
                  {options.modes.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="eval-history-status" className={historyLabelClass}>
                  Status
                </label>
                <select
                  id="eval-history-status"
                  value={filters.status}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, status: e.target.value }))
                  }
                  className={historySelectClass}
                >
                  <option value="">All statuses</option>
                  {options.statuses.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {active && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-full border border-line-soft px-3 py-1 text-xs font-semibold text-mist-dim transition-colors hover:border-aqua/40 hover:text-mist focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua"
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-line-soft bg-ink/40 px-4 py-4">
              <p className="text-sm text-mist-dim">
                No evaluations match the current search or filters.
              </p>
              <button
                type="button"
                onClick={clearFilters}
                className="mt-3 rounded-full border border-aqua/40 bg-aqua/10 px-3.5 py-1.5 text-xs font-semibold text-aqua transition-colors hover:bg-aqua/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <ul className="mt-4 space-y-2">
                {visible.map((evaluation) => {
                  const selected = state.selectedEvaluationId === evaluation.eval_id;
                  const m = evaluation.metrics;
                  return (
                    <li key={evaluation.eval_id}>
                      <button
                        type="button"
                        onClick={() => {
                          void selectEvaluation(evaluation.eval_id);
                          dispatch({ type: "tab", tab: "results" });
                        }}
                        className={cn(
                          "block w-full rounded-2xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua",
                          selected
                            ? "border-aqua/50 bg-aqua/10"
                            : "border-line bg-white/[0.02] hover:border-aqua/30",
                        )}
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <Badge tone={evalStatusTone(evaluation.status)}>
                            {evaluation.status}
                          </Badge>
                          <span className="text-sm font-semibold text-mist">
                            {evaluation.harness_name}
                          </span>
                          <span className="text-xs text-mist-faint">· {evaluation.dataset_name}</span>
                          <span className="ml-auto text-[11px] text-mist-faint">
                            {new Date(evaluation.created_at).toLocaleString()}
                          </span>
                        </span>
                        <span className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-mist-dim">
                          <span>
                            {m.passed}/{m.total} passed
                            {typeof m.success_rate === "number" ? ` · ${(m.success_rate * 100).toFixed(0)}%` : ""}
                          </span>
                          <span>
                            {formatUsd(m.total_cost_usd)}
                            {m.cost_estimated ? " est." : ""}
                          </span>
                          <span>{evaluation.mode}</span>
                          <span className="font-mono">v{evaluation.dataset_version}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {!active && evaluations.length > 12 && (
                <p className="mt-3 text-xs text-mist-faint">
                  Showing 12 most recent of {evaluations.length} — search or filter to find older runs.
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
