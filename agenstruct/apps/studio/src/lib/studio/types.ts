/**
 * Studio types (Milestone 2).
 *
 * The Python core is the canonical HarnessSpec (PRD §5.5). These types
 * are the frontend's *typed representation* of the same spec — they are
 * built from the JSON Schemas the core serves (see api.ts), never a
 * second hand-written canonical model. A draft is intentionally
 * partial: a primitive absent from the canvas is absent from the draft,
 * and the core fills its defaults when validating.
 */

export type PrimitiveId =
  | "context"
  | "memory"
  | "guardrails"
  | "cost"
  | "recovery"
  | "verification";

export const PRIMITIVE_IDS: PrimitiveId[] = [
  "context",
  "memory",
  "guardrails",
  "cost",
  "recovery",
  "verification",
];

/** LintFinding.primitive display name -> primitive id. */
export const PRIMITIVE_BY_DISPLAY: Record<string, PrimitiveId> = {
  "Context Budget": "context",
  Memory: "memory",
  Guardrails: "guardrails",
  "Cost Budget": "cost",
  Recovery: "recovery",
  "Runtime Verification": "verification",
};

/** HarnessSpec field name -> primitive id. */
export const PRIMITIVE_BY_FIELD: Record<string, PrimitiveId> = {
  context: "context",
  memory: "memory",
  guardrails: "guardrails",
  cost: "cost",
  recovery: "recovery",
  verification: "verification",
};

export type ByoaCapabilitiesPayload = {
  source: string;
  integration_level: string;
  capabilities: Record<string, string>;
};

export type JsonSchemaProperty = {
  type?: string | string[];
  anyOf?: Array<{ type?: string; enum?: string[] }>;
  enum?: string[];
  default?: unknown;
  items?: { type?: string };
  title?: string;
  description?: string;
};

export type ComponentEntry = {
  id: string;
  category: string;
  name: string;
  short: string;
  description: string;
  icon: string;
  /** HarnessSpec field name, e.g. "memory". Null for planned entries. */
  field: string | null;
  status: "supported" | "planned";
  scope: string;
  /** Live Pydantic JSON Schema (supported entries only). */
  schema?: { properties: Record<string, JsonSchemaProperty> };
  field_help?: Record<string, string>;
  field_options?: Record<string, string[]>;
  defaults?: Record<string, unknown>;
  planned_reason?: string;
};

export type RegistryPayload = {
  version: number;
  spec_model: string;
  known_models: string[];
  harness_help: Record<string, string>;
  eval_schema: { properties: Record<string, JsonSchemaProperty> };
  eval_defaults: Record<string, unknown>;
  eval_help: Record<string, string>;
  components: ComponentEntry[];
};

export type LintFinding = {
  severity: "error" | "warning";
  primitive: string;
  rule: string;
  message: string;
  fix: string;
};

export type PydanticError = {
  loc: string[];
  msg: string;
  type: string;
};

export type ValidationResult = {
  valid: boolean;
  errors: PydanticError[];
  findings: LintFinding[];
  canonical_spec: Record<string, unknown> | null;
  canonical_json: string | null;
};

/** One generated file, as returned by POST /api/export/preview. */
export type ExportFile = {
  path: string;
  content: string;
  size_bytes: number;
  sha256: string;
};

export type ExportManifest = {
  package: string;
  root_dir: string;
  exporter_version: string;
  spec_hash: string;
  built_at: string;
  file_count: number;
  total_bytes: number;
  zip_sha256: string;
  files: Array<{ path: string; size_bytes: number; sha256: string }>;
};

export type ExportPreview = {
  valid: boolean;
  errors: PydanticError[];
  findings: LintFinding[];
  warnings?: LintFinding[];
  blocked_by?: string[];
  manifest: ExportManifest | null;
  files: ExportFile[];
};

/** One successful build, as kept in studio state. */
export type BuildResult = {
  manifest: ExportManifest;
  files: ExportFile[];
  /** The canonical spec this build was made from — downloads post this
   *  spec, so a download always matches the inspected source even if
   *  the draft has changed since (the build is then marked outdated). */
  builtSpec: Record<string, unknown>;
  /** The draft payload the build was made from, as posted. The Run
   *  Studio compares it with the current draft to decide whether the
   *  build is outdated — the canonical spec alone cannot answer that,
   *  because the core fills defaults the draft omits. */
  builtDraft: Record<string, unknown>;
  warnings: LintFinding[];
  downloadedAt: string | null;
};

export type BuildStage =
  | "validating"
  | "compiling"
  | "generating"
  | "verifying"
  | "success";

export type BuildState = {
  status: "idle" | "building" | "success" | "error";
  /** Current stage while building; "success" once done. */
  stage: BuildStage | null;
  result: BuildResult | null;
  /** Human-readable failure; the full errors live in buildErrors. */
  error: string | null;
  buildErrors: PydanticError[];
  buildFindings: LintFinding[];
  /** True when the draft changed after a successful build. The old
   *  build is preserved (and still downloadable) until a new one
   *  succeeds — it is never silently replaced by a failed build. */
  outdated: boolean;
  /** Source-inspector overlay state. */
  viewerOpen: boolean;
  viewerFile: string | null;
};

export type EvalCaseDraft = {
  name: string;
  prompt: string;
  must_contain: string[];
  must_not_contain: string[];
  max_cost_usd: number | null;
};

export type DraftSpec = {
  name: string;
  model: string;
  context?: Record<string, unknown>;
  memory?: Record<string, unknown>;
  guardrails?: Record<string, unknown>;
  cost?: Record<string, unknown>;
  recovery?: Record<string, unknown>;
  verification?: Record<string, unknown>;
  evals: EvalCaseDraft[];
};

export type NodePosition = { x: number; y: number };

/** Fixed canvas slots, relative to the hub node, so a newly added
 *  component never lands on top of another one. */
export const HUB_POSITION: NodePosition = { x: 500, y: 320 };

export const PRIMITIVE_SLOTS: Record<PrimitiveId, NodePosition> = {
  context: { x: 470, y: 20 },
  memory: { x: 850, y: 170 },
  guardrails: { x: 850, y: 490 },
  cost: { x: 470, y: 640 },
  recovery: { x: 90, y: 320 },
  verification: { x: 90, y: 20 },
};

/** Which hub handle an edge from a primitive targets. */
export const PRIMITIVE_HUB_HANDLE: Record<PrimitiveId, string> = {
  context: "hub-top",
  memory: "hub-right",
  guardrails: "hub-right",
  cost: "hub-bottom",
  recovery: "hub-left",
  verification: "hub-left",
};

export const DRAFT_STORAGE_KEY = "agenstruct.studio.draft.v1";

/** Latest successful build, persisted so the Run Studio (/studio/run)
 *  can execute exactly that build after a reload, and so the Build
 *  Studio still shows Built ✓ after a refresh. The Run Studio compares
 *  `builtDraft` with the current draft payload to decide whether the
 *  build is outdated — it never executes a draft. */
export const BUILD_STORAGE_KEY = "agenstruct.studio.build.v1";
