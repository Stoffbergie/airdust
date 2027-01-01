import type { DatabaseSync } from "node:sqlite";

import type { ChatBodyBlock, ChatButtonView, ChatLinkView } from "@airdust/contracts";
import { listWrittenLinks, toPageKey } from "@airdust/shared/links/pageLinks";
import { showsItsAddress } from "@airdust/shared/links/webAddressNames";

import { sqlGet } from "../../../../store/queryRows.ts";
import type { ParsedChatLink } from "../../messages/chatMessage.ts";
import { CHAT_SOURCES_SQL } from "../chatSourcesSql.ts";
import { decodeMessageBody } from "./storedMessageBody.ts";

interface StoredBody {
  readonly blocks?: ReadonlyArray<ChatBodyBlock>;
  readonly links?: ReadonlyArray<ParsedChatLink>;
  readonly buttons?: ReadonlyArray<ChatButtonView>;
}

export interface BodyRow {
  readonly rich_codec: number | null;
  readonly rich_ir_blob: Uint8Array | null;
  readonly snippet: string;
}

const LINK_PICTURE_PREFIX = "link:";

function decodeBody(row: BodyRow): StoredBody {
  if (row.rich_codec === null || row.rich_ir_blob === null) return {};
  return decodeMessageBody(row.rich_codec, row.rich_ir_blob, row.snippet) as StoredBody;
}

/** The web addresses in a stored message, in its words or on a card, with what they open. */
export function readMessageLinks(row: BodyRow) {
  const { blocks = [], links = [] } = decodeBody(row);
  const written = listWrittenLinks(blocks);
  const pages = new Set(written.map(({ url }) => toPageKey(url)));
  const quoted = blocks.filter(({ kind }) => kind === "quote");
  const quotedText = quoted.map((block) => ({ ...block, kind: "text" as const }));
  for (const { url } of listWrittenLinks(quotedText)) pages.add(toPageKey(url));
  const onCards = links.filter(({ url }) => !pages.has(toPageKey(url)));
  return [...written, ...onCards.map(({ url, title }) => ({ url, words: title }))].map(
    ({ url, words }) => {
      const known = links.find((link) => toPageKey(link.url) === toPageKey(url));
      const names = [known?.title.trim() ?? "", words.trim()];
      return { url, title: names.find((name) => name !== "" && !showsItsAddress(name, url)) };
    },
  );
}

/** Whether a stored message says something itself, instead of only quoting another one. */
export function hasOwnWords(row: BodyRow): boolean {
  const { blocks } = decodeBody(row);
  return blocks === undefined || blocks.some(({ kind }) => kind !== "quote");
}

/** Reads what a stored message says itself, without what it quotes and its pictures. */
export function readOwnWords(row: BodyRow): string {
  const { blocks } = decodeBody(row);
  if (blocks === undefined) return row.snippet.trim();
  return blocks
    .filter(({ kind }) => kind !== "quote" && kind !== "pictures")
    .map(({ spans }) => spans.map(({ text }) => text).join(""))
    .join("\n")
    .trim();
}

/** Reads the styled text of a stored chat message, or its preview while there is nothing else. */
export function readMessageBody(row: BodyRow): {
  readonly blocks: ReadonlyArray<ChatBodyBlock>;
  readonly links: ReadonlyArray<ChatLinkView>;
  readonly buttons: ReadonlyArray<ChatButtonView> | undefined;
} {
  const { blocks, links = [], buttons } = decodeBody(row);
  const plain: ReadonlyArray<ChatBodyBlock> =
    row.snippet.length > 0 ? [{ kind: "text", spans: [{ text: row.snippet }] }] : [];
  return {
    blocks: blocks ?? plain,
    buttons,
    links: links.map(({ url, title, pictureUrl }, index) => ({
      url,
      title,
      host: URL.parse(url)?.hostname.replace(/^www\./, "") ?? "",
      pictureId: pictureUrl === undefined ? undefined : `${LINK_PICTURE_PREFIX}${String(index)}`,
    })),
  };
}

/**
 * Finds where the picture of a link in a message is, by the id the window was given. Nothing when
 * its account is off or its conversation is hidden.
 */
export function findLinkPicture(
  db: DatabaseSync,
  itemId: string,
  pictureId: string,
): { readonly url: string; readonly accountId: string; readonly containerId: string } | undefined {
  if (!pictureId.startsWith(LINK_PICTURE_PREFIX)) return undefined;
  const row = sqlGet<BodyRow & { readonly account_id: string; readonly container_id: string }>(
    db,
    `SELECT i.account_id, i.container_id, i.snippet, b.rich_codec, b.rich_ir_blob
     FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid
     JOIN accounts acc ON acc.id = i.account_id AND acc.enabled = 1
     JOIN containers c ON c.id = i.container_id AND c.is_included = 1
     WHERE i.id = ? AND i.source IN (${CHAT_SOURCES_SQL})`,
    itemId,
  );
  if (row === undefined) return undefined;
  const link = decodeBody(row).links?.[Number(pictureId.slice(LINK_PICTURE_PREFIX.length))];
  const url = link?.pictureUrl;
  if (url === undefined) return undefined;
  return { url, accountId: row.account_id, containerId: row.container_id };
}
