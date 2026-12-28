// @effect-diagnostics globalDate:off globalTimers:off
import type { ChatBodyBlock } from "@airdust/contracts";
import { toPartitionTableName } from "@airdust/shared/accountKey";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { MENTION_FLAG, UNNAMED_FLAG } from "../../store/shownInChannel.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { isChatContainerActive } from "../chatContainerStore.ts";
import { dropDeletedMessages } from "../chatDeletedMessages.ts";
import { refreshChatInboxRow } from "../chatInboxProjection.ts";
import { projectLateMention } from "../chatLateMention.ts";
import { type ChatMessageTarget, storeChatMessages } from "../chatMessageStore.ts";
import { readRetryAfterMs } from "../chatProblem.ts";
import { replaceSlackShortcodes } from "./slackEmoji.ts";
import {
  isWithoutSlackAnswer,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { parseSlackMessage } from "./slackMessage.ts";
import {
  readStoredSlackBlocks,
  saveStoredSlackBody,
  STORED_SLACK_MESSAGE_SQL,
  type StoredSlackMessage,
} from "./slackStoredMessage.ts";
import { UNNAMED_GROUP } from "./slackUserGroupCache.ts";

const MAX_READ_AGAIN_PER_PASS = 5;
const UNNAMED_MENTION = new RegExp(`@${UNNAMED_GROUP}(?![\\w.-])`);
const FAILED_PAUSE_MS = 5 * 60_000;
const EMOJI_BATCH = 50;
const EMOJI_BATCH_PAUSE_MS = 2;

/** Messages of an account that no longer say which group they name, found once after each start. */
const unnamedGroupMessages = new Map<string, Array<StoredSlackMessage>>();
/** Until when no message of an account is read again. */
const readAgainPausedUntilMs = new Map<string, number>();

function toKnownEmoji(block: ChatBodyBlock): ChatBodyBlock {
  if (block.kind === "code") return block;
  const spans = block.spans.map((span) =>
    span.code === true || span.href !== undefined
      ? span
      : { ...span, text: replaceSlackShortcodes(span.text) },
  );
  return { ...block, spans };
}

/** Shows the emoji in the messages after a row, a few at a time. Returns the last row it saw. */
function showNextEmoji(store: StoreDb, accountId: string, afterRowid: number) {
  const rows = sqlAll<StoredSlackMessage>(
    store.db,
    `${STORED_SLACK_MESSAGE_SQL}
     WHERE +account_id = ? AND (flags_mask & ${String(UNNAMED_FLAG)}) = 0 AND items.rowid > ?
     ORDER BY items.rowid LIMIT ${String(EMOJI_BATCH)}`,
    accountId,
    afterRowid,
  );
  const hasChanged = store.transaction(() =>
    rows.filter((row) => {
      const blocks = readStoredSlackBlocks(row);
      const known = blocks.map(toKnownEmoji);
      if (JSON.stringify(known) === JSON.stringify(blocks)) return false;
      saveStoredSlackBody(store, row, known);
      return true;
    }),
  );
  return { lastRowid: rows.at(-1)?.rowid, hasChanged: hasChanged.length > 0 };
}

function readProgress(store: StoreDb, accountId: string, key: string): string | undefined {
  return sqlGet<{ readonly progress: string }>(
    store.db,
    `SELECT cursor_value AS progress FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    accountId,
    key,
  )?.progress;
}

function saveProgress(store: StoreDb, accountId: string, key: string, progress: string): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(accountId, key, progress, Date.now());
}

/** Shows the emoji older versions did not know, once per account. Returns whether any changed. */
async function showStoredEmoji(store: StoreDb, accountId: string): Promise<boolean> {
  const doneKey = `slack_emoji_v1:${accountId}`;
  if (readProgress(store, accountId, doneKey) !== undefined) return false;
  let hasChanged = false;
  let batch = showNextEmoji(store, accountId, 0);
  while (batch.lastRowid !== undefined) {
    hasChanged ||= batch.hasChanged;
    await new Promise((resolve) => setTimeout(resolve, EMOJI_BATCH_PAUSE_MS));
    batch = showNextEmoji(store, accountId, batch.lastRowid);
  }
  saveProgress(store, accountId, doneKey, "done");
  return hasChanged;
}

function hasLostGroup(row: StoredSlackMessage): boolean {
  return readStoredSlackBlocks(row).some(({ spans }) =>
    spans.some(
      ({ text, mention }) =>
        text.includes("@subteam") || (mention === true && UNNAMED_MENTION.test(text)),
    ),
  );
}

/**
 * Looks in the search index, which also has the text of quotes. Looks everywhere, or only in the
 * conversations that were left the last time, a JSON list of their ids.
 */
function listUnnamedGroupMessages(
  store: StoreDb,
  accountId: string,
  conversationsLeft: string | undefined,
): Array<StoredSlackMessage> {
  const known = unnamedGroupMessages.get(accountId);
  if (known !== undefined) return known;
  const seq = store.getAccountSeq(accountId);
  if (seq === undefined) return [];
  const searchTable = toPartitionTableName("body", seq);
  const rows = sqlAll<StoredSlackMessage>(
    store.db,
    `${STORED_SLACK_MESSAGE_SQL}
     WHERE account_id = ? AND (flags_mask & ${String(UNNAMED_FLAG)}) = 0 AND items.rowid IN
       (SELECT rowid FROM ${searchTable} WHERE ${searchTable} MATCH 'body:subteam OR body:group')
       AND (? IS NULL OR items.container_id IN (SELECT value FROM json_each(?)))
     ORDER BY created_at DESC`,
    accountId,
    conversationsLeft ?? null,
    conversationsLeft ?? null,
  ).filter(hasLostGroup);
  unnamedGroupMessages.set(accountId, rows);
  return rows;
}

function askForMessage({ kind, threadId, externalId: ts }: StoredSlackMessage) {
  if (kind !== "chat_reply") {
    return { method: "conversations.history", params: { latest: ts, limit: "1" } };
  }
  const rootTs = threadId.split(":").at(-1) ?? "";
  const params = { ts: rootTs, oldest: ts, latest: ts, limit: "2" };
  return { method: "conversations.replies", params };
}

async function readMessageAgain(
  store: StoreDb,
  session: SlackWorkspaceSession,
  row: StoredSlackMessage,
  deps?: SlackApiDeps,
): Promise<boolean> {
  const { accountId, containerId, subject } = row;
  const containerExternalId = containerId.split(":").at(-1) ?? "";
  const workspaceTeamId = row.teamId ?? undefined;
  const { method, params } = askForMessage(row);
  const data = await slackPostForWorkspace({
    method,
    session,
    params: { ...params, channel: containerExternalId, inclusive: "true" },
    workspaceTeamId,
    deps,
  });
  const found = Array.isArray(data["messages"]) ? data["messages"] : [];
  const raw = found.find((message) => message.ts === row.externalId);
  const message = await parseSlackMessage({ session, raw, workspaceTeamId, deps });
  const isStillOn = isChatContainerActive(store, accountId, containerId);
  if (message === undefined || !isStillOn) return false;
  const target: ChatMessageTarget = {
    source: "slack",
    accountId,
    containerId,
    containerExternalId,
    containerName: subject,
    isSelf: (id) => id.toLowerCase() === session.userId.toLowerCase(),
  };
  const messages = dropDeletedMessages(target, [{ ...message, cameWithChannel: true }]);
  if (messages.length === 0) return false;
  return store.transaction(() => {
    const hasChanged = storeChatMessages(store, target, messages);
    refreshChatInboxRow(store, containerId);
    if ((row.flagsMask & MENTION_FLAG) === 0) projectLateMention(store, row.id);
    return hasChanged;
  });
}

/**
 * Reads a few messages again. One that Slack does not answer for goes behind the others, and those
 * of a conversation that is switched off wait until it is on.
 */
async function nameStoredGroups(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<boolean> {
  const { accountId } = session;
  if (Date.now() < (readAgainPausedUntilMs.get(accountId) ?? 0)) return false;
  const progressKey = `slack_groups_v1:${accountId}`;
  const conversationsLeft = readProgress(store, accountId, progressKey);
  if (conversationsLeft === "[]") return false;
  const waiting = listUnnamedGroupMessages(store, accountId, conversationsLeft);
  let hasChanged = false;
  const isOn = (row: StoredSlackMessage) =>
    isChatContainerActive(store, accountId, row.containerId);
  for (let count = 0; count < MAX_READ_AGAIN_PER_PASS; count += 1) {
    const index = waiting.findIndex(isOn);
    const [row] = index === -1 ? [] : waiting.splice(index, 1);
    if (row === undefined) break;
    try {
      if (await readMessageAgain(store, session, row, deps)) hasChanged = true;
      if (!isOn(row)) waiting.push(row);
    } catch (err) {
      if (!isWithoutSlackAnswer(err)) continue;
      const waitMs = Math.max(FAILED_PAUSE_MS, readRetryAfterMs(err));
      readAgainPausedUntilMs.set(accountId, Date.now() + waitMs);
      waiting.push(row);
      break;
    }
  }
  if (!waiting.some(isOn)) {
    const nowLeft = JSON.stringify([...new Set(waiting.map((row) => row.containerId))]);
    if (nowLeft !== conversationsLeft) saveProgress(store, accountId, progressKey, nowLeft);
  }
  return hasChanged;
}

/**
 * Corrects messages stored by older versions, which did not know every emoji and called a group
 * "@subteam" or "@group". Which group is no longer in the store, so a few of those are read again
 * in each pass. Returns whether any changed.
 */
export async function correctStoredSlackText(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<boolean> {
  const hasNewEmoji = await showStoredEmoji(store, session.accountId);
  const hasNewGroups = await nameStoredGroups(store, session, deps);
  return hasNewEmoji || hasNewGroups;
}
