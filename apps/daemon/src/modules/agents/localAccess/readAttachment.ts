import { ArgumentError, readExactText, readId, readPage } from "./callArguments.ts";
import { describeReadFile } from "./describeUse.ts";
import type { Operation } from "./ScopeGuard.ts";

const PART_LENGTH = 20_000;
const HALF_CHARACTER_AT_START = /^[\uDC00-\uDFFF]/;
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;

/** Says why the text of a file cannot be given, and who can open it. */
export const FILE_PROBLEMS = {
  notHere:
    "This file is not on the Mac yet. When the person opens it once in Airdust, or in Apple Mail or WhatsApp, it can be read",
  notConnected:
    "This file is not on the Mac yet, and Teams or Slack cannot be reached for it now. Try again later",
  refused: "Teams or Slack does not hand out this file, so only the person can look for it there",
  sameName: "This message has more files with that name, so only the person can open the right one",
  noText:
    "Only PDF, Word (docx), Excel (xlsx), text, CSV, Markdown and JSON files can be read here. The person can open this file in Airdust",
  tooLarge: "This file is too large to read here, so only the person can open it",
  hasPassword: "This file asks for a password, so only the person can open it",
  onlyPictures: "No text was found in this file. It is empty or has only pictures, such as a scan",
  damaged: "This file is damaged, or is not what its name says, so it cannot be read",
} as const;

function takePart(text: string, offset: number) {
  const part = text.slice(offset, offset + PART_LENGTH);
  const isLast = offset + part.length >= text.length;
  const whole = isLast ? part : part.replace(HALF_CHARACTER_AT_END, "");
  const nextOffset = isLast ? undefined : offset + whole.length;
  return { text: whole.replace(HALF_CHARACTER_AT_START, ""), nextOffset };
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
  const data = { name, messageId, length: file.text.length, ...takePart(file.text, offset) };
  return { ok: true, data, use: describeReadFile(item, name) };
};
