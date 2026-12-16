import type { GlobalSearchResponse, InboxItemView } from "@airdust/contracts";

import type { ScopedDb } from "../store/ScopedDb.ts";

/** Result returned by `ScopeGuard` when authorizing a local CLI/MCP request. */
export type LocalAccessResult =
  | { readonly ok: true; readonly data: unknown }
  | {
      readonly ok: false;
      readonly code: "unauthorized" | "forbidden" | "notFound";
      readonly message: string;
    };

/** Resolver callback provided by daemon wiring so `localAccess` never imports `StoreDb`. */
export type ScopeResolver = (token: string) => ScopedDb | undefined;

/** Executes a fail-closed `/local/call` operation strictly through `ScopedDb`. */
export function executeScopedLocalCall(options: {
  readonly token: string;
  readonly operation: string;
  readonly params: Record<string, unknown>;
  readonly resolveScope: ScopeResolver;
}): LocalAccessResult {
  const scoped = options.resolveScope(options.token);
  if (scoped === undefined) {
    return { ok: false, code: "unauthorized", message: "Invalid or revoked connection token" };
  }
  if (options.operation === "whoami") {
    return {
      ok: true,
      data: {
        connectionId: scoped.connectionId,
        allowedAccountIds: scoped.allowedAccountIds,
        groups: scoped.groups,
        sendPolicy: scoped.sendPolicy,
        authGeneration: scoped.authGeneration,
      },
    };
  }
  if (scoped.allowedAccountIds.length === 0) {
    return { ok: false, code: "forbidden", message: "No accounts authorized for this connection" };
  }
  if (!scoped.groups.includes("read")) {
    return { ok: false, code: "forbidden", message: "Connection lacks read permission group" };
  }
  if (options.operation === "overview" || options.operation === "inbox.list") {
    const items: ReadonlyArray<InboxItemView> = scoped.listInbox();
    return { ok: true, data: { accounts: scoped.allowedAccountIds, items } };
  }
  if (options.operation === "search") {
    const query = typeof options.params["query"] === "string" ? options.params["query"] : "";
    const result: GlobalSearchResponse = scoped.search(query);
    return { ok: true, data: result };
  }
  if (options.operation === "handle.resolve") {
    const handle = typeof options.params["handle"] === "string" ? options.params["handle"] : "";
    const resolved = scoped.resolveHandle(handle);
    if (resolved === undefined) {
      return { ok: false, code: "notFound", message: "Handle not found" };
    }
    return { ok: true, data: resolved };
  }
  return { ok: false, code: "notFound", message: "Unknown operation" };
}
