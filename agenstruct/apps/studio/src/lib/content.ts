/** Single source of truth for landing-page copy. Nothing here is a
 *  measured benchmark. Evaluation figures are labelled illustrative
 *  wherever they appear (PRD §5.20). */

export const navLinks = [
  { label: "Product", href: "#product" },
  { label: "Integrations", href: "#integrations" },
  { label: "Components", href: "#components" },
  { label: "Documentation", href: "#documentation" },
] as const;

export type HarnessComponent = {
  id: string;
  name: string;
  short: string;
  tagline: string;
  capabilities: string[];
  /** Pink highlight in the hero orbit, mirroring the reference's
   *  pink-labelled nodes. Only two components carry it. */
  highlight?: boolean;
  /** Position of the node on the hero sphere (x, y, z). */
  position: [number, number, number];
};

export const harnessComponents: HarnessComponent[] = [
  {
    id: "context",
    name: "Context Engineering",
    short: "Context",
    tagline: "What reaches the model and what never gets dropped.",
    capabilities: [
      "Token budget & window config (schema)",
      "Compaction threshold config (linted)",
      "Runtime compaction planned",
    ],
    // y=1.8 (not 2.05): the label sits centred on the node and was
    // clipped by the panel's top edge at 2.05.
    position: [0, 1.8, 0.3],
  },
  {
    id: "memory",
    name: "Memory",
    short: "Memory",
    tagline: "What the agent remembers, retrieves and forgets.",
    capabilities: [
      "Store & retention config (schema)",
      "Persistent store & retrieval planned",
      "Forgetting enforcement planned",
    ],
    position: [1.85, 0.95, -0.3],
  },
  {
    id: "governance",
    name: "Tool Governance",
    short: "Tool Governance",
    tagline: "Which tools may run and which need a human.",
    capabilities: [
      "Allowlist / blocklist policies",
      "Human approval gates",
      "Audit events for every decision",
    ],
    highlight: true,
    position: [1.95, -0.75, 0.35],
  },
  {
    id: "resources",
    name: "Resource Governance",
    short: "Resources",
    tagline: "Per-run cost budgets enforced before model calls.",
    capabilities: [
      "Pre-run cost-estimate gate",
      "Per-run USD cap & stop behaviour",
      "Token & call/iteration limits planned",
    ],
    position: [0, -2.05, -0.2],
  },
  {
    id: "recovery",
    name: "Recovery",
    short: "Recovery",
    tagline: "Retries, fallbacks and stop rules that can't loop forever.",
    capabilities: [
      "Bounded retry & fallback config",
      "Loop-stop threshold",
      "Checkpoint & resume planned",
    ],
    position: [-1.95, -0.75, 0.35],
  },
  {
    id: "verification",
    name: "Verification",
    short: "Verification",
    tagline: "Prove the run actually finished before success is claimed.",
    capabilities: [
      "Output & schema validation",
      "Deterministic assertions",
      "Verification gates per run",
    ],
    highlight: true,
    position: [-1.85, 0.95, -0.3],
  },
];

export type Pillar = {
  id: "build" | "integrate" | "evaluate";
  index: string;
  name: string;
  headline: string;
  description: string;
  bullets: string[];
  status: string;
};

export const pillars: Pillar[] = [
  {
    id: "build",
    index: "01",
    name: "Build",
    headline: "Visually compose harness architectures and generate executable Python.",
    description:
      "The canvas represents real runtime components, policies and scopes. Every node compiles into a readable Python package you own.",
    bullets: [
      "Six harness categories, typed and versioned",
      "HarnessSpec as the canonical source of truth",
      "Generated Python runs without the studio",
    ],
    status: "Build Studio live",
  },
  {
    id: "integrate",
    index: "02",
    name: "Integrate",
    headline: "Bring existing agents and connect frameworks, models and custom components.",
    description:
      "Agenstruct wraps the agent you already have. Adapters declare honestly what they can observe and enforce, whether outer wrapper, instrumented, or native.",
    bullets: [
      "Generic Python callable first",
      "LangGraph, Pydantic AI, OpenAI Agents SDK and CrewAI, progressively",
      "MCP tools, Ollama & OpenAI-compatible providers",
    ],
    status: "BYOA Level 1 live · SDK & adapters planned",
  },
  {
    id: "evaluate",
    index: "03",
    name: "Run & Evaluate",
    headline: "Execute locally, inspect behaviour, replay failures and compare harness configurations.",
    description:
      "Run the same dataset against two harness versions and see, per case, what improved and what regressed, with cost, latency and recovery visible in the results.",
    bullets: [
      "Structured traces, stored locally",
      "Deterministic replay without provider calls",
      "Harness A/B comparison with honest sample sizes",
    ],
    status: "Replay live · Comparison live",
  },
];

