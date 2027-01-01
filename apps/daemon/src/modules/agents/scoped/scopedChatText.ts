import type { DatabaseSync } from "node:sqlite";

import type {
  ChatBodyBlock,
  ChatButtonView,
  ChatLinkView,
  ChatReactionView,
  ChatTextSpan,
} from "@airdust/contracts";
import { groupNeighbours } from "@airdust/shared/writing/writtenText";

import { CELL_LINE_BREAK, listChatLinks } from "../../chat/messages/chatBody.ts";
import { type BodyRow, readMessageBody } from "../../chat/store/messages/chatMessageBody.ts";
import { hideDeletedWords } from "../../chat/store/messages/chatQuotes.ts";

/** Writes text with one look, or a link with its address once behind all its words. */
function writeRun(spans: ReadonlyArray<ChatTextSpan>): string {
  const text = spans.map((span) => span.text).join("");
  const address = spans[0]?.href?.replace(/^mailto:/, "");
  return address === undefined || text.trim() === address ? text : `${text} (${address})`;
}

function writeBlock({ kind, spans }: ChatBodyBlock): string {
  const text = groupNeighbours(spans, ({ href }) => href)
    .map(writeRun)
    .join("");
  if (kind === "table") return text.replaceAll(CELL_LINE_BREAK, " ");
  return kind === "quote" ? text.replace(/^/gm, "> ") : text;
}

/** Writes the card of a link, without what the text says already. */
function writeCard({ title, url }: ChatLinkView, text: string, isUrlWritten: boolean): string {
  if (isUrlWritten) return text.includes(title) ? "" : title;
  return title === "" ? url : `${title} (${url})`;
}

/** Writes the buttons under a message, as `Buttons: Track parcel (https://example.com), Yes`. */
function writeButtons(buttons: ReadonlyArray<ChatButtonView>): string {
  const names = buttons.map((button) =>
    button.kind === "reply" ? button.label : `${button.label} (${button.target})`,
  );
  return names.length === 0 ? "" : `Buttons: ${names.join(", ")}`;
}

/** Writes a message as plain text that keeps where its links lead. */
export function writeChatText(db: DatabaseSync, containerId: string, row: BodyRow): string {
  const { blocks: storedBlocks, links, buttons = [] } = readMessageBody(row);
  const blocks = hideDeletedWords(db, containerId, storedBlocks);
  const text = blocks
    .filter(({ kind }) => kind !== "pictures")
    .map(writeBlock)
    .join("\n");
  const written = new Set([...listChatLinks(blocks), ...text.split(/\s+/)]);
  const cards = links.map((link) => writeCard(link, text, written.has(link.url)));
  return [text, ...cards, writeButtons(buttons)].filter((part) => part !== "").join("\n");
}

const REACTORS_NAMED = 10;

/** Writes the reactions on a message, as `👍 3 (me, Anna, 1 more), ✅ 1 (Piet)`. */
export function writeReactions(
  reactions: ReadonlyArray<ChatReactionView>,
  nameOf: (personId: string) => string | undefined,
): string | undefined {
  if (reactions.length === 0) return undefined;
  return reactions
    .map(({ emoji, count, meReacted, by = [] }) => {
      const others = by.flatMap((id) => nameOf(id) ?? []).slice(0, REACTORS_NAMED);
      const names = meReacted ? ["me", ...others] : others;
      const left = count - names.length;
      const who = names.length > 0 && left > 0 ? [...names, `${String(left)} more`] : names;
      return `${emoji} ${String(count)}${who.length > 0 ? ` (${who.join(", ")})` : ""}`;
    })
    .join(", ");
}
