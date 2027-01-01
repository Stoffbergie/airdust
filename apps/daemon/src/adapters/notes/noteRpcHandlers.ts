import * as Schema from "effect/Schema";

import { NoteBlock, type NoteSaveResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { str } from "../../server/rpcHelpers.ts";
import { queryMatchingDirectChats, queryRecentLinkTargets } from "../../store/noteLinkTargets.ts";
import { moveOwnNote } from "../../store/notePages.ts";
import {
  deleteOwnNote,
  type NoteEdit,
  readOwnNote,
  restoreOwnNote,
  saveOwnNote,
  setNoteFlag,
} from "../../store/OwnNotes.ts";
import { queryNoteDocument } from "../../store/SnapshotExtrasQuery.ts";
import type { AppRpcHandler } from "../appModule.ts";
import { copyAppleNote } from "./copyAppleNote.ts";
import { findNoteFilePlaces } from "./noteFilePlaces.ts";
import { openAppleNote } from "./openAppleNote.ts";
import { markNoteFilesUsed } from "./ownNoteFiles.ts";

const decodeNoteEdit = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.String,
    baseRevision: Schema.Number,
    saveId: Schema.optional(Schema.String),
    title: Schema.String,
    blocks: Schema.Array(NoteBlock),
    parentId: Schema.optional(Schema.String),
  }),
);

const decodePageMove = Schema.decodeUnknownSync(
  Schema.Struct({ id: Schema.String, parentId: Schema.optional(Schema.String) }),
);

function requireNote(ctx: DaemonRpcContext, noteId: string): void {
  const isKnown = ctx.store.db.prepare(`SELECT 1 FROM notes_index WHERE id = ?`).get(noteId);
  if (isKnown === undefined) throw new KnownFailure("This note is no longer there.");
}

function requireAppleNote(ctx: DaemonRpcContext, noteId: string): void {
  requireNote(ctx, noteId);
  if (readOwnNote(ctx.store.db, noteId) === undefined) return;
  throw new KnownFailure("This note is only in Airdust.");
}

async function openInNotes(ctx: DaemonRpcContext, noteId: string): Promise<{ ok: true }> {
  requireAppleNote(ctx, noteId);
  if (ctx.mode === "local-fixtures") throw new KnownFailure("This is a sample note.");
  await openAppleNote(noteId);
  return { ok: true };
}

function listFileIds(blocks: ReadonlyArray<NoteBlock>): Array<string> {
  return blocks.flatMap((block) => block.file?.id ?? []);
}

/** Saves a note. Files that are no longer in it are kept for a while, so that undo has them. */
function saveNote(ctx: DaemonRpcContext, edit: NoteEdit): NoteSaveResult {
  const before = listFileIds(readOwnNote(ctx.store.db, edit.id)?.blocks ?? []);
  const result = saveOwnNote(ctx.store, edit, ctx.nowMs());
  if (result.conflict !== undefined) return result;
  const left = new Set(listFileIds(edit.blocks));
  markNoteFilesUsed(
    ctx.dataDir,
    before.filter((id) => !left.has(id)),
  );
  ctx.onMutate();
  return result;
}

/** RPC methods for reading notes, and for changing the ones made in Airdust. */
export const NOTE_RPC_HANDLERS: Record<string, AppRpcHandler> = {
  "notes.get": (ctx, p) => queryNoteDocument(ctx.store.db, str(p, "id")) ?? null,
  "notes.openInNotes": (ctx, p) => openInNotes(ctx, str(p, "id")),
  "notes.save": (ctx, p) => saveNote(ctx, decodeNoteEdit(p)),
  "notes.move": (ctx, p) => {
    moveOwnNote(ctx.store, decodePageMove(p));
    ctx.onMutate();
    return { ok: true };
  },
  "notes.copy": (ctx, p) => {
    requireAppleNote(ctx, str(p, "id"));
    const copy = copyAppleNote(ctx.store, findNoteFilePlaces(ctx), {
      noteId: str(p, "id"),
      nowMs: ctx.nowMs(),
    });
    ctx.onMutate();
    return copy;
  },
  "notes.listLinkTargets": (ctx, p) => {
    const query = typeof p["query"] === "string" ? p["query"].trim() : "";
    const context = { mode: ctx.mode, nowMs: ctx.nowMs() };
    return query === ""
      ? queryRecentLinkTargets(ctx.store.db, context)
      : queryMatchingDirectChats(ctx.store.db, context, query);
  },
  "notes.setFlag": (ctx, p) => {
    requireNote(ctx, str(p, "id"));
    setNoteFlag(ctx.store, str(p, "id"), {
      isFlagged: p["isFlagged"] === true,
      nowMs: ctx.nowMs(),
    });
    ctx.onMutate();
    return { ok: true };
  },
  "notes.delete": (ctx, p) => {
    const deletedAt = ctx.nowMs();
    deleteOwnNote(ctx.store, str(p, "id"), {
      nowMs: deletedAt,
      onlyIfEmpty: p["onlyIfEmpty"] === true,
    });
    ctx.onMutate();
    return { ok: true, deletedAt };
  },
  "notes.restore": (ctx, p) => {
    restoreOwnNote(ctx.store, str(p, "id"));
    ctx.onMutate();
    return { ok: true };
  },
};
