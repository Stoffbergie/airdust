import type { DefaultTreeAdapterMap } from "parse5";

type Element = DefaultTreeAdapterMap["element"];

const EMOJI_TYPE = "http://schema.skype.com/Emoji";
/** What Teams calls an emoji that a company made itself. */
export const COMPANY_EMOJI_TYPE = "http://schema.skype.com/CustomEmoji";
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const COMPANY_EMOJI_KEY = /^([\w-]{1,50});([\w-]+)$/;
const MEDIA_TAGS = new Set(["img", "video", "audio", "attachment"]);

/** What Teams calls an element that names a person. */
export const TEAMS_MENTION_TYPE = "http://schema.skype.com/Mention";

export function readAttribute(element: Element, name: string): string {
  return element.attrs.find((attribute) => attribute.name === name)?.value ?? "";
}

/** Splits what Teams calls an emoji of a company, such as `party_blob;0-weu-d10-3b68`. */
export function readCompanyEmojiKey(
  key: string,
): { readonly name: string; readonly pictureId: string } | undefined {
  const [, name, pictureId] = COMPANY_EMOJI_KEY.exec(key) ?? [];
  return name === undefined || pictureId === undefined ? undefined : { name, pictureId };
}

/** Finds the text of an element that only shows an emoji: its sign, or `:name:` for a company's. */
export function readTeamsEmoji(element: Element): string | undefined {
  const type = readAttribute(element, "itemtype");
  const alt = readAttribute(element, "alt");
  if (type === EMOJI_TYPE && EMOJI_RE.test(alt)) return alt;
  if (type !== COMPANY_EMOJI_TYPE) return undefined;
  const company = readCompanyEmojiKey(readAttribute(element, "itemid"));
  return company && `:${company.name}:`;
}

/** Whether an element only shows an emoji that can be written as text. */
export function isTeamsEmoji(element: Element): boolean {
  return readTeamsEmoji(element) !== undefined;
}

/** Whether an element is a picture, a video or a voice message. */
export function isTeamsMedia(element: Element): boolean {
  return MEDIA_TAGS.has(element.tagName) && !isTeamsEmoji(element);
}
