/**
 * Top workspace bar (Milestone 2) — compact, polished.
 */
"use client";

import { ArrowLeft, Download, FilePlus2, FlaskConical, Hammer, PanelBottom, PanelLeft, PanelRight, Play, Save, Upload } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { CORE_URL } from "@/lib/studio/api";
import { useStudio } from "@/lib/studio/store";
import { BrandIcon } from "@/components/landing/BrandIcon";
import { Button } from "@/components/ui/Button";

export function StudioTopBar() {
  const { state, runValidation, runBuild, saveDraft, loadExample, importSpec, newHarness, downloadSpec, dispatch } =
    useStudio();
  const importInput = useRef<HTMLInputElement>(null);

  const errorCount =
    (state.validation?.errors.length ?? 0) +
    (state.validation?.findings.filter((f) => f.severity === "error").length ?? 0);
  const warningCount =
    state.validation?.findings.filter((f) => f.severity === "warning").length ?? 0;

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft bg-ink-soft/90 px-3 py-2.5 sm:px-4">
      <Link
        href="/"
        className="flex items-center gap-2 text-mist-dim transition-colors hover:text-mist"
        aria-label="Back to Agenstruct home"
      >
        <ArrowLeft size={15} />
        <BrandIcon size={28} />
        <span className="hidden text-sm font-bold tracking-tight text-mist sm:inline">
          Agenstruct
        </span>
      </Link>
      <span className="hidden text-mist-faint md:inline">/</span>
      <span className="hidden text-sm text-mist-dim md:inline">Build Studio</span>

      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-mono text-sm font-semibold text-mist" title={state.spec.name}>
          {state.spec.name || "untitled-harness"}
        </span>
        {state.dirty ? (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-pink/40 bg-pink/10 px-2 py-0.5 text-[11px] font-medium text-pink">
            <span className="h-1.5 w-1.5 rounded-full bg-pink" /> Unsaved changes
          </span>
        ) : state.savedAt ? (
          <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-aqua/30 bg-aqua/5 px-2 py-0.5 text-[11px] text-aqua sm:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-aqua" /> Autosaved{" "}
            {new Date(state.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </span>
        ) : null}
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium",
            state.core === "online"
              ? "border-aqua/40 bg-aqua/5 text-aqua"
              : state.core === "checking"
                ? "border-line-soft text-mist-dim"
                : "border-amber-400/40 bg-amber-400/5 text-amber-300",
          )}
          title={
            state.core === "online"
              ? `harnesslab-core is running at ${CORE_URL}`
              : "Start the Python core with: harnesslab serve"
          }
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              state.core === "online" ? "bg-aqua" : state.core === "checking" ? "bg-mist-faint" : "bg-amber-300",
            )}
          />
          Python core: {state.core === "online" ? "connected" : state.core}
        </span>

        {state.validation ? (
          <span
            className={cn(
              "rounded-full border px-2 py-1 text-[11px] font-semibold",
              errorCount > 0
                ? "border-pink/50 bg-pink/10 text-pink"
                : warningCount > 0
                  ? "border-amber-400/40 bg-amber-400/5 text-amber-300"
                  : "border-aqua/40 bg-aqua/5 text-aqua",
            )}
          >
            {errorCount > 0
              ? `${errorCount} error${errorCount > 1 ? "s" : ""}`
              : warningCount > 0
                ? `Valid · ${warningCount} warning${warningCount > 1 ? "s" : ""}`
                : "Valid"}
          </span>
        ) : (
          <span className="rounded-full border border-line-soft px-2 py-1 text-[11px] text-mist-dim">
            Not validated
          </span>
        )}

        <button
          type="button"
          onClick={newHarness}
          title="Start a new empty harness"
          className="hidden items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist md:flex"
        >
          <FilePlus2 size={13} /> New
        </button>
        <button
          type="button"
          onClick={() => void loadExample()}
          title="Load the support-agent example from the Python core"
          className="hidden items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist md:flex"
        >
          <FlaskConical size={13} /> Example
        </button>
        <input
          ref={importInput}
          type="file"
          accept=".yaml,.yml"
          aria-label="harness.yaml to import"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared so that choosing the same file again, after fixing it, still fires.
            e.target.value = "";
            if (file) void importSpec(file);
          }}
        />
        <button
          type="button"
          onClick={() => importInput.current?.click()}
          disabled={state.importing || state.core !== "online"}
          title={
            state.core !== "online"
              ? "Start the Python core first: harnesslab serve"
              : "Open an exported harness.yaml. It replaces the current harness"
          }
          className="hidden items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist disabled:pointer-events-none disabled:opacity-50 md:flex"
        >
          <Upload size={13} /> {state.importing ? "Importing…" : "Import YAML"}
        </button>
        <button
          type="button"
          onClick={downloadSpec}
          title="Download the current spec as harness.json"
          className="hidden items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist md:flex"
        >
          <Download size={13} /> Spec JSON
        </button>
        <Button variant="ghost" size="md" onClick={saveDraft} className="!h-9 !px-3 !text-xs">
          <Save size={14} /> Save Draft
        </Button>
        <Button
          variant="secondary"
          size="md"
          onClick={() => void runValidation()}
          disabled={state.validating || state.core !== "online"}
          title={
            state.core !== "online"
              ? "Start the Python core first: harnesslab serve"
              : "Validate the draft spec with the real Python core"
          }
          className="!h-9 !px-4 !text-xs"
        >
          {state.validating ? "Validating…" : "Validate"}
        </Button>
        <Button
          variant="primary"
          size="md"
          onClick={() => void runBuild()}
          disabled={state.build.status === "building" || state.core !== "online"}
          title={
            state.core !== "online"
              ? "Start the Python core first: harnesslab serve"
              : "Validate the spec and compile it into a Python package with the real exporter"
          }
          className="!h-9 !px-4 !text-xs"
        >
          <Hammer size={14} /> {state.build.status === "building" ? "Building…" : "Build"}
        </Button>
        <Link
          href="/studio/run"
          title="Execute the built harness and inspect its trace (Milestone 4)"
          className="hidden items-center gap-1.5 rounded-full border border-aqua/40 bg-aqua/5 px-3 py-2 text-xs font-semibold text-aqua transition-colors hover:border-aqua/70 hover:bg-aqua/10 md:flex"
        >
          <Play size={13} /> Run Studio
        </Link>
        <Link
          href="/studio/evaluate"
          title="Evaluate the built harness against a dataset (Milestone 5A)"
          className="hidden items-center gap-1.5 rounded-full border border-aqua/40 bg-aqua/5 px-3 py-2 text-xs font-semibold text-aqua transition-colors hover:border-aqua/70 hover:bg-aqua/10 md:flex"
        >
          <FlaskConical size={13} /> Evaluate
        </Link>
        {state.build.result && (
          <span
            className={cn(
              "rounded-full border px-2 py-1 text-[11px] font-semibold",
              state.build.status === "error"
                ? "border-pink/50 bg-pink/10 text-pink"
                : state.build.outdated
                  ? "border-amber-400/40 bg-amber-400/5 text-amber-300"
                  : "border-aqua/40 bg-aqua/5 text-aqua",
            )}
            title={
              state.build.outdated
                ? "The draft changed since this build — rebuild for the current spec. The old build is preserved."
                : `Built ${new Date(state.build.result.manifest.built_at).toLocaleTimeString()} · ${state.build.result.manifest.file_count} files`
            }
          >
            {state.build.status === "error"
              ? "Build failed"
              : state.build.outdated
                ? "Build outdated"
                : "Built ✓"}
          </span>
        )}
        {state.build.status === "error" && !state.build.result && (
          <span
            className="rounded-full border border-pink/50 bg-pink/10 px-2 py-1 text-[11px] font-semibold text-pink"
            title={state.build.error ?? "Build failed"}
          >
            Build failed
          </span>
        )}

        <div className="flex items-center gap-1 lg:hidden">
          <button
            type="button"
            aria-label="Toggle component library"
            onClick={() => dispatch({ type: "set-drawer", which: "palette", open: !state.paletteOpen })}
            className="rounded-md border border-line-soft p-2 text-mist-dim hover:text-mist"
          >
            <PanelLeft size={15} />
          </button>
          <button
            type="button"
            aria-label="Toggle inspector"
            onClick={() => dispatch({ type: "set-drawer", which: "inspector", open: !state.inspectorOpen })}
            className="rounded-md border border-line-soft p-2 text-mist-dim hover:text-mist"
          >
            <PanelRight size={15} />
          </button>
          <button
            type="button"
            aria-label="Toggle bottom panel"
            onClick={() => dispatch({ type: "set-bottom", open: !state.bottomOpen })}
            className="rounded-md border border-line-soft p-2 text-mist-dim hover:text-mist"
          >
            <PanelBottom size={15} />
          </button>
        </div>
      </div>
    </header>
  );
}
