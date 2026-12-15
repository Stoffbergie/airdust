// @effect-diagnostics nodeBuiltinImport:off -- Uses temp directory for local-connections test isolation.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";

import type { LocalAccessError } from "@teamdust/contracts";

import { LOOPBACK_HOST, ServerConfig } from "../config.ts";
import { CacheDb, openCacheDb } from "../store/CacheDb.ts";
import * as FakeTeamsService from "../teams/FakeTeamsService.ts";
import * as LocalActivity from "./LocalActivity.ts";
import * as LocalConnections from "./LocalConnections.ts";
import { executeLocalOperation, handleMcpMessage } from "./localMcp.ts";
import * as LocalUndos from "./LocalUndos.ts";

function makeTestLayer(dataDir: string) {
  const configLayer = Layer.succeed(ServerConfig, {
    host: LOOPBACK_HOST,
    port: 4783,
    token: Redacted.make("test-token"),
    mode: "fake",
    owner: "app",
    idleExitSeconds: 0,
    dataDir,
  });
  const dbLayer = Layer.effect(
    CacheDb,
    Effect.acquireRelease(
      Effect.sync(() => openCacheDb(":memory:")),
      (handle) => Effect.sync(() => handle.close()),
    ),
  );
  return Layer.mergeAll(
    FakeTeamsService.layer,
    LocalConnections.layer,
    LocalActivity.layer,
    LocalUndos.layer,
  ).pipe(Layer.provideMerge(dbLayer), Layer.provideMerge(configLayer));
}

function localErrorCode(exit: Exit.Exit<unknown, LocalAccessError>): string | null {
  if (Exit.isSuccess(exit)) return null;
  const err = Cause.findErrorOption(exit.cause);
  return Option.isSome(err) ? err.value.code : null;
}

