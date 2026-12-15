import { LOCAL_OPERATIONS } from "@teamdust/contracts";

/** Generates the human and agent reference printed by `teamdust guide`. */
export function renderGuide(): string {
  const rows = LOCAL_OPERATIONS.map(
    (op) => `  teamdust ${op.command.padEnd(16)} [${op.group}] ${op.description}`,
  );
  return [
    "Teamdust CLI & MCP Guide",
    "",
    "Quick start:",
    "  teamdust init --claude     Create a local scoped token and configure Claude Desktop MCP",
    "  teamdust init --codex      Configure Codex MCP",
    "  teamdust init --cursor     Configure Cursor MCP",
    "  teamdust doctor            Verify local endpoint, server health, token permissions, and helper",
    "  teamdust mcp               Run stdio MCP bridge for AI clients",
    "",
    "Operations (same tools exposed over MCP):",
    ...rows,
    "",
    "Flags:",
    "  --json                     Print machine-readable JSON output",
    "  --dry-run                  Preview write operations without mutating Teams",
    "",
    "Auth & mode:",
    "  Token path: ~/.config/teamdust/token (0600) or TEAMDUST_ACCESS_TOKEN",
    "  Fake mode:  TEAMDUST_MODE=fake (talks to local-endpoint-sample.json)",
  ].join("\n");
}
