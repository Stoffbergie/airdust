import { ArgumentError, readExactText, readId, readPage } from "./callArguments.ts";
import { describeReadFile } from "./describeUse.ts";
import type { Operation } from "./ScopeGuard.ts";

const PART_LENGTH = 20_000;
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;

const FILE_PROBLEMS = {
  notHere:
    "This file is not on the Mac yet. When the person opens it once in Airdust or in Apple Mail, it can be read",
  sameName: "This message has more files with that name, so only the person can open the right one",
  noText:
    "Only the text of text, CSV, Markdown and JSON files can be read here. The person can open this file in Airdust",
  tooLarge: "This file is larger than 5 MB, so only the person can open it",
} as const;

function takePart(text: string, offset: number): string {
  const part = text.slice(offset, offset + PART_LENGTH);
  return offset + part.length < text.length ? part.replace(HALF_CHARACTER_AT_END, "") : part;
}

/** Reads one part of the text of a file in a mail or chat message. */
export const readAttachment: Operation = async (scoped, params) => {
  const id = readId(params, "the message the file is in");
  const name = readExactText(params, "name");
  if (name.trim() === "")
    throw new ArgumentError("Give the name of the file. read gives the names");
  const { offset } = readPage(params);
  const found = await scoped.readAttachment({ id, name });
  if (found === undefined) {
    const message = `No file called ${name} is in that message. read gives the names of its files`;
    return { ok: false, code: "notFound", message };
  }
  const { file, item, messageId } = found;
  if ("problem" in file) throw new ArgumentError(FILE_PROBLEMS[file.problem]);
  const text = takePart(file.text, offset);
  const end = offset + text.length;
  const nextOffset = end < file.text.length ? end : undefined;
  const data = { name, messageId, length: file.text.length, text, nextOffset };
  return { ok: true, data, use: describeReadFile(item, name) };
};
