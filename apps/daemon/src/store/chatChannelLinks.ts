import type { DatabaseSync } from "node:sqlite";

import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { sqlAll } from "./queryRows.ts";

interface NamedChannel {
  readonly id: string;
  readonly name: string;
  readonly is_included: number;
  readonly is_same_team: number;
  readonly namesakes_in_team: number;
  readonly namesakes: number;
}

/** Teams puts this sign in front of some mentions, where it says nothing. */
const CONTACT_CARD_SIGN = /🪪$/u;
/** Nobody writes a name such as `🚨-alerts` by chance. Any other name needs a `#` in front. */
const NAME_WITH_EMOJI = /\p{Extended_Pictographic}/u;

/**
 * Finds the other channels a message can name: those of its team, and any with a unique name. A
 * hidden channel still counts as a namesake, because the message may mean that one.
 */
function queryNamedChannels(db: DatabaseSync, channelId: string): ReadonlyMap<string, string> {
  const channels = sqlAll<NamedChannel>(
    db,
    `SELECT c.id, c.name, c.is_included, c.workspace_name = here.workspace_name AS is_same_team,
            count(*) OVER (PARTITION BY c.name, c.workspace_name) AS namesakes_in_team,
            count(*) OVER (PARTITION BY c.name) AS namesakes
     FROM containers here JOIN containers c ON c.account_id = here.account_id
     WHERE here.id = ? AND c.kind = 'channel'`,
    channelId,
  );
  const nameable = channels.filter((channel) => {
    if (channel.id === channelId || channel.is_included === 0) return false;
    const namesakes = channel.is_same_team === 1 ? channel.namesakes_in_team : channel.namesakes;
    return namesakes === 1;
  });
  return new Map(nameable.map(({ name, id }) => [name, id]));
}

function joinNames(names: ReadonlyArray<string>): string {
  const longestFirst = [...names].sort((a, b) => b.length - a.length);
  return longestFirst.map((name) => RegExp.escape(name)).join("|");
}

function buildNamePattern(names: ReadonlyArray<string>): RegExp | undefined {
  if (names.length === 0) return undefined;
  const alternatives = [`#(?:${joinNames(names)})`];
  const namesWithEmoji = names.filter((name) => NAME_WITH_EMOJI.test(name));
  if (namesWithEmoji.length > 0) alternatives.push(joinNames(namesWithEmoji));
  return new RegExp(
    `(?<![\\p{L}\\p{N}_-])(${alternatives.join("|")})(?![\\p{L}\\p{N}_-])`,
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
    return span.text
      .split(pattern)
      .map((text, index) => {
        const isName = index % 2 === 1;
        return isName ? linkName({ ...span, text }) : { ...span, text };
      })
      .filter((part) => part.text.length > 0);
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
