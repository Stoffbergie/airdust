import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatBodyBuilder, type ChatBodyOptions } from "../../chat/messages/chatBody.ts";
import { asRecord, asRecords, asString } from "../slackHttp.ts";
import { isSlackShared, parseSlackAttachments } from "./slackAttachments.ts";
import { appendSlackBlocks, parseSlackBlocks } from "./slackBlockKit.ts";
import { parseSlackMarkup, type SlackNames } from "./slackMarkup.ts";

type Fields = Record<string, unknown>;

/** What a message is read from, kept to read it again for as long as a name in it is missing. */
export interface SlackBodySource {
  readonly text: string;
  readonly richText?: unknown;
  readonly attachments?: unknown;
  /** Who may have posted it through an app, while Slack cannot say whether that is a person. */
  readonly mayBeFrom?: string | undefined;
}

const NO_NAMES: SlackNames = {
  userName: () => "",
  channelName: () => "",
  userGroup: () => undefined,
};

function readBlockKitText(block: Fields): string {
  const parts = [block["text"], ...asRecords(block["fields"]), ...asRecords(block["elements"])];
  return parts
    .map((part) => asString(asRecord(part)["text"]))
    .filter((text) => text.length > 0)
    .join("\n");
}

function joinLines(lines: ReadonlyArray<string>): string {
  return lines.filter((line) => line.length > 0).join("\n");
}

/** Reads what a message says: what Slack keeps beside its text or else that, and what is under it. */
export function readSlackBody(
  { text, richText, attachments }: SlackBodySource,
  names: SlackNames,
  options?: ChatBodyOptions,
): ReadonlyArray<ChatBodyBlock> {
  const own = parseSlackBlocks(richText, names, options) ?? parseSlackMarkup(text, names, options);
  const added = parseSlackAttachments(attachments, names);
  if (added.length === 0) return own;
  const body = new ChatBodyBuilder();
  appendSlackBlocks(body, own);
  body.append("text", "\n\n");
  appendSlackBlocks(body, added);
  return body.build();
}

/**
 * Picks what a message is read from. One without text is searched for something to show, and a text
 * beside blocks that is not markup names nobody.
 */
export function readSlackSource(msg: Fields): SlackBodySource {
  const { blocks: richText, attachments } = msg;
  const isRead = parseSlackBlocks(richText, NO_NAMES) !== undefined;
  const text = isRead && msg["mrkdwn"] === false ? "" : asString(msg["text"]);
  const source = { text, richText, attachments };
  if (text.length > 0) return source;
  const ownText = isRead ? "" : joinLines(asRecords(richText).map(readBlockKitText));
  const own = { ...source, text: ownText };
  if (readSlackBody(own, NO_NAMES).length > 0) return own;
  const summaries = asRecords(attachments).map(
    (attachment) => asString(attachment["fallback"]) || asString(attachment["title"]),
  );
  return { ...source, text: joinLines(summaries) };
}

function listNamed(read: (names: SlackNames) => unknown): ReadonlyArray<string> {
  const ids = new Set<string>();
  read({
    userName: (id) => {
      ids.add(id);
      return id;
    },
    userGroup: (id) => {
      ids.add(id);
      return undefined;
    },
    channelName: () => "",
  });
  return [...ids];
}

/**
 * Reads the parts of a message that can mention someone: its blocks and the text beside them. What
 * an app put under a message only counts when that is all there is, and a message passed on never
 * does.
 */
function readMentions(source: SlackBodySource, names: SlackNames): void {
  const { text, richText, attachments } = source;
  if (text.length > 0 || parseSlackBlocks(richText, NO_NAMES) !== undefined) {
    parseSlackBlocks(richText, names);
    parseSlackMarkup(text, names);
    return;
  }
  const added = asRecords(attachments).filter((attachment) => !isSlackShared(attachment));
  parseSlackAttachments(added, names);
}

/** The people and groups a message mentions. */
export function listSlackMentioned(source: SlackBodySource): ReadonlyArray<string> {
  return listNamed((names) => readMentions(source, names));
}

/** Whether a message mentions everyone in its channel. */
export function isSlackForEveryone(source: SlackBodySource): boolean {
  let isForEveryone = false;
  const onEveryone = () => {
    isForEveryone = true;
  };
  readMentions(source, { ...NO_NAMES, onEveryone });
  return isForEveryone;
}

/** Everyone whose name is needed to show a message. */
export function listSlackNamed(source: SlackBodySource): ReadonlyArray<string> {
  const underneath = listNamed((names) => parseSlackAttachments(source.attachments, names));
  return [...new Set([...listSlackMentioned(source), ...underneath])];
}
