/**
 * Import a harness.yaml file into a draft. Reading the file happens here;
 * parsing, migration and validation happen in the Python core.
 */
import { canonicalToDraft, importSpecYaml } from "./api";
import type { DraftSpec, PydanticError, ValidationResult } from "./types";

/** Same limit as the core (MAX_SPEC_BYTES), checked before reading the file. */
export const MAX_SPEC_BYTES = 1_000_000;

export type SpecImport =
  | { ok: true; draft: DraftSpec; validation: ValidationResult }
  | { ok: false; errors: PydanticError[] };

function fileError(msg: string): SpecImport {
  return { ok: false, errors: [{ loc: [], msg, type: "spec_import" }] };
}

/** Rejects only when the core cannot be reached. Every problem with the
 *  file is returned, so the caller can show it and keep the current draft. */
export async function importSpecFile(
  file: Pick<File, "size" | "arrayBuffer">,
): Promise<SpecImport> {
  if (file.size > MAX_SPEC_BYTES) {
    return fileError(
      `The file is too large. The limit is ${MAX_SPEC_BYTES.toLocaleString("en-US")} bytes.`,
    );
  }
  let text: string;
  try {
    // file.text() would silently replace bytes that are not UTF-8.
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return fileError("The file could not be read as UTF-8 text.");
  }
  const validation = await importSpecYaml(text);
  if (!validation.valid || !validation.canonical_spec) {
    return { ok: false, errors: validation.errors };
  }
  return { ok: true, draft: canonicalToDraft(validation.canonical_spec), validation };
}
