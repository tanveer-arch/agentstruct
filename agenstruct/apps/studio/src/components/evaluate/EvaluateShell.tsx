/**
 * Evaluation Studio shell (Milestone 5A, PRD §5.18, §6.4) — top bar +
 * workspace layout.
 *
 * Five tabs (Compare added in Milestone 5B-2): Overview (real stats
 * from persisted records), Datasets (library + editor), Evaluations
 * (setup + history), Results (metrics + per-case table + case
 * inspector), Compare (harness A/B analysis over two persisted
 * evaluation records). On narrow screens the columns stack — no
 * overlapping drawers.
 */
"use client";

import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  Database,
  FlaskConical,
  GitCompareArrows,
  Hammer,
  Play,
} from "lucide-react";
import { BrandIcon } from "@/components/landing/BrandIcon";
import { Badge } from "@/components/ui/Badge";
import { EvaluateProvider, useEvaluate, type EvalTab } from "@/lib/evaluate/store";
import { cn } from "@/lib/utils";
import { Overview } from "./Overview";
import { DatasetLibrary, DatasetEditor } from "./DatasetLibrary";
import { EvaluationSetup, EvaluationHistory } from "./EvaluationSetup";
import { EvaluationResults } from "./EvaluationResults";
import { Comparison } from "./Comparison";
import { onTabListKeyDown } from "./tabKeys";

const TABS: Array<{ id: EvalTab; label: string; icon: typeof Database }> = [
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "datasets", label: "Datasets", icon: Database },
  { id: "evaluations", label: "Evaluations", icon: FlaskConical },
  { id: "results", label: "Results", icon: BarChart3 },
  { id: "compare", label: "Compare", icon: GitCompareArrows },
];

function EvaluateTopBar() {
  const { state } = useEvaluate();
  const build = state.build;
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-ink/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-4 lg:px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label="Agenstruct home">
          <BrandIcon size={30} />
          <span className="hidden text-[15px] font-bold tracking-tight text-mist sm:inline">
            Agenstruct
          </span>
        </Link>
        <span className="hidden text-mist-faint md:inline">/</span>
        <span className="flex items-center gap-2 text-sm font-semibold text-mist">
          <FlaskConical className="h-4 w-4 text-aqua" aria-hidden />
          Evaluation Studio
        </span>
        <div className="ml-auto flex items-center gap-2">
          {build ? (
            <Badge tone={state.buildOutdated ? "pink" : "aqua"} className="hidden sm:inline-flex">
              {build.manifest.package} · {build.manifest.spec_hash.slice(0, 8)}
              {state.buildOutdated ? " · outdated" : ""}
            </Badge>
          ) : (
            <Badge tone="neutral" className="hidden sm:inline-flex">No build yet</Badge>
          )}
          <Badge tone={state.core === "online" ? "aqua" : state.core === "offline" ? "pink" : "neutral"}>
            <span
              className={
                state.core === "online"
                  ? "h-1.5 w-1.5 rounded-full bg-aqua"
                  : state.core === "offline"
                    ? "h-1.5 w-1.5 rounded-full bg-pink"
                    : "h-1.5 w-1.5 rounded-full bg-mist-faint"
              }
            />
            {state.core === "online"
              ? "Core online"
              : state.core === "offline"
                ? "Core offline"
                : "Checking core…"}
          </Badge>
          <Link
            href="/studio/build"
            className="hidden h-9 items-center gap-1.5 rounded-full border border-line bg-white/5 px-3.5 text-xs font-semibold text-mist-dim transition-colors hover:border-aqua/40 hover:text-mist md:inline-flex"
          >
            <Hammer className="h-3.5 w-3.5" aria-hidden />
            Build Studio
          </Link>
          <Link
            href="/studio/run"
            className="hidden h-9 items-center gap-1.5 rounded-full border border-line bg-white/5 px-3.5 text-xs font-semibold text-mist-dim transition-colors hover:border-aqua/40 hover:text-mist md:inline-flex"
          >
            <Play className="h-3.5 w-3.5" aria-hidden />
            Run Studio
          </Link>
        </div>
      </div>
      {state.core === "offline" && (
        <div className="border-t border-line bg-pink/5 px-4 py-2 text-center text-xs text-pink lg:px-6">
          Python core is offline — datasets, evaluations and provider
          checks are unavailable. Start it with{" "}
          <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono">harnesslab serve</code>{" "}
          in <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono">~/workspace/proactivity/harnesslab</code>,
          then this page lights up without a reload.
        </div>
      )}
    </header>
  );
}

