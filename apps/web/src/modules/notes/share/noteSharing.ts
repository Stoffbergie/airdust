// @effect-diagnostics cryptoRandomUUID:off
import type { AccountSummary, WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { blocksToText } from "@airdust/shared/notes/noteText";
import { readPlainText, toPlainText } from "@airdust/shared/writing/writtenText";

import { tell } from "../../../window/headerNotices.ts";
import { describeFailure, showFailureNotice } from "../../../window/notices.ts";
import type { WorkspaceActionContext } from "../../../workspace/workspaceActions.ts";
import type { StageChatMessageInput } from "../../../workspace/workspaceChatActions.ts";
import type { ChatChannel, DirectMessageThread } from "../../../workspace/workspaceTypes.ts";
import { listReplacedAccountIds } from "../../accounts/chatAccounts.ts";
import { attachFiles } from "../../files/outgoingFiles.ts";
import { EMPTY_EMAIL_DRAFT } from "../../writing/drafts/composeHelpers.ts";
import {
  readDiscardedAttachments,
  trackAttachmentWork,
} from "../../writing/drafts/draftActivity.ts";
import {
  addFilesToEmail,
  newDraftId,
  pruneEmptyEmail,
  readEmails,
  saveEmail,
} from "../../writing/drafts/savedDrafts.ts";
import { pickMailSenderId } from "../../writing/drafts/useEmailDraft.ts";
import type { NoteText } from "../editor/noteMerge.ts";
import { writeAsMessage } from "../editor/noteWritten.ts";
import { fetchNoteFile } from "../noteFileSaving.ts";
import type { NoteReminders } from "../noteReminders.ts";

const MOST_CHATS = 12;
const EMPTY_LINE = { kind: "text", spans: [] } as const;

/** Whom a note can be given to, and how. */
export interface NoteSharing {
  readonly allowSend: boolean;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly onSendToChat: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onSendAsMail: (noteId: string, note: NoteText) => Promise<void>;
  readonly reminders: NoteReminders;
}

/** Lists every chat a note can go to. Nothing can be sent from an account that was replaced. */
export function listShareableChats({
  accounts,
  channels,
  directMessages,
}: NoteSharing): Pick<NoteSharing, "channels" | "directMessages"> {
  const replacedIds = listReplacedAccountIds(accounts);
  const canSend = ({ accountId }: { readonly accountId: string }) => !replacedIds.has(accountId);
  return { channels: channels.filter(canSend), directMessages: directMessages.filter(canSend) };
}

/** Finds the people, groups and channels someone was last in touch with, the newest first. */
export function pickRecentChats(
  sharing: NoteSharing,
): ReadonlyArray<ChatChannel | DirectMessageThread> {
  const { channels, directMessages } = listShareableChats(sharing);
  const people = directMessages.map((chat) => ({ chat, atMs: chat.lastMessage.atMs }));
  const rooms = channels.flatMap((chat) => {
    const atMs = Math.max(chat.lastForUser?.atMs ?? 0, chat.lastOwnAtMs ?? 0);
    return atMs > 0 ? [{ chat, atMs }] : [];
  });
  return [...people, ...rooms]
    .filter(({ chat, atMs }) => !chat.isRepeated && atMs > 0)
    .toSorted((a, b) => b.atMs - a.atMs)
    .slice(0, MOST_CHATS)
    .map(({ chat }) => chat);
}

/** Writes a note as plain text, with its name on top. */
export function toSharedText({ title, blocks }: NoteText): string {
  const text = blocksToText(blocks);
  return title === "" ? text : `${title}\n\n${text}`;
}

/** Writes a note as one chat message, below what someone says with it. */
export function writeChatMessage(
  { title, blocks }: NoteText,
  words: string,
): Pick<StageChatMessageInput, "body" | "written"> {
  const intro = words.trim() === "" ? [] : [...readPlainText(words.trim()), EMPTY_LINE];
  const name: WrittenText =
    title === "" ? [] : [{ kind: "text", spans: [{ text: title, bold: true }] }];
  const written = [...intro, ...name, ...writeAsMessage(blocks)];
  return { body: toPlainText(written), written };
}

async function attachNoteFiles(
  noteId: string,
  email: ReturnType<typeof readEmails>[number],
  inNote: ReadonlyArray<NonNullable<NoteText["blocks"][number]["file"]>>,
): Promise<void> {
  const fetched = await Promise.all(
    inNote.map(async (file) => {
      try {
        const original = await fetchNoteFile(noteId, file);
        return original === undefined
          ? ({ status: "missing", name: file.name } as const)
          : ({ status: "ok", file: original } as const);
      } catch (error) {
        return { status: "failed", name: file.name, error } as const;
      }
    }),
  );
  const missing = fetched.filter((item) => item.status === "missing").map(({ name }) => name);
  const failed = fetched.filter((item) => item.status === "failed");
  if (missing.length > 0) {
    tell(`Not attached, as it is not on this Mac: ${missing.join(", ")}`);
  }
  const worst = failed.find(({ error }) => !(error instanceof KnownFailure)) ?? failed[0];
  if (worst !== undefined) {
    showFailureNotice(
      describeFailure(
        worst.error,
        `Could not attach: ${failed.map(({ name }) => name).join(", ")}`,
        "Airdust could not attach a file of a note.",
      ),
    );
  }
  const files = fetched.flatMap((item) => (item.status === "ok" ? [item.file] : []));
  if (files.length === 0) return;
  const current = readEmails().find((entry) => entry.id === email.id);
  const discardedAttachments =
    current === undefined ? readDiscardedAttachments(email.id) : undefined;
  if (current === undefined && discardedAttachments === undefined) return;
  const target = current ?? {
    ...email,
    attachments: discardedAttachments ?? email.attachments,
  };
  await attachFiles(target, files, {
    keepDraft: () => undefined,
    addFiles: (added) => addFilesToEmail(email.id, added),
    onDone: () => pruneEmptyEmail(email.id),
  });
}

/** Opens a new mail with a note in it, and the pictures and files of the note attached. */
export async function mailNote(
  noteId: string,
  { title, blocks }: NoteText,
  openCompose: WorkspaceActionContext["openCompose"],
  accounts: ReadonlyArray<AccountSummary>,
): Promise<void> {
  const written = writeAsMessage(blocks);
  const body = toPlainText(written);
  const fromAccountId = pickMailSenderId(accounts, null);
  const email = {
    ...EMPTY_EMAIL_DRAFT,
    id: newDraftId("email"),
    ...(fromAccountId === undefined ? {} : { fromAccountId }),
    subject: title,
    body,
    written,
  };
  saveEmail(email);
  openCompose(email);
  const inNote = blocks.flatMap(({ file }) => file ?? []);
  if (inNote.length === 0) return;
  try {
    await trackAttachmentWork(email.id, () => attachNoteFiles(noteId, email, inNote));
  } finally {
    pruneEmptyEmail(email.id);
  }
}
