/**
 * Pure client-side search and filtering helpers for Evaluation History.
 *
 * Filters operate over already-loaded `EvaluationSummary` records without
 * mutating inputs or coercing/inventing missing metrics. Filter options are
 * derived solely from the records present in the list.
 */
import type { EvaluationSummary } from "./types";

export type EvaluationHistoryFilters = {
  query: string;
  dataset: string;
  harness: string;
  mode: string;
  status: string;
};

export const EMPTY_HISTORY_FILTERS: EvaluationHistoryFilters = {
  query: "",
  dataset: "",
  harness: "",
  mode: "",
  status: "",
};

export type EvaluationHistoryFilterOptions = {
  datasets: string[];
  harnesses: string[];
  modes: string[];
  statuses: string[];
};

const MODE_ORDER = ["dry-run", "mock", "live"];
const STATUS_ORDER = [
  "completed",
  "running",
  "queued",
  "failed",
  "cancelled",
  "timed_out",
];

function orderWithCanonical(values: Iterable<string>, canonical: string[]): string[] {
  const unique = new Set(values);
  const ordered: string[] = [];
  for (const item of canonical) {
    if (unique.delete(item)) ordered.push(item);
  }
  const rest = Array.from(unique).sort((a, b) => a.localeCompare(b));
  return ordered.concat(rest);
}

export function hasActiveHistoryFilters(filters: EvaluationHistoryFilters): boolean {
  return (
    filters.query.trim().length > 0 ||
    filters.dataset.length > 0 ||
    filters.harness.length > 0 ||
    filters.mode.length > 0 ||
    filters.status.length > 0
  );
}

export function deriveHistoryFilterOptions(
  evaluations: readonly EvaluationSummary[],
): EvaluationHistoryFilterOptions {
  const datasetSet = new Set<string>();
  const harnessSet = new Set<string>();
  const modeSet = new Set<string>();
  const statusSet = new Set<string>();

  for (const evaluation of evaluations) {
    if (evaluation.dataset_name) datasetSet.add(evaluation.dataset_name);
    if (evaluation.harness_name) harnessSet.add(evaluation.harness_name);
    if (evaluation.mode) modeSet.add(evaluation.mode);
    if (evaluation.status) statusSet.add(evaluation.status);
  }

  return {
    datasets: Array.from(datasetSet).sort((a, b) => a.localeCompare(b)),
    harnesses: Array.from(harnessSet).sort((a, b) => a.localeCompare(b)),
    modes: orderWithCanonical(modeSet, MODE_ORDER),
    statuses: orderWithCanonical(statusSet, STATUS_ORDER),
  };
}

export function filterEvaluations(
  evaluations: readonly EvaluationSummary[],
  filters: EvaluationHistoryFilters,
): EvaluationSummary[] {
  const query = filters.query.trim().toLowerCase();

  return evaluations.filter((evaluation) => {
    if (filters.dataset && evaluation.dataset_name !== filters.dataset) return false;
    if (filters.harness && evaluation.harness_name !== filters.harness) return false;
    if (filters.mode && evaluation.mode !== filters.mode) return false;
    if (filters.status && evaluation.status !== filters.status) return false;

    if (!query) return true;

    const haystack = [
      evaluation.eval_id,
      evaluation.harness_name,
      evaluation.package,
      evaluation.dataset_name,
      evaluation.dataset_id,
      evaluation.model,
      evaluation.mode,
      evaluation.status,
      evaluation.spec_hash,
    ];

    return haystack.some((field) => (field ?? "").toLowerCase().includes(query));
  });
}
