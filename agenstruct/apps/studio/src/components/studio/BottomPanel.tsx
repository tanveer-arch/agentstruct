/**
 * Bottom panel (Milestone 2) — Specification / Validation / Build Output.
 *
 * - Specification shows the canonical spec exactly as the Python core
 *   serializes it (when validated), or the draft JSON labelled as
 *   unvalidated when the core is offline.
 * - Validation shows real Pydantic errors and lint findings, each with
 *   the responsible component and an actionable fix. Nothing is faked.
 * - Build Output shows the real generated package manifest, source
 *   files, build state, and download action after a successful build.
 */
"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  Hammer,
  Loader2,
  OctagonX,
  Package,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { draftToPayload } from "@/lib/studio/api";
import { useStudio } from "@/lib/studio/store";
import type { BottomTab } from "@/lib/studio/store";
import { PRIMITIVE_BY_DISPLAY, type BuildStage } from "@/lib/studio/types";

const BUILD_STAGES: Array<{ id: BuildStage; label: string; hint: string }> = [
  { id: "validating", label: "Validating", hint: "real Python-core validation" },
  { id: "compiling", label: "Compiling", hint: "existing exporter, via the core" },
  { id: "generating", label: "Generating package", hint: "modular Python package" },
  { id: "verifying", label: "Verifying artifact", hint: "sha256 re-check of every file" },
  { id: "success", label: "Build successful", hint: "ready to inspect and download" },
];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

const TABS: Array<{ id: BottomTab; label: string }> = [
  { id: "spec", label: "Specification" },
  { id: "validation", label: "Validation" },
  { id: "build", label: "Build Output" },
];

