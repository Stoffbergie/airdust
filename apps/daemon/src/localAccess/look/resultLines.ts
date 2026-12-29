import type { ScopedSearchResult } from "../../store/scopedSearch.ts";
import { type Entry, type Reader, readEntryText, withNotes, writeEntry } from "./entryLines.ts";
import { openOne } from "./openItems.ts";
import { joinParts, oneLine, writeTime } from "./plainLines.ts";
import { type Question, skipTo } from "./question.ts";

/** How many results one answer has. */
export const RESULTS = 10;
/** With how many results the best one is opened right away. */
export const FEW = 5;

function writeHit(hit: Entry, reader: Reader): string {
  const { scoped, now } = reader;
  const [from = "", ...rest] = readEntryText(hit, "from").split(" · ");
  if (hit["kind"] !== "calendar") return writeEntry({ ...hit, from }, reader);
  const id = scoped.shortenId("event", readEntryText(hit, "id"));
  const time = writeTime(readEntryText(hit, "at"), now);
  return withNotes(`${id} ${time} ${readEntryText(hit, "title")}`, [from, ...rest]);
}

/** Leaves out an event that a calendar of another account has as well. */
function withoutTwins(hits: ReadonlyArray<Entry>): ReadonlyArray<Entry> {
  const keyOf = (hit: Entry) =>
    `${readEntryText(hit, "kind")} ${readEntryText(hit, "at")} ${readEntryText(hit, "title")}`;
  return hits.filter(
    (hit, index) =>
      hit["kind"] !== "calendar" ||
      !hits
        .slice(0, index)
        .some((one) => keyOf(one) === keyOf(hit) && one["accountId"] !== hit["accountId"]),
  );
}

/** Gives the id a file is opened by. */
const toFileId = (file: Entry) => `${readEntryText(file, "id")}\n${String(file["name"])}`;

function writeFile(file: Entry, { scoped, now }: Reader): string {
  const name = String(file["name"]);
  const id = scoped.shortenId("file", toFileId(file));
  const time = writeTime(readEntryText(file, "at"), now);
  return `${id} file ${withNotes(oneLine(name), [readEntryText(file, "from"), time, readEntryText(file, "size")])}`;
}

function writeChatName(chat: Entry, { scoped }: Reader): string {
  return `${scoped.shortenId("chat", readEntryText(chat, "id"))} chat ${readEntryText(chat, "name")}`;
}

/** What was asked, and whether the meetings of those days are listed elsewhere. */
interface ResultsRequest {
  readonly text: string;
  readonly question: Question;
  readonly isBesideMeetings: boolean;
}

/** Leaves out kinds that were not asked for. A search also gives names of files and channels. */
function pickKinds(found: ScopedSearchResult, { question, isBesideMeetings }: ResultsRequest) {
  const { kind } = question;
  return {
    hits: withoutTwins(found.results).filter(
      (hit) => !isBesideMeetings || hit["kind"] !== "calendar",
    ),
    files: kind === undefined || kind === "file" ? found.attachments : [],
    chats: kind === undefined || kind === "chat" ? found.channels : [],
  };
}

/** Picks what to open right away: the best result, or a file when only files were found. */
function pickBest(
  hits: ReadonlyArray<Entry>,
  files: ReadonlyArray<Entry>,
  { words, kind, skip }: Question,
): string | undefined {
  const isPlain = words !== "" || kind === "file";
  const [hit] = hits;
  const [file] = files;
  if (!isPlain || skip > 0 || hits.length > FEW) return undefined;
  if (hit !== undefined) return readEntryText(hit, "id");
  return file !== undefined && files.length <= FEW ? toFileId(file) : undefined;
}

/** Writes what a search found: the best result in full when there are few, and a line for others. */
export async function writeResults(
  found: ScopedSearchResult,
  request: ResultsRequest,
  reader: Reader,
): Promise<string> {
  const { text, question } = request;
  const { hits, files, chats } = pickKinds(found, request);
  const bestId = pickBest(hits, files, question);
  const opened = bestId === undefined ? undefined : await openOne(bestId, reader);
  const isHitOpen = opened !== undefined && hits.length > 0;
  const isFileOpen = opened !== undefined && hits.length === 0;
  const lines = [
    ...hits.slice(isHitOpen ? 1 : 0).map((hit) => writeHit(hit, reader)),
    ...files.slice(isFileOpen ? 1 : 0).map((file) => writeFile(file, reader)),
  ];
  const more = `[more: look ${JSON.stringify(skipTo(text, question.skip + RESULTS))}]`;
  return joinParts(
    [
      found.notAllWords && `${found.notAllWords}.`,
      opened,
      opened !== undefined && lines.length > 0 ? "\nAlso found:" : "",
      ...lines,
      ...chats.map((chat) => writeChatName(chat, reader)),
      found.nextOffset === undefined ? found.moreNotShown : more,
    ],
    "\n",
  );
}
