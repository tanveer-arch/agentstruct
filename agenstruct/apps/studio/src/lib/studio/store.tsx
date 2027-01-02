/**
 * Build Studio state (Milestone 2).
 *
 * ONE source of truth: the draft HarnessSpec (`spec`) plus the set of
 * primitives on the canvas (`present`) and their positions. Canvas
 * nodes, edges, inspector fields and the Spec panel are all *derived*
 * from that state — there is no second copy of a component's config
 * anywhere. A config change updates the spec; the spec is what the
 * core validates and serializes.
 *
 * Graph semantics (PRD §17.2, resolved for this milestone — see
 * docs/IMPLEMENTATION_STATUS.md): primitives are singleton fields of
 * one HarnessSpec, so there are no primitive-to-primitive dependencies.
 * The canvas is hub-and-spoke: one hub node (the harness itself) with
 * one membership edge per primitive present. Edges are derived from
 * `present`, never stored. Connecting two primitives is rejected with
 * an explanation; deleting a membership edge removes that primitive.
 */
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import {
  checkCoreHealth,
  downloadPackageZip,
  draftToPayload,
  exportPreview,
  fetchComponents,
  snapshotRegistry,
  validateSpec,
} from "./api";
import { importSpecFile } from "./importSpec";
import {
  BUILD_STORAGE_KEY,
  DRAFT_STORAGE_KEY,
  HUB_POSITION,
  PRIMITIVE_BY_DISPLAY,
  PRIMITIVE_IDS,
  PRIMITIVE_SLOTS,
  type BuildResult,
  type BuildState,
  type DraftSpec,
  type EvalCaseDraft,
  type ExportPreview,
  type NodePosition,
  type PrimitiveId,
  type PydanticError,
  type RegistryPayload,
  type ValidationResult,
} from "./types";

export type CoreStatus = "checking" | "online" | "offline";
export type BottomTab = "spec" | "validation" | "build";

export type Notice = { kind: "info" | "error"; text: string };

export type ImportFailure = { fileName: string; errors: PydanticError[] };

export interface StudioState {
  registry: RegistryPayload | null;
  registrySource: "live" | "snapshot" | null;
  core: CoreStatus;
  spec: DraftSpec;
  present: PrimitiveId[];
  positions: Record<string, NodePosition>;
  selected: string | null; // "hub" | PrimitiveId | null
  validation: ValidationResult | null;
  validating: boolean;
  lastValidatedAt: string | null;
  dirty: boolean;
  savedAt: string | null;
  notice: Notice | null;
  importing: boolean;
  /** Why the last import was refused. Stays until dismissed, unlike a notice. */
  importFailure: ImportFailure | null;
  bottomTab: BottomTab;
  bottomOpen: boolean;
  paletteOpen: boolean;
  inspectorOpen: boolean;
  /** Milestone 3 build state. Draft / validated spec / compiled package /
   *  downloaded artifact are four different states — this is the
   *  compiled-package one. */
  build: BuildState;
}

type Action =
  | { type: "registry"; registry: RegistryPayload; source: "live" | "snapshot" }
  | { type: "core"; status: CoreStatus }
  | { type: "add"; id: PrimitiveId; position?: NodePosition }
  | { type: "remove"; id: PrimitiveId }
  | { type: "update-field"; id: PrimitiveId; field: string; value: unknown }
  | { type: "update-harness"; field: "name" | "model"; value: string }
  | { type: "add-eval" }
  | { type: "update-eval"; index: number; patch: Partial<EvalCaseDraft> }
  | { type: "remove-eval"; index: number }
  | { type: "select"; id: string | null }
  | { type: "select-changes"; changes: Array<{ id: string; selected: boolean }> }
  | { type: "move-node"; id: string; position: NodePosition }
  | { type: "set-validation"; result: ValidationResult }
  | { type: "set-validating"; value: boolean }
  | { type: "set-build"; patch: Partial<BuildState> }
  | { type: "set-build-result"; result: BuildResult }
  | { type: "set-viewer"; open: boolean; file?: string | null }
  | { type: "set-notice"; notice: Notice | null }
  | { type: "set-importing"; value: boolean }
  | { type: "set-import-failure"; failure: ImportFailure | null }
  | { type: "set-bottom"; tab?: BottomTab; open?: boolean }
  | { type: "set-drawer"; which: "palette" | "inspector"; open: boolean }
  | { type: "load-draft"; spec: DraftSpec; present: PrimitiveId[]; positions: Record<string, NodePosition>; fromStorage?: boolean }
  | { type: "mark-saved"; at: string };

