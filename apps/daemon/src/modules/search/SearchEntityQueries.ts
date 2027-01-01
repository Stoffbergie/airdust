import type { DatabaseSync } from "node:sqlite";

import type { GlobalSearchResponse, SourceKind } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";
import { readTeamName } from "@airdust/shared/chat/chatPlace";

import { readKept } from "../../store/keptReads.ts";
import { formatBytesLabel, sqlAll } from "../../store/queryRows.ts";
import { CHAT_SOURCES_SQL } from "../chat/store/chatSourcesSql.ts";
import { readTopicSearchText, readTopicText } from "../chat/store/list/chatTopic.ts";
import { mergeFoundCopies } from "../chat/store/list/repeatedChats.ts";
import {
  shownFolderIdOfStored,
  shownMessageId,
  type StoredMailIdentity,
} from "../mail/store/mailIdentity.ts";
import { buildRangeCondition, IS_NOT_UNSENT_SQL, limitFiles } from "./searchConditions.ts";
import type { SearchContext } from "./SearchEngine.ts";
import { foldText, matchesEverySearchTerm, matchesEveryTerm } from "./searchText.ts";

/** How many names a connection is shown. A search gives one more when there are more. */
export const NAMES_SHOWN = { files: 6, onlyFiles: 30, channels: 20 } as const;

function sqlPlaceholders(values: ReadonlyArray<string>): string {
  return values.map(() => "?").join(", ");
}

/**
 * SQL that leaves out deleted mail, and chats that are switched off or were left, before a limit
 * applies. The `+` makes SQLite look up the thread, instead of reading all deleted mail each time.
 */
export function buildVisibleItemCondition(table: "i" | "a"): string {
  return `(${table}.source NOT IN (${CHAT_SOURCES_SQL})
    OR EXISTS (
      SELECT 1 FROM containers shown WHERE shown.id = ${table}.container_id AND shown.is_included = 1))
    AND NOT (${table}.source = 'mail' AND EXISTS (
      SELECT 1 FROM inbox_items gone
      WHERE gone.thread_id = ${table}.thread_id AND +gone.state = 'deleted' AND gone.kind = 'mail'))`;
}

function limitNames({ isConnectionSearch }: SearchContext, shown: number): number {
  return isConnectionSearch ? shown + 1 : shown;
}

/** Searches included chat channels: matches in the name first, then the topic, then the team. */
export function searchChannels(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
): GlobalSearchResponse["channels"] {
  const channels = sqlAll<
    GlobalSearchResponse["channels"][number] & { readonly account_id: string }
  >(
    ctx.db,
    `SELECT id, account_id, source, name, topic, workspace_name AS workspaceName FROM containers
     WHERE account_id IN (${sqlPlaceholders(accountIds)}) AND kind = 'channel' AND is_included = 1
     ORDER BY name, workspace_name`,
    ...accountIds,
  ).map((row) => ({ ...row, topicWords: readTopicSearchText(ctx.db, row) }));
  const matches = (text: string) => matchesEveryTerm(foldText(text), ctx.foldedTerms);
  const named = channels.filter((row) => matches(row.name));
  const byTopic = channels.filter((row) => matches(`${row.name}\n${row.topicWords}`));
  const byTeam = channels.filter((row) =>
    matches(`${row.name}\n${row.topicWords}\n${row.workspaceName}`),
  );
  const found = [...new Set([...named, ...byTopic, ...byTeam])];
  return mergeFoundCopies(found, ctx.repeatedChats, (row) => row.id)
    .slice(0, limitNames(ctx, NAMES_SHOWN.channels))
    .map(({ account_id, topicWords: _, ...channel }) => ({
      ...channel,
      topic: readTopicText(ctx.db, { ...channel, account_id }),
    }));
}

/** Team names that more than one organisation has, so they only tell a team apart with both. */
export function readSharedTeamNames(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): ReadonlySet<string> {
  const names = sqlAll<{ readonly workspaceName: string }>(
    db,
    `SELECT DISTINCT workspace_name AS workspaceName FROM containers
     WHERE account_id IN (${sqlPlaceholders(accountIds)}) AND source = 'teams'
       AND kind = 'channel' AND is_included = 1`,
    ...accountIds,
  ).map((row) => readTeamName("teams", row.workspaceName));
  return new Set(names.filter((name, index) => names.indexOf(name) !== index));
}

interface FoundFile {
  readonly id: string;
  readonly account_id: string;
  readonly filename: string;
  readonly container_id: string | null;
  readonly sender_name: string;
  readonly sender_email: string;
}

/** Whether a file came from the person a search is limited to, if any. */
function isSentByWanted({ narrowing }: SearchContext, file: FoundFile): boolean {
  const isWithAddress = narrowing?.address !== undefined && file.sender_email !== "";
  if (isWithAddress) return file.sender_email.toLowerCase() === narrowing.address;
  const names = [
    ...(narrowing?.sender ?? []),
    ...(narrowing?.senderByAccount?.get(file.account_id) ?? []),
  ];
  const sender = foldText(`${file.sender_name}\n${file.sender_email}`);
  return names.length === 0 || names.some((name) => matchesEverySearchTerm(sender, [name]));
}

