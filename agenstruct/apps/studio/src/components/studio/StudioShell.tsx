/**
 * Build Studio shell (Milestone 2) — assembles the top bar, palette,
 * canvas, inspector, bottom panel and the transient notice.
 *
 * Layout: full-height IDE. On desktop the sidebars are in flow; below
 * the lg breakpoint they become overlays toggled from the top bar, so
 * the panels can never overlap the canvas.
 */
"use client";

import { X } from "lucide-react";
import { ReactFlowProvider } from "@xyflow/react";
import { cn } from "@/lib/utils";
import { StudioProvider, useStudio } from "@/lib/studio/store";
import { StudioTopBar } from "./StudioTopBar";
import { ComponentPalette } from "./ComponentPalette";
import { StudioCanvas } from "./StudioCanvas";
import { Inspector } from "./Inspector";
import { BottomPanel } from "./BottomPanel";
import { SourceInspector } from "./SourceInspector";

function NoticeBar() {
  const { state, dispatch } = useStudio();
  if (!state.notice) return null;
  return (
    <div
      role="status"
      className={cn(
        "absolute left-1/2 top-3 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-panel backdrop-blur-sm",
        state.notice.kind === "error"
          ? "border-pink/50 bg-pink/15 text-pink"
          : "border-aqua/40 bg-abyss/90 text-aqua",
      )}
    >
      <span className="leading-snug">{state.notice.text}</span>
      <button
        type="button"
        aria-label="Dismiss notice"
        onClick={() => dispatch({ type: "set-notice", notice: null })}
        className="shrink-0 rounded-full p-0.5 hover:bg-white/10"
      >
        <X size={13} />
      </button>
    </div>
  );
}

/** Why an import was refused: every problem the core reported, until dismissed. */
function ImportFailurePanel() {
  const { state, dispatch } = useStudio();
  const failure = state.importFailure;
  if (!failure) return null;
  return (
    <div
      role="alert"
      className="absolute left-1/2 top-3 z-50 flex max-h-[80%] w-[min(560px,92vw)] -translate-x-1/2 flex-col rounded-2xl border border-pink/50 bg-ink-soft p-4 text-xs text-mist shadow-panel"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-pink">Could not import {failure.fileName}</p>
        <button
          type="button"
          aria-label="Dismiss import errors"
          onClick={() => dispatch({ type: "set-import-failure", failure: null })}
          className="shrink-0 rounded-full p-0.5 text-mist-dim hover:bg-white/10 hover:text-mist"
        >
          <X size={15} />
        </button>
      </div>
      <p className="mt-1 text-mist-dim">Your current harness was not changed.</p>
      <ul className="mt-3 min-h-0 space-y-1 overflow-y-auto">
        {failure.errors.map((e, i) => (
          <li key={i} className="break-words rounded-lg border border-pink/30 bg-pink/5 px-3 py-2">
            {e.loc.length > 0 && <span className="font-mono text-pink">{e.loc.join(" → ")}: </span>}
            {e.msg}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StudioShellInner() {
  const { state, dispatch } = useStudio();
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ink text-mist">
      <StudioTopBar />
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[280px] shrink-0 border-r border-line-soft bg-ink-soft/60 lg:block">
          <ComponentPalette />
        </aside>

        <main className="relative min-w-0 flex-1">
          <StudioCanvas />
          <NoticeBar />
          <ImportFailurePanel />
        </main>

        <aside className="hidden w-[320px] shrink-0 border-l border-line-soft bg-ink-soft/60 lg:block">
          <Inspector />
        </aside>
      </div>
      <BottomPanel />
      <SourceInspector />

      {/* Mobile drawers — overlays, never in-flow, so they cannot overlap the canvas. */}
      {state.paletteOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close component library"
            className="absolute inset-0 bg-ink/70"
            onClick={() => dispatch({ type: "set-drawer", which: "palette", open: false })}
          />
          <div className="absolute bottom-0 left-0 top-0 flex w-[300px] max-w-[85vw] flex-col border-r border-line-soft bg-ink-soft shadow-panel">
            <div className="flex shrink-0 items-center justify-between border-b border-line-soft px-4 py-2.5">
              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-mist-dim">
                Components
              </span>
              <button
                type="button"
                aria-label="Close component library"
                onClick={() => dispatch({ type: "set-drawer", which: "palette", open: false })}
                className="rounded-md p-1.5 text-mist-dim hover:bg-white/5 hover:text-mist"
              >
                <X size={16} />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <ComponentPalette />
            </div>
          </div>
        </div>
      )}
      {state.inspectorOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close inspector"
            className="absolute inset-0 bg-ink/70"
            onClick={() => dispatch({ type: "set-drawer", which: "inspector", open: false })}
          />
          <div className="absolute bottom-0 right-0 top-0 flex w-[320px] max-w-[88vw] flex-col border-l border-line-soft bg-ink-soft shadow-panel">
            <div className="flex shrink-0 items-center justify-between border-b border-line-soft px-4 py-2.5">
              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-mist-dim">
                Inspector
              </span>
              <button
                type="button"
                aria-label="Close inspector"
                onClick={() => dispatch({ type: "set-drawer", which: "inspector", open: false })}
                className="rounded-md p-1.5 text-mist-dim hover:bg-white/5 hover:text-mist"
              >
                <X size={16} />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <Inspector />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function StudioShell() {
  return (
    <StudioProvider>
      <ReactFlowProvider>
        <StudioShellInner />
      </ReactFlowProvider>
    </StudioProvider>
  );
}
