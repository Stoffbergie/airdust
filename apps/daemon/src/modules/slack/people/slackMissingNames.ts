import type { ChatBodyBlock } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { decodeLosslessBlob } from "../../../store/blobCodec.ts";
import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { isEveryoneMentionHeard } from "../../chat/messages/chatEveryoneMention.ts";
import { projectLateMention } from "../../chat/messages/chatLateMention.ts";
import { UNNAMED_PERSON } from "../../chat/messages/chatMessage.ts";
import { MENTION_FLAG, SELF_FLAG, UNNAMED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { FROM_APP_FLAG, FROM_WORKFLOW_FLAG } from "../../chat/store/messages/chatAuthorId.ts";
import {
  hasOwnSlackFace,
  readIsSlackPerson,
  resolveIsSlackPerson,
} from "../messages/slackAppSender.ts";
import {
  isSlackForEveryone,
  listSlackNamed,
  readSlackBody,
  type SlackBodySource,
} from "../messages/slackBody.ts";
import { isSlackMentionOf, resolveSlackMentionName } from "../messages/slackMessage.ts";
import {
  readStoredSlackBlocks,
  saveStoredSlackBody,
  STORED_SLACK_MESSAGE_SQL,
  type StoredSlackMessage,
} from "../messages/slackStoredMessage.ts";
import { correctStoredSlackText } from "../messages/slackStoredText.ts";
import {
  asRecord,
  asString,
  readSlackChannelName,
  readSlackUserName,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import { readSlackUserGroup, UNNAMED_GROUP } from "./slackUserGroupCache.ts";

const MAX_LOOKUPS_PER_PASS = 20;
const PLACEHOLDERS = [`@${UNNAMED_PERSON}`, `@${UNNAMED_GROUP}`];

const UNNAMED_MESSAGES_SQL = `${STORED_SLACK_MESSAGE_SQL}
  WHERE account_id = ? AND (flags_mask & ${String(UNNAMED_FLAG)}) != 0 ORDER BY random() LIMIT 200`;

/** Messages stored before their formatting was kept have only their text. */
function readSource(row: StoredSlackMessage): SlackBodySource {
  const stored = decodeLosslessBlob(row.sourceCodec, row.sourceBlob);
  if (typeof stored === "string") return { text: stored };
  const { text, richText, attachments, mayBeFrom } = asRecord(stored);
  const sender = asString(mayBeFrom) || undefined;
  return { text: asString(text), richText, attachments, mayBeFrom: sender };
}

/** The flags of a message an app posted, once a person turned out to have written it. */
function toPersonFlags(flagsMask: number, isSelf: boolean): number {
  return (flagsMask & ~(FROM_APP_FLAG | FROM_WORKFLOW_FLAG)) | (isSelf ? SELF_FLAG : 0);
}

/**
 * Reads who wrote a message now. One an app posted is a person's after all when Slack says so, and
 * else that of the app's own account, unless it has a picture of its own.
 */
function readSender(
  { teamId, userId }: SlackWorkspaceSession,
  row: StoredSlackMessage,
  mayBeFrom?: string,
) {
  const isPerson = mayBeFrom === undefined ? undefined : readIsSlackPerson(teamId, mayBeFrom);
  const isFromPerson = isPerson === true;
  const keepsId = isPerson === undefined || (!isPerson && hasOwnSlackFace(row.senderSubjectId));
  const senderSubjectId = keepsId ? row.senderSubjectId : (mayBeFrom ?? row.senderSubjectId);
  const isUnnamed = isFromPerson || row.senderName === UNNAMED_PERSON;
  const nameId = mayBeFrom ?? senderSubjectId;
  const name = isUnnamed ? readSlackUserName(teamId, nameId) : row.senderName;
  return {
    senderSubjectId,
    senderName: name ?? row.senderName,
    flagsMask: isFromPerson
      ? toPersonFlags(row.flagsMask, senderSubjectId === userId)
      : row.flagsMask,
    unknown: name === undefined ? [nameId] : [],
  };
}

function listMentions(blocks: ReadonlyArray<ChatBodyBlock>) {
  return blocks.flatMap((block) => block.spans).filter((span) => span.mention === true);
}

/** Keeps the names a stored message has where they are not known now, as after a restart. */
function keepStoredNames(
  blocks: ReadonlyArray<ChatBodyBlock>,
  stored: ReadonlyArray<ChatBodyBlock>,
): ReadonlyArray<ChatBodyBlock> {
  const mentions = listMentions(blocks);
  const storedMentions = listMentions(stored);
  if (mentions.length !== storedMentions.length) return blocks;
  return blocks.map((block) => ({
    ...block,
    spans: block.spans.map((span) => {
      const storedSpan = storedMentions[mentions.indexOf(span)];
      return storedSpan !== undefined && PLACEHOLDERS.includes(span.text) ? storedSpan : span;
    }),
  }));
}

interface NamedMessage {
  readonly unknown: ReadonlyArray<string>;
  /** Whom to ask about because they may have posted it through an app. */
  readonly unsettled: string | undefined;
  readonly hasChanged: boolean;
}

function isMentioned(
  store: StoreDb,
  session: SlackWorkspaceSession,
  row: StoredSlackMessage,
  source: SlackBodySource,
): boolean {
  if (isSlackMentionOf(source, session)) return true;
  return isSlackForEveryone(source) && isEveryoneMentionHeard(store, row.containerId);
}

/** Puts the names that are known in one message. Returns who is not, and whether it changed. */
function nameMessage(
  store: StoreDb,
  session: SlackWorkspaceSession,
  row: StoredSlackMessage,
): NamedMessage {
  const { accountId, teamId } = session;
  const source = readSource(row);
  const userName = (id: string) => readSlackUserName(teamId, id);
  const { mayBeFrom } = source;
  const isSettled = mayBeFrom === undefined || readIsSlackPerson(teamId, mayBeFrom) !== undefined;
  const unsettled = isSettled ? undefined : mayBeFrom;
  const { senderSubjectId, senderName, ...sender } = readSender(session, row, mayBeFrom);
  const userGroup = (id: string) => readSlackUserGroup(accountId, id);
  const isUnknown = (id: string) => (userName(id) ?? userGroup(id)) === undefined;
  const unknown = [...sender.unknown, ...listSlackNamed(source).filter(isUnknown)];
  const storedBlocks = readStoredSlackBlocks(row);
  const readBlocks = readSlackBody(source, {
    userName: (id) => userName(id) ?? UNNAMED_PERSON,
    channelName: (id) => readSlackChannelName(teamId, id),
    userGroup,
  });
  const isComplete = isSettled && unknown.length === 0;
  const blocks = isComplete ? readBlocks : keepStoredNames(readBlocks, storedBlocks);
  const hasNewText = JSON.stringify(blocks) !== JSON.stringify(storedBlocks);
  if (!isComplete && !hasNewText && senderName === row.senderName) {
    return { unknown, unsettled, hasChanged: false };
  }
  const mentionFlag = isMentioned(store, session, row, source) ? MENTION_FLAG : 0;
  const settledFlags = isComplete ? UNNAMED_FLAG | MENTION_FLAG : 0;
  const flagsMask = (sender.flagsMask & ~settledFlags) | mentionFlag;
  const sourceRaw = isComplete ? undefined : source;
  const { initials, tint } = buildSenderVisual(senderName);
  store.db
    .prepare(
      `UPDATE items SET sender_subject_id = ?, sender_name = ?, sender_initials = ?, sender_tint = ?
       WHERE id = ?`,
    )
    .run(senderSubjectId, senderName, initials, tint, row.id);
  const named = { ...row, senderSubjectId, senderName, flagsMask, sourceRaw };
  saveStoredSlackBody(store, named, blocks);
  if ((row.flagsMask & MENTION_FLAG) === 0) projectLateMention(store, row.id);
  return { unknown, unsettled, hasChanged: true };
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
  const unsettled = new Map<string, string | undefined>();
  store.transaction(() => {
    for (const row of sqlAll<StoredSlackMessage>(
      store.db,
      UNNAMED_MESSAGES_SQL,
      session.accountId,
    )) {
      const named = nameMessage(store, session, row);
      hasNewNames ||= named.hasChanged;
      named.unknown.forEach((id) => unknown.set(id, row.teamId ?? undefined));
      if (named.unsettled !== undefined) unsettled.set(named.unsettled, row.teamId ?? undefined);
    }
  });
  for (const [id, teamId] of [...unknown].slice(0, MAX_LOOKUPS_PER_PASS)) {
    await resolveSlackMentionName(session, id, deps, teamId);
  }
  for (const [id, teamId] of [...unsettled].slice(0, MAX_LOOKUPS_PER_PASS)) {
    await resolveIsSlackPerson(session, id, deps, teamId);
  }
  const hasNewText = await correctStoredSlackText(store, session, deps);
  return hasNewNames || hasNewText;
}