describe("LocalAccess & MCP", () => {
  it("enforces scoped groups, supports dryRun + undo, and serves MCP JSON-RPC 2.0", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-local-"));
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const connections = yield* LocalConnections.LocalConnections;
          const readOnly = yield* connections.create({
            name: "Read Only Agent",
            groups: ["read"],
          });
          const full = yield* connections.create({
            name: "Full Agent",
          });

          const authed = yield* connections.authenticate(readOnly.token);
          expect(authed?.id).toBe(readOnly.connection.id);

          const mcpInit = yield* handleMcpMessage(full.connection, {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
          });
          expect(mcpInit).toMatchObject({
            jsonrpc: "2.0",
            id: 1,
            result: { serverInfo: { name: "teamdust" } },
          });

          const readTools = (yield* handleMcpMessage(readOnly.connection, {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/list",
          })) as { result: { tools: ReadonlyArray<{ name: string }> } };
          expect(readTools.result.tools.some((t) => t.name === "overview")).toBe(true);
          expect(readTools.result.tools.some((t) => t.name === "send")).toBe(false);

          const denied = yield* Effect.exit(
            executeLocalOperation(readOnly.connection, "send", {
              tenantId: "tenant-acme",
              conversationId: "19:maya_dirk@unq.gbl.spaces",
              content: "blocked",
            }),
          );
          expect(localErrorCode(denied)).toBe("notPermitted");

          const readOnlySwitch = yield* Effect.exit(
            executeLocalOperation(readOnly.connection, "accounts", {
              switchTenant: "tenant-studio",
            }),
          );
          expect(localErrorCode(readOnlySwitch)).toBe("notPermitted");

          const ambiguousSend = yield* Effect.exit(
            executeLocalOperation(full.connection, "send", {
              conversationId: "19:maya_dirk@unq.gbl.spaces",
              content: "missing tenantId",
            }),
          );
          expect(localErrorCode(ambiguousSend)).toBe("notPermitted");

          const crossTenantSend = yield* Effect.exit(
            executeLocalOperation(full.connection, "send", {
              tenantId: "tenant-acme",
              conversationId: "19:elena_dirk@unq.gbl.spaces",
              content: "wrong tenant",
            }),
          );
          expect(localErrorCode(crossTenantSend)).toBe("notPermitted");

          const dryPreview = (yield* executeLocalOperation(full.connection, "send", {
            tenantId: "tenant-acme",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            content: "Dry run preview text",
            dryRun: true,
          })) as {
            dryRun: boolean;
            preview: string;
            sentAs: { tenantId: string; upn: string };
          };
          expect(dryPreview.dryRun).toBe(true);
          expect(dryPreview.preview).toBe("Dry run preview text");
          expect(dryPreview.sentAs).toEqual({
            tenantId: "tenant-acme",
            upn: "dirk@acme.dev",
          });

          const liveSend = (yield* executeLocalOperation(full.connection, "send", {
            tenantId: "tenant-acme",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            content: "Confirmed tenant send",
          })) as {
            message: { plainText: string };
            sentAs: { tenantId: string; upn: string };
          };
          expect(liveSend.message.plainText).toBe("Confirmed tenant send");
          expect(liveSend.sentAs).toEqual({
            tenantId: "tenant-acme",
            upn: "dirk@acme.dev",
          });

          const createPreview = (yield* executeLocalOperation(full.connection, "createChat", {
            tenantId: "tenant-acme",
            memberMris: ["8:orgid:11111111-1111-1111-1111-111111111111"],
            dryRun: true,
          })) as {
            dryRun: boolean;
            sentAs: { tenantId: string; upn: string };
          };
          expect(createPreview.dryRun).toBe(true);
          expect(createPreview.sentAs).toEqual({
            tenantId: "tenant-acme",
            upn: "dirk@acme.dev",
          });

          const triageRes = (yield* executeLocalOperation(full.connection, "triage", {
            tenantId: "tenant-acme",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            action: "unsave",
          })) as { conversation: { saved: boolean }; undoId: string };
          expect(triageRes.conversation.saved).toBe(false);
          expect(triageRes.undoId).toMatch(/^u_/);

          const organiser = yield* connections.create({
            name: "Other Organiser",
            groups: ["read", "organise"],
          });
          const crossUndo = yield* Effect.exit(
            executeLocalOperation(organiser.connection, "undo", { undoId: triageRes.undoId }),
          );
          expect(Exit.isFailure(crossUndo)).toBe(true);

          const bogusDryRun = yield* Effect.exit(
            executeLocalOperation(full.connection, "triage", {
              tenantId: "tenant-acme",
              conversationId: "19:maya_dirk@unq.gbl.spaces",
              action: "bogus",
              dryRun: true,
            }),
          );
          expect(Exit.isFailure(bogusDryRun)).toBe(true);

          yield* executeLocalOperation(full.connection, "accounts", {
            switchTenant: "tenant-studio",
          });
          yield* executeLocalOperation(full.connection, "undo", { undoId: triageRes.undoId });
          const afterUndo = (yield* executeLocalOperation(full.connection, "conversations", {
            tenantId: "tenant-acme",
            filter: "saved",
          })) as { conversations: ReadonlyArray<{ id: string }> };
          expect(afterUndo.conversations.some((c) => c.id === "19:maya_dirk@unq.gbl.spaces")).toBe(
            true,
          );

          const muteRes = (yield* executeLocalOperation(full.connection, "triage", {
            tenantId: "tenant-acme",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            action: "mute",
          })) as { conversation: { muted: boolean }; undoId: string };
          expect(muteRes.conversation.muted).toBe(true);
          yield* executeLocalOperation(full.connection, "undo", { undoId: muteRes.undoId });
        }).pipe(Effect.provide(makeTestLayer(tmpDir))),
      );
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces allowedTenants isolation across reads, overview, writes, and account switching", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-tenants-"));
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const connections = yield* LocalConnections.LocalConnections;
          const studioOnly = yield* connections.create({
            name: "Studio Bot",
            allowedTenants: [" tenant-studio ", "tenant-studio", ""],
          });
          expect(studioOnly.connection.allowedTenants).toEqual(["tenant-studio"]);

          const overview = (yield* executeLocalOperation(
            studioOnly.connection,
            "overview",
            {},
          )) as {
            activeTenantId: string;
            accounts: ReadonlyArray<{ tenantId: string }>;
          };
          expect(overview.activeTenantId).toBe("tenant-studio");
          expect(overview.accounts.map((a) => a.tenantId)).toEqual(["tenant-studio"]);

          const listed = (yield* executeLocalOperation(
            studioOnly.connection,
            "conversations",
            {},
          )) as { conversations: ReadonlyArray<{ tenantId: string; id: string }> };
          expect(listed.conversations.length).toBeGreaterThan(0);
          expect(listed.conversations.every((c) => c.tenantId === "tenant-studio")).toBe(true);

          const forbiddenRead = yield* Effect.exit(
            executeLocalOperation(studioOnly.connection, "conversations", {
              tenantId: "tenant-acme",
            }),
          );
          expect(localErrorCode(forbiddenRead)).toBe("notPermitted");

          const forbiddenSwitch = yield* Effect.exit(
            executeLocalOperation(studioOnly.connection, "accounts", {
              switchTenant: "tenant-acme",
            }),
          );
          expect(localErrorCode(forbiddenSwitch)).toBe("notPermitted");

          const pinnedSend = (yield* executeLocalOperation(studioOnly.connection, "send", {
            conversationId: "19:elena_dirk@unq.gbl.spaces",
            content: "Hello from studio-pinned token",
          })) as {
            message: { tenantId: string };
            sentAs: { tenantId: string; upn: string };
          };
          expect(pinnedSend.message.tenantId).toBe("tenant-studio");
          expect(pinnedSend.sentAs).toEqual({
            tenantId: "tenant-studio",
            upn: "dirk@stoff.dev",
          });

          const cleared = yield* connections.update({
            id: studioOnly.connection.id,
            allowedTenants: [],
          });
          expect(cleared.allowedTenants).toBeUndefined();
        }).pipe(Effect.provide(makeTestLayer(tmpDir))),
      );
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks running a previously saved undo after removing its tenant from allowedTenants", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-undo-tenants-"));
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const connections = yield* LocalConnections.LocalConnections;
          const agent = yield* connections.create({
            name: "Multi Tenant Agent",
            allowedTenants: ["tenant-acme", "tenant-studio"],
          });
          const observer = yield* connections.create({
            name: "Observer",
            groups: ["read"],
          });

          const triageRes = (yield* executeLocalOperation(agent.connection, "triage", {
            tenantId: "tenant-acme",
            conversationId: "19:maya_dirk@unq.gbl.spaces",
            action: "unsave",
          })) as { conversation: { saved: boolean }; undoId: string };
          expect(triageRes.conversation.saved).toBe(false);

          const restricted = yield* connections.update({
            id: agent.connection.id,
            allowedTenants: ["tenant-studio"],
          });
          expect(restricted.allowedTenants).toEqual(["tenant-studio"]);

          const blockedUndo = yield* Effect.exit(
            executeLocalOperation(restricted, "undo", { undoId: triageRes.undoId }),
          );
          expect(localErrorCode(blockedUndo)).toBe("notPermitted");

          const savedInAcme = (yield* executeLocalOperation(observer.connection, "conversations", {
            tenantId: "tenant-acme",
            filter: "saved",
          })) as { conversations: ReadonlyArray<{ id: string }> };
          expect(
            savedInAcme.conversations.some((c) => c.id === "19:maya_dirk@unq.gbl.spaces"),
          ).toBe(false);
        }).pipe(Effect.provide(makeTestLayer(tmpDir))),
      );
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