function defaultDraft(): DraftSpec {
  return { name: "untitled-harness", model: "gpt-4o-mini", evals: [] };
}

const initialBuild: BuildState = {
  status: "idle",
  stage: null,
  result: null,
  error: null,
  buildErrors: [],
  buildFindings: [],
  outdated: false,
  viewerOpen: false,
  viewerFile: null,
};

export const initialState: StudioState = {
  registry: null,
  registrySource: null,
  core: "checking",
  spec: defaultDraft(),
  present: [],
  positions: { hub: HUB_POSITION },
  selected: null,
  validation: null,
  validating: false,
  lastValidatedAt: null,
  dirty: false,
  savedAt: null,
  notice: null,
  importing: false,
  importFailure: null,
  bottomTab: "spec",
  bottomOpen: true,
  paletteOpen: false,
  inspectorOpen: false,
  build: initialBuild,
};

/** A spec-mutating action: if a build exists, it is now outdated — the
 *  old build is preserved (and still downloadable) until a new build
 *  succeeds; it is never silently replaced by a failed build. */
function markBuildOutdated(state: StudioState): StudioState {
  if (!state.build.result) return state;
  return { ...state, build: { ...state.build, outdated: true } };
}

export function reducer(state: StudioState, action: Action): StudioState {
  switch (action.type) {
    case "registry":
      return { ...state, registry: action.registry, registrySource: action.source };
    case "core":
      return { ...state, core: action.status };
    case "add": {
      if (state.present.includes(action.id)) return state;
      const entry = state.registry?.components.find((c) => c.id === action.id);
      if (!entry || entry.status !== "supported" || !entry.field) return state;
      const defaults = entry.defaults ?? {};
      const field = entry.field as keyof DraftSpec;
      return markBuildOutdated({
        ...state,
        spec: { ...state.spec, [field]: { ...defaults } },
        present: [...state.present, action.id],
        positions: {
          ...state.positions,
          [action.id]: action.position ?? PRIMITIVE_SLOTS[action.id],
        },
        selected: action.id,
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    }
    case "remove": {
      if (!state.present.includes(action.id)) return state;
      const entry = state.registry?.components.find((c) => c.id === action.id);
      const next = { ...state.spec };
      if (entry?.field) delete next[entry.field as keyof DraftSpec];
      const positions = { ...state.positions };
      delete positions[action.id];
      return markBuildOutdated({
        ...state,
        spec: next,
        present: state.present.filter((p) => p !== action.id),
        positions,
        selected: state.selected === action.id ? null : state.selected,
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    }
    case "update-field": {
      const entry = state.registry?.components.find((c) => c.id === action.id);
      if (!entry?.field) return state;
      const field = entry.field as keyof DraftSpec;
      const current = (state.spec[field] ?? {}) as Record<string, unknown>;
      return markBuildOutdated({
        ...state,
        spec: { ...state.spec, [field]: { ...current, [action.field]: action.value } },
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    }
    case "update-harness":
      return markBuildOutdated({
        ...state,
        spec: { ...state.spec, [action.field]: action.value },
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    case "add-eval":
      return markBuildOutdated({
        ...state,
        spec: {
          ...state.spec,
          evals: [
            ...state.spec.evals,
            { name: "", prompt: "", must_contain: [], must_not_contain: [], max_cost_usd: null },
          ],
        },
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    case "update-eval":
      return markBuildOutdated({
        ...state,
        spec: {
          ...state.spec,
          evals: state.spec.evals.map((c, i) =>
            i === action.index ? { ...c, ...action.patch } : c,
          ),
        },
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    case "remove-eval":
      return markBuildOutdated({
        ...state,
        spec: { ...state.spec, evals: state.spec.evals.filter((_, i) => i !== action.index) },
        dirty: true,
        validation: null,
        lastValidatedAt: null,
      });
    case "select":
      return { ...state, selected: action.id };
    case "select-changes": {
      // React Flow emits one select change per affected node (deselect
      // the old node, select the new one) in one batch. Applying them
      // one by one would let the deselect clobber the new selection,
      // so the reducer resolves the batch: a newly selected node wins;
      // otherwise a deselect only clears the selection if it was the
      // selected node.
      const newlySelected = action.changes.find((c) => c.selected);
      if (newlySelected) return { ...state, selected: newlySelected.id };
      const deselectedCurrent = action.changes.some(
        (c) => !c.selected && c.id === state.selected,
      );
      return deselectedCurrent ? { ...state, selected: null } : state;
    }
    case "move-node":
      return {
        ...state,
        positions: { ...state.positions, [action.id]: action.position },
        dirty: true,
      };
    case "set-validation":
      return {
        ...state,
        validation: action.result,
        validating: false,
        lastValidatedAt: new Date().toISOString(),
        bottomTab: "validation",
        bottomOpen: true,
      };
    case "set-validating":
      return { ...state, validating: action.value };
    case "set-build":
      return { ...state, build: { ...state.build, ...action.patch } };
    case "set-build-result":
      // Persist the successful build (Milestone 4): the Run Studio
      // reads this key to execute exactly this build, and the Build
      // Studio restores it after a reload. A failed build never
      // overwrites it — only a success writes the key.
      try {
        localStorage.setItem(
          BUILD_STORAGE_KEY,
          JSON.stringify({ ...action.result, builtAt: new Date().toISOString() }),
        );
      } catch {
        /* storage full/unavailable — the in-memory build still works */
      }
      return {
        ...state,
        build: {
          ...state.build,
          status: "success",
          stage: "success",
          result: action.result,
          error: null,
          buildErrors: [],
          buildFindings: [],
          outdated: false,
        },
      };
    case "set-viewer":
      return {
        ...state,
        build: {
          ...state.build,
          viewerOpen: action.open,
          viewerFile: action.open ? (action.file ?? state.build.viewerFile) : null,
        },
      };
    case "set-notice":
      return { ...state, notice: action.notice };
    case "set-importing":
      return { ...state, importing: action.value };
    case "set-import-failure":
      return { ...state, importFailure: action.failure };
    case "set-bottom":
      return {
        ...state,
        bottomTab: action.tab ?? state.bottomTab,
        bottomOpen: action.open ?? state.bottomOpen,
      };
    case "set-drawer":
      return {
        ...state,
        paletteOpen: action.which === "palette" ? action.open : state.paletteOpen,
        inspectorOpen: action.which === "inspector" ? action.open : state.inspectorOpen,
      };
    case "load-draft":
      return markBuildOutdated({
        ...state,
        spec: action.spec,
        present: action.present,
        positions: { hub: HUB_POSITION, ...action.positions },
        selected: null,
        validation: null,
        lastValidatedAt: null,
        importFailure: null,
        // A draft restored from storage is already saved (dirty:false).
        // A fresh load (example, new harness) is NOT saved yet — mark it
        // dirty so the debounced autosave persists it; otherwise leaving
        // the page and coming back silently drops the loaded draft.
        dirty: action.fromStorage ? false : true,
      });
    case "mark-saved":
      return { ...state, dirty: false, savedAt: action.at };
    default:
      return state;
  }
}

export interface StudioApi {
  state: StudioState;
  dispatch: React.Dispatch<Action>;
  addComponent: (id: PrimitiveId, position?: NodePosition) => void;
  removeComponent: (id: PrimitiveId) => void;
  runValidation: () => Promise<void>;
  runBuild: () => Promise<void>;
  downloadBuild: () => Promise<void>;
  saveDraft: () => void;
  loadExample: () => Promise<void>;
  importSpec: (file: File) => Promise<void>;
  newHarness: () => void;
  downloadSpec: () => void;
}

const StudioContext = createContext<StudioApi | null>(null);

export function useStudio(): StudioApi {
  const api = useContext(StudioContext);
  if (!api) throw new Error("useStudio must be used inside StudioProvider");
  return api;
}

/** Findings + schema errors that belong to one canvas node. */
export function nodeIssues(
  state: StudioState,
  nodeId: string,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const v = state.validation;
  if (!v) return { errors, warnings };
  if (nodeId === "hub") {
    for (const f of v.findings) {
      if (f.primitive === "Evals") (f.severity === "error" ? errors : warnings).push(f.message);
    }
    for (const e of v.errors) {
      if (e.loc[0] === "name" || e.loc[0] === "model" || e.loc[0] === "evals") {
        errors.push(`${e.loc.join(".")}: ${e.msg}`);
      }
    }
    return { errors, warnings };
  }
  const id = nodeId as PrimitiveId;
  const field = PRIMITIVE_IDS.includes(id)
    ? state.registry?.components.find((c) => c.id === id)?.field
    : undefined;
  for (const f of v.findings) {
    const mapped = PRIMITIVE_BY_DISPLAY[f.primitive];
    if (mapped === id) {
      (f.severity === "error" ? errors : warnings).push(f.message);
    }
  }
  for (const e of v.errors) {
    if (field && e.loc[0] === field) errors.push(`${e.loc.slice(1).join(".")}: ${e.msg}`);
  }
  return { errors, warnings };
}

export function StudioProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);

  // Load the component registry: live from the Python core when it is
  // running, otherwise the generated snapshot. Poll health so starting
  // the core lights the studio up without a reload.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const online = await checkCoreHealth();
      if (cancelled) return;
      dispatch({ type: "core", status: online ? "online" : "offline" });
      if (online) {
        try {
          const registry = await fetchComponents();
          if (!cancelled) dispatch({ type: "registry", registry, source: "live" });
          return;
        } catch {
          // fall through to snapshot
        }
      }
      if (!cancelled && !state.registry) {
        dispatch({ type: "registry", registry: snapshotRegistry(), source: "snapshot" });
      }
    };
    void load();
    const timer = setInterval(() => {
      void (async () => {
        const online = await checkCoreHealth();
        if (cancelled) return;
        dispatch({ type: "core", status: online ? "online" : "offline" });
        if (online && state.registrySource !== "live") {
          try {
            const registry = await fetchComponents();
            if (!cancelled) dispatch({ type: "registry", registry, source: "live" });
          } catch {
            /* keep snapshot until the next poll */
          }
        }
      })();
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore the autosaved draft once (localStorage only — no DB).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        spec: DraftSpec;
        present: PrimitiveId[];
        positions: Record<string, NodePosition>;
      };
      if (saved.spec && Array.isArray(saved.present)) {
        dispatch({
          type: "load-draft",
          spec: saved.spec,
          present: saved.present.filter((p) => PRIMITIVE_IDS.includes(p)),
          positions: saved.positions ?? {},
          fromStorage: true,
        });
      }
    } catch {
      /* a corrupt draft is ignored; the user starts fresh */
    }
  }, []);

  // Restore the last successful build (Milestone 4): the Build Output
  // tab and the Run Studio both read it. The draft may have changed
  // since the build — compare against the stored draft payload (read
  // from localStorage directly, since this mount effect closes over
  // the initial state) and mark the build outdated when it differs.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(BUILD_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as BuildResult & { builtAt?: string };
      if (!saved?.manifest || !saved?.builtSpec || !saved?.builtDraft) return;
      dispatch({
        type: "set-build-result",
        result: {
          manifest: saved.manifest,
          files: saved.files ?? [],
          builtSpec: saved.builtSpec,
          builtDraft: saved.builtDraft,
          warnings: saved.warnings ?? [],
          downloadedAt: saved.downloadedAt ?? null,
        },
      });
      const draftRaw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (draftRaw) {
        try {
          const draftSaved = JSON.parse(draftRaw) as { spec: DraftSpec };
          if (
            draftSaved?.spec &&
            JSON.stringify(draftToPayload(draftSaved.spec)) !==
              JSON.stringify(saved.builtDraft)
          ) {
            dispatch({ type: "set-build", patch: { outdated: true } });
          }
        } catch {
          /* an unreadable draft cannot prove the build outdated */
        }
      }
    } catch {
      /* a corrupt build record is ignored; the user builds again */
    }
  }, []);

  // Autosave the draft (debounced). The Save Draft button forces the
  // same write immediately. Drafts live only in this browser.
  const saveDraft = useCallback(() => {
    try {
      localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          spec: state.spec,
          present: state.present,
          positions: state.positions,
        }),
      );
      dispatch({ type: "mark-saved", at: new Date().toISOString() });
      dispatch({
        type: "set-notice",
        notice: { kind: "info", text: "Draft saved in this browser (localStorage)." },
      });
    } catch {
      dispatch({
        type: "set-notice",
        notice: { kind: "error", text: "Could not save the draft — browser storage unavailable." },
      });
    }
  }, [state.spec, state.present, state.positions]);

  useEffect(() => {
    if (!state.dirty) return;
    const timer = setTimeout(() => saveDraft(), 800);
    return () => clearTimeout(timer);
  }, [state.dirty, state.spec, state.present, state.positions, saveDraft]);

  // Notices clear themselves after a few seconds.
  useEffect(() => {
    if (!state.notice) return;
    const timer = setTimeout(
      () => dispatch({ type: "set-notice", notice: null }),
      6000,
    );
    return () => clearTimeout(timer);
  }, [state.notice]);

  const runValidation = useCallback(async () => {
    if (state.core !== "online") {
      dispatch({
        type: "set-notice",
        notice: {
          kind: "error",
          text: "Python core is offline — start it first: harnesslab serve (see the Validation tab).",
        },
      });
      dispatch({ type: "set-bottom", tab: "validation", open: true });
      return;
    }
    dispatch({ type: "set-validating", value: true });
    try {
      const result = await validateSpec(state.spec);
      dispatch({ type: "set-validation", result });
    } catch {
      dispatch({ type: "set-validating", value: false });
      dispatch({ type: "core", status: "offline" });
      dispatch({
        type: "set-notice",
        notice: { kind: "error", text: "Validation failed — the Python core stopped responding." },
      });
    }
  }, [state.core, state.spec]);

  /** Verify the artifact the core just built: every file's sha256
   *  (recomputed in the browser) must match the manifest, and sizes
   *  must match. This is the VERIFYING ARTIFACT stage — it checks the
   *  actual bytes, not a status flag. Falls back to size-only checks
   *  when WebCrypto is unavailable. */
  const verifyBuildFiles = useCallback(
    async (preview: ExportPreview): Promise<boolean> => {
      if (!preview.manifest) return false;
      for (const entry of preview.manifest.files) {
        const file = preview.files.find((f) => f.path === entry.path);
        if (!file || file.size_bytes !== entry.size_bytes) return false;
        if (typeof crypto !== "undefined" && crypto.subtle) {
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(file.content),
          );
          const hex = [...new Uint8Array(digest)]
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
          if (hex !== entry.sha256) return false;
        }
      }
      return preview.files.length === preview.manifest.files.length;
    },
    [],
  );

  /** Milestone 3 build pipeline. Stages reflect actual operations:
   *  VALIDATING (real core validation) -> COMPILING (export preview
   *  from the core) -> GENERATING PACKAGE (files received) ->
   *  VERIFYING ARTIFACT (sha256 re-check) -> BUILD SUCCESSFUL.
   *  Nothing is marked successful before the exporter finishes, and a
   *  failed build never replaces a previous successful one. */
  const runBuild = useCallback(async () => {
    if (state.core !== "online") {
      dispatch({
        type: "set-build",
        patch: {
          status: "error",
          stage: null,
          error: "Python core is offline — start it first: harnesslab serve (see the Validation tab).",
        },
      });
      dispatch({ type: "set-bottom", tab: "build", open: true });
      return;
    }
    if (state.build.status === "building") return;
    dispatch({
      type: "set-build",
      patch: { status: "building", stage: "validating", error: null, buildErrors: [], buildFindings: [] },
    });
    dispatch({ type: "set-bottom", tab: "build", open: true });
    try {
      // Stage 1 — VALIDATING: the real Python core validates the draft.
      const validation = await validateSpec(state.spec);
      dispatch({ type: "set-validation", result: validation });
      // set-validation switches the bottom panel to the Validation tab;
      // the build is in progress, so keep the user on the Build tab.
      dispatch({ type: "set-bottom", tab: "build", open: true });
      if (!validation.valid) {
        dispatch({
          type: "set-build",
          patch: {
            status: "error",
            stage: null,
            error: `Schema invalid — ${validation.errors.length} field error${validation.errors.length === 1 ? "" : "s"}. Fix them, then build again.`,
            buildErrors: validation.errors,
            buildFindings: [],
          },
        });
        return;
      }
      const lintErrors = validation.findings.filter((f) => f.severity === "error");
      if (lintErrors.length > 0) {
        dispatch({
          type: "set-build",
          patch: {
            status: "error",
            stage: null,
            error: `Lint blocked the build — ${lintErrors.length} error${lintErrors.length === 1 ? "" : "s"} (${lintErrors.map((f) => f.rule).join(", ")}). Fix them, then build again.`,
            buildErrors: [],
            buildFindings: validation.findings,
          },
        });
        return;
      }
      // Stage 2 — COMPILING: the core runs the real exporter.
      dispatch({ type: "set-build", patch: { stage: "compiling" } });
      const preview = await exportPreview(state.spec);
      if (!preview.valid || !preview.manifest) {
        dispatch({
          type: "set-build",
          patch: {
            status: "error",
            stage: null,
            error: preview.errors.length > 0
              ? `Export refused — ${preview.errors.map((e) => e.msg).join("; ")}`
              : `Export refused by lint — ${(preview.blocked_by ?? []).join(", ")}.`,
            buildErrors: preview.errors,
            buildFindings: preview.findings,
          },
        });
        return;
      }
      // Stage 3 — GENERATING PACKAGE: files arrived with the preview.
      dispatch({ type: "set-build", patch: { stage: "generating" } });
      // Stage 4 — VERIFYING ARTIFACT: re-check every file's hash.
      dispatch({ type: "set-build", patch: { stage: "verifying" } });
      const verified = await verifyBuildFiles(preview);
      if (!verified) {
        dispatch({
          type: "set-build",
          patch: {
            status: "error",
            stage: null,
            error: "Artifact verification failed — a generated file does not match the export manifest. The build was discarded; the previous build (if any) is preserved.",
          },
        });
        return;
      }
      // Stage 5 — BUILD SUCCESSFUL.
      dispatch({
        type: "set-build-result",
        result: {
          manifest: preview.manifest,
          files: preview.files,
          builtSpec: validation.canonical_spec ?? draftToPayload(state.spec),
          builtDraft: draftToPayload(state.spec),
          warnings: preview.warnings ?? validation.findings.filter((f) => f.severity === "warning"),
          downloadedAt: null,
        },
      });
      dispatch({
        type: "set-notice",
        notice: {
          kind: "info",
          text: `Build successful — ${preview.manifest.file_count} files, ${(preview.manifest.total_bytes / 1024).toFixed(1)} KB. Inspect the source or download the package.`,
        },
      });
    } catch {
      dispatch({ type: "core", status: "offline" });
      dispatch({
        type: "set-build",
        patch: {
          status: "error",
          stage: null,
          error: "Build failed — the Python core stopped responding mid-build. The previous build (if any) is preserved.",
        },
      });
    }
  }, [state.core, state.spec, state.build.status, verifyBuildFiles]);

  /** Download the *built* artifact: posts the spec the successful build
   *  was made from, so the zip always matches the inspected source —
   *  even when the draft has since changed (build marked outdated). */
  const downloadBuild = useCallback(async () => {
    const result = state.build.result;
    if (!result) return;
    try {
      const { filename, blob } = await downloadPackageZip(result.builtSpec);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      dispatch({
        type: "set-build",
        patch: {
          result: { ...result, downloadedAt: new Date().toISOString() },
        },
      });
      dispatch({
        type: "set-notice",
        notice: { kind: "info", text: `Downloaded ${filename} — a standalone Python package. No Agenstruct frontend needed to run it.` },
      });
    } catch (err) {
      dispatch({
        type: "set-notice",
        notice: {
          kind: "error",
          text: `Download failed: ${err instanceof Error ? err.message : "unknown error"} — the build is preserved, try again.`,
        },
      });
    }
  }, [state.build.result]);

  const loadExample = useCallback(async () => {
    try {
      const { fetchExampleSpec } = await import("./api");
      const draft = await fetchExampleSpec();
      const present = PRIMITIVE_IDS.filter(
        (id) => draft[id as keyof DraftSpec] !== undefined,
      );
      dispatch({ type: "load-draft", spec: draft, present, positions: {} });
      dispatch({
        type: "set-notice",
        notice: { kind: "info", text: "Loaded the support-agent example from the Python core." },
      });
    } catch {
      dispatch({
        type: "set-notice",
        notice: {
          kind: "error",
          text: "Could not load the example — the Python core is offline.",
        },
      });
    }
  }, []);

  /** Replace the draft with an exported harness.yaml. The draft is only
   *  touched after the core has accepted the whole file. */
  const importSpec = useCallback(async (file: File) => {
    dispatch({ type: "set-importing", value: true });
    dispatch({ type: "set-import-failure", failure: null });
    try {
      const result = await importSpecFile(file);
      if (!result.ok) {
        dispatch({
          type: "set-import-failure",
          failure: { fileName: file.name, errors: result.errors },
        });
        return;
      }
      const present = PRIMITIVE_IDS.filter((id) => result.draft[id] !== undefined);
      dispatch({ type: "load-draft", spec: result.draft, present, positions: {} });
      dispatch({ type: "set-validation", result: result.validation });
      dispatch({
        type: "set-notice",
        notice: { kind: "info", text: `Imported ${file.name}, validated by the Python core.` },
      });
    } catch {
      dispatch({
        type: "set-notice",
        notice: {
          kind: "error",
          text: "Import failed — the Python core did not answer. Your harness was not changed.",
        },
      });
    } finally {
      dispatch({ type: "set-importing", value: false });
    }
  }, []);

  const newHarness = useCallback(() => {
    dispatch({ type: "load-draft", spec: defaultDraft(), present: [], positions: {} });
    dispatch({
      type: "set-notice",
      notice: { kind: "info", text: "New empty harness. Drag a component from the library to begin." },
    });
  }, []);

  const downloadSpec = useCallback(() => {
    const payload = state.validation?.canonical_spec ?? draftToPayload(state.spec);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${state.spec.name || "harness"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [state.spec, state.validation]);

  const addComponent = useCallback(
    (id: PrimitiveId, position?: NodePosition) => {
      dispatch({ type: "add", id, position });
    },
    [],
  );

  const removeComponent = useCallback((id: PrimitiveId) => {
    dispatch({ type: "remove", id });
  }, []);

  const api = useMemo<StudioApi>(
    () => ({
      state,
      dispatch,
      addComponent,
      removeComponent,
      runValidation,
      runBuild,
      downloadBuild,
      saveDraft,
      loadExample,
      importSpec,
      newHarness,
      downloadSpec,
    }),
    [state, addComponent, removeComponent, runValidation, runBuild, downloadBuild, saveDraft, loadExample, importSpec, newHarness, downloadSpec],
  );

  return <StudioContext.Provider value={api}>{children}</StudioContext.Provider>;
}
