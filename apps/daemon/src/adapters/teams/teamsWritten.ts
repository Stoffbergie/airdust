import type { WrittenText } from "@airdust/contracts";
import { joinMentions, splitAtPictures } from "@airdust/shared/writtenText";

import { escapeHtml, type HtmlFlavor, renderWrittenHtml } from "../../outbox/writtenHtml.ts";
import { chooseEmojiSize, drawTeamsEmoji } from "./teamsWrittenEmoji.ts";

const MENTION_TYPE = "http://schema.skype.com/Mention";
const PERSON_ID_RE = /^\d+:\S+$/;

interface TeamsMention {
  readonly "@type": typeof MENTION_TYPE;
  readonly itemid: string;
  readonly mri: string;
  readonly mentionType: "person";
  readonly displayName: string;
}

const NO_PICTURES: ReadonlyMap<string, string> = new Map();

/**
 * Writes a message as Teams HTML, with the list that makes its mentions notify people. The pictures
 * that have no place in the text come last.
 */
export function toTeamsContent(
  written: WrittenText,
  pictureHtml: ReadonlyMap<string, string> = NO_PICTURES,
): {
  readonly content: string;
  readonly mentions: ReadonlyArray<TeamsMention>;
} {
  const mentions: Array<TeamsMention> = [];
  const emojiSize = chooseEmojiSize(written, { hasPictures: pictureHtml.size > 0 });
  const flavor: HtmlFlavor = {
    textTag: "p",
    quoteTag: "blockquote",
    renderTarget: ({ href, mentionId, text }, html) => {
      if (mentionId !== undefined && PERSON_ID_RE.test(mentionId)) {
        const itemid = String(mentions.length);
        const displayName = text.replace(/^@/, "");
        const mention = { itemid, mri: mentionId, mentionType: "person", displayName } as const;
        mentions.push({ "@type": MENTION_TYPE, ...mention });
        return `<span itemtype="${MENTION_TYPE}" itemscope itemid="${itemid}">${escapeHtml(displayName)}</span>`;
      }
      if (href !== undefined) return `<a href="${escapeHtml(href)}">${html}</a>`;
      return emojiSize === undefined ? html : drawTeamsEmoji(html, emojiSize);
    },
  };
  const parts = splitAtPictures(written);
  const placed = new Set(parts.flatMap(({ fileIds }) => fileIds));
  const content = parts.map((part) => {
    const words = renderWrittenHtml(joinMentions(part.written), flavor);
    return `${words}${part.fileIds.map((id) => pictureHtml.get(id) ?? "").join("")}`;
  });
  const unplaced = [...pictureHtml].flatMap(([id, html]) => (placed.has(id) ? [] : html));
  return { content: [...content, ...unplaced].join(""), mentions };
}
