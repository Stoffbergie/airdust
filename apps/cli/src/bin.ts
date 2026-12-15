// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalFetch:off -- Node CLI fallback talking directly to Teamdust's local HTTP endpoint.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import {
  findLocalOperation,
  LOCAL_CALL_PATH,
  LOCAL_MCP_PATH,
  type LocalEndpoint,
  type LocalOperationSpec,
} from "@teamdust/contracts";

import { renderGuide } from "./guide.ts";

function configDir(): string {
  return NodePath.join(NodeOS.homedir(), ".config", "teamdust");
}

function readEndpoint(): LocalEndpoint {
  const override = process.env.TEAMDUST_URL?.trim();
  if (override) {
    const parsed = new URL(override);
    return {
      host: parsed.hostname,
      port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
      pid: 0,
      owner: "app",
      mode: process.env.TEAMDUST_MODE === "fake" ? "fake" : "live",
      startedAt: "",
    };
  }
  const isFake = process.env.TEAMDUST_MODE === "fake";
  const filePath = NodePath.join(
    configDir(),
    isFake ? "local-endpoint-sample.json" : "local-endpoint.json",
  );
  if (!NodeFS.existsSync(filePath)) {
    throw new Error(
      `notRunning: Teamdust server endpoint file was not found (${filePath}). Start Teamdust or run pnpm dev:fake.`,
    );
  }
  return JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as LocalEndpoint;
}

function readToken(): string {
  const envToken = process.env.TEAMDUST_ACCESS_TOKEN?.trim();
  if (envToken) return envToken;
  const tokenPath = NodePath.join(configDir(), "token");
  if (!NodeFS.existsSync(tokenPath)) {
    throw new Error(
      "unauthorized: No local token found at ~/.config/teamdust/token. Run `teamdust init` first.",
    );
  }
  return NodeFS.readFileSync(tokenPath, "utf8").trim();
}

function camelFromKebab(flag: string): string {
  return flag.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function parseArgs(
  argv: ReadonlyArray<string>,
  spec: LocalOperationSpec,
): { readonly args: Record<string, unknown>; readonly json: boolean } {
  const args: Record<string, unknown> = {};
  let json = false;
  let positionalUsed = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token.startsWith("--")) {
      const key = camelFromKebab(token.slice(2));
      const propType = spec.inputSchema.properties[key]?.type;
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--") || propType === "boolean") {
        if (next === "true" || next === "false") {
          args[key] = next === "true";
          index += 1;
        } else {
          args[key] = true;
        }
        continue;
      }
      index += 1;
      if (propType === "number") {
        const parsed = Number(next);
        args[key] = Number.isFinite(parsed) ? parsed : next;
      } else if (propType === "array") {
        const prev = Array.isArray(args[key]) ? (args[key] as Array<string>) : [];
        prev.push(
          ...next
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
        args[key] = prev;
      } else {
        args[key] = next;
      }
      continue;
    }
    if (!positionalUsed && spec.primaryArg !== undefined) {
      args[spec.primaryArg] = token;
      positionalUsed = true;
    }
  }
  return { args, json };
}

async function runMcpBridge(): Promise<void> {
  const endpoint = readEndpoint();
  const token = readToken();
  const rl = NodeReadline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const response = await fetch(`http://${endpoint.host}:${endpoint.port}${LOCAL_MCP_PATH}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: trimmed,
    });
    if (response.status === 202) continue;
    const text = await response.text();
    if (text.trim().length > 0) {
      process.stdout.write(`${text.trim()}\n`);
    }
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h" || command === "guide") {
    console.log(renderGuide());
    return;
  }
  if (command === "mcp") {
    await runMcpBridge();
    return;
  }
  const spec = findLocalOperation(command);
  if (spec === undefined) {
    console.error(`invalid: Unknown command "${command}". Run \`teamdust guide\`.`);
    process.exitCode = 2;
    return;
  }
  const { args } = parseArgs(rest, spec);
  const endpoint = readEndpoint();
  const token = readToken();
  const response = await fetch(`http://${endpoint.host}:${endpoint.port}${LOCAL_CALL_PATH}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ operation: spec.name, arguments: args }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(text);
    if (response.status === 401) {
      process.exitCode = 4;
    } else if (response.status === 403) {
      process.exitCode = 5;
    } else {
      process.exitCode = 8;
    }
    return;
  }
  console.log(text);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
