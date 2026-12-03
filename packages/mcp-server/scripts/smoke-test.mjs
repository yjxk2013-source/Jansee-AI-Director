import { spawn } from "node:child_process";

const port = 4299;
const child = spawn("node", ["dist/index.js"], {
  env: { ...process.env, MCP_PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});

await new Promise((resolve) => setTimeout(resolve, 600));

try {
  const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
  const initRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  }).then((r) => r.json());
  const listRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
  }).then((r) => r.json());

  const toolNames = (listRes?.result?.tools ?? []).map((t) => t.name);
  console.log("HEALTH:", JSON.stringify(health));
  console.log("INIT:", JSON.stringify(initRes?.result?.serverInfo));
  console.log("TOOLS:", JSON.stringify(toolNames));
  if (!health.ok || toolNames.length !== 4) {
    process.exitCode = 1;
  }
} finally {
  child.kill();
}
