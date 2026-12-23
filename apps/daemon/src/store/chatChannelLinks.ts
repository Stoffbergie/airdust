import type { DatabaseSync } from "node:sqlite";

import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { sqlAll } from "./queryRows.ts";

interface NamedChannel {
  readonly id: string;
  readonly name: string;
  readonly is_same_team: number;
  readonly namesakes: number;
}

/** Teams puts this sign in front of some mentions, where it says nothing. */
const CONTACT_CARD_SIGN = /🪪$/u;
/** A name such as `release-notes`. One of only words, such as `General`, could mean anything. */
const UNMISTAKABLE_NAME = /[^\p{L}\p{M}\s]/u;

/** Finds the other channels a message can name: those of its team, and any with a unique name. */
function queryNamedChannels(db: DatabaseSync, channelId: string): ReadonlyMap<string, string> {
  const channels = sqlAll<NamedChannel>(
    db,
    `SELECT c.id, c.name, c.workspace_name = here.workspace_name AS is_same_team,
            count(*) OVER (PARTITION BY c.name) AS namesakes
     FROM containers here JOIN containers c ON c.account_id = here.account_id
     WHERE here.id = ? AND c.kind = 'channel' AND c.is_included = 1`,
    channelId,
  );
  const nameable = channels.filter(
    (channel) =>
      channel.id !== channelId && (channel.is_same_team === 1 || channel.namesakes === 1),
  );
  return new Map(nameable.map(({ name, id }) => [name, id]));
}

function buildNamePattern(names: ReadonlyArray<string>): RegExp | undefined {
  const unmistakable = names
    .filter((name) => UNMISTAKABLE_NAME.test(name))
    .sort((a, b) => b.length - a.length)
    .map((name) => RegExp.escape(name));
  if (unmistakable.length === 0) return undefined;
  return new RegExp(
    `(?<![\\p{L}\\p{N}_-])(#?(?:${unmistakable.join("|")}))(?![\\p{L}\\p{N}_-])`,
    "u",
  );
}

/** Builds a function that turns the names of other channels in a message into links to them. */
export function createChannelLinker(
  db: DatabaseSync,
  channelId: string,
): (blocks: ReadonlyArray<ChatBodyBlock>) => ReadonlyArray<ChatBodyBlock> {
  const channels = queryNamedChannels(db, channelId);
  const pattern = buildNamePattern([...channels.keys()]);

  const linkName = (span: ChatTextSpan): ChatTextSpan => {
    const linkedId = channels.get(span.text.replace(/^#/, ""));
    return linkedId === undefined ? span : { ...span, channelId: linkedId };
  };
  const linkSpan = (span: ChatTextSpan): ReadonlyArray<ChatTextSpan> => {
    if (span.mention === true) return [linkName(span)];
    if (pattern === undefined || span.href !== undefined || span.code === true) return [span];
    const parts = span.text.split(pattern).map((text) => ({ ...span, text }));
    return parts.filter((part) => part.text.length > 0).map(linkName);
  };
  const dropCardSign = (span: ChatTextSpan, next: ChatTextSpan | undefined): ChatTextSpan =>
    next?.mention === true ? { ...span, text: span.text.replace(CONTACT_CARD_SIGN, "") } : span;

  return (blocks) =>
    blocks.map((block) =>
      block.kind === "code"
        ? block
        : {
            ...block,
            spans: block.spans.flatMap((span, index) =>
              linkSpan(dropCardSign(span, block.spans[index + 1])),
            ),
          },
    );
}
