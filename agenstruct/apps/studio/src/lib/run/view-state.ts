import type { RunRecord } from "./types";

export type RunHistoryViewState =
  | "checking"
  | "offline"
  | "empty"
  | "populated"
  | "no-matches";

export function getRunHistoryViewState({
  core,
  runs,
  visibleRuns,
}: {
  core: "checking" | "online" | "offline";
  runs: RunRecord[];
  visibleRuns: RunRecord[];
}): RunHistoryViewState {
  if (core === "checking") return "checking";
  if (core === "offline") return "offline";
  if (runs.length === 0) return "empty";
  if (visibleRuns.length === 0) return "no-matches";
  return "populated";
}
