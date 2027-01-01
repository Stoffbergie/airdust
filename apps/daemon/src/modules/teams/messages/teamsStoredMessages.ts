// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { updateChatContainerMeta } from "../../chat/list/chatContainerMeta.ts";
import type { ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import { isChatContainerActive } from "../../chat/store/list/chatContainerStore.ts";
import { buildChatMessageId } from "../../chat/store/messages/chatMessageStore.ts";
import type { StoredChatBlock } from "../../chat/store/messages/chatQuotes.ts";
import {
  OLDER_QUOTES_KEY,
  readAnsweredExternalId,
  threadQuotedReplies,
} from "../../chat/store/messages/quotedThreads.ts";
import {
  decodeMessageBody,
  encodeMessageBody,
} from "../../chat/store/messages/storedMessageBody.ts";
import { didProviderAnswer } from "../../chat/sync/chatProblem.ts";
import { isChatAccountPaused, noteChatProblem } from "../../chat/sync/chatReach.ts";
import { fetchTeamsMessages, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";

const READ_BACK_MS = 60 * 86_400_000;
/** As many messages as the pages of one chat hold. */
const MAX_MESSAGES_PER_CHAT = 1000;
const MAX_PAGES_PER_CHAT = 20;
const MAX_PAGES_PER_PASS = 5;
/** What comes next waits no longer than this, and for the page that is on its way. */
const MAX_MS_PER_PASS = 2000;
const FAILED_PAUSE_MS = 5 * 60_000;

interface OlderChat {
  readonly id: string;
  readonly external_id: string;
  readonly name: string;
}

/** How far the messages of a chat were read again. */
interface ReadingAgain {
  /** Moment of the oldest message with a quote that does not say what it repeats. */
  readonly oldestMs: number | undefined;
  olderUrl: string | undefined;
  pages: number;
}

const readings = new Map<string, ReadingAgain>();
/** Chats Teams did not hand out. They are asked for again after a restart. */
const failedChatIds = new Set<string>();
/** Until when no older message of an account is read again. */
const pausedUntilMs = new Map<string, number>();

/** Lists the chats that still have to be read and are switched on, the newest activity first. */
function listChatsToRead(store: StoreDb, accountId: string): ReadonlyArray<OlderChat> {
  return sqlAll<OlderChat>(
    store.db,
    `SELECT c.id, c.external_id, c.name
     FROM sync_cursors s CROSS JOIN containers c
       ON c.id = substr(s.container_id, ${String(OLDER_QUOTES_KEY.length + 2)})
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     WHERE s.account_id = ? AND s.cursor_value = 'waiting' AND c.account_id = s.account_id
       AND c.is_included = 1
     ORDER BY c.meta_json ->> '$.latestMs' DESC`,
    accountId,
  ).filter(({ id }) => !failedChatIds.has(id));
}

function finishChat(store: StoreDb, accountId: string, chatId: string): void {
  readings.delete(chatId);
  store.db
    .prepare(`UPDATE sync_cursors SET cursor_value = 'done', updated_at = ?
              WHERE account_id = ? AND container_id = ?`)
    .run(Date.now(), accountId, `${OLDER_QUOTES_KEY}:${chatId}`);
}

interface StoredBodyRow {
  readonly snippet: string;
  readonly rich_codec: number;
  readonly rich_ir_blob: Uint8Array;
}

interface StoredBody {
  readonly blocks?: ReadonlyArray<StoredChatBlock>;
}

function readWords({ spans }: StoredChatBlock): string {
  return spans.map(({ text }) => text).join("");
}

/** A quote of a message starts with its author in bold, which few typed quotes do. */
function isUnlinkedQuote({ kind, spans, quotedExternalId }: StoredChatBlock): boolean {
  return kind === "quote" && quotedExternalId === undefined && spans[0]?.bold === true;
}

function readBody(row: StoredBodyRow): StoredBody {
  return decodeMessageBody(row.rich_codec, row.rich_ir_blob, row.snippet) as StoredBody;
}

function hasUnlinkedQuote(row: StoredBodyRow): boolean {
  const { blocks = [] } = readBody(row);
  return blocks.some(isUnlinkedQuote);
}

function startReading(store: StoreDb, chatId: string): ReadingAgain {
  const rows = sqlAll<StoredBodyRow & { readonly created_at: number }>(
    store.db,
    `SELECT i.created_at, i.snippet, b.rich_codec, b.rich_ir_blob
     FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.container_id = ? AND i.created_at > ? AND i.id LIKE 'teams-msg:%'
     ORDER BY i.created_at DESC LIMIT ${String(MAX_MESSAGES_PER_CHAT)}`,
    chatId,
    Date.now() - READ_BACK_MS,
  ).filter(hasUnlinkedQuote);
  const reading: ReadingAgain = {
    oldestMs: rows.at(-1)?.created_at,
    olderUrl: undefined,
    pages: 0,
  };
  readings.set(chatId, reading);
  return reading;
}

/** Goes on with a chat, unless it was switched off or has nothing to read again. */
function openReading(store: StoreDb, accountId: string, chatId: string): ReadingAgain | undefined {
  if (!isChatContainerActive(store, accountId, chatId)) return undefined;
  const reading = readings.get(chatId) ?? startReading(store, chatId);
  if (reading.oldestMs !== undefined) return reading;
  finishChat(store, accountId, chatId);
  return undefined;
}

/**
 * Notes in a stored message which ones its quotes repeat, as the same message says that was read
 * again. Leaves everything else as it is here, and a message that was edited or deleted since.
 * Returns whether it changed the message.
 */
function linkQuotes(
  store: StoreDb,
  message: ParsedChatMessage,
  itemIdOf: (externalId: string) => string,
): boolean {
  const row = sqlGet<StoredBodyRow & { readonly rowid: number }>(
    store.db,
    `SELECT i.rowid, i.snippet, b.rich_codec, b.rich_ir_blob
     FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid WHERE i.id = ?`,
    itemIdOf(message.externalId),
  );
  if (row === undefined) return false;
  const body = readBody(row);
  if (body.blocks?.some(isUnlinkedQuote) !== true) return false;
  const quotes: Array<StoredChatBlock> = message.blocks.filter(({ kind }) => kind === "quote");
  const blocks = body.blocks.map((block) => {
    if (block.kind !== "quote") return block;
    const repeated = quotes.find((quote) => readWords(quote) === readWords(block));
    return { ...block, quotedExternalId: block.quotedExternalId ?? repeated?.quotedExternalId };
  });
  const { codec, bytes } = encodeMessageBody({ ...body, blocks }, row.snippet);
  const answered = readAnsweredExternalId(blocks);
  store.db
    .prepare(`UPDATE item_blobs SET rich_codec = ?, rich_ir_blob = ? WHERE item_rowid = ?`)
    .run(codec, bytes, row.rowid);
  store.db
    .prepare(`UPDATE items SET answers_item_id = ? WHERE rowid = ?`)
    .run(answered === undefined ? null : itemIdOf(answered), row.rowid);
  return true;
}

interface OpenedReading {
  readonly accountId: string;
  readonly chat: OlderChat;
  readonly reading: ReadingAgain;
}

/** Reads the next page of a chat. Returns whether a message changed. */
async function readNextPage(
  store: StoreDb,
  session: TeamsAuthSession,
  { accountId, chat, reading }: OpenedReading,
  deps?: TeamsApiDeps,
): Promise<boolean> {
  const page = await fetchTeamsMessages(session, chat.external_id, deps, reading.olderUrl);
  if (isChatAccountPaused(accountId) || !isChatContainerActive(store, accountId, chat.id)) {
    return false;
  }
  const place = { source: "teams", accountId, containerExternalId: chat.external_id } as const;
  const itemIdOf = (externalId: string) => buildChatMessageId(place, externalId);
  const hasChanged = store.transaction(() => {
    const linked = page.messages.filter((message) => linkQuotes(store, message, itemIdOf));
    return threadQuotedReplies(store.db, chat.id) || linked.length > 0;
  });
  reading.pages += 1;
  reading.olderUrl = page.olderUrl;
  const isAtEnd =
    page.olderUrl.length === 0 || page.completeFromMs <= (reading.oldestMs ?? Infinity);
  if (isAtEnd || reading.pages === MAX_PAGES_PER_CHAT) finishChat(store, accountId, chat.id);
  return hasChanged;
}

/** Leaves the account alone for a while, and a chat Teams did not hand out until a restart. */
function noteFailedPage({ accountId, chat }: OpenedReading, err: unknown): void {
  const problem = noteChatProblem(accountId, err);
  if (problem !== "refused") pausedUntilMs.set(accountId, Date.now() + FAILED_PAUSE_MS);
  const isOnlyThisChat =
    problem === "refused" || (problem === "unreachable" && didProviderAnswer(err));
  if (!isOnlyThisChat) return;
  failedChatIds.add(chat.id);
  readings.delete(chat.id);
}

function isReadingPaused(accountId: string): boolean {
  return isChatAccountPaused(accountId) || Date.now() < (pausedUntilMs.get(accountId) ?? 0);
}

/**
 * Finds out which message the quotes repeat that older versions stored without saying so, and makes
 * the threads of them. Reads a few pages in each pass, once for every chat, the newest chats first.
 * A chat that is switched off waits until it is on. Returns whether any message changed.
 */
export async function linkOlderQuotes(
  store: StoreDb,
  accountId: string,
  openSession: () => Promise<TeamsAuthSession>,
  deps?: TeamsApiDeps,
): Promise<boolean> {
  if (isReadingPaused(accountId)) return false;
  const chats = [...listChatsToRead(store, accountId)];
  if (chats.length === 0) return false;
  const session = await openSession().catch(() => undefined);
  if (session === undefined) return false;
  const stopAtMs = Date.now() + MAX_MS_PER_PASS;
  let hasChanged = false;
  let pages = 0;
  while (pages < MAX_PAGES_PER_PASS && Date.now() < stopAtMs && !isReadingPaused(accountId)) {
    const [chat] = chats;
    if (chat === undefined) break;
    const reading = openReading(store, accountId, chat.id);
    if (reading === undefined) {
      chats.shift();
      await NodeTimersPromises.setImmediate();
      continue;
    }
    pages += 1;
    const opened = { accountId, chat, reading };
    try {
      if (await readNextPage(store, session, opened, deps)) hasChanged = true;
    } catch (err) {
      noteFailedPage(opened, err);
    }
    if (!readings.has(chat.id)) chats.shift();
  }
  return hasChanged;
}

/** Runs a change of what is stored for an account, unless that was done before under this name. */
export function runOnceForAccount(
  store: StoreDb,
  accountId: string,
  name: string,
  change: () => void,
): void {
  const cursorKey = `${name}:${accountId}`;
  const done = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    accountId,
    cursorKey,
  );
  if (done !== undefined) return;
  store.transaction(() => {
    change();
    store.db
      .prepare(
        `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
         VALUES (?, ?, 'done', ?)
         ON CONFLICT(account_id, container_id) DO UPDATE SET cursor_value = excluded.cursor_value`,
      )
      .run(accountId, cursorKey, Date.now());
  });
}

/** Clears sync cursors once for Teams conversations still holding legacy card fallback items. */
export function resetStaleTeamsCardContainers(store: StoreDb, accountId: string): void {
  runOnceForAccount(store, accountId, "teams_cards_reparse_v1", () => {
    const rows = sqlAll<{ readonly container_id: string }>(
      store.db,
      `SELECT DISTINCT container_id FROM items
       WHERE account_id = ? AND source = 'teams'
         AND (snippet LIKE '%go.skype.com/cards.unsupported%'
              OR snippet LIKE '%Card - access it on %')`,
      accountId,
    );
    for (const { container_id } of rows) {
      updateChatContainerMeta(store, container_id, { activityKey: undefined });
    }
  });
}
