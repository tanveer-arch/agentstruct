"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, FlaskConical, Play, RefreshCw, ShieldCheck } from "lucide-react";
import { BrandIcon } from "@/components/landing/BrandIcon";
import { CORE_URL, fetchByoaCapabilities } from "@/lib/studio/api";
import type { ByoaCapabilitiesPayload } from "@/lib/studio/types";
import { cn } from "@/lib/utils";

type LoadState =
  | { status: "loading" }
  | { status: "online"; payload: ByoaCapabilitiesPayload }
  | { status: "offline"; error: string };

const CAPABILITY_LABELS: Record<string, string> = {
  integration_level: "Integration level",
  pre_run_cost_estimate_gate: "Pre-run cost-estimate gate",
  tool_policy_via_context: "Tool policy via context",
  internal_tool_interception: "Internal tool interception",
  internal_model_call_interception: "Internal model-call interception",
  memory_interception: "Memory interception",
  timeout_async: "Async timeout",
  timeout_sync: "Sync timeout",
  retries: "Retries",
  cost_token_accounting: "Cost & token accounting",
  streaming: "Streaming",
  trace: "Trace events",
};

function labelForKey(key: string): string {
  return CAPABILITY_LABELS[key] ?? key.replaceAll("_", " ");
}

function badgeForValue(value: string): { label: string; className: string } {
  const lower = value.toLowerCase();
  if (lower.startsWith("unavailable")) {
    return {
      label: "Unavailable",
      className: "border-pink/40 bg-pink/10 text-pink",
    };
  }
  if (lower.startsWith("partial") || lower.startsWith("opt-in") || lower.startsWith("only if")) {
    return {
      label: "Limited",
      className: "border-amber-400/40 bg-amber-400/10 text-amber-300",
    };
  }
  if (lower.startsWith("supported")) {
    return {
      label: "Supported",
      className: "border-aqua/40 bg-aqua/10 text-aqua",
    };
  }
  return {
    label: "Info",
    className: "border-line-soft bg-ink-soft text-mist-dim",
  };
}

export function ByoaCapabilityMatrix() {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const payload = await fetchByoaCapabilities();
      setState({ status: "online", payload });
    } catch (err) {
      setState({
        status: "offline",
        error: err instanceof Error ? err.message : "Could not reach Python core.",
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows =
    state.status === "online" ? Object.entries(state.payload.capabilities) : [];

  return (
    <div className="min-h-screen bg-ink text-mist">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft bg-ink-soft/90 px-4 py-2.5">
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
        <span className="hidden text-sm text-mist-dim md:inline">Integrate</span>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium",
              state.status === "online"
                ? "border-aqua/40 bg-aqua/5 text-aqua"
                : state.status === "loading"
                  ? "border-line-soft text-mist-dim"
                  : "border-amber-400/40 bg-amber-400/5 text-amber-300",
            )}
            title={
              state.status === "online"
                ? `Loaded from ${CORE_URL}/api/byoa/capabilities`
                : "Start the Python core with: harnesslab serve"
            }
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                state.status === "online"
                  ? "bg-aqua"
                  : state.status === "loading"
                    ? "bg-mist-faint"
                    : "bg-amber-300",
              )}
            />
            Python core: {state.status === "online" ? "connected" : state.status}
          </span>
          <Link
            href="/studio/run"
            className="flex items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist"
          >
            <Play size={13} /> Run
          </Link>
          <Link
            href="/studio/evaluate"
            className="flex items-center gap-1.5 rounded-full border border-line-soft px-3 py-1.5 text-xs font-medium text-mist-dim hover:border-aqua/40 hover:text-mist"
          >
            <FlaskConical size={13} /> Evaluate
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-aqua">
              <ShieldCheck size={14} /> Integrate · Honest enforcement contract
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-mist">
              BYOA Capability Matrix
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-mist-dim">
              Shows exactly what the Python core&apos;s outer-wrapper adapter can and cannot
              enforce today. Data is fetched live from{" "}
              <code className="rounded bg-ink-soft px-1.5 py-0.5 font-mono text-xs text-mist">
                GET /api/byoa/capabilities
              </code>
              — never hardcoded in the UI.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="flex items-center gap-1.5 rounded-full border border-line-soft px-3.5 py-1.5 text-xs font-medium text-mist-dim transition-colors hover:border-aqua/40 hover:text-mist"
          >
            <RefreshCw size={13} className={state.status === "loading" ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        {state.status === "loading" && (
          <div className="rounded-xl border border-line-soft bg-ink-soft/60 p-6 text-sm text-mist-dim">
            Loading live BYOA capabilities from {CORE_URL}...
          </div>
        )}

        {state.status === "offline" && (
          <div
            role="status"
            className="rounded-xl border border-amber-400/40 bg-amber-400/5 p-6 text-sm text-amber-100"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-300" />
              <div>
                <h2 className="font-semibold text-amber-200">
                  Python core is offline — live capabilities unavailable
                </h2>
                <p className="mt-1 text-amber-100/80">
                  Agenstruct does not fake capability data when the core service cannot be
                  reached. Start the core locally to inspect the live{" "}
                  <code className="rounded bg-ink/50 px-1.5 py-0.5 font-mono text-xs">
                    CAPABILITY_MATRIX
                  </code>
                  :
                </p>
                <pre className="mt-3 overflow-x-auto rounded-lg border border-amber-400/20 bg-ink/60 p-3 font-mono text-xs text-mist">
                  cd harnesslab &amp;&amp; .venv/bin/harnesslab serve
                </pre>
                <p className="mt-2 text-xs text-amber-200/70">
                  Last error: {state.error}
                </p>
              </div>
            </div>
          </div>
        )}

        {state.status === "online" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-soft bg-ink-soft/60 px-4 py-3 text-xs text-mist-dim">
              <span>
                Source:{" "}
                <code className="font-mono text-mist">{state.payload.source}</code>
              </span>
              <span>
                Integration level:{" "}
                <code className="font-mono text-aqua">{state.payload.integration_level}</code>
              </span>
            </div>

            <div className="overflow-hidden rounded-xl border border-line-soft bg-ink-soft/40">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line-soft bg-ink-soft/80 text-xs uppercase tracking-wider text-mist-dim">
                    <th className="px-4 py-3 font-semibold">Capability</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Core contract</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft/60">
                  {rows.map(([key, value]) => {
                    const badge = badgeForValue(value);
                    return (
                      <tr key={key} className="hover:bg-ink-soft/50">
                        <td className="px-4 py-3 align-top">
                          <div className="font-medium text-mist">{labelForKey(key)}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-mist-faint">{key}</div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <span
                            className={cn(
                              "inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                              badge.className,
                            )}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top font-mono text-xs text-mist-dim">
                          {value}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <p className="text-xs text-mist-faint">
              Level 1 wraps an existing Python callable from the outside. Internal model calls,
              memory reads, and tool calls that bypass{" "}
              <code className="font-mono text-mist-dim">ctx.check_tool</code> are not intercepted.
              Unknown cost or tokens remain unavailable, never rendered as $0.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
