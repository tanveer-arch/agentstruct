// Local test fixture for Studio's Evaluations tab. No disk access or real records.
import { createServer } from "node:http";

const mode = process.argv[2];
if (!["empty", "loading", "offline", "error"].includes(mode)) {
  console.error("Usage: node evaluation-history-core.mjs empty|loading|offline|error");
  process.exit(1);
}

const responses = {
  "/api/health": { status: "ok" },
  "/api/providers/status": { providers: {} },
  "/api/datasets": { datasets: [] },
  "/api/evaluations": { evaluations: [] },
  "/api/comparisons": { comparisons: [] },
};

createServer((req, res) => {
  const path = req.url;
  res.setHeader("Access-Control-Allow-Origin", "http://localhost:3000");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }
  function send(status, body) {
    console.log(mode, req.method, path, status);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }
  if (req.method !== "GET") return send(405, { detail: "Read-only fixture" });
  if (mode === "offline") {
    console.log(mode, path, "connection closed");
    req.socket.destroy();
    return;
  }
  if (!Object.hasOwn(responses, path)) return send(404, { detail: "Unknown path" });
  if (path === "/api/evaluations") {
    if (mode === "error") return send(503, { detail: "Test history failure" });
    if (mode === "loading") {
      console.log(mode, path, "pending for 8 seconds");
      // Stay below the evaluation client's 10-second timeout.
      setTimeout(() => send(200, responses[path]), 8000);
      return;
    }
  }
  send(200, responses[path]);
}).listen(18765, "127.0.0.1", () => {
  console.log("TEST ONLY:", mode, "on http://127.0.0.1:18765");
});
