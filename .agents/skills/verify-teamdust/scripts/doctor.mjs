import * as fs from "node:fs";
import * as path from "node:path";

async function check(name, run) {
  try {
    const detail = await run();
    return { name, ok: true, detail };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

async function main() {
  const statePath = process.argv[2];
  if (!statePath || !fs.existsSync(statePath)) {
    console.error(
      "Usage: node .agents/skills/verify-teamdust/scripts/doctor.mjs <state-file-from-launch>",
    );
    process.exit(1);
  }

  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  const endpointFile = path.join(state.home, ".config", "teamdust", "local-endpoint-sample.json");

  const checks = await Promise.all([
    check("process-alive", async () => {
      process.kill(state.pid, 0);
      return `pid ${state.pid}`;
    }),
    check("server-health", async () => {
      const res = await fetch(`http://127.0.0.1:${state.serverPort}/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.ok !== true || body.mode !== "fake") {
        throw new Error(`Unexpected health body: ${JSON.stringify(body)}`);
      }
      return `HTTP ${res.status} mode=${body.mode} pid=${body.pid}`;
    }),
    check("web-ui", async () => {
      const res = await fetch(`http://localhost:${state.webPort}/`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return `HTTP ${res.status}`;
    }),
    check("endpoint-published", async () => {
      const content = JSON.parse(fs.readFileSync(endpointFile, "utf8"));
      if (content.host !== "127.0.0.1" || content.port !== state.serverPort) {
        throw new Error(
          `Expected 127.0.0.1:${state.serverPort}, got ${String(content.host)}:${String(content.port)}`,
        );
      }
      if (content.mode !== "fake") {
        throw new Error(`Expected mode=fake, got ${String(content.mode)}`);
      }
      return `http://${content.host}:${content.port} (${content.mode})`;
    }),
    check("local-auth", async () => {
      const res = await fetch(`http://127.0.0.1:${state.serverPort}/local/call`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.accessToken}`,
        },
        body: JSON.stringify({ operation: "overview", arguments: {} }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const tenants = Array.isArray(body.accounts) ? body.accounts.map((a) => a.tenantId) : [];
      if (!tenants.includes("tenant-acme") || !tenants.includes("tenant-studio")) {
        throw new Error(`Unexpected tenants: ${JSON.stringify(tenants)}`);
      }
      return `tenants=${tenants.join(",")}`;
    }),
    check("local-unauth-rejected", async () => {
      const res = await fetch(`http://127.0.0.1:${state.serverPort}/local/call`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "overview", arguments: {} }),
      });
      if (res.status !== 401) throw new Error(`Expected 401, got ${res.status}`);
      return "HTTP 401";
    }),
    check("origin-guard", async () => {
      const res = await fetch(`http://127.0.0.1:${state.serverPort}/local/call`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          Authorization: `Bearer ${state.accessToken}`,
        },
        body: JSON.stringify({ operation: "overview", arguments: {} }),
      });
      if (res.status !== 403) throw new Error(`Expected 403, got ${res.status}`);
      return "HTTP 403";
    }),
    check("local-mcp", async () => {
      const res = await fetch(`http://127.0.0.1:${state.serverPort}/local/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.accessToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.result?.serverInfo?.name !== "teamdust") {
        throw new Error(`Unexpected MCP reply: ${JSON.stringify(body)}`);
      }
      return `serverInfo=${body.result.serverInfo.name}`;
    }),
  ]);

  const allOk = checks.every((item) => item.ok);
  console.log(JSON.stringify({ ready: allOk, checks }, null, 2));
  if (!allOk) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