export function BottomPanel() {
  const { state, dispatch, runValidation, runBuild, downloadBuild } = useStudio();
  const [copied, setCopied] = useState(false);
  const build = state.build;

  const specText = state.validation?.canonical_json ?? JSON.stringify(draftToPayload(state.spec), null, 2);
  const errorCount =
    (state.validation?.errors.length ?? 0) +
    (state.validation?.findings.filter((f) => f.severity === "error").length ?? 0);
  const warningCount = state.validation?.findings.filter((f) => f.severity === "warning").length ?? 0;

  const copySpec = async () => {
    try {
      await navigator.clipboard.writeText(specText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the text is still visible */
    }
  };

  const selectNodeForFinding = (primitive: string) => {
    if (primitive === "Evals") {
      dispatch({ type: "select", id: "hub" });
      dispatch({ type: "set-drawer", which: "inspector", open: true });
      return;
    }
    const id = PRIMITIVE_BY_DISPLAY[primitive];
    if (id) {
      dispatch({ type: "select", id });
      dispatch({ type: "set-drawer", which: "inspector", open: true });
    }
  };

  return (
    <section
      aria-label="Specification and validation panel"
      className={cn(
        "flex shrink-0 flex-col border-t border-line-soft bg-ink-soft",
        state.bottomOpen ? "h-[280px]" : "h-10",
      )}
    >
      <div className="flex items-center gap-1 border-b border-line-soft px-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => dispatch({ type: "set-bottom", tab: tab.id, open: true })}
            className={cn(
              "rounded-t-lg px-3 py-2 text-xs font-semibold transition-colors",
              state.bottomTab === tab.id && state.bottomOpen
                ? "bg-panel text-aqua"
                : "text-mist-dim hover:text-mist",
            )}
          >
            {tab.label}
            {tab.id === "validation" && state.validation && (
              <span
                className={cn(
                  "ml-1.5 rounded-full px-1.5 py-0.5 text-[10px]",
                  errorCount > 0
                    ? "bg-pink/20 text-pink"
                    : warningCount > 0
                      ? "bg-amber-400/20 text-amber-300"
                      : "bg-aqua/15 text-aqua",
                )}
              >
                {errorCount > 0 ? errorCount : warningCount > 0 ? warningCount : "✓"}
              </span>
            )}
            {tab.id === "build" && build.status !== "idle" && (
              <span
                className={cn(
                  "ml-1.5 rounded-full px-1.5 py-0.5 text-[10px]",
                  build.status === "success"
                    ? build.outdated
                      ? "bg-amber-400/20 text-amber-300"
                      : "bg-aqua/15 text-aqua"
                    : build.status === "error"
                      ? "bg-pink/20 text-pink"
                      : "bg-aqua/15 text-aqua",
                )}
              >
                {build.status === "success"
                  ? build.outdated
                    ? "outdated"
                    : "✓"
                  : build.status === "error"
                    ? "!"
                    : "…"}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          onClick={() => dispatch({ type: "set-bottom", open: !state.bottomOpen })}
          aria-label={state.bottomOpen ? "Collapse bottom panel" : "Expand bottom panel"}
          className="ml-auto rounded-md p-1.5 text-mist-dim hover:text-mist"
        >
          <ChevronDown size={15} className={cn("transition-transform", !state.bottomOpen && "rotate-180")} />
        </button>
      </div>

      {state.bottomOpen && (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {state.bottomTab === "spec" && (
            <div className="flex h-full flex-col">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <p className="text-xs text-mist-dim">
                  {state.validation
                    ? "Canonical HarnessSpec — exactly as the Python core serializes it (defaults filled, keys sorted)."
                    : state.core === "online"
                      ? "Draft spec — press Validate to get the canonical serialization from the Python core."
                      : "Draft spec — the Python core is offline, so this is not yet validated or canonicalized."}
                </p>
                <button
                  type="button"
                  onClick={() => void copySpec()}
                  className="ml-auto flex items-center gap-1.5 rounded-full border border-line-soft px-3 py-1 text-[11px] font-medium text-mist-dim hover:border-aqua/40 hover:text-mist"
                >
                  <Copy size={12} /> {copied ? "Copied" : "Copy JSON"}
                </button>
              </div>
              <pre className="min-h-0 flex-1 overflow-auto rounded-xl border border-line-soft bg-ink p-3 font-mono text-xs leading-relaxed text-mist">
                {specText}
              </pre>
            </div>
          )}

          {state.bottomTab === "validation" && (
            <div>
              {state.core !== "online" && (
                <div className="mb-3 rounded-xl border border-amber-400/40 bg-amber-400/5 p-3 text-xs leading-relaxed text-amber-200">
                  <p className="font-semibold text-amber-300">Python core is offline — validation unavailable.</p>
                  <p className="mt-1">
                    Validation runs in the real Python core, not in the browser, so it cannot be
                    faked while the core is down. Start it, then press Validate:
                  </p>
                  <code className="mt-2 block rounded-lg bg-ink px-3 py-2 font-mono text-[11px] text-mist">
                    cd ~/workspace/proactivity/harnesslab &amp;&amp; .venv/bin/harnesslab serve
                  </code>
                  <p className="mt-1 text-amber-200/70">
                    (or <code className="font-mono">.venv/bin/python -m harnesslab.server</code>).
                    The studio polls for the core and lights up automatically.
                  </p>
                </div>
              )}
              {!state.validation && state.core === "online" && (
                <div className="py-6 text-center">
                  <p className="text-sm text-mist-dim">
                    No validation run yet. Press{" "}
                    <button
                      type="button"
                      onClick={() => void runValidation()}
                      className="font-semibold text-aqua hover:underline"
                    >
                      Validate
                    </button>{" "}
                    to check this draft against the Python core.
                  </p>
                </div>
              )}
              {state.validation && (
                <div>
                  <div className="mb-3 flex flex-wrap items-center gap-3 text-xs">
                    {state.validation.valid ? (
                      <span className="flex items-center gap-1.5 font-semibold text-aqua">
                        <CheckCircle2 size={14} /> Schema valid
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 font-semibold text-pink">
                        <OctagonX size={14} /> Schema invalid — {state.validation.errors.length} field error
                        {state.validation.errors.length === 1 ? "" : "s"}
                      </span>
                    )}
                    <span className={errorCount > 0 ? "font-semibold text-pink" : "text-mist-dim"}>
                      {state.validation.findings.filter((f) => f.severity === "error").length} lint error
                      {state.validation.findings.filter((f) => f.severity === "error").length === 1 ? "" : "s"}
                    </span>
                    <span className="text-amber-300">
                      {warningCount} warning{warningCount === 1 ? "" : "s"}
                    </span>
                    {state.lastValidatedAt && (
                      <span className="text-mist-faint">
                        Validated {new Date(state.lastValidatedAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>

                  {state.validation.errors.length > 0 && (
                    <div className="mb-3">
                      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-pink">
                        Schema errors
                      </p>
                      <ul className="space-y-1">
                        {state.validation.errors.map((e, i) => (
                          <li key={i} className="rounded-lg border border-pink/30 bg-pink/5 px-3 py-2 text-xs text-mist">
                            <span className="font-mono text-pink">{e.loc.join(" → ")}</span>
                            {" — "}
                            {e.msg}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {state.validation.findings.length > 0 ? (
                    <ul className="space-y-1.5">
                      {state.validation.findings.map((f, i) => (
                        <li
                          key={i}
                          className={cn(
                            "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
                            f.severity === "error"
                              ? "border-pink/30 bg-pink/5"
                              : "border-amber-400/25 bg-amber-400/5",
                          )}
                        >
                          <AlertTriangle
                            size={13}
                            className={cn("mt-0.5 shrink-0", f.severity === "error" ? "text-pink" : "text-amber-300")}
                          />
                          <div className="min-w-0">
                            <p className="text-mist">
                              <button
                                type="button"
                                onClick={() => selectNodeForFinding(f.primitive)}
                                className="font-semibold text-aqua hover:underline"
                                title="Select the responsible component"
                              >
                                {f.primitive}
                              </button>
                              {" · "}
                              <span className="font-mono text-[11px] text-mist-faint">{f.rule}</span>
                              {" — "}
                              {f.message}
                            </p>
                            <p className="mt-0.5 text-mist-dim">Fix: {f.fix}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    state.validation.valid && (
                      <p className="flex items-center gap-1.5 text-xs font-medium text-aqua">
                        <CheckCircle2 size={14} /> No lint findings — the harness is clean.
                      </p>
                    )
                  )}
                </div>
              )}
            </div>
          )}

          {state.bottomTab === "build" && (
            <div className="max-w-5xl">
              {build.status === "idle" && (
                <div className="text-sm leading-relaxed text-mist-dim">
                  <p className="font-semibold text-mist">
                    Build compiles this design into a real Python package.
                  </p>
                  <p className="mt-2">
                    The studio validates the spec with the Python core, then calls the existing
                    exporter to generate a modular package — readable source you own, with the
                    runtime vendored in, so it runs without the Agenstruct frontend. Invalid
                    specs cannot be exported.
                  </p>
                  <button
                    type="button"
                    onClick={() => void runBuild()}
                    disabled={state.core !== "online"}
                    title={
                      state.core !== "online"
                        ? "Start the Python core first: harnesslab serve"
                        : "Validate and compile this harness"
                    }
                    className="mt-4 flex items-center gap-2 rounded-full bg-pink px-5 py-2.5 text-sm font-bold text-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Hammer size={15} /> Build Python Package
                  </button>
                  {state.core !== "online" && (
                    <p className="mt-2 text-xs text-amber-300">
                      Python core is offline — start it with{" "}
                      <code className="font-mono">harnesslab serve</code>, then build.
                    </p>
                  )}
                  <p className="mt-3 text-xs text-mist-faint">
                    Manual path: download the spec JSON (top bar → Spec JSON) and run{" "}
                    <code className="font-mono text-mist-dim">harnesslab build &lt;folder&gt;</code>{" "}
                    with the Python core.
                  </p>
                </div>
              )}

              {build.status === "building" && (
                <div>
                  <ol className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    {BUILD_STAGES.map((stage, i) => {
                      const order: BuildStage[] = ["validating", "compiling", "generating", "verifying", "success"];
                      const current = order.indexOf(build.stage ?? "validating");
                      const done = i < current;
                      const active = i === current;
                      return (
                        <li key={stage.id} className="flex items-center gap-2">
                          {done ? (
                            <CheckCircle2 size={15} className="text-aqua" />
                          ) : active ? (
                            <Loader2 size={15} className="animate-spin text-aqua" />
                          ) : (
                            <span className="flex h-[15px] w-[15px] items-center justify-center rounded-full border border-line-soft text-[10px] text-mist-faint">
                              {i + 1}
                            </span>
                          )}
                          <span className={cn("text-xs font-semibold", active || done ? "text-mist" : "text-mist-faint")}>
                            {stage.label}
                          </span>
                          <span className="hidden text-[11px] text-mist-faint xl:inline">{stage.hint}</span>
                          {i < BUILD_STAGES.length - 1 && <span className="text-mist-faint">→</span>}
                        </li>
                      );
                    })}
                  </ol>
                  <p className="mt-3 text-xs text-mist-dim">
                    Building with the real exporter — nothing is marked successful until it finishes.
                  </p>
                </div>
              )}

              {build.status === "error" && (
                <div>
                  <p className="flex items-start gap-2 text-sm font-semibold text-pink">
                    <OctagonX size={16} className="mt-0.5 shrink-0" />
                    <span>Build failed — the previous build (if any) is preserved.</span>
                  </p>
                  <p className="mt-2 rounded-xl border border-pink/30 bg-pink/5 px-3 py-2 text-xs leading-relaxed text-mist">
                    {build.error}
                  </p>
                  {build.buildErrors.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {build.buildErrors.map((e, i) => (
                        <li key={i} className="rounded-lg border border-pink/30 bg-pink/5 px-3 py-2 text-xs text-mist">
                          <span className="font-mono text-pink">{e.loc.join(" → ")}</span> — {e.msg}
                        </li>
                      ))}
                    </ul>
                  )}
                  {build.buildFindings.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {build.buildFindings.map((f, i) => (
                        <li
                          key={i}
                          className="rounded-lg border border-pink/30 bg-pink/5 px-3 py-2 text-xs text-mist"
                        >
                          <span className="font-semibold text-aqua">{f.primitive}</span> ·{" "}
                          <span className="font-mono text-[11px] text-mist-faint">{f.rule}</span> — {f.message}{" "}
                          <span className="text-mist-dim">Fix: {f.fix}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    onClick={() => void runBuild()}
                    disabled={state.core !== "online"}
                    className="mt-3 flex items-center gap-2 rounded-full bg-pink px-5 py-2 text-sm font-bold text-ink hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Hammer size={14} /> Try building again
                  </button>
                  {build.result && (
                    <div className="mt-3 rounded-xl border border-aqua/30 bg-aqua/5 px-3 py-2 text-xs text-mist">
                      <p className="font-semibold text-aqua">
                        Previous build preserved: {build.result.manifest.package} ·{" "}
                        {build.result.manifest.file_count} files · built{" "}
                        {new Date(build.result.manifest.built_at).toLocaleTimeString()}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => dispatch({ type: "set-viewer", open: true, file: "src/" + build.result!.manifest.package + "/__init__.py" })}
                          className="flex items-center gap-1.5 rounded-full border border-aqua/40 px-3 py-1 text-[11px] font-semibold text-aqua hover:bg-aqua/10"
                        >
                          <FileCode2 size={12} /> Inspect previous build
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadBuild()}
                          className="flex items-center gap-1.5 rounded-full border border-aqua/40 px-3 py-1 text-[11px] font-semibold text-aqua hover:bg-aqua/10"
                        >
                          <Download size={12} /> Download previous package
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {build.status === "success" && build.result && (
                <div>
                  {build.outdated && (
                    <p className="mb-3 rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-xs text-amber-200">
                      This build is outdated — the draft changed since it was built. The package
                      below is the last successful build; rebuild to compile the current spec.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 rounded-full border border-aqua/40 bg-aqua/5 px-3 py-1.5 text-xs font-bold text-aqua">
                      <Package size={13} /> Build successful
                    </span>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: "set-viewer", open: true, file: "src/" + build.result!.manifest.package + "/__init__.py" })}
                      className="flex items-center gap-1.5 rounded-full border border-aqua/40 bg-aqua/5 px-3 py-1.5 text-xs font-semibold text-aqua hover:bg-aqua/10"
                    >
                      <FileCode2 size={13} /> Inspect source
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadBuild()}
                      className="flex items-center gap-1.5 rounded-full bg-pink px-4 py-1.5 text-xs font-bold text-ink hover:opacity-90"
                    >
                      <Download size={13} /> Download Python Package
                    </button>
                    <button
                      type="button"
                      onClick={() => void runBuild()}
                      disabled={state.core !== "online"}
                      className="flex items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist disabled:pointer-events-none disabled:opacity-50"
                    >
                      <Hammer size={13} /> Rebuild
                    </button>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <dt className="text-mist-faint">Package</dt>
                      <dd className="font-mono text-mist">{build.result.manifest.package}</dd>
                    </div>
                    <div>
                      <dt className="text-mist-faint">Exporter</dt>
                      <dd className="font-mono text-mist">v{build.result.manifest.exporter_version}</dd>
                    </div>
                    <div>
                      <dt className="text-mist-faint">Files</dt>
                      <dd className="font-mono text-mist">{build.result.manifest.file_count}</dd>
                    </div>
                    <div>
                      <dt className="text-mist-faint">Size</dt>
                      <dd className="font-mono text-mist">{formatBytes(build.result.manifest.total_bytes)}</dd>
                    </div>
                    <div>
                      <dt className="text-mist-faint">Spec hash</dt>
                      <dd className="font-mono text-mist">{build.result.manifest.spec_hash.slice(0, 12)}</dd>
                    </div>
                    <div>
                      <dt className="text-mist-faint">Built</dt>
                      <dd className="font-mono text-mist">
                        {new Date(build.result.manifest.built_at).toLocaleTimeString()}
                      </dd>
                    </div>
                  </dl>

                  {build.result.warnings.length > 0 && (
                    <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-300">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      <span>
                        {build.result.warnings.length} warning
                        {build.result.warnings.length === 1 ? "" : "s"} carried into the build:{" "}
                        {build.result.warnings.map((w) => w.rule).join(", ")} — see the Validation tab.
                      </span>
                    </p>
                  )}

                  <p className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-mist-dim">
                    Generated files — click to inspect
                  </p>
                  <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                    {build.result.files.map((f) => (
                      <li key={f.path}>
                        <button
                          type="button"
                          onClick={() => dispatch({ type: "set-viewer", open: true, file: f.path })}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-line-soft bg-ink px-3 py-1.5 text-left text-xs text-mist-dim transition-colors hover:border-aqua/40 hover:text-mist"
                        >
                          <span className="truncate font-mono">{f.path}</span>
                          <span className="shrink-0 font-mono text-[10px] text-mist-faint">
                            {formatBytes(f.size_bytes)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-mist-faint">
                    Run it outside Agenstruct:{" "}
                    <code className="font-mono text-mist-dim">
                      cd {build.result.manifest.root_dir} && pip install -e . && python -m{" "}
                      {build.result.manifest.package} run &quot;Hello&quot; --mock
                    </code>
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
