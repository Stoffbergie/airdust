import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";
import { isEveryoneMention } from "@airdust/shared/chat/everyoneMention";

import { ChatBodyBuilder, type ChatBodyOptions } from "../../chat/messages/chatBody.ts";
import { shortcodeToEmoji } from "../../emoji/emojiShortcodes.ts";
import { type SlackUserGroup, UNNAMED_GROUP } from "../people/slackUserGroupCache.ts";

/** Looks up the names behind the ids Slack puts in message text. */
export interface SlackNames {
  readonly userName: (id: string) => string | undefined;
  readonly channelName: (id: string) => string | undefined;
  readonly userGroup: (id: string) => SlackUserGroup | undefined;
  /** Told when a message mentions everyone in its channel. */
  readonly onEveryone?: () => void;
}

type Style = Omit<ChatTextSpan, "text">;

interface LineContext {
  readonly body: ChatBodyBuilder;
  readonly kind: "text" | "quote";
  readonly names: SlackNames;
}

const CODE_FENCE = /```([\s\S]*?)```/;
const QUOTE_PREFIX = /^(?:&gt;|>) ?/;
const OPEN_QUOTE_PREFIX = /^(?:&gt;|>){3} ?/;
const USER_GROUP_PREFIX = "subteam^";
const ANGLE = "<(?<angle>[^<>\\n]+)>";
const CODE = "`(?<code>[^`\\n]+)`";
const EMOJI = ":(?<emoji>[a-z0-9_+'-]+(?:::skin-tone-\\d)?):";
const LONE_BACKTICK = "`(?![^`\\n]+`)";
const LINK_OR_CODE = `<[^<>\\n]+>|\`[^\`\\n]+\`|${LONE_BACKTICK}`;
const BOLD = `(?<![\\w*])\\*(?=\\S)(?<bold>(?:${LINK_OR_CODE}|[^*<\`\\n])+?)(?<=\\S)\\*(?![\\w*])`;
const ITALIC = `(?<!\\w)_(?=\\S)(?<italic>(?:${LINK_OR_CODE}|[^_<\`\\n])+?)(?<=\\S)_(?!\\w)`;
const STRIKE = `(?<![\\w~])~(?=\\S)(?<strike>(?:${LINK_OR_CODE}|[^~<\`\\n])+?)(?<=\\S)~(?![\\w~])`;
const INLINE = new RegExp([ANGLE, CODE, EMOJI, BOLD, ITALIC, STRIKE].join("|"), "g");

/** Reads the signs Slack writes in another way, as they would start its markup. */
export function decodeEntities(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function readLink(target: string, label: string): ChatTextSpan {
  const href = decodeEntities(target);
  if (!/^(?:https?|mailto):/i.test(href)) return { text: label || href };
  return { text: label || href.replace(/^mailto:/i, ""), href };
}

/** The mention of a group, which counts as one of the signed-in person when they are in it. */
export function readUserGroupMention(
  id: string,
  names: Pick<SlackNames, "userGroup">,
  label = "",
): ChatTextSpan {
  const group = names.userGroup(id);
  const text = label || `@${group?.handle ?? UNNAMED_GROUP}`;
  const groupId = id.toLowerCase();
  return { text, mention: true, groupId, ...(group?.isOwn === true && { isForMe: true }) };
}

function readBroadcast(id: string, label: string, names: SlackNames): ChatTextSpan {
  if (id.startsWith(USER_GROUP_PREFIX)) {
    return readUserGroupMention(id.slice(USER_GROUP_PREFIX.length), names, label);
  }
  if (id.startsWith("date^")) return { text: label };
  const mention = { text: label || `@${id.split("^")[0] ?? id}`, mention: true };
  if (!isEveryoneMention(id)) return mention;
  names.onEveryone?.();
  return { ...mention, everyoneId: id };
}

function readAngleToken(token: string, names: SlackNames): ChatTextSpan {
  const [target = "", rawLabel = ""] = token.split(/\|(.*)/s);
  const label = decodeEntities(rawLabel);
  const id = target.slice(1);
  switch (target.charAt(0)) {
    case "@":
      return {
        text: `@${label || (names.userName(id) ?? id)}`,
        mention: true,
        personId: id.toLowerCase(),
      };
    case "#":
      return { text: `#${label || (names.channelName(id) ?? "channel")}`, mention: true };
    case "!":
      return readBroadcast(id, label, names);
    default:
      return readLink(target, label);
  }
}

function appendMatch(context: LineContext, groups: Record<string, string>, style: Style): void {
  const { body, kind, names } = context;
  if (groups["angle"] !== undefined) {
    const { text, ...own } = readAngleToken(groups["angle"], names);
    body.append(kind, text, { ...style, ...own });
  } else if (groups["code"] !== undefined) {
    body.append(kind, decodeEntities(groups["code"]), { ...style, code: true });
  } else if (groups["emoji"] !== undefined) {
    body.append(kind, shortcodeToEmoji(groups["emoji"]), style);
  } else if (groups["bold"] !== undefined) {
    appendInline(context, groups["bold"], { ...style, bold: true });
  } else if (groups["italic"] !== undefined) {
    appendInline(context, groups["italic"], { ...style, italic: true });
  } else if (groups["strike"] !== undefined) {
    appendInline(context, groups["strike"], { ...style, strike: true });
  }
}

function appendInline(context: LineContext, text: string, style: Style): void {
  let cursor = 0;
  for (const match of text.matchAll(INLINE)) {
    context.body.append(context.kind, decodeEntities(text.slice(cursor, match.index)), style);
    appendMatch(context, match.groups ?? {}, style);
    cursor = match.index + match[0].length;
  }
  context.body.append(context.kind, decodeEntities(text.slice(cursor)), style);
}

function appendProse(body: ChatBodyBuilder, text: string, names: SlackNames): void {
  let isRestQuoted = false;
  for (const line of text.split("\n")) {
    const opensQuote = OPEN_QUOTE_PREFIX.test(line);
    isRestQuoted ||= opensQuote;
    const kind = isRestQuoted || QUOTE_PREFIX.test(line) ? "quote" : "text";
    const own = line.replace(opensQuote ? OPEN_QUOTE_PREFIX : QUOTE_PREFIX, "");
    appendInline({ body, kind, names }, own, {});
    body.append(kind, "\n");
  }
}

function readCodeText(raw: string): string {
  return decodeEntities(
    raw.replace(/<((?:https?|mailto):[^|>\n]+)(?:\|([^>\n]*))?>/g, (_, url, label) =>
      String(label ?? url),
    ),
  );
}

/** Reads Slack message markup into styled blocks. */
export function parseSlackMarkup(
  text: string,
  names: SlackNames,
  options?: ChatBodyOptions,
): ReadonlyArray<ChatBodyBlock> {
  const body = new ChatBodyBuilder(options);
  text.split(CODE_FENCE).forEach((part, index) => {
    if (index % 2 === 1) body.append("code", readCodeText(part));
    else appendProse(body, part, names);
  });
  return body.build();
}
