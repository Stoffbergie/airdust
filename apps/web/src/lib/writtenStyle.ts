import type { WrittenSpan } from "@airdust/contracts";

/** How written text looks and where it leads. */
export type WrittenStyle = Omit<WrittenSpan, "text">;

export const LINK_RE = /^(?:https?|mailto):/i;
const BOLD_TAGS = new Set("B STRONG H1 H2 H3 H4 H5 H6 TH".split(" "));
const ITALIC_TAGS = new Set(["I", "EM"]);

function readBold({ tagName, style }: HTMLElement, outer: WrittenStyle): boolean {
  const { fontWeight } = style;
  if (fontWeight === "") return BOLD_TAGS.has(tagName) || outer.bold === true;
  return ["bold", "bolder"].includes(fontWeight) || Number(fontWeight) >= 600;
}

function readItalic({ tagName, style }: HTMLElement, outer: WrittenStyle): boolean {
  if (style.fontStyle === "") return ITALIC_TAGS.has(tagName) || outer.italic === true;
  return style.fontStyle === "italic";
}

function readUnderline({ tagName, style }: HTMLElement, outer: WrittenStyle): boolean {
  const isUnderlined = tagName === "U" || style.textDecorationLine.includes("underline");
  return isUnderlined || outer.underline === true;
}

/** Reads what an element does to its text. Its own style counts for more than its tag. */
export function readStyle(element: HTMLElement, outer: WrittenStyle): WrittenStyle {
  const target = element.getAttribute("href")?.trim() ?? "";
  const href = LINK_RE.test(target) ? target : outer.href;
  return {
    ...(readBold(element, outer) && { bold: true }),
    ...(readItalic(element, outer) && { italic: true }),
    ...(readUnderline(element, outer) && { underline: true }),
    ...(href !== undefined && { href }),
  };
}
