# Running Harness Evaluations in GitHub Actions (CI)

Agenstruct provides an example GitHub Actions workflow at
[`examples/github-actions/harness-evals.yml`](../../examples/github-actions/harness-evals.yml)
that lints a harness, builds its standalone Python package, and runs **dry-run/mock** checks
with **zero provider API keys**.

## Quick setup

1. Copy the example workflow into your repository:

   ```bash
   mkdir -p .github/workflows
   cp examples/github-actions/harness-evals.yml .github/workflows/harness-evals.yml
   ```

2. Update the `env` block to point at your harness project and generated package name:

   ```yaml
   env:
     HARNESS_PROJECT: harnesslab/examples/support-agent
     BUILT_DIR: /tmp/agenstruct-ci-build
     BUILT_PACKAGE_DIR: support-agent-harness
     BUILT_PACKAGE: support_agent
   ```

3. Push or open a pull request touching your harness directory. GitHub Actions will:
   - Run `harnesslab lint` and **fail CI** if the HarnessSpec has any lint error (exit code `1`).
   - Run `harnesslab build` to compile the standalone package (refused if lint errors exist).
   - Run `harnesslab eval --dry-run` (exits non-zero if any dry-run case fails).
   - Install the generated package and run `lint`, a `--mock` smoke run, and `eval --dry-run`.

## Dry-run vs mock vs live evaluations

Keep these three modes distinct in CI reports and pull requests:

| Mode | Command | Provider API keys | What it executes | Cost / tokens |
| --- | --- | --- | --- | --- |
| **Dry-run eval** | `harnesslab eval <project> --dry-run` | None required | Validates harness + eval case wiring using synthetic dry-run estimates only. Does **not** call a model provider. | Estimated dry-run cost only; **not** real provider billing or real model behavior. |
| **Mock run** | `python -m <pkg> run "..." --mock` (or `HARNESSLAB_MOCK_MODEL=1`) | None required | Executes real guardrail/budget gates with a canned `[mock]` response. Does **not** call a model provider. | `$0` because no provider request is made. Not a live model run. |
| **Live eval** | `harnesslab eval <project>` (with provider env vars set) | Required (e.g., via GitHub Actions Secrets) | Calls the configured LLM provider through LiteLLM against real model weights. | Real provider spend/tokens. Unavailable/missing values must be shown as `unknown`, never `$0`. |

> **Important:** Passing dry-run or mock CI checks verifies structure, lint rules, packaging,
> and gate wiring — it does **not** verify live prompt quality, model tool-calling accuracy,
> or real provider cost. Note also that `HARNESSLAB_MOCK_MODEL=1 harnesslab eval` checks
> assertions against the canned `[mock]` string, so keyword assertions (such as expecting
> `"approval"` in `support-agent`'s `refund-needs-approval` case) will fail under mock mode.

## Running the same checks locally

```bash
cd harnesslab
.venv/bin/harnesslab lint examples/support-agent
.venv/bin/harnesslab build examples/support-agent --out /tmp/agenstruct-ci-build
.venv/bin/harnesslab eval examples/support-agent --dry-run
```

## Optional: running live evaluations in CI

This repository's default CI does **not** use provider API keys. If you intentionally enable
live evaluations in your own repository:

- Store provider credentials only in GitHub Actions **Secrets** (never commit keys to specs or workflows).
- Restrict live runs to explicit triggers (e.g., `workflow_dispatch` or trusted branches), never untrusted fork PRs.
- Label results clearly as **live** and keep dry-run/mock outputs clearly separated.
