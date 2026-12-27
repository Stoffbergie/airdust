import type { ChatBodyBlock } from "@airdust/contracts";

import { ChatBodyBuilder } from "../chatBody.ts";
import { parseSlackAttachments } from "./slackAttachments.ts";
import { appendSlackBlocks, parseSlackBlocks } from "./slackBlockKit.ts";
import { asRecord, asRecords, asString } from "./slackHttp.ts";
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

/** Finds something to show for a message that has no text and nothing else that can be read. */
function readFallbackText(msg: Fields): string {
  const lines = [
    ...asRecords(msg["blocks"]).map(readBlockKitText),
    ...asRecords(msg["attachments"]).map(
      (attachment) => asString(attachment["fallback"]) || asString(attachment["title"]),
    ),
  ];
  return lines.filter((line) => line.length > 0).join("\n");
}

/** Reads what a message says: what Slack keeps beside its text or else that, and what is under it. */
export function readSlackBody(
  { text, richText, attachments }: SlackBodySource,
  names: SlackNames,
): ReadonlyArray<ChatBodyBlock> {
  const own = parseSlackBlocks(richText, names) ?? parseSlackMarkup(text, names);
  const added = parseSlackAttachments(attachments, names);
  if (added.length === 0) return own;
  const body = new ChatBodyBuilder();
  appendSlackBlocks(body, own);
  body.append("text", "\n\n");
  appendSlackBlocks(body, added);
  return body.build();
}

/** Picks what a message is read from. */
export function readSlackSource(msg: Fields): SlackBodySource {
  const { blocks: richText, attachments } = msg;
  const text = asString(msg["text"]);
  const source = { text, richText, attachments };
  if (text.length > 0 || readSlackBody(source, NO_NAMES).length > 0) return source;
  return { ...source, text: readFallbackText(msg) };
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
 * The people and groups a message mentions where it is read from. What an app put under a message
 * only counts when that is all there is.
 */
export function listSlackMentioned(source: SlackBodySource): ReadonlyArray<string> {
  const { text, richText, attachments } = source;
  if (parseSlackBlocks(richText, NO_NAMES) !== undefined) {
    return listNamed((names) => parseSlackBlocks(richText, names));
  }
  if (text.length > 0) return listNamed((names) => parseSlackMarkup(text, names));
  return listNamed((names) => parseSlackAttachments(attachments, names));
}

/** Everyone whose name is needed to show a message. */
export function listSlackNamed(source: SlackBodySource): ReadonlyArray<string> {
  const underneath = listNamed((names) => parseSlackAttachments(source.attachments, names));
  return [...new Set([...listSlackMentioned(source), ...underneath])];
}