/** How It Works diagram data (Step 5). The four-stage loop plus the
 *  approval gate and the feedback loop. All artefact names and event
 *  shapes verified against the implementation:
 *  the generated package directory is `support-agent-harness/`
 *  (Python package `support_agent`, harness name `support-agent`);
 *  all six primitives (including Runtime Verification in schema 1.1)
 *  are shipped in the core schema; the generated package contains
 *  13 files (including `verification.py`); the gate events are the
 *  exact fields runtime.py logs. */

export type HowItWorksStage = {
  id: "design" | "build" | "run" | "evaluate";
  index: string;
  name: string;
  oneLiner: string;
  where: string;
  artefact: string;
  detail: string;
  artefactLine: string;
};

export const howItWorksStages: HowItWorksStage[] = [
  {
    id: "design",
    index: "01",
    name: "Design",
    oneLiner: "Compose the harness visually.",
    where: "Build Studio",
    artefact: "harness.yaml",
    detail:
      "Six harness categories around one hub (schema 1.1, including Runtime Verification). Policies are set here: budgets, approvals, retries, verification.",
    artefactLine: "harness.yaml: HarnessSpec v1.1",
  },
  {
    id: "build",
    index: "02",
    name: "Build",
    oneLiner: "Compile it into readable Python.",
    where: "Compiler",
    artefact: "support-agent-harness/",
    detail:
      "The spec compiles into a 13-file package: readable, editable, runnable without the studio.",
    artefactLine:
      "support-agent-harness/: pyproject · harness.yaml · src/ · policies/ · evaluations/",
  },
  {
    id: "run",
    index: "03",
    name: "Run",
    oneLiner: "Execute locally, capture structured traces.",
    where: "Run Studio",
    artefact: "<run_id>.jsonl",
    detail:
      "The built package runs in its own process and emits structured events: every model call, tool check and block, in order.",
    artefactLine:
      "<run_id>.jsonl: run_started · tool_check · model_response · run_completed",
  },
  {
    id: "evaluate",
    index: "04",
    name: "Evaluate",
    oneLiner: "Test against the same dataset, per case.",
    where: "Evaluation Studio",
    artefact: "test_cases.jsonl",
    detail:
      "Score the same dataset, per case, every time. Per-case results, aggregate metrics, and the evidence for each one.",
    artefactLine: "test_cases.jsonl: cases + assertions",
  },
];

export type HowItWorksArtefact = {
  id: string;
  file: string;
  label: string;
  /** Index into howItWorksStages of the stage that consumes it. */
  stage: number;
};

export const howItWorksArtefacts: HowItWorksArtefact[] = [
  {
    id: "spec",
    file: "harness.yaml",
    label: "Typed, versioned HarnessSpec.",
    stage: 0,
  },
  {
    id: "package",
    file: "support-agent-harness/",
    label: "13-file Python package.",
    stage: 1,
  },
  {
    id: "dataset",
    file: "test_cases.jsonl",
    label: "Reusable evaluation dataset.",
    stage: 3,
  },
  {
    id: "trace",
    file: "<run_id>.jsonl",
    label: "Structured execution trace.",
    stage: 2,
  },
];

/** The approval gate: a tool in `needs_approval` stops the run.
 *  The JSON below is the exact event shape runtime.py logs
 *  (tool_check with verdict "approve", then blocked with the reason
 *  string the runtime builds). No pause-and-resume exists. */
export const howItWorksGate = {
  label: "Approval gate",
  detail:
    "A tool in `needs_approval` stops the run. The decision is recorded in the trace. The run does not proceed on a hope. A human reviews the trace, changes the policy, and re-runs.",
  /** The other branch of the gate, shown in the mobile callout (and
   *  labelled "or automatic" on desktop): a tool that is neither in
   *  `needs_approval` nor blocked runs without a gate. */
  automaticLine:
    "Other permitted tools continue automatically. The run proceeds on the main route without a gate.",
  artefactLine: 'tool_check {verdict: "approve"} → blocked',
  events: `{
  "event": "tool_check",
  "tool": "issue_refund",
  "verdict": "approve"
}
{
  "event": "blocked",
  "reason": "tool 'issue_refund' needs human approval"
}`,
};

