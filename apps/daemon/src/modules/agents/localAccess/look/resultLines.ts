import type { ScopedSearchResult } from "../../scoped/scopedSearch.ts";
import { findPlaceToAnswer, isSamePlace } from "../tone/writingPlaces.ts";
import {
  type Entry,
  type Reader,
  readEntryText,
  withNotes,
  writeEntry,
  writeFoundTimes,
} from "./entryLines.ts";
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

/** Writes how to get the next results of a question. */
export function goOn(text: string, { skip }: Question): string {
  return `[more: look ${JSON.stringify(skipTo(text, skip + RESULTS))}]`;
}

const COUNTED: Partial<Record<string, string>> = {
  channel: "chat messages",
  calendar: "events",
  note: "notes",
  reminder: "reminders",
};

/** Says how many there are when they do not fit: `212 found: 180 mail, 32 chat messages`. */
function writeCounts(found: ScopedSearchResult, { kind, skip }: Question): string {
  const { counts } = found;
  if (counts === undefined || skip > 0) return "";
  const total = counts.kinds.reduce((sum, [, amount]) => sum + amount, 0);
  const name = `${String(total)}${counts.isCut ? " or more" : ""} found`;
  if (kind !== undefined) return `${name}.`;
  const kinds = counts.kinds.map(([one, amount]) => `${String(amount)} ${COUNTED[one] ?? one}`);
  return `${name}: ${kinds.join(", ")}.`;
}

/** What was asked, also as it was written. */
interface ResultsRequest {
  readonly text: string;
  readonly question: Question;
}

/** Leaves out kinds that were not asked for. A search also gives names of files and channels. */
function pickKinds(found: ScopedSearchResult, { kind }: Question) {
  return {
    hits: found.results,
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

/** Notes the one chat or person by mail that everything is from, when the question names them. */
function notePlace(
  hits: ReadonlyArray<Entry>,
  { person, chat }: Question,
  { scoped, placesShown }: Reader,
): void {
  if ((person ?? chat) === undefined) return;
  const shownIds = hits.map((hit) => readEntryText(hit, "id"));
  const [place, ...others] = shownIds.map((id) => findPlaceToAnswer(id, scoped));
  if (place === undefined) return;
  const isOnly = others.every((other) => other !== undefined && isSamePlace(other, place));
  if (isOnly) placesShown?.push({ place, shownIds });
}

/** Writes what a search found: the best result in full when there are few, and a line for others. */
export async function writeResults(
  found: ScopedSearchResult,
  request: ResultsRequest,
  reader: Reader,
): Promise<string> {
  const { text, question } = request;
  const { hits, files, chats } = pickKinds(found, question);
  notePlace(hits, question, reader);
  const bestId = pickBest(hits, files, question);
  const opened =
    bestId === undefined
      ? undefined
      : await openOne(bestId, { scoped: reader.scoped, now: reader.now });
  const isHitOpen = opened !== undefined && hits.length > 0;
  const isFileOpen = opened !== undefined && hits.length === 0;
  const lines = [
    ...hits.slice(isHitOpen ? 1 : 0).map((hit) => writeHit(hit, reader)),
    ...files.slice(isFileOpen ? 1 : 0).map((file) => writeFile(file, reader)),
  ];
  return joinParts(
    [
      found.notAllWords && `${found.notAllWords}.`,
      writeCounts(found, question),
      opened,
      isHitOpen ? writeFoundTimes(hits[0] ?? {}) : "",
      opened !== undefined && lines.length > 0 ? "\nAlso found:" : "",
      ...lines,
      ...chats.map((chat) => writeChatName(chat, reader)),
      found.nextOffset === undefined ? found.moreNotShown : goOn(text, question),
    ],
    "\n",
  );
}
