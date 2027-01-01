import type { ChatBodyBlock } from "@airdust/contracts";

import { asRecord } from "../../../formats/jsonValue.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { UpsertItemInput } from "../../../store/StoreFtsHelpers.ts";
import { chatBodyToText } from "../../chat/messages/chatBody.ts";
import { FROM_APP_FLAG } from "../../chat/store/messages/chatAuthorId.ts";
import { decodeMessageBody } from "../../chat/store/messages/storedMessageBody.ts";
import { refreshChatInboxRow } from "../../inbox/chatInboxProjection.ts";
import { noteActivity } from "../../presence/store/peopleActivity.ts";
import { readChatSearchText } from "../../voice/store/voiceWords.ts";
import {
  asRecords,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";

/** Reads messages the way they can be stored again. A condition on `items` goes behind it. */
export const STORED_SLACK_MESSAGE_SQL = `
  SELECT items.rowid AS rowid, id, account_id AS accountId, source, kind, thread_id AS threadId, container_id AS containerId,
    external_id AS externalId, global_key AS globalKey, sender_subject_id AS senderSubjectId,
    sender_name AS senderName, sender_email AS senderEmail, sender_initials AS senderInitials,
    sender_tint AS senderTint, created_at AS createdAt, subject, snippet, flags_mask AS flagsMask,
    body_state AS bodyState, raw_codec AS sourceCodec, source_raw_blob AS sourceBlob,
    rich_codec AS bodyCodec, rich_ir_blob AS body,
    (SELECT json_extract(meta_json, '$.workspaceTeamId') FROM containers WHERE id = container_id) AS teamId
  FROM items JOIN item_blobs ON item_rowid = items.rowid`;

/** One stored message, with what it was read from while a name in it is missing. */
export interface StoredSlackMessage extends UpsertItemInput {
  readonly rowid: number;
  readonly containerId: string;
  readonly flagsMask: number;
  readonly sourceCodec: number;
  readonly sourceBlob: Uint8Array;
  readonly bodyCodec: number;
  readonly body: Uint8Array;
  /** The workspace inside an Enterprise Grid organisation. */
  readonly teamId: string | null;
}

function askForMessage({ kind, threadId, externalId: ts }: StoredSlackMessage) {
  if (kind !== "chat_reply") {
    return { method: "conversations.history", params: { latest: ts, limit: "1" } };
  }
  const rootTs = threadId.split(":").at(-1) ?? "";
  const params = { ts: rootTs, oldest: ts, latest: ts, limit: "2" };
  return { method: "conversations.replies", params };
}

/** Asks Slack for a stored message again, as Slack itself writes it. */
export async function fetchStoredSlackMessage(
  session: SlackWorkspaceSession,
  row: StoredSlackMessage,
  deps?: SlackApiDeps,
): Promise<unknown> {
  const { method, params } = askForMessage(row);
  const channel = row.containerId.split(":").at(-1) ?? "";
  const data = await slackPostForWorkspace({
    method,
    session,
    params: { ...params, channel, inclusive: "true" },
    workspaceTeamId: row.teamId ?? undefined,
    deps,
  });
  return asRecords(data["messages"]).find((message) => message["ts"] === row.externalId);
}

/** Reads the styled text of a stored message, with what is kept beside it. */
function readStoredSlackBody(row: StoredSlackMessage): Record<string, unknown> {
  return asRecord(decodeMessageBody(row.bodyCodec, row.body, row.snippet));
}

/** Reads the paragraphs, quotes and code of a stored message. */
export function readStoredSlackBlocks(row: StoredSlackMessage): ReadonlyArray<ChatBodyBlock> {
  const { blocks } = readStoredSlackBody(row);
  return Array.isArray(blocks) ? blocks : [];
}

/** Gives a stored message another text, everywhere it is shown and found by. */
export function saveStoredSlackBody(
  store: StoreDb,
  row: StoredSlackMessage,
  blocks: ReadonlyArray<ChatBodyBlock>,
): void {
  const text = chatBodyToText(blocks);
  store.upsertItem({
    ...row,
    snippet: text,
    bodyText: readChatSearchText(
      store.db,
      { itemId: row.id, containerId: row.containerId },
      { blocks },
    ),
    richIr: { ...readStoredSlackBody(row), text, blocks },
  });
  noteActivity(store.db, row.accountId, {
    senderSubjectId: row.senderSubjectId,
    createdAtMs: row.createdAt,
    app: (row.flagsMask & FROM_APP_FLAG) === 0 ? undefined : "app",
    reactions: [],
  });
  refreshChatInboxRow(store, row.containerId);
  store.bumpRevision();
}