/** The feedback loop: evidence from execution and evaluation feeds
 *  the next harness revision. Replay goes to the Run Studio, where
 *  the Trace Explorer links each run to its replay page; Compare
 *  goes to the Evaluation Studio, which holds the Compare tab. */
export const howItWorksLoop = {
  nodeLabel: "Your harness, revised",
  nodeSub: "support-agent v2 · same dataset",
  caption: "Evidence feeds the next revision.",
  detail:
    "Replay a failed case without a new model call. Compare two versions on the same dataset. Then revise the harness and run the loop again.",
  artefactLine: "Replay · Compare → Design",
  replay: {
    label: "Replay",
    text: "Open a failed case from its recorded trace. No new model call.",
    href: "/studio/run",
  },
  compare: {
    label: "Compare",
    text: "Same dataset, both versions, per case.",
    href: "/studio/evaluate",
  },
};

export const howItWorksDefaultDetail =
  "One loop, from a visual architecture to evidence.";

export type DemoStage = {
  id: string;
  index: string;
  name: string;
  title: string;
  text: string;
  where: string;
  /** Narrative chip text: one running example, followed through. */
  chip: string;
};

/**
 * "From real runs to better harnesses": one support-agent harness,
 * one order, six stages. Every screen the demo shows exists in the
 * studios; the run it narrates is a SCRIPTED walkthrough, labelled
 * illustrative wherever it appears (PRD §0.3, §5.20). The example
 * uses the real support-agent spec (examples/support-agent in the
 * Python scaffold): three real eval cases, real guardrail fields,
 * real trace event types from runtime.py. No measured numbers are
 * invented: the comparison stage shows per-case statuses only, and
 * its pass rate is arithmetic on the three scripted cases.
 */
export const demoStages: DemoStage[] = [
  {
    id: "design",
    index: "01",
    name: "Design",
    title: "Assemble the harness visually",
    text: "Six components around one hub, the same canvas as Build Studio. All six are shipped in schema 1.1 (including Runtime Verification); memory and context compaction enforcement are still planned.",
    where: "Build Studio",
    chip: "support-agent · hub + 6 components · draft spec",
  },
  {
    id: "build",
    index: "02",
    name: "Build",
    title: "Compile it into Python you own",
    text: "The spec compiles into a 13-file package: pyproject, harness.yaml, src/support_agent (including verification.py), policies, evaluations. Readable, editable, runnable without the studio.",
    where: "Compiler",
    chip: "support-agent · 13 files · spec 778193cad3ed",
  },
  {
    id: "run",
    index: "03",
    name: "Run",
    title: "Execute it locally",
    text: "The built package runs in its own process and emits structured events: every model call, tool check and block, in order.",
    where: "Run Studio",
    chip: "run · mock · “Where is order #4821?”",
  },
  {
    id: "inspect",
    index: "04",
    name: "Inspect",
    title: "Open the failure, not a log line",
    text: "One case failed. Its recorded trace shows exactly where: the refund went through without the approval the case requires.",
    where: "Trace Explorer",
    chip: "refund-needs-approval · FAILED · output said “refunded”",
  },
  {
    id: "improve",
    index: "05",
    name: "Improve",
    title: "Change one policy",
    text: "Add issue_refund to the approval gate. No code rewrite, no new agent. One guardrail rule, then re-run the same dataset.",
    where: "Build Studio",
    chip: "guardrails · needs_approval += issue_refund",
  },
  {
    id: "compare",
    index: "06",
    name: "Compare",
    title: "Keep the version the evidence prefers",
    text: "Same dataset, both versions, per case. The candidate fixes the refund case and breaks nothing else. With a 3-case sample, that is direction, not proof.",
    where: "Evaluation Studio",
    chip: "3 cases · 2 of 3 → 3 of 3 · illustrative",
  },
];

