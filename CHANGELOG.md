# Changelog

All notable changes to Agenstruct will be documented here.

The format is based on Keep a Changelog. No public release has been published yet, so existing work is listed under Unreleased rather than assigned a fabricated version or date.

## [Unreleased]

### Added

- Premium landing page with 3D harness globe, interactive How It Works diagram, product walkthrough, and genuine local mock Run Studio screenshot.
- Build Studio with hub-and-spoke canvas, five implemented harness primitives, schema-driven inspector, real Python-core validation, Harness Lint, compiler, source inspector, and generated Python package download.
- Run Studio executing built artifacts in a separate Python subprocess, with mock, dry-run, and live-provider code paths.
- Import of an exported `harness.yaml` into Build Studio, read and validated by the Python core.
- JSONL traces, run history, and Trace Explorer.
- Evaluation Studio with versioned datasets, JSONL import/export, evaluation records, per-case results, and metrics.
- Deterministic read-only trace replay.
- Evidence-based harness A/B comparison over persisted evaluation records.
- Failure Autopsy and CLI A/B experiment in the Python core.
- Public-release preparation: root documentation, contribution/security guidance, CI, issue/PR templates, SWOC starter issues, `/studio` redirect, navbar CTA fix, and configurable Studio core URL.

### Fixed

- Build Studio no longer drops Runtime Verification settings when it validates, builds or downloads a spec.

### Known limitations

- Live provider execution has not been verified with a real provider key.
- Runtime Verification, BYOA, framework adapters, MCP, public SDK, and Custom Component SDK are planned.
- MIT License added (approved by owner 2026-12-27).
