import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";

import {
  LOCAL_CALL_PATH,
  LOCAL_MCP_GROUPS_HEADER,
  LOCAL_MCP_PATH,
  LocalAccessError,
  type LocalConnection,
} from "@teamdust/contracts";

import * as ServerConfig from "../config.ts";
import { ServerActivity } from "../serverActivity.ts";
import { removeEndpointFileIfOwned, writeEndpointFile } from "./endpointHandover.ts";
import { LocalConnections } from "./LocalConnections.ts";
import { executeLocalOperation, handleMcpMessage } from "./localMcp.ts";

const BEARER_PREFIX = "Bearer ";

function extractBearerToken(headerValue: string | undefined): string | null {
  if (headerValue === undefined || !headerValue.startsWith(BEARER_PREFIX)) return null;
  const token = headerValue.slice(BEARER_PREFIX.length).trim();
  return token.length > 0 ? token : null;
}

function errorStatus(code: LocalAccessError["code"]): number {
  switch (code) {
    case "unauthorized":
      return 401;
    case "notPermitted":
      return 403;
    case "notFound":
      return 404;
    case "invalid":
      return 400;
    case "unavailable":
    case "notRunning":
      return 503;
    case "failed":
      return 500;
  }
}

const authenticateRequest = Effect.fn("LocalEndpoint.authenticate")(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.origin !== undefined) {
    return yield* new LocalAccessError({
      code: "notPermitted",
      detail: "Browser Origin headers are not permitted on local endpoints.",
      next: "Call Teamdust's local API from a CLI or local MCP process without an Origin header.",
    });
  }
  const connections = yield* LocalConnections;
  const token = extractBearerToken(request.headers.authorization);
  if (token === null) {
    return yield* new LocalAccessError({
      code: "unauthorized",
      detail: "Missing Bearer token.",
      next: "Run `teamdust init` or set TEAMDUST_ACCESS_TOKEN.",
    });
  }
  const matched = yield* connections.authenticate(token);
  if (matched === null) {
    return yield* new LocalAccessError({
      code: "unauthorized",
      detail: "Token was not recognized or has been revoked.",
      next: "Run `teamdust init` to create a fresh token.",
    });
  }
  return matched;
});

function groupsHeader(connection: LocalConnection): Record<string, string> {
  return { [LOCAL_MCP_GROUPS_HEADER]: connection.groups.join(",") };
}

/** Exposes `/local/call` and `/local/mcp` and manages the loopback endpoint file. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const activity = yield* ServerActivity;
    const isFakeMode = config.mode === "fake";
    const startedAt = DateTime.formatIso(yield* DateTime.now);

    yield* Effect.acquireRelease(
      Effect.sync(() =>
        writeEndpointFile(
          {
            host: config.host,
            port: config.port,
            pid: process.pid,
            owner: config.owner,
            mode: config.mode,
            startedAt,
          },
          isFakeMode,
        ),
      ),
      () => Effect.sync(() => removeEndpointFileIfOwned(process.pid, isFakeMode)),
    );

    const callRoute = HttpRouter.add(
      "POST",
      LOCAL_CALL_PATH,
      activity.track(
        Effect.gen(function* () {
          const connection = yield* authenticateRequest();
          const request = yield* HttpServerRequest.HttpServerRequest;
          const body = yield* request.json.pipe(
            Effect.mapError(
              () =>
                new LocalAccessError({
                  code: "invalid",
                  detail: "Request body must be valid JSON.",
                  next: 'Send {"operation":"overview","arguments":{}}.',
                }),
            ),
          );
          if (typeof body !== "object" || body === null) {
            return yield* new LocalAccessError({
              code: "invalid",
              detail: "Request body must be a JSON object.",
              next: 'Send {"operation":"overview","arguments":{}}.',
            });
          }
          const operation = Reflect.get(body, "operation");
          const args = Reflect.get(body, "arguments") ?? {};
          if (typeof operation !== "string" || operation.trim().length === 0) {
            return yield* new LocalAccessError({
              code: "invalid",
              detail: 'Missing string field "operation".',
              next: 'Send {"operation":"overview","arguments":{}}.',
            });
          }
          const result = yield* executeLocalOperation(connection, operation.trim(), args);
          return HttpServerResponse.jsonUnsafe(result, { headers: groupsHeader(connection) });
        }).pipe(
          Effect.catchTag("LocalAccessError", (error) =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe(
                { code: error.code, detail: error.detail, next: error.next },
                { status: errorStatus(error.code) },
              ),
            ),
          ),
        ),
      ),
    );

    const mcpRoute = HttpRouter.add(
      "POST",
      LOCAL_MCP_PATH,
      activity.track(
        Effect.gen(function* () {
          const connection = yield* authenticateRequest();
          const request = yield* HttpServerRequest.HttpServerRequest;
          const body = yield* request.json.pipe(
            Effect.mapError(
              () =>
                new LocalAccessError({
                  code: "invalid",
                  detail: "MCP body must be valid JSON.",
                  next: "Send a JSON-RPC 2.0 message.",
                }),
            ),
          );
          const reply = yield* handleMcpMessage(connection, body);
          if (reply === null) {
            return HttpServerResponse.empty({ status: 202, headers: groupsHeader(connection) });
          }
          return HttpServerResponse.jsonUnsafe(reply, { headers: groupsHeader(connection) });
        }).pipe(
          Effect.catchTag("LocalAccessError", (error) =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe(
                { code: error.code, detail: error.detail, next: error.next },
                { status: errorStatus(error.code) },
              ),
            ),
          ),
        ),
      ),
    );

    return Layer.mergeAll(callRoute, mcpRoute);
  }),
);
