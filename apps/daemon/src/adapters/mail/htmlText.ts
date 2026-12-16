const HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
};

const BLOCK_BREAK_TAGS = new Set([
  "p",
  "div",
  "li",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
]);

function extractTagInfo(rawTag: string): { readonly closing: boolean; readonly name: string } {
  const trimmed = rawTag.trim();
  const closing = trimmed.startsWith("/");
  const body = (closing ? trimmed.slice(1) : trimmed).trimStart();
  const name = (/^[a-z0-9]+/i.exec(body)?.[0] ?? "").toLowerCase();
  return { closing, name };
}

function stepHtmlTag(
  rawTag: string,
  skipTag: "script" | "style" | null,
  out: Array<string>,
): "script" | "style" | null {
  const { closing, name } = extractTagInfo(rawTag);
  if (skipTag !== null) {
    return closing && name === skipTag ? null : skipTag;
  }
  if (!closing && (name === "script" || name === "style")) {
    return name;
  }
  if (name === "br" || (closing && BLOCK_BREAK_TAGS.has(name))) {
    out.push("\n");
  }
  return null;
}

function stripHtmlToPlainText(html: string): string {
  const out: Array<string> = [];
  let skipTag: "script" | "style" | null = null;
  let cursor = 0;

  while (cursor < html.length) {
    const lt = html.indexOf("<", cursor);
    if (lt < 0) {
      if (skipTag === null) out.push(html.slice(cursor));
      break;
    }
    if (skipTag === null && lt > cursor) out.push(html.slice(cursor, lt));
    const gt = html.indexOf(">", lt + 1);
    if (gt < 0) break;
    skipTag = stepHtmlTag(html.slice(lt + 1, gt), skipTag, out);
    cursor = gt + 1;
  }
  return out.join("");
}

/** Strips HTML tags cleanly into readable plain-text paragraphs for mail preview/display. */
export function htmlToParagraphs(html: string): Array<string> {
  const plain = stripHtmlToPlainText(html).replace(
    /&(?:nbsp|amp|lt|gt|quot);/g,
    (entity) => HTML_ENTITIES[entity] ?? entity,
  );
  return plain
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