/** Reads the names of all files, leaving out images embedded in a message. */
function readFileNames(
  db: DatabaseSync,
): ReadonlyArray<{ readonly id: string; readonly name: string }> {
  return sqlAll<{ readonly id: string; readonly filename: string }>(
    db,
    `SELECT id, filename FROM attachments WHERE NOT (is_inline = 1 AND mime_type LIKE 'image/%')`,
  ).map(({ id, filename }) => ({ id, name: foldText(filename) }));
}

/** SQL that keeps the files with every word in their name. */
function limitToNamed({ db, foldedTerms }: SearchContext) {
  if (foldedTerms.length === 0) return { sql: "TRUE", params: [] };
  const named = readKept(db, "fileNames", () => readFileNames(db)).filter(({ name }) =>
    foldedTerms.every((term) => name.includes(term)),
  );
  const ids = JSON.stringify(named.map(({ id }) => id));
  return { sql: "a.id IN (SELECT value FROM json_each(?))", params: [ids] };
}

function findAttachmentIds(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  shown: number,
): Array<string> {
  const limited = limitFiles(ctx);
  const named = limitToNamed(ctx);
  const files = sqlAll<FoundFile>(
    ctx.db,
    `SELECT a.id, a.account_id, a.filename, a.container_id, i.sender_name, i.sender_email
     FROM attachments a JOIN items i ON i.id = a.item_id
     WHERE ${named.sql} AND a.account_id IN (${sqlPlaceholders(accountIds)})
       AND NOT (a.is_inline = 1 AND a.mime_type LIKE 'image/%')
       AND ${buildVisibleItemCondition("a")} ${limited.sql}
       AND ${buildRangeCondition("i.created_at", ctx.narrowing?.ranges)}
       ${ctx.isConnectionSearch ? `AND ${IS_NOT_UNSENT_SQL}` : ""}
     ORDER BY a.created_at DESC, a.rowid`,
    ...named.params,
    ...accountIds,
    ...limited.params,
  ).filter((row) => isSentByWanted(ctx, row));
  return mergeFoundCopies(files, ctx.repeatedChats, (row) => row.container_id)
    .slice(0, limitNames(ctx, shown))
    .map((row) => row.id);
}

/**
 * The id of a found item. A connection comes back with it later, when a rebuilt index may have
 * given the number of a mail to another one, so for a connection it also says which mail it is.
 */
export function nameFoundItem(
  { isConnectionSearch }: Pick<SearchContext, "isConnectionSearch">,
  row: StoredMailIdentity & { readonly id: string; readonly source: string },
): string {
  return isConnectionSearch && row.source === "mail" ? shownMessageId(row) : row.id;
}

/** Mail opens at the message itself, straight from its Apple Mail folder without an inbox row. */
export function resolveSearchTargetId(
  row: StoredMailIdentity & {
    readonly source: string;
    readonly item_id: string;
    readonly inbox_id: string | null;
  },
): string {
  if (isChatSource(row.source)) return row.item_id;
  if (row.source !== "mail") return row.inbox_id ?? row.item_id;
  if (row.inbox_id === null) return shownFolderIdOfStored(row);
  return shownMessageId({ ...row, id: row.item_id });
}

/** Searches attachment file names, newest first, leaving out images embedded in a message. */
export function searchAttachments(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  shown: number = NAMES_SHOWN.files,
): GlobalSearchResponse["attachments"] {
  const ids = findAttachmentIds(ctx, accountIds, shown);
  return sqlAll<
    StoredMailIdentity & {
      readonly id: string;
      readonly filename: string;
      readonly mime_type: string;
      readonly size_bytes: number;
      readonly source: string;
      readonly sender_name: string;
      readonly item_id: string;
      readonly container_id: string | null;
      readonly inbox_id: string | null;
      readonly parent_item_id: string | null;
    }
  >(
    ctx.db,
    `SELECT a.id, a.filename, a.mime_type, a.size_bytes, a.source, a.item_id, a.container_id,
            i.external_id, i.account_id, i.global_key, i.sender_email, i.created_at,
            i.parent_item_id, i.sender_name,
            (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = a.thread_id LIMIT 1) AS inbox_id
     FROM attachments a JOIN items i ON i.id = a.item_id WHERE a.id IN (${sqlPlaceholders(ids)}) ORDER BY a.created_at DESC`,
    ...ids,
  ).map((row) => {
    const isChat = isChatSource(row.source);
    return {
      id: row.id,
      source: row.source as SourceKind,
      accountId: row.account_id,
      name: row.filename,
      author: row.sender_name,
      atMs: row.created_at,
      sizeLabel: formatBytesLabel(row.size_bytes),
      mimeType: row.mime_type,
      targetSection: isChat ? "chats" : "inbox",
      targetId: resolveSearchTargetId(row),
      itemId: nameFoundItem(ctx, { ...row, id: row.item_id }),
      channelId: row.container_id ?? undefined,
      threadParentId: row.parent_item_id ?? undefined,
    };
  });
}
