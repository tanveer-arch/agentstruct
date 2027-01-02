/**
 * Client for the harnesslab-core service (Milestone 2).
 *
 * The service is the Python core exposed over local HTTP
 * (~/workspace/proactivity/harnesslab/src/harnesslab/server.py).
 * Every schema the studio renders and every validation result it shows
 * comes from here. When the service is not running, the studio falls
 * back to the committed snapshot (schema.snapshot.json — generated from
 * the same Pydantic models) for the palette/inspector, and validation
 * is honestly reported as unavailable. Nothing is ever faked.
 */
import {
  PRIMITIVE_IDS,
  type DraftSpec,
  type ExportPreview,
  type RegistryPayload,
  type ValidationResult,
} from "./types";
import snapshot from "./schema.snapshot.json";

export const CORE_URL = (
  process.env.NEXT_PUBLIC_AGENSTRUCT_CORE_URL ?? "http://127.0.0.1:8000"
).replace(/\/$/, "");

const TIMEOUT_MS = 3000;

async function fetchJson(
  path: string,
  init?: RequestInit,
  timeoutMs = TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${CORE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
    if (!res.ok) throw new Error(`core ${res.status} on ${path}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkCoreHealth(): Promise<boolean> {
  try {
    const data = (await fetchJson("/api/health", undefined, 2000)) as {
      status?: string;
    };
    return data.status === "ok";
  } catch {
    return false;
  }
}

export async function fetchComponents(): Promise<RegistryPayload> {
  return (await fetchJson("/api/components")) as RegistryPayload;
}

export async function validateSpec(
  draft: DraftSpec,
): Promise<ValidationResult> {
  return (await fetchJson("/api/validate", {
    method: "POST",
    body: JSON.stringify(draftToPayload(draft)),
  })) as ValidationResult;
}

export async function fetchExampleSpec(): Promise<DraftSpec> {
  const canonical = (await fetchJson("/api/spec/example")) as Record<
    string,
    unknown
  >;
  return canonicalToDraft(canonical);
}

/** POST /api/spec/import — the core parses and validates a harness.yaml.
 *  The studio has no YAML parser of its own. */
export async function importSpecYaml(yaml: string): Promise<ValidationResult> {
  return (await fetchJson(
    "/api/spec/import",
    { method: "POST", body: JSON.stringify({ yaml }) },
    15000,
  )) as ValidationResult;
}

/** POST /api/export/preview — validate + build the package, returning
 *  the manifest and every generated file's source for inspection.
 *  Exporting builds the whole package, so it gets a longer timeout. */
export async function exportPreview(
  draft: DraftSpec,
): Promise<ExportPreview> {
  return (await fetchJson(
    "/api/export/preview",
    { method: "POST", body: JSON.stringify(draftToPayload(draft)) },
    15000,
  )) as ExportPreview;
}

/** POST /api/export/download — the package as a zip archive.
 *  Returns the filename from Content-Disposition plus the blob.
 *  The caller posts the *built* spec (from a successful build result),
 *  never the live draft, so the download always matches the inspected
 *  source. Throws with the server's error detail on HTTP 422. */
export async function downloadPackageZip(
  specPayload: Record<string, unknown>,
): Promise<{ filename: string; blob: Blob }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${CORE_URL}/api/export/download`, {
      method: "POST",
      body: JSON.stringify(specPayload),
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
    });
    if (!res.ok) {
      let detail = `core ${res.status} on /api/export/download`;
      try {
        const body = (await res.json()) as { detail?: { errors?: Array<{ msg?: string }>; blocked_by?: string[] } };
        const d = body.detail;
        if (d?.errors?.length) detail = d.errors.map((e) => e.msg).join("; ");
        else if (d?.blocked_by?.length) detail = `blocked by lint: ${d.blocked_by.join(", ")}`;
      } catch {
        /* keep the status-line fallback */
      }
      throw new Error(detail);
    }
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    return { filename: match?.[1] ?? "harness.zip", blob: await res.blob() };
  } finally {
    clearTimeout(timer);
  }
}

/** The committed snapshot — same payload the service serves, generated
 *  from the live Pydantic models by `python -m harnesslab.server
 *  --dump-schema`. Used only when the service is not running. */
export function snapshotRegistry(): RegistryPayload {
  return snapshot as unknown as RegistryPayload;
}

/** Draft -> the JSON object the core validates. Absent primitives are
 *  omitted; the core fills their defaults (proven by
 *  test_validate_fills_defaults_for_absent_primitives). */
export function draftToPayload(draft: DraftSpec): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: draft.name,
    model: draft.model,
    evals: draft.evals,
  };
  for (const field of PRIMITIVE_IDS) {
    if (draft[field] !== undefined) payload[field] = draft[field];
  }
  return payload;
}

/** A full canonical spec (e.g. the support-agent example) -> a draft
 *  with every primitive present. */
export function canonicalToDraft(
  canonical: Record<string, unknown>,
): DraftSpec {
  const draft: DraftSpec = {
    name: typeof canonical.name === "string" ? canonical.name : "untitled-harness",
    model:
      typeof canonical.model === "string" ? canonical.model : "gpt-4o-mini",
    evals: Array.isArray(canonical.evals)
      ? (canonical.evals as Array<Record<string, unknown>>).map((c) => ({
          name: typeof c.name === "string" ? c.name : "",
          prompt: typeof c.prompt === "string" ? c.prompt : "",
          must_contain: Array.isArray(c.must_contain)
            ? (c.must_contain as string[])
            : [],
          must_not_contain: Array.isArray(c.must_not_contain)
            ? (c.must_not_contain as string[])
            : [],
          max_cost_usd:
            typeof c.max_cost_usd === "number" ? c.max_cost_usd : null,
        }))
      : [],
  };
  for (const field of PRIMITIVE_IDS) {
    const value = canonical[field];
    if (value && typeof value === "object") {
      draft[field] = value as Record<string, unknown>;
    }
  }
  return draft;
}
