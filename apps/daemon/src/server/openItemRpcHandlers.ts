import { openAppleNote } from "../adapters/notes/openAppleNote.ts";
import { queryOpenedItem } from "../store/OpenedItemQuery.ts";
import { queryNoteDocument } from "../store/SnapshotExtrasQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

async function openInAppleNotes(ctx: DaemonRpcContext, noteId: string): Promise<{ ok: true }> {
  const isKnown = ctx.store.db.prepare(`SELECT 1 FROM notes_index WHERE id = ?`).get(noteId);
  if (isKnown === undefined) throw new Error("This note is no longer in Apple Notes.");
  if (ctx.mode === "local-fixtures") throw new Error("This is a sample note.");
  await openAppleNote(noteId);
  return { ok: true };
}

/** RPC methods that read or open one item or note. */
export const OPEN_ITEM_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.getItem": (ctx, p) =>
    queryOpenedItem(ctx.store.db, {
      id: str(p, "id"),
      liveNowMs: ctx.mode === "live" ? ctx.nowMs() : undefined,
    }) ?? null,
  "notes.get": (ctx, p) => queryNoteDocument(ctx.store.db, str(p, "id")) ?? null,
  "notes.openInNotes": (ctx, p) => openInAppleNotes(ctx, str(p, "id")),
};
