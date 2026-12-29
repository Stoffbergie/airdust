import type { AgentConnectionView, AgentConnectResult, AgentSendPolicy } from "@airdust/contracts";

/** One of the assistants offered when connecting. */
export interface AssistantClient {
  readonly icon: "claude" | "codex" | "other";
  readonly label: string;
  readonly connectionName: string;
}

/** What the person chose for a new connection. */
export interface AgentRequest {
  readonly clientLabel: string;
  readonly accountIds: ReadonlyArray<string>;
  readonly draftIds: ReadonlyArray<string>;
  readonly sendIds: ReadonlyArray<string>;
  readonly sendPolicy: AgentSendPolicy;
}

const CLAUDE_DESKTOP = "Claude Desktop";
const CODEX = "Codex";

/** Assistants offered when connecting, the first one preselected. */
export const ASSISTANT_CLIENTS: readonly [AssistantClient, ...Array<AssistantClient>] = [
  { icon: "claude", label: CLAUDE_DESKTOP, connectionName: CLAUDE_DESKTOP },
  { icon: "codex", label: CODEX, connectionName: CODEX },
  { icon: "other", label: "Another app", connectionName: "Local assistant" },
];

/** Instructions and the exact text to paste for one assistant. */
export interface AssistantSetup {
  readonly instruction: string;
  readonly snippet: string;
}

function quoteForShell(value: string): string {
  return /^[\w./=:-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

/** How an assistant reaches this Airdust. */
export type AgentCommand = Pick<AgentConnectResult, "command" | "socketPath">;

/** Where the command looks when it is not told otherwise. */
const USUAL_SOCKET = "/Library/Application Support/Airdust/d.sock";

/** Writes what to paste into any assistant so that it asks for access by itself. */
export function writeConnectMessage({ command, socketPath }: AgentCommand) {
  const place = socketPath.endsWith(USUAL_SOCKET) ? "" : ` --socket ${quoteForShell(socketPath)}`;
  return {
    before:
      "Connect yourself to Airdust, the app on this Mac with my mail, chats and calendar. Run this with your own name and why you need it:",
    command: `${quoteForShell(command)}${place} connect --name "…" --level read --reason "…"`,
    after:
      "The level is read, draft (you write answers, I send them) or write (you send answers yourself). Ask for the least you need, and add --account “…” for each account I name. Give yourself an icon too, with --icon and --icon-color: a name such as rocket, or an SVG path you draw. To connect several projects, give --name again for each, with its own accounts after it. Then do what the command tells you.",
  };
}

/** Names the server so that a second connection of the same assistant gets an entry of its own. */
function nameServer({ name, client }: Pick<AgentConnectionView, "name" | "client">): string {
  return `airdust${name.slice(client.length).replaceAll(" ", "-")}`;
}

/** Builds a ready-to-paste setup, including the access token, for the connected assistant. */
export function buildAssistantSetup(
  agent: Pick<AgentConnectionView, "name" | "client">,
  connection: AgentConnectResult,
): AssistantSetup {
  const serverName = nameServer(agent);
  const environment = {
    AIRDUST_TOKEN: connection.token,
    AIRDUST_SOCKET: connection.socketPath,
  };
  const assignments = Object.entries(environment).map(([name, value]) =>
    quoteForShell(`${name}=${value}`),
  );
  const command = quoteForShell(connection.command);
  if (agent.client === CLAUDE_DESKTOP) {
    const server = { command: connection.command, args: ["mcp"], env: environment };
    return {
      instruction: `In Claude Desktop, open Settings, Developer, Edit Config. Paste this if the file is empty. Otherwise keep what is there and add the mcpServers part, or only the ${serverName} entry if it already has one. Then restart Claude Desktop.`,
      snippet: JSON.stringify({ mcpServers: { [serverName]: server } }, null, 2),
    };
  }
  if (agent.client === CODEX) {
    const options = assignments.map((assignment) => `--env ${assignment}`).join(" ");
    return {
      instruction: "Run this in Terminal, then start a new Codex session.",
      snippet: `codex mcp add ${serverName} ${options} -- ${command} mcp`,
    };
  }
  return {
    instruction: "Add this as a local MCP server command in your assistant.",
    snippet: `env ${assignments.join(" ")} ${command} mcp`,
  };
}
