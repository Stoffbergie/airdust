import { decodeLosslessBlob } from "../../store/blobCodec.ts";
import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { UpsertItemInput } from "../../store/StoreFtsHelpers.ts";
import { chatBodyToSearchText, chatBodyToText } from "../chatBody.ts";
import { refreshChatInboxRow } from "../chatInboxProjection.ts";
import { UNNAMED_PERSON } from "../chatMessage.ts";
import { UNNAMED_FLAG } from "../chatMessageStore.ts";
import { buildSenderVisual } from "../teams/teamsParser.ts";
import {
  asRecord,
  asString,
  readSlackChannelName,
  readSlackUserName,
  resolveSlackUserName,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { listSlackMentionIds } from "./slackMarkup.ts";
import { readSlackBody, type SlackBodySource } from "./slackMessage.ts";

const MAX_LOOKUPS_PER_PASS = 20;

const UNNAMED_MESSAGES_SQL = `
  SELECT id, account_id AS accountId, source, kind, thread_id AS threadId, container_id AS containerId,
    external_id AS externalId, global_key AS globalKey, sender_subject_id AS senderSubjectId,
    sender_name AS senderName, sender_email AS senderEmail, sender_initials AS senderInitials,
    sender_tint AS senderTint, created_at AS createdAt, subject, flags_mask AS flagsMask,
    body_state AS bodyState, raw_codec AS sourceCodec, source_raw_blob AS sourceBlob,
    rich_codec AS bodyCodec, rich_ir_blob AS body,
    (SELECT json_extract(meta_json, '$.workspaceTeamId') FROM containers WHERE id = container_id) AS teamId
  FROM items JOIN item_blobs ON item_rowid = items.rowid
  WHERE account_id = ? AND (flags_mask & ${String(UNNAMED_FLAG)}) != 0 ORDER BY random() LIMIT 200`;

interface UnnamedMessage extends UpsertItemInput {
  readonly containerId: string;
  readonly flagsMask: number;
  readonly sourceCodec: number;
  readonly sourceBlob: Uint8Array;
  readonly bodyCodec: number;
  readonly body: Uint8Array;
  /** The workspace inside an Enterprise Grid organisation. */
  readonly teamId: string | null;
}

/** Messages stored before their formatting was kept have only their text. */
function readSource(row: UnnamedMessage): SlackBodySource {
  const stored = decodeLosslessBlob(row.sourceCodec, row.sourceBlob);
  if (typeof stored === "string") return { text: stored };
  const { text, richText } = asRecord(stored);
  return { text: asString(text), richText };
}

function readRichBody(row: UnnamedMessage): Record<string, unknown> {
  return asRecord(decodeLosslessBlob(row.bodyCodec, row.body));
}

/** Puts names in one message once everyone in it is known, and returns who is not. */
function nameMessage(store: StoreDb, teamId: string, row: UnnamedMessage): ReadonlyArray<string> {
  const source = readSource(row);
  const userName = (id: string) => readSlackUserName(teamId, id);
  const isSenderUnnamed = row.senderName === UNNAMED_PERSON;
  const unnamedSender = isSenderUnnamed ? [row.senderSubjectId] : [];
  const people = [...unnamedSender, ...listSlackMentionIds(source.text)];
  const unknown = people.filter((id) => userName(id) === undefined);
  if (unknown.length > 0) return unknown;
  const channelName = (id: string) => readSlackChannelName(teamId, id);
  const blocks = readSlackBody(source, { userName, channelName });
  const text = chatBodyToText(blocks);
  const resolvedName = isSenderUnnamed ? userName(row.senderSubjectId) : undefined;
  const senderName = resolvedName ?? row.senderName;
  const flagsMask = row.flagsMask & ~UNNAMED_FLAG;
  store.upsertItem({
    ...row,
    senderName,
    snippet: text,
    bodyText: chatBodyToSearchText(blocks),
    flagsMask,
    richIr: { ...readRichBody(row), text, blocks },
  });
  const { initials, tint } = buildSenderVisual(senderName);
  store.db
    .prepare(`UPDATE items SET sender_name = ?, sender_initials = ?, sender_tint = ? WHERE id = ?`)
    .run(senderName, initials, tint, row.id);
  refreshChatInboxRow(store, row.containerId);
  store.bumpRevision();
  return [];
}

/**
 * Fills in names that were missing when a message was stored, then looks up who is still unknown.
 * Returns whether any message got its names.
 */
export async function fillMissingSlackNames(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<boolean> {
  let hasNewNames = false;
  const unknown = new Map<string, string | undefined>();
  store.transaction(() => {
    for (const row of sqlAll<UnnamedMessage>(store.db, UNNAMED_MESSAGES_SQL, session.accountId)) {
      const ids = nameMessage(store, session.teamId, row);
      if (ids.length === 0) hasNewNames = true;
      ids.forEach((id) => unknown.set(id, row.teamId ?? undefined));
    }
  });
  for (const [id, teamId] of [...unknown].slice(0, MAX_LOOKUPS_PER_PASS)) {
    await resolveSlackUserName(session, id, deps, teamId);
  }
  return hasNewNames;
}
