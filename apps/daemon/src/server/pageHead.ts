import { decodeEntities } from "../adapters/formats/htmlText.ts";

const META = /<meta\s[^<>]{1,2000}>/gi;
const ATTRIBUTE = /\b(property|name|content)\s{0,9}=\s{0,9}(?:"([^"]*)"|'([^']*)')/gi;
const TITLE = /<title[^<>]{0,500}>([^<]{1,1000})/i;
const CHARSET = /charset=["']?([\w-]{1,40})/i;
const START_LENGTH = 2048;
const MAX_TITLE_LENGTH = 200;

/** What a page says about itself for a card. */
export interface PageHead {
  readonly title: string;
  readonly pictureUrl?: string | undefined;
}

function decodePage(bytes: Buffer, contentType: string): string {
  const start = bytes.subarray(0, START_LENGTH).toString("latin1");
  const charset = (CHARSET.exec(contentType) ?? CHARSET.exec(start))?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

function listMeta(html: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const [tag] of html.matchAll(META)) {
    const attributes = new Map(
      [...tag.matchAll(ATTRIBUTE)].map(([, name = "", double, single]) => [
        name.toLowerCase(),
        decodeEntities(double ?? single ?? "").trim(),
      ]),
    );
    const name = (attributes.get("property") ?? attributes.get("name") ?? "").toLowerCase();
    const content = attributes.get("content") ?? "";
    if (content !== "" && !found.has(name)) found.set(name, content);
  }
  return found;
}

/** Reads the title and picture of a page. Nothing for a page without a title. */
export function readPageHead(page: {
  readonly url: string;
  readonly contentType: string;
  readonly bytes: Buffer;
}): PageHead | undefined {
  const [html = ""] = decodePage(page.bytes, page.contentType).split(/<\/head>/i);
  const meta = listMeta(html);
  const ownTitle = decodeEntities(TITLE.exec(html)?.[1] ?? "");
  const title = (meta.get("og:title") ?? meta.get("twitter:title") ?? ownTitle)
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
  if (title === "") return undefined;
  const picture = meta.get("og:image") ?? meta.get("twitter:image");
  return { title, pictureUrl: picture && URL.parse(picture, page.url)?.href };
}
