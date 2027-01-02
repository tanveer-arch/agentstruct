# Verify Evaluation History in Agenstruct Studio

Use these checks for Evaluation Studio when changing the history panel or its data loading (PRD §20.6). The checks use the real Studio UI and a read-only Node.js server on a separate port. All responses are simulated. No Python core, API keys, saved evaluations, or extra project dependencies are needed.

**What to check** — An empty history is confirmed only when the history request succeeds with an empty array. A healthy core alone cannot confirm that the history loaded. Check the network response alongside the panel.

## Run it locally

1. In a separate checkout, use Node.js 20 or newer and run the following PowerShell commands from the repository root. Keep this terminal open. Use a free port 3000 so the browser origin matches the fixture.

   ```powershell
   Set-Location agenstruct/apps/studio
   npm ci
   $env:NEXT_PUBLIC_AGENSTRUCT_CORE_URL = "http://127.0.0.1:18765"
   npm run build
   npm run start -- --hostname 127.0.0.1 --port 3000
   ```

2. In a second PowerShell terminal at the repository root, run `Set-Location agenstruct/docs/testing/evaluation-history` to reach the [fixture](./evaluation-history-core.mjs). Start with `node evaluation-history-core.mjs empty`.
3. Open [Evaluation Studio](http://localhost:3000/studio/evaluate) in a fresh browser window. Open Developer Tools → Network → Fetch/XHR. Reload, then click **Evaluations**. Look for **Evaluation history** and the header badge. Inspect **GET** requests, ignoring CORS preflight requests. Confirm they use port 18765.
4. Press Ctrl+C in the second terminal, start the next mode, clear the network log and reload the page for each case. The list loads at page startup. Switching tabs or waiting for another health check does not guarantee a fresh list request.

## Checks

| Mode | Network evidence | Panel and header |
| --- | --- | --- |
| `empty` | GET `/api/health` succeeds. GET `/api/evaluations` returns 200 with `{"evaluations":[]}`. | **Core online**, **0 runs**, **No evaluations yet.** No evaluation rows. |
| `loading` | GET `/api/evaluations` stays pending for eight seconds, then returns 200 with an empty list. Open the tab immediately after reload. | While pending, **Core online** and **No evaluations yet.** are already visible. Check again after the 200. There is no separate list loading indicator. |
| `offline` | The fixture drops the health connection. Expect a failed GET `/api/health`, with no initial list request. | **Core offline**, an offline warning, and **History lives on the Python core — start it to see past evaluations.** No invented rows. |
| `error` | Health stays OK. GET `/api/evaluations` returns 503 with `Test history failure`. | **Core online** stays visible. The panel shows **No evaluations yet.** with no list error. This is a failed lookup. Do not report a confirmed empty history. |

## Why the cases look similar

In `src/lib/evaluate/store.tsx`, the initial list is empty and a failed list fetch is caught without a separate error state. In `src/components/evaluate/EvaluationSetup.tsx`, `EvaluationHistory` checks core availability and then the list length. Consequently loading and error look like empty on a fresh page. This is a limitation of the current UI, not a requirement to preserve misleading messaging. If a future change introduces distinct loading or error messages, update these observations.

## Clean up

Stop both processes with Ctrl+C. Close the Studio terminal or run `Remove-Item Env:NEXT_PUBLIC_AGENSTRUCT_CORE_URL` in that session before restarting Studio. Rebuild with the regular configuration before using Studio with a real core. Next.js embeds the public core URL at build time.
