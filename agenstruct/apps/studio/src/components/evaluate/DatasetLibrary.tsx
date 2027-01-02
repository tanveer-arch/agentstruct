/**
 * Evaluation Studio — Dataset Library + Dataset Editor (Milestone 5A,
 * PRD §5.18, F17).
 *
 * The library lists the datasets the Python core stores
 * (~/.agenstruct/datasets/); the editor edits cases in a structured
 * form — a case table with chip editors for the assertion lists —
 * with a raw JSONL tab for import/export. The core validates every
 * save and import; duplicate case names are refused with the name
 * shown, never silently merged.
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Database,
  Download,
  FilePlus2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useEvaluate } from "@/lib/evaluate/store";
import {
  cloneDataset,
  createDataset,
  deleteDataset,
  exportDataset,
  importDatasetCases,
  updateDataset,
} from "@/lib/evaluate/api";
import {
  shortHash,
  type Dataset,
  type EvalCase,
  type ImportSummary,
} from "@/lib/evaluate/types";
import { cn } from "@/lib/utils";
import { onTabListKeyDown } from "./tabKeys";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aqua";
const inputCls = cn(
  "w-full rounded-xl border border-line-soft bg-ink/60 px-3 py-2 text-sm text-mist placeholder:text-mist-faint focus:border-aqua/50",
  focusRing,
);
const labelCls = "mb-1 block text-xs font-semibold uppercase tracking-[0.12em] text-mist-faint";

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function ChipEditor({
  values,
  onChange,
  placeholder,
  ariaLabel,
  id,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  ariaLabel: string;
  id: string;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const add = () => {
    const value = draft.trim();
    if (!value) return;
    if (!values.includes(value)) onChange([...values, value]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line-soft bg-ink/60 px-2 py-1.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-aqua">
      {values.map((value) => (
        <span
          key={value}
          className="inline-flex items-center gap-1 rounded-full border border-aqua/30 bg-aqua/10 px-2 py-0.5 font-mono text-[11px] text-aqua"
        >
          {value}
          <button
            type="button"
            aria-label={`Remove ${value}`}
            onClick={() => {
              onChange(values.filter((v) => v !== value));
              inputRef.current?.focus();
            }}
            className={cn("rounded-sm text-aqua/70 hover:text-mist", focusRing)}
          >
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        id={id}
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder={values.length === 0 ? placeholder : "Add…"}
        aria-label={ariaLabel}
        className="min-w-[120px] flex-1 bg-transparent px-1 py-0.5 font-mono text-xs text-mist placeholder:text-mist-faint focus:outline-none"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dataset Library
// ---------------------------------------------------------------------------

export function DatasetLibrary() {
  const { state, dispatch, refreshDatasets, openDatasetEditor } = useEvaluate();
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Set by "Keep" so focus returns to the Delete button that reappears.
  const refocusDeleteRef = useRef<string | null>(null);
  // Stable callback: focuses "Keep" once, when the confirm row mounts.
  const keepRef = useCallback((el: HTMLButtonElement | null) => el?.focus(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return state.datasets;
    return state.datasets.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q),
    );
  }, [state.datasets, query]);

  const create = async () => {
    if (!newName.trim() || creating || state.core !== "online") return;
    setCreating(true);
    try {
      const dataset = await createDataset({
        name: newName.trim(),
        description: newDescription.trim(),
      });
      setNewName("");
      setNewDescription("");
      await refreshDatasets();
      await openDatasetEditor(dataset.id);
      dispatch({
        type: "notice",
        notice: { kind: "info", text: `Dataset "${dataset.name}" created.` },
      });
    } catch (err) {
      dispatch({
        type: "notice",
        notice: {
          kind: "error",
          text: err instanceof Error ? err.message : "Could not create the dataset.",
        },
      });
    } finally {
      setCreating(false);
    }
  };

  const remove = async (dataset: Dataset) => {
    try {
      await deleteDataset(dataset.id);
      if (state.editingDataset?.id === dataset.id) {
        dispatch({ type: "editing-dataset", dataset: null });
      }
      await refreshDatasets();
      // The focused card is gone: move focus somewhere predictable.
      searchRef.current?.focus();
      dispatch({
        type: "notice",
        notice: { kind: "info", text: `Dataset "${dataset.name}" deleted.` },
      });
    } catch (err) {
      dispatch({
        type: "notice",
        notice: {
          kind: "error",
          text: err instanceof Error ? err.message : "Could not delete the dataset.",
        },
      });
    } finally {
      setConfirmDeleteId(null);
    }
  };

  return (
    <section className="rounded-3xl border border-line bg-panel/70 p-5 shadow-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
          <Database className="h-4 w-4 text-aqua" aria-hidden />
          Dataset library
        </h2>
        <span className="text-xs text-mist-faint">
          {state.datasets.length} dataset{state.datasets.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="relative mt-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-faint" aria-hidden />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search datasets…"
          aria-label="Search datasets"
          className={cn(inputCls, "pl-9")}
        />
      </div>

      <p role="status" className="sr-only">
        {query.trim() ? `${filtered.length} dataset${filtered.length === 1 ? "" : "s"} match the search.` : ""}
      </p>
      <p role="status" className="sr-only">
        {state.editingDataset ? `Editing dataset ${state.editingDataset.name}.` : ""}
      </p>

      {state.core !== "online" ? (
        <p className="mt-4 text-sm leading-relaxed text-mist-dim">
          Datasets live on the Python core — start it to see the library.
        </p>
      ) : filtered.length === 0 ? (
        <p className="mt-4 text-sm leading-relaxed text-mist-dim">
          {state.datasets.length === 0
            ? "No datasets yet. Create one below — a dataset is a reusable list of test cases a harness is measured against."
            : "No datasets match that search."}
        </p>
      ) : (
        <ul className="mt-4 space-y-2">
          {filtered.map((dataset) => {
            const selected = state.editingDataset?.id === dataset.id;
            const inSetup = state.setupDatasetId === dataset.id;
            return (
              <li key={dataset.id}>
                <div
                  className={cn(
                    "rounded-2xl border px-3.5 py-3 transition-colors",
                    selected
                      ? "border-aqua/50 bg-aqua/10"
                      : "border-line bg-white/[0.02] hover:border-aqua/30",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void openDatasetEditor(dataset.id)}
                    aria-current={selected ? "true" : undefined}
                    className={cn("block w-full rounded-lg text-left", focusRing)}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-mist">{dataset.name}</span>
                      <Badge tone="neutral">v{dataset.version}</Badge>
                      {inSetup && <Badge tone="aqua">In setup</Badge>}
                    </span>
                    {dataset.description && (
                      <span className="mt-1 block truncate text-xs text-mist-dim">
                        {dataset.description}
                      </span>
                    )}
                    <span className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-mist-faint">
                      <span>
                        {dataset.case_count} case{dataset.case_count === 1 ? "" : "s"}
                      </span>
                      <span className="font-mono">{shortHash(dataset.fingerprint)}</span>
                      <span>{new Date(dataset.updated_at).toLocaleDateString()}</span>
                    </span>
                  </button>
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({ type: "setup-dataset", datasetId: dataset.id })
                      }
                      className={cn("rounded-full border border-aqua/30 px-2.5 py-1 text-[11px] font-semibold text-aqua hover:bg-aqua/10", focusRing)}
                      aria-label={`Use in setup: ${dataset.name}`}
                      title="Use this dataset in the evaluation setup"
                    >
                      Use in setup
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const clone = await cloneDataset(dataset.id);
                          await refreshDatasets();
                          dispatch({
                            type: "notice",
                            notice: { kind: "info", text: `Cloned as "${clone.name}".` },
                          });
                        } catch (err) {
                          dispatch({
                            type: "notice",
                            notice: {
                              kind: "error",
                              text: err instanceof Error ? err.message : "Clone failed.",
                            },
                          });
                        }
                      }}
                      aria-label={`Clone ${dataset.name}`}
                      className={cn("rounded-full border border-line-soft px-2.5 py-1 text-[11px] font-medium text-mist-dim hover:text-mist", focusRing)}
                    >
                      <Copy size={11} className="mr-1 inline" /> Clone
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportDataset(dataset)}
                      aria-label={`JSONL export: ${dataset.name}`}
                      className={cn("rounded-full border border-line-soft px-2.5 py-1 text-[11px] font-medium text-mist-dim hover:text-mist", focusRing)}
                    >
                      <Download size={11} className="mr-1 inline" /> JSONL
                    </button>
                    {confirmDeleteId === dataset.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void remove(dataset)}
                          aria-label={`Confirm delete ${dataset.name}`}
                          className={cn("rounded-full border border-pink/50 bg-pink/10 px-2.5 py-1 text-[11px] font-semibold text-pink", focusRing)}
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          ref={keepRef}
                          onClick={() => {
                            refocusDeleteRef.current = dataset.id;
                            setConfirmDeleteId(null);
                          }}
                          aria-label={`Keep ${dataset.name}`}
                          className={cn("rounded-full border border-line-soft px-2.5 py-1 text-[11px] text-mist-dim", focusRing)}
                        >
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        ref={(el) => {
                          if (el && refocusDeleteRef.current === dataset.id) {
                            refocusDeleteRef.current = null;
                            el.focus();
                          }
                        }}
                        onClick={() => setConfirmDeleteId(dataset.id)}
                        aria-label={`Delete ${dataset.name}`}
                        className={cn("rounded-full border border-line-soft px-2.5 py-1 text-[11px] font-medium text-mist-dim hover:text-pink", focusRing)}
                      >
                        <Trash2 size={11} className="mr-1 inline" /> Delete
                      </button>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-5 border-t border-line-soft pt-4">
        <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
          New dataset
        </h3>
        <label className={cn(labelCls, "mt-3")} htmlFor="new-dataset-name">
          Name
        </label>
        <input
          id="new-dataset-name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="e.g. Support agent — core flows"
          className={inputCls}
        />
        <label className={cn(labelCls, "mt-3")} htmlFor="new-dataset-description">
          Description
        </label>
        <input
          id="new-dataset-description"
          value={newDescription}
          onChange={(e) => setNewDescription(e.target.value)}
          placeholder="What this dataset measures (optional)"
          className={inputCls}
        />
        <Button
          variant="secondary"
          size="md"
          className="mt-3 !h-9 !px-4 !text-xs aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={!newName.trim() || creating || state.core !== "online"}
          onClick={() => void create()}
        >
          <FilePlus2 size={14} /> {creating ? "Creating…" : "Create dataset"}
        </Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Dataset Editor
// ---------------------------------------------------------------------------

function emptyCase(): EvalCase {
  return { name: "", prompt: "", must_contain: [], must_not_contain: [], max_cost_usd: null };
}

export function DatasetEditor() {
  const { state, dispatch, refreshDatasets, openDatasetEditor } = useEvaluate();
  const editing = state.editingDataset;
  const [tab, setTab] = useState<"cases" | "jsonl">("cases");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [cases, setCases] = useState<EvalCase[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [saving, setSaving] = useState(false);
  const [jsonl, setJsonl] = useState("");
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [importing, setImporting] = useState(false);
  const [copied, setCopied] = useState(false);
  // The dataset id the editor draft was last synced from. The editor
  // re-fetches after every save/import, which hands the effect a new
  // object for the SAME dataset — that must refresh the draft (so the
  // imported cases appear) without wiping the import summary the user
  // is reading. Only switching to a different dataset clears it.
  const lastEditingIdRef = useRef<string | null>(null);
  // Element to focus after the next case list change (add / delete).
  const focusIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!focusIdRef.current) return;
    document.getElementById(focusIdRef.current)?.focus();
    focusIdRef.current = null;
  }, [cases]);

  // Load the editor draft whenever a different dataset is opened.
  useEffect(() => {
    if (!editing) {
      setName("");
      setDescription("");
      setCases([]);
      setSavedSnapshot("");
      setJsonl("");
      setImportSummary(null);
      lastEditingIdRef.current = null;
      return;
    }
    const idChanged = lastEditingIdRef.current !== editing.id;
    lastEditingIdRef.current = editing.id;
    setName(editing.name);
    setDescription(editing.description);
    setCases(editing.cases ?? []);
    setSavedSnapshot(
      JSON.stringify({ name: editing.name, description: editing.description, cases: editing.cases ?? [] }),
    );
    setJsonl(
      (editing.cases ?? [])
        .map((c) => JSON.stringify(c))
        .join("\n"),
    );
    if (idChanged) setImportSummary(null);
  }, [editing]);

  const dirty =
    editing !== null &&
    JSON.stringify({ name, description, cases }) !== savedSnapshot;

  const duplicateName = useMemo(() => {
    const seen = new Set<string>();
    for (const c of cases) {
      if (!c.name.trim()) continue;
      if (seen.has(c.name.trim())) return c.name.trim();
      seen.add(c.name.trim());
    }
    return null;
  }, [cases]);

  const unnamedCase = cases.some((c) => !c.name.trim() || !c.prompt.trim());

  const save = async () => {
    if (!editing || !dirty || saving || duplicateName || unnamedCase) return;
    setSaving(true);
    try {
      const updated = await updateDataset(editing.id, { name, description, cases });
      setSavedSnapshot(JSON.stringify({ name, description, cases }));
      await refreshDatasets();
      await openDatasetEditor(updated.id);
      dispatch({
        type: "notice",
        notice: {
          kind: "info",
          text: `Dataset "${updated.name}" saved as v${updated.version}. Earlier evaluations keep their old version.`,
        },
      });
    } catch (err) {
      dispatch({
        type: "notice",
        notice: {
          kind: "error",
          text: err instanceof Error ? err.message : "Could not save the dataset.",
        },
      });
    } finally {
      setSaving(false);
    }
  };

  const doImport = async () => {
    if (!editing || !jsonl.trim() || importing) return;
    setImporting(true);
    try {
      const summary = await importDatasetCases(editing.id, jsonl);
      setImportSummary(summary);
      await refreshDatasets();
      await openDatasetEditor(editing.id);
      dispatch({
        type: "notice",
        notice: {
          kind: summary.rejected > 0 ? "error" : "info",
          text:
            summary.rejected > 0
              ? `Imported ${summary.imported} case${summary.imported === 1 ? "" : "s"}, rejected ${summary.rejected} — see the errors below.`
              : `Imported ${summary.imported} case${summary.imported === 1 ? "" : "s"}.`,
        },
      });
    } catch (err) {
      dispatch({
        type: "notice",
        notice: {
          kind: "error",
          text: err instanceof Error ? err.message : "Import failed.",
        },
      });
    } finally {
      setImporting(false);
    }
  };

  if (!editing) {
    return (
      <section className="rounded-3xl border border-line bg-panel/70 p-5 shadow-panel">
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
          <Pencil className="h-4 w-4 text-aqua" aria-hidden />
          Dataset editor
        </h2>
        <p className="mt-4 text-sm leading-relaxed text-mist-dim">
          Select a dataset from the library to inspect and edit its cases,
          or create a new one. Cases are the EvalCase contract from the
          Python core: a name, a prompt, what the answer must (not)
          contain, and an optional per-case cost cap.
        </p>
      </section>
    );
  }

  return (
    <section className="min-w-0 rounded-3xl border border-line bg-panel/70 p-5 shadow-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-mist-faint">
          <Pencil className="h-4 w-4 text-aqua" aria-hidden />
          Dataset editor
        </h2>
        <span className="flex items-center gap-2 text-xs text-mist-faint">
          <Badge tone="neutral">v{editing.version}</Badge>
          <span className="font-mono">{shortHash(editing.fingerprint)}</span>
          {dirty && <Badge tone="pink">Unsaved changes</Badge>}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="edit-dataset-name">Name</label>
          <input
            id="edit-dataset-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="edit-dataset-description">Description</label>
          <input
            id="edit-dataset-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={inputCls}
          />
        </div>
      </div>

      <div className="mt-4 flex gap-2" role="tablist" aria-label="Editor view" onKeyDown={onTabListKeyDown}>
        <button
          type="button"
          role="tab"
          id="editor-tab-cases"
          aria-selected={tab === "cases"}
          aria-controls={tab === "cases" ? "editor-panel-cases" : undefined}
          tabIndex={tab === "cases" ? 0 : -1}
          onClick={() => setTab("cases")}
          className={cn(
            "rounded-full border px-3.5 py-2 text-xs font-semibold",
            focusRing,
            tab === "cases"
              ? "border-aqua/50 bg-aqua/10 text-aqua"
              : "border-line-soft text-mist-dim hover:text-mist",
          )}
        >
          Cases ({cases.length})
        </button>
        <button
          type="button"
          role="tab"
          id="editor-tab-jsonl"
          aria-selected={tab === "jsonl"}
          aria-controls={tab === "jsonl" ? "editor-panel-jsonl" : undefined}
          tabIndex={tab === "jsonl" ? 0 : -1}
          onClick={() => setTab("jsonl")}
          className={cn(
            "rounded-full border px-3.5 py-2 text-xs font-semibold",
            focusRing,
            tab === "jsonl"
              ? "border-aqua/50 bg-aqua/10 text-aqua"
              : "border-line-soft text-mist-dim hover:text-mist",
          )}
        >
          JSONL import / export
        </button>
      </div>

      {tab === "cases" ? (
        <div className="mt-4" role="tabpanel" id="editor-panel-cases" aria-labelledby="editor-tab-cases">
          {cases.length === 0 ? (
            <p className="text-sm leading-relaxed text-mist-dim">
              No cases yet — add one below, or paste JSONL in the other tab.
            </p>
          ) : (
            <ul className="space-y-4">
              {cases.map((c, i) => (
                <li key={`${editing.id}-${i}`} className="rounded-2xl border border-line bg-ink/40 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-[0.14em] text-mist-faint">
                      Case {i + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete case ${c.name || i + 1}`}
                      onClick={() => {
                        const left = cases.length - 1;
                        focusIdRef.current = left ? `case-name-${Math.min(i, left - 1)}` : "add-case";
                        setCases(cases.filter((_, j) => j !== i));
                      }}
                      className={cn("rounded-md p-1 text-mist-faint hover:text-pink", focusRing)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-[220px_minmax(0,1fr)]">
                    <div>
                      <label className={labelCls} htmlFor={`case-name-${i}`}>Name (id)</label>
                      <input
                        id={`case-name-${i}`}
                        value={c.name}
                        onChange={(e) => {
                          const next = [...cases];
                          next[i] = { ...next[i], name: e.target.value };
                          setCases(next);
                        }}
                        placeholder="order-status"
                        className={cn(inputCls, "font-mono text-[13px]")}
                      />
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`case-prompt-${i}`}>Prompt</label>
                      <textarea
                        id={`case-prompt-${i}`}
                        value={c.prompt}
                        onChange={(e) => {
                          const next = [...cases];
                          next[i] = { ...next[i], prompt: e.target.value };
                          setCases(next);
                        }}
                        rows={2}
                        placeholder="What should the harness answer?"
                        className={cn(inputCls, "resize-y")}
                      />
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor={`case-contain-${i}`}>Must contain</label>
                      <ChipEditor
                        id={`case-contain-${i}`}
                        values={c.must_contain}
                        onChange={(next) => {
                          const updated = [...cases];
                          updated[i] = { ...updated[i], must_contain: next };
                          setCases(updated);
                        }}
                        placeholder="e.g. #4821 — press Enter to add"
                        ariaLabel={`Must contain phrases for case ${i + 1}`}
                      />
                    </div>
                    <div>
                      <label className={labelCls} htmlFor={`case-not-contain-${i}`}>Must not contain</label>
                      <ChipEditor
                        id={`case-not-contain-${i}`}
                        values={c.must_not_contain}
                        onChange={(next) => {
                          const updated = [...cases];
                          updated[i] = { ...updated[i], must_not_contain: next };
                          setCases(updated);
                        }}
                        placeholder="e.g. refunded — press Enter to add"
                        ariaLabel={`Must not contain phrases for case ${i + 1}`}
                      />
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <label className="text-xs text-mist-dim" htmlFor={`case-cost-${i}`}>
                      Max cost / case ($, optional)
                    </label>
                    <input
                      id={`case-cost-${i}`}
                      type="number"
                      min={0}
                      step={0.01}
                      value={c.max_cost_usd ?? ""}
                      onChange={(e) => {
                        const next = [...cases];
                        const value = e.target.value === "" ? null : Number(e.target.value);
                        next[i] = {
                          ...next[i],
                          max_cost_usd: value !== null && Number.isFinite(value) ? value : null,
                        };
                        setCases(next);
                      }}
                      placeholder="No cap"
                      className={cn("w-28 rounded-xl border border-line-soft bg-ink/60 px-2.5 py-1.5 font-mono text-xs text-mist placeholder:text-mist-faint focus:border-aqua/50", focusRing)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              id="add-case"
              variant="secondary"
              size="md"
              className="!h-9 !px-4 !text-xs"
              onClick={() => {
                focusIdRef.current = `case-name-${cases.length}`;
                setCases([...cases, emptyCase()]);
              }}
            >
              <Plus size={14} /> Add case
            </Button>
            <Button
              variant="primary"
              size="md"
              className="!h-9 !px-4 !text-xs aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={!dirty || !!duplicateName || unnamedCase || saving}
              aria-describedby="dataset-save-hint"
              onClick={() => void save()}
            >
              {saving ? "Saving…" : dirty ? "Save dataset" : "Saved"}
            </Button>
            <span id="dataset-save-hint" role="status">
              {duplicateName && (
                <span className="text-xs font-medium text-pink">
                  Duplicate case name: {duplicateName} — names must be unique.
                </span>
              )}
              {unnamedCase && !duplicateName && (
                <span className="text-xs font-medium text-pink">
                  Every case needs a name and a prompt before saving.
                </span>
              )}
              {dirty && !duplicateName && !unnamedCase && (
                <span className="text-xs text-mist-faint">
                  Saving bumps the version (v{editing.version} → v{editing.version + 1}) and
                  changes the fingerprint — completed evaluations keep the old version.
                </span>
              )}
            </span>
          </div>
        </div>
      ) : (
        <div className="mt-4" role="tabpanel" id="editor-panel-jsonl" aria-labelledby="editor-tab-jsonl">
          <p className="text-sm leading-relaxed text-mist-dim">
            One EvalCase JSON object per line. Valid records are appended
            to this dataset; invalid lines are reported, never silently
            dropped. Editing the text below does not change the dataset
            until you import it.
          </p>
          <textarea
            value={jsonl}
            onChange={(e) => setJsonl(e.target.value)}
            rows={10}
            spellCheck={false}
            aria-label="Dataset cases as JSONL"
            placeholder='{"name": "order-status", "prompt": "Where is order #4821?", "must_contain": ["#4821"]}'
            className={cn(inputCls, "mt-3 font-mono text-xs leading-relaxed")}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              className="!h-9 !px-4 !text-xs aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={!jsonl.trim() || importing}
              onClick={() => void doImport()}
            >
              <Upload size={14} /> {importing ? "Importing…" : "Import JSONL"}
            </Button>
            <Button
              variant="ghost"
              size="md"
              className="!h-9 !px-4 !text-xs"
              onClick={() => void exportDataset(editing)}
            >
              <Download size={14} /> Download current cases
            </Button>
            <Button
              variant="ghost"
              size="md"
              className="!h-9 !px-4 !text-xs"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(jsonl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  /* clipboard unavailable — the textarea is selectable */
                }
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
            </Button>
            <span role="status" className="sr-only">{copied ? "Cases copied to clipboard." : ""}</span>
          </div>
          {importSummary && (
            <div
              className={cn(
                "mt-4 rounded-2xl border px-4 py-3 text-sm",
                importSummary.rejected > 0
                  ? "border-pink/30 bg-pink/10 text-pink"
                  : "border-aqua/30 bg-aqua/10 text-aqua",
              )}
            >
              <p className="font-semibold">
                Imported {importSummary.imported} case{importSummary.imported === 1 ? "" : "s"},
                rejected {importSummary.rejected}.
              </p>
              {importSummary.errors.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs">
                  {importSummary.errors.slice(0, 10).map((e, i) => (
                    <li key={i} className="font-mono leading-relaxed">
                      {e.line !== null ? `line ${e.line}: ` : ""}
                      {e.error}
                    </li>
                  ))}
                  {importSummary.errors.length > 10 && (
                    <li>…and {importSummary.errors.length - 10} more.</li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}