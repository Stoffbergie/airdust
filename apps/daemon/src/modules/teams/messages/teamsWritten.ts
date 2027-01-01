import type { WrittenText } from "@airdust/contracts";
import { isEveryoneMention } from "@airdust/shared/chat/everyoneMention";
import { joinMentions, splitAtPictures } from "@airdust/shared/writing/writtenText";

import { escapeHtml, type HtmlFlavor, renderWrittenHtml } from "../../outbox/writtenHtml.ts";
import { chooseEmojiSize, drawTeamsEmoji } from "./teamsWrittenEmoji.ts";

const MENTION_TYPE = "http://schema.skype.com/Mention";
const PERSON_ID_RE = /^\d+:\S+$/;

interface TeamsMention {
  readonly "@type": typeof MENTION_TYPE;
  readonly itemid: string;
  readonly mri: string;
  readonly mentionType: "person" | "everyone" | "channel";
  readonly displayName: string;
}

/** Finds whom a mention notifies: a person, or everyone, for whom Teams takes the chat itself. */
function readNamed(
  mentionId: string | undefined,
  chatId: string,
): Pick<TeamsMention, "mri" | "mentionType"> | undefined {
  if (isEveryoneMention(mentionId) && mentionId !== "here") {
    return { mri: chatId, mentionType: mentionId };
  }
  if (mentionId === undefined || !PERSON_ID_RE.test(mentionId)) return undefined;
  return { mri: mentionId, mentionType: "person" };
}

const NOTHING_DRAWN: ReadonlyMap<string, string> = new Map();

/** What a message shows that text cannot say, as Teams HTML. */
interface TeamsDrawings {
  /** The attached pictures, by the id of their file. */
  readonly pictures?: ReadonlyMap<string, string> | undefined;
  /** The emoji a company made, by their name. */
  readonly companyEmoji: ReadonlyMap<string, string>;
}

/**
 * Writes a message as Teams HTML, with the list that makes its mentions notify people. The pictures
 * that have no place in the text come last.
 */
export function toTeamsContent(
  written: WrittenText,
  { chatId, pictures = NOTHING_DRAWN, companyEmoji }: TeamsDrawings & { readonly chatId: string },
): {
  readonly content: string;
  readonly mentions: ReadonlyArray<TeamsMention>;
} {
  const mentions: Array<TeamsMention> = [];
  const emojiSize = chooseEmojiSize(written, { hasPictures: pictures.size > 0 });
  const flavor: HtmlFlavor = {
    textTag: "p",
    quoteTag: "blockquote",
    renderTarget: ({ href, mentionId, text, emoji = "" }, html) => {
      const named = readNamed(mentionId, chatId);
      if (named !== undefined) {
        const itemid = String(mentions.length);
        const displayName = text.replace(/^@/, "");
        mentions.push({ "@type": MENTION_TYPE, itemid, ...named, displayName });
        return `<span itemtype="${MENTION_TYPE}" itemscope itemid="${itemid}">${escapeHtml(displayName)}</span>`;
      }
      if (href !== undefined) return `<a href="${escapeHtml(href)}">${html}</a>`;
      const drawn = companyEmoji.get(emoji);
      if (drawn !== undefined) return drawn;
      return emojiSize === undefined ? html : drawTeamsEmoji(html, emojiSize);
    },
  };
  const parts = splitAtPictures(written);
  const placed = new Set(parts.flatMap(({ fileIds }) => fileIds));
  const content = parts.map((part) => {
    const words = renderWrittenHtml(joinMentions(part.written), flavor);
    return `${words}${part.fileIds.map((id) => pictures.get(id) ?? "").join("")}`;
  });
  const unplaced = [...pictures].flatMap(([id, html]) => (placed.has(id) ? [] : html));
  return { content: [...content, ...unplaced].join(""), mentions };
}
