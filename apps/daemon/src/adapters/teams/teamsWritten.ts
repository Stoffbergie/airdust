import type { WrittenText } from "@airdust/contracts";
import { joinMentions } from "@airdust/shared/writtenText";

import { escapeHtml, renderWrittenHtml } from "../../outbox/writtenHtml.ts";

const MENTION_TYPE = "http://schema.skype.com/Mention";
const PERSON_ID_RE = /^\d+:\S+$/;

interface TeamsMention {
  readonly "@type": typeof MENTION_TYPE;
  readonly itemid: string;
  readonly mri: string;
  readonly mentionType: "person";
  readonly displayName: string;
}

/** Writes a message as Teams HTML, with the list that makes its mentions notify people. */
export function toTeamsContent(written: WrittenText): {
  readonly content: string;
  readonly mentions: ReadonlyArray<TeamsMention>;
} {
  const mentions: Array<TeamsMention> = [];
  const content = renderWrittenHtml(joinMentions(written), {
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
      return href === undefined ? html : `<a href="${escapeHtml(href)}">${html}</a>`;
    },
  });
  return { content, mentions };
}
