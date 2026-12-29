// @effect-diagnostics globalDate:off
import { formatLocalIso, type ScopedItem } from "../../store/ScopedItem.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeRead, describeReadFile } from "../describeUse.ts";
import { describeOutOfDate } from "../outOfDate.ts";
import { FILE_PROBLEMS } from "../readAttachment.ts";
import type { Operation } from "../ScopeGuard.ts";
import { type Reader, readEntryBody, readEntryList, readEntryText } from "./entryLines.ts";
import { type OpenedConversation, writeChat } from "./openChat.ts";
import { writeDetails } from "./openDetails.ts";
import { readWholeMail, writeMail } from "./openMail.ts";
import { joinParts, oneLine, writeNow } from "./plainLines.ts";
import { writeTextPart } from "./textPart.ts";

const MOST = 5;
const NOT_FOUND = "Nothing with that id is available. Look again for a new id";
const NEXT_PART = /^([a-z]\d+)@(?:(\d+)|([a-z]\d+)(\+?))$/;

/** What to open: something as a whole, or where to go on in it. */
interface Asked {
  /** The id as it was given, without where to go on. */
  readonly shortId: string;
  readonly id: string;
  readonly offset?: number | undefined;
  readonly beside?: OpenedConversation["beside"];
}

/** What is known of something that was opened. */
interface Opened {
  readonly text: string;
  readonly accountId?: string;
}

function readIds(value: unknown): ReadonlyArray<string> {
  const ids = Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\s,]+/);
  const given = [...new Set(ids.map((id) => id.trim()).filter((id) => id !== ""))];
  if (given.length === 0) throw new ArgumentError(`Give the ids to open, such as "m4 c7"`);
  if (given.length <= MOST) return given;
  throw new ArgumentError(`Open ${String(MOST)} at most in one call`);
}

/** Reads an id, or an id with where to go on, as answers give it. */
function readAsked(given: string, { scoped }: Reader): Asked {
  const [, shortId = given, offset, messageId, isAfter] = NEXT_PART.exec(given) ?? [];
  return {
    shortId,
    id: scoped.resolveId(shortId),
    offset: offset === undefined ? undefined : Number(offset),
    beside:
      messageId === undefined
        ? undefined
        : { messageId: scoped.resolveId(messageId), isAfter: isAfter === "+" },
  };
}

/** Gives the id that something was asked for by, or a short one when that was a long one. */
function pickShortId({ id, shortId }: Asked, kind: string, { scoped }: Reader): string {
  return id === shortId ? scoped.shortenId(kind, id) : shortId;
}

async function openFile(asked: Asked, reader: Reader): Promise<Opened | undefined> {
  const { scoped } = reader;
  const { id, offset } = asked;
  const breakAt = id.indexOf("\n");
  const [messageId, name] = [id.slice(0, breakAt), id.slice(breakAt + 1)];
  const found = await scoped.readAttachment({ id: messageId, name });
  if (found === undefined) return undefined;
  const shortId = pickShortId(asked, "file", reader);
  const title = `${shortId} ${oneLine(name)}, file in ${oneLine(found.item.title)}`;
  scoped.recordUse(describeReadFile(found.item, name));
  if ("problem" in found.file) return { text: `${title}\n${FILE_PROBLEMS[found.file.problem]}` };
  return { text: `${title}\n  ${writeTextPart(found.file.text, shortId, { offset })}` };
}

/** Goes on in the text of one message, which can be longer than a list of messages shows. */
function writeRestOfMessage(item: ScopedItem, asked: Asked, reader: Reader): string {
  const shortId = pickShortId(asked, "message", reader);
  const message = readEntryList(item, "messages").find(({ id }) => id === asked.id);
  const text =
    item.kind === "mail" ? readWholeMail(asked.id, reader) : readEntryBody(message ?? {}, "text");
  return `  ${writeTextPart(text, shortId, { offset: asked.offset })}`;
}

function writeItem(item: ScopedItem, asked: Asked, reader: Reader): string {
  const shortId = pickShortId(asked, item.kind, reader);
  const isConversation = item.kind === "mail" || item.kind === "chat";
  if (!isConversation) {
    return writeDetails(item, { shortId, part: { offset: asked.offset } }, reader);
  }
  if (asked.offset !== undefined) return writeRestOfMessage(item, asked, reader);
  const opened = { shortId, messageId: asked.id, beside: asked.beside };
  return item.kind === "mail" ? writeMail(item, opened, reader) : writeChat(item, opened, reader);
}

function openItem(asked: Asked, reader: Reader): Opened | undefined {
  const { scoped } = reader;
  const { id, beside } = asked;
  const item = scoped.read({ id, beside, offset: undefined, limit: undefined, isFull: false });
  if (item === undefined) return undefined;
  scoped.recordUse(describeRead(item));
  const account =
    scoped.accounts.find(({ id: accountId }) => accountId === item.accountId)?.name ?? "";
  const isElsewhere = item.kind === "mail" && item["inInbox"] !== true;
  const title = joinParts([
    `${pickShortId(asked, item.kind, reader)} ${readEntryText(item, "title")}`,
    oneLine(account),
    isElsewhere ? "not in the inbox" : "",
  ]);
  return { text: `${title}\n${writeItem(item, asked, reader)}`, accountId: item.accountId };
}

/** Opens a few things in full, or as much of each as fits, each by the id a list gave. */
export const openItems: Operation = async (scoped, params) => {
  const nowMs = Date.now();
  const reader = { scoped, now: formatLocalIso(nowMs) };
  const texts: Array<string> = [];
  const accountIds: Array<string> = [];
  const asked = readIds(params["ids"]).map((id) => readAsked(id, reader));
  for (const one of asked) {
    const opened = one.id.includes("\n") ? await openFile(one, reader) : openItem(one, reader);
    if (opened === undefined && asked.length === 1) {
      return { ok: false, code: "notFound", message: NOT_FOUND };
    }
    texts.push(opened?.text ?? `${one.shortId}: ${NOT_FOUND}`);
    if (opened?.accountId !== undefined) accountIds.push(opened.accountId);
  }
  const data = [writeNow(nowMs), ...texts].join("\n\n");
  return { ok: true, data, note: describeOutOfDate(scoped, accountIds) };
};