function TabNav() {
  const { state, dispatch } = useEvaluate();
  return (
    <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Evaluation Studio sections" onKeyDown={onTabListKeyDown}>
      {TABS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`eval-tab-${id}`}
          aria-selected={state.tab === id}
          aria-controls={state.tab === id ? "eval-panel" : undefined}
          tabIndex={state.tab === id ? 0 : -1}
          onClick={() => dispatch({ type: "tab", tab: id })}
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua",
            state.tab === id
              ? "border-aqua/50 bg-aqua/10 text-aqua"
              : "border-line-soft text-mist-dim hover:border-aqua/30 hover:text-mist",
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {label}
        </button>
      ))}
      <Link
        href="/studio/run"
        className="ml-auto hidden items-center gap-1.5 text-xs font-medium text-mist-dim transition-colors hover:text-mist sm:flex"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        Traces live in Run Studio
      </Link>
    </div>
  );
}

function NoticeBar() {
  const { state } = useEvaluate();
  // The live region stays mounted so that new notices are announced.
  return (
    <div role="status">
      {state.notice && (
        <div
          className={
            state.notice.kind === "error"
              ? "rounded-2xl border border-pink/30 bg-pink/10 px-4 py-3 text-sm text-pink"
              : "rounded-2xl border border-aqua/30 bg-aqua/10 px-4 py-3 text-sm text-aqua"
          }
        >
          {state.notice.text}
        </div>
      )}
    </div>
  );
}

function EvaluateWorkspace() {
  const { state } = useEvaluate();
  return (
    <div className="page-backdrop min-h-screen">
      <EvaluateTopBar />
      <main className="mx-auto max-w-[1600px] px-4 py-5 lg:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-mist">
              Measure the harness, case by case.
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-mist-dim">
              Run a built harness against a reusable dataset and see
              exactly which cases passed, failed or errored — every
              result traced to a harness fingerprint and a dataset
              version. Dry-run and mock results are labelled as such;
              they are never a model-quality score.
            </p>
          </div>
        </div>

        <NoticeBar />
        <div className="mt-5">
          <TabNav />
        </div>

        <div className="mt-5" role="tabpanel" id="eval-panel" aria-labelledby={`eval-tab-${state.tab}`}>
          {state.tab === "overview" && <Overview />}
          {state.tab === "datasets" && (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[380px_minmax(0,1fr)]">
              <DatasetLibrary />
              <DatasetEditor />
            </div>
          )}
          {state.tab === "evaluations" && (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
              <EvaluationSetup />
              <EvaluationHistory />
            </div>
          )}
          {state.tab === "results" && <EvaluationResults />}
          {state.tab === "compare" && <Comparison />}
        </div>

        <p className="mt-6 flex flex-wrap items-center gap-2 text-xs text-mist-faint">
          <FlaskConical className="h-3.5 w-3.5" aria-hidden />
          Datasets live in <code className="font-mono">~/.agenstruct/datasets/</code>,
          evaluation records in <code className="font-mono">~/.agenstruct/evaluations/</code>,
          comparison records in <code className="font-mono">~/.agenstruct/comparisons/</code>.
          Editing a dataset never rewrites a completed evaluation — each
          record embeds the exact cases it ran.
        </p>
      </main>
    </div>
  );
}

export function EvaluateShell() {
  return (
    <EvaluateProvider>
      <EvaluateWorkspace />
    </EvaluateProvider>
  );
}