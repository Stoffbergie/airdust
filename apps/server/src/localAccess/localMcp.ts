import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// @effect-diagnostics globalJsonInEffect:off -- Serializes MCP JSON-RPC responses cleanly.
import {
  findLocalOperation,
  LOCAL_MCP_INSTRUCTIONS,
  LOCAL_MCP_PROTOCOL_VERSION,
  LOCAL_OPERATIONS,
  LocalAccessError,
  type LocalActionGroup,
  type LocalActivityOutcome,
  type LocalConnection,
} from "@teamdust/contracts";

import desktopPackage from "../../../desktop/package.json" with { type: "json" };
import { LocalActivity } from "./LocalActivity.ts";
import { runLocalOperation } from "./localHandlers.ts";

const GROUP_VERBS: Record<LocalActionGroup, string> = {
  read: "read Teams data",
  organise: "organise conversations",
  send: "send, edit, delete, or react to messages",
  calendar: "RSVP to calendar meetings",
  presence: "change your availability status",
};

const NOT_LOGGED = new Set(["overview", "activity"]);

function outcomeOf(exit: Exit.Exit<unknown, unknown>): LocalActivityOutcome {
  if (Exit.isSuccess(exit)) return "done";
  const error = Cause.findErrorOption(exit.cause);
  if (Option.isSome(error) && Schema.is(LocalAccessError)(error.value)) {
    return error.value.code;
  }
  return "failed";
}

function authorize(
  connection: LocalConnection,
  operationName: string,
): Effect.Effect<string, LocalAccessError> {
  const spec = findLocalOperation(operationName);
  if (spec === undefined) {
    return Effect.fail(
      new LocalAccessError({
        code: "notFound",
        detail: `Unknown operation "${operationName}".`,
        next: "Check tools/list or run `teamdust --help`.",
      }),
    );
  }
  if (spec.name !== "overview" && !connection.groups.includes(spec.group)) {
    return Effect.fail(
      new LocalAccessError({
        code: "notPermitted",
        detail: `Connection "${connection.name}" is not allowed to ${GROUP_VERBS[spec.group]} (missing "${spec.group}" group).`,
        next: "Grant the group in Teamdust settings or re-run `teamdust init --groups ...`.",
      }),
    );
  }
  return Effect.succeed(spec.name);
}

/** Executes one local CLI/MCP operation with permission checking and activity logging. */
export const executeLocalOperation = Effect.fn("LocalMcp.execute")(function* (
  connection: LocalConnection,
  operationName: string,
  payload: unknown,
) {
  const activity = yield* LocalActivity;
  const startedAt = yield* Clock.currentTimeMillis;
  const dryRun =
    typeof payload === "object" && payload !== null && Reflect.get(payload, "dryRun") === true;

  const exit = yield* Effect.exit(
    authorize(connection, operationName).pipe(
      Effect.flatMap((canonicalName) => runLocalOperation(canonicalName, payload, connection)),
    ),
  );

  const endedAt = yield* Clock.currentTimeMillis;
  if (!NOT_LOGGED.has(operationName)) {
    const at = DateTime.formatIso(yield* DateTime.now);
    yield* activity.record({
      at,
      connectionId: connection.id,
      connection: connection.name,
      operation: operationName,
      dryRun,
      outcome: outcomeOf(exit),
      durationMillis: Math.max(0, endedAt - startedAt),
    });
  }

  return yield* exit;
});

function mcpToolsForConnection(connection: LocalConnection) {
  return LOCAL_OPERATIONS.filter(
    (spec) => spec.name === "overview" || connection.groups.includes(spec.group),
  ).map((spec) => ({
    name: spec.name,
    description: spec.description,
    inputSchema: spec.inputSchema,
    annotations: {
      readOnlyHint: spec.readOnly,
      destructiveHint: spec.destructive,
      idempotentHint: spec.idempotent,
      openWorldHint: spec.openWorld,
    },
  }));
}

/** Handles one JSON-RPC 2.0 MCP message over HTTP for an authenticated local connection. */
export const handleMcpMessage = Effect.fn("LocalMcp.handleMessage")(function* (
  connection: LocalConnection,
  rawMessage: unknown,
) {
  if (typeof rawMessage !== "object" || rawMessage === null) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid JSON-RPC request." },
    };
  }
  const msg = rawMessage as Record<string, unknown>;
  const id = msg.id ?? null;
  const method = typeof msg.method === "string" ? msg.method : "";
  const params =
    typeof msg.params === "object" && msg.params !== null
      ? (msg.params as Record<string, unknown>)
      : {};

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: LOCAL_MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: true },
        },
        serverInfo: {
          name: "teamdust",
          version: desktopPackage.version,
        },
        instructions: LOCAL_MCP_INSTRUCTIONS,
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: mcpToolsForConnection(connection),
      },
    };
  }

  if (method === "tools/call") {
    const toolName = typeof params.name === "string" ? params.name : "";
    const toolArgs = params.arguments ?? {};
    const exit = yield* Effect.exit(executeLocalOperation(connection, toolName, toolArgs));
    if (Exit.isSuccess(exit)) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(exit.value, null, 2) }],
          structuredContent: exit.value,
        },
      };
    }
    const errOpt = Cause.findErrorOption(exit.cause);
    let errorText = "failed: Operation failed unexpectedly.";
    if (Option.isSome(errOpt)) {
      errorText = Schema.is(LocalAccessError)(errOpt.value)
        ? errOpt.value.message
        : String(errOpt.value);
    }
    return {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: errorText }],
        isError: true,
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
});
