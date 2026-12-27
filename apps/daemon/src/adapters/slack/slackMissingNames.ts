import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { decodeLosslessBlob } from "../../store/blobCodec.ts";
import { sqlAll } from "../../store/queryRows.ts";
import { MENTION_FLAG, UNNAMED_FLAG } from "../../store/shownInChannel.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { projectLateMention } from "../chatLateMention.ts";
import { UNNAMED_PERSON } from "../chatMessage.ts";
import {
  asRecord,
  asString,
  readSlackChannelName,
  readSlackUserName,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import {
  isSlackMentionOf,
  listSlackMentioned,
  readSlackBody,
  resolveSlackMentionName,
  type SlackBodySource,
} from "./slackMessage.ts";
import {
  readStoredSlackBody,
  saveStoredSlackBody,
  STORED_SLACK_MESSAGE_SQL,
  type StoredSlackMessage,
} from "./slackStoredMessage.ts";
import { correctStoredSlackText } from "./slackStoredText.ts";
import { readSlackUserGroup } from "./slackUserGroupCache.ts";

const MAX_LOOKUPS_PER_PASS = 20;

const UNNAMED_MESSAGES_SQL = `${STORED_SLACK_MESSAGE_SQL}
  WHERE account_id = ? AND (flags_mask & ${String(UNNAMED_FLAG)}) != 0 ORDER BY random() LIMIT 200`;

/** Messages stored before their formatting was kept have only their text. */
function readSource(row: StoredSlackMessage): SlackBodySource {
  const stored = decodeLosslessBlob(row.sourceCodec, row.sourceBlob);
  if (typeof stored === "string") return { text: stored };
  const { text, richText } = asRecord(stored);
  return { text: asString(text), richText };
}

/** Puts the names that are known in one message. Returns who is not, and whether it changed. */
function nameMessage(
  store: StoreDb,
  session: SlackWorkspaceSession,
  row: StoredSlackMessage,
): { readonly unknown: ReadonlyArray<string>; readonly hasChanged: boolean } {
  const { accountId, teamId } = session;
  const source = readSource(row);
  const userName = (id: string) => readSlackUserName(teamId, id);
  const isSenderUnnamed = row.senderName === UNNAMED_PERSON;
  const unnamedSender = isSenderUnnamed ? [row.senderSubjectId] : [];
  const userGroup = (id: string) => readSlackUserGroup(accountId, id);
  const mentioned = [...unnamedSender, ...listSlackMentioned(source)];
  const unknown = mentioned.filter((id) => (userName(id) ?? userGroup(id)) === undefined);
  const blocks = readSlackBody(source, {
    userName: (id) => userName(id) ?? UNNAMED_PERSON,
    channelName: (id) => readSlackChannelName(teamId, id),
    userGroup,
  });
  const resolvedName = isSenderUnnamed ? userName(row.senderSubjectId) : undefined;
  const senderName = resolvedName ?? row.senderName;
  const isComplete = unknown.length === 0;
  const hasNewText = JSON.stringify(blocks) !== JSON.stringify(readStoredSlackBody(row)["blocks"]);
  if (!isComplete && !hasNewText && senderName === row.senderName) {
    return { unknown, hasChanged: false };
  }
  const mentionFlag = isSlackMentionOf(source, session) ? MENTION_FLAG : 0;
  const keptFlags = isComplete ? row.flagsMask & ~(UNNAMED_FLAG | MENTION_FLAG) : row.flagsMask;
  const flagsMask = keptFlags | mentionFlag;
  const sourceRaw = isComplete ? undefined : source;
  const { initials, tint } = buildSenderVisual(senderName);
  store.db
    .prepare(`UPDATE items SET sender_name = ?, sender_initials = ?, sender_tint = ? WHERE id = ?`)
    .run(senderName, initials, tint, row.id);
  saveStoredSlackBody(store, { ...row, senderName, flagsMask, sourceRaw }, blocks);
  if ((row.flagsMask & MENTION_FLAG) === 0) projectLateMention(store, row.id);
  return { unknown, hasChanged: true };
}

/**
 * Fills in names that were missing when a message was stored, looks up who is still unknown, and
 * corrects what older versions stored wrong. Returns whether any message changed.
 */
export async function fillMissingSlackNames(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<boolean> {
  let hasNewNames = false;
  const unknown = new Map<string, string | undefined>();
  store.transaction(() => {
    for (const row of sqlAll<StoredSlackMessage>(
      store.db,
      UNNAMED_MESSAGES_SQL,
      session.accountId,
    )) {
      const named = nameMessage(store, session, row);
      hasNewNames ||= named.hasChanged;
      named.unknown.forEach((id) => unknown.set(id, row.teamId ?? undefined));
    }
  });
  for (const [id, teamId] of [...unknown].slice(0, MAX_LOOKUPS_PER_PASS)) {
    await resolveSlackMentionName(session, id, deps, teamId);
  }
  const hasNewText = await correctStoredSlackText(store, session, deps);
  return hasNewNames || hasNewText;
}