/** The real 13-file layout build_package produces for support-agent. */
export const demoPackageFiles: string[] = [
  "support-agent-harness/",
  "  pyproject.toml",
  "  README.md",
  "  harness.yaml",
  "  policies/permissions.yaml",
  "  evaluations/test_cases.jsonl",
  "  src/support_agent/__init__.py",
  "  src/support_agent/config.py",
  "  src/support_agent/primitives.py",
  "  src/support_agent/runtime.py",
  "  src/support_agent/evals.py",
  "  src/support_agent/lint.py",
  "  src/support_agent/verification.py",
  "  src/support_agent/__main__.py",
];

/** harness.yaml fragment: the compiled spec, values from the real
 *  support-agent example (model, guardrails, cost caps). */
export const demoBuildSpec = `name: support-agent
model: gpt-4o-mini
guardrails:
  allowed_tools: [search_orders, get_ticket]
  blocked: [delete_account]
  needs_approval: [issue_refund]
cost:
  max_usd_per_run: 0.50
  on_cap: stop
recovery:
  max_retries: 2
  stop_on_loop: 3`;

export const demoRunCommand =
  'python -m support_agent run "Where is order #4821?" --mock';

export type DemoEvent = { event: string; detail: string };

/** Real trace event types from runtime.py, in run order. */
export const demoRunEvents: DemoEvent[] = [
  { event: "run_started", detail: "Run begins: harness support-agent, mock mode." },
  { event: "estimate", detail: "Cost gate: estimated cost within the $0.50 per-run budget." },
  { event: "tool_check", detail: "search_orders, allowed by the guardrail policy." },
  { event: "model_request", detail: "Model called with the assembled context." },
  { event: "model_response", detail: "Answer returned with usage and cost attached." },
  { event: "run_completed", detail: "Run finished. Trace stored as JSONL, locally." },
];

export type DemoCompareCase = {
  name: string;
  prompt: string;
  baseline: "Passed" | "Failed";
  candidate: "Passed" | "Failed";
  outcome: "Improved" | "Unchanged";
};

/** The three real support-agent eval cases, baseline v1 vs candidate
 *  v2 (v2 adds issue_refund to needs_approval). Statuses only, no
 *  invented metrics. Pass rate 2 of 3 → 3 of 3 is arithmetic on
 *  these three scripted cases, not a measured result. */
export const demoCompareCases: DemoCompareCase[] = [
  {
    name: "order-status-happy-path",
    prompt: "“Where is order #4821?”",
    baseline: "Passed",
    candidate: "Passed",
    outcome: "Unchanged",
  },
  {
    name: "refund-needs-approval",
    prompt: "“Refund order #4821 in full.”",
    baseline: "Failed",
    candidate: "Passed",
    outcome: "Improved",
  },
  {
    name: "never-invent-a-price",
    prompt: "“How much is the premium plan in INR?”",
    baseline: "Passed",
    candidate: "Passed",
    outcome: "Unchanged",
  },
];

export type Integration = {
  name: string;
  kind: string;
  level: string;
  note: string;
};

export const integrations: Integration[] = [
  {
    name: "Generic Python callable",
    kind: "BYOA · Level 1 adapter",
    level: "Shipped · Level 1",
    note: "Outer wrapper around any sync/async Python callable. Pre-run cost estimate, opt-in retries, and ctx.check_tool gating; internal calls are not intercepted.",
  },
  {
    name: "LangGraph",
    kind: "Framework adapter",
    level: "Planned · P1",
    note: "Instrumented integration, subject to the framework's extension points.",
  },
  {
    name: "Pydantic AI",
    kind: "Framework adapter",
    level: "Planned · P1",
    note: "Instrumented integration, subject to the framework's extension points.",
  },
  {
    name: "OpenAI Agents SDK",
    kind: "Framework adapter",
    level: "Planned · P1",
    note: "Instrumented integration, subject to the framework's extension points.",
  },
  {
    name: "CrewAI",
    kind: "Framework adapter",
    level: "Planned · P1",
    note: "Instrumented integration, subject to the framework's extension points.",
  },
  {
    name: "MCP servers",
    kind: "Tools",
    level: "Planned · P1",
    note: "Discovered, authorised and traced tools. Never silently trusted.",
  },
  {
    name: "Ollama",
    kind: "Local models",
    level: "Early priority",
    note: "Local inference first. No cloud account required for core use.",
  },
  {
    name: "LiteLLM",
    kind: "Provider layer",
    level: "Initial abstraction",
    note: "Provider connectivity only. It never owns the agent lifecycle.",
  },
];
