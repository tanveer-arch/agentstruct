import { afterEach, expect, test, vi } from "vitest";
import { canonicalToDraft, draftToPayload } from "./api";
import { importSpecFile, MAX_SPEC_BYTES } from "./importSpec";
import { initialState, reducer } from "./store";
import { PRIMITIVE_IDS, type DraftSpec, type ValidationResult } from "./types";

/** What the core returns for a spec that sets every primitive. */
const canonical = {
  schema_version: "1.1",
  name: "support-agent",
  model: "gpt-4o-mini",
  context: { compact_at: 6000, max_tokens: 8000, never_drop: ["system"] },
  memory: { forget_after_days: 30, persist: ["open_tickets"], store: "sqlite" },
  guardrails: { allowed_tools: ["search_orders"], blocked: ["delete_account"], needs_approval: [] },
  cost: { max_usd_per_run: 0.5, max_usd_per_user_per_day: 5, on_cap: "stop" },
  recovery: { fallback_model: null, max_retries: 2, stop_on_loop: 3 },
  verification: { enabled: true, must_contain: ["#4821"], on_failure: "stop" },
  evals: [
    { name: "case", prompt: "Where is #4821?", must_contain: ["#4821"], must_not_contain: [], max_cost_usd: null },
  ],
};

const accepted: ValidationResult = {
  valid: true,
  errors: [],
  findings: [],
  canonical_spec: canonical,
  canonical_json: JSON.stringify(canonical),
};

function file(content: string | Uint8Array<ArrayBuffer>) {
  return new Blob([content]);
}

function coreAnswers(result: ValidationResult) {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json(result));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

test("the file goes to the core unparsed and the draft is what the core returns", async () => {
  const fetchMock = coreAnswers(accepted);
  const text = "name: support-agent\nprice: ₹ # not parsed here\n";
  const result = await importSpecFile(file(text));

  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toMatch(/\/api\/spec\/import$/);
  expect(JSON.parse(init.body as string)).toEqual({ yaml: text });
  expect(result).toEqual({ ok: true, draft: canonicalToDraft(canonical), validation: accepted });
});

test("an imported spec is sent back to the core with nothing lost", () => {
  const { schema_version, ...fields } = canonical;
  expect(schema_version).toBe("1.1");
  const draft = canonicalToDraft(canonical);
  expect(draftToPayload(draft)).toEqual(fields);
  expect(PRIMITIVE_IDS.every((id) => draft[id] !== undefined)).toBe(true);
});

test("primitives that are not on the canvas stay out of the payload", () => {
  const draft: DraftSpec = { name: "x", model: "mock", evals: [] };
  expect(draftToPayload(draft)).toEqual(draft);
});

test("a refused file gives the core's errors and no draft", async () => {
  const errors = [{ loc: ["memory", "forget"], msg: "Extra inputs are not permitted", type: "extra_forbidden" }];
  coreAnswers({ valid: false, errors, findings: [], canonical_spec: null, canonical_json: null });
  expect(await importSpecFile(file("name: x\n"))).toEqual({ ok: false, errors });
});

test("files that are too large or not UTF-8 never reach the core", async () => {
  const fetchMock = coreAnswers(accepted);
  const tooLarge = await importSpecFile({ size: MAX_SPEC_BYTES + 1, arrayBuffer: async () => new ArrayBuffer(0) });
  expect(tooLarge).toMatchObject({ ok: false, errors: [{ msg: expect.stringContaining("too large") }] });
  const notText = await importSpecFile(file(new Uint8Array([0x6e, 0xff, 0xfe])));
  expect(notText).toMatchObject({ ok: false, errors: [{ msg: expect.stringContaining("UTF-8") }] });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("an unreachable core rejects, so it is not reported as a bad file", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  await expect(importSpecFile(file("name: x\n"))).rejects.toThrow("fetch failed");
});

test("a failed import leaves the harness as it is, and the next good load clears the errors", () => {
  const before = { ...initialState, spec: canonicalToDraft(canonical), present: [...PRIMITIVE_IDS], dirty: false };
  const failure = { fileName: "harness.yaml", errors: [{ loc: [], msg: "The file is empty.", type: "spec_import" }] };
  const failed = reducer(before, { type: "set-import-failure", failure });
  expect(failed).toEqual({ ...before, importFailure: failure });

  const loaded = reducer(failed, { type: "load-draft", spec: before.spec, present: before.present, positions: {} });
  expect(loaded.importFailure).toBeNull();
  // Not saved yet, so the autosave picks it up.
  expect(loaded.dirty).toBe(true);
});
