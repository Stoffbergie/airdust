import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView } from "@airdust/contracts";

import {
  decodeAttachmentBytes,
  type ParsedEmlxAttachment,
  type ParsedEmlxMessage,
} from "../adapters/mail/emlxParser.ts";
import { htmlToParagraphs } from "../adapters/mail/htmlText.ts";
import { contentIdKey } from "../adapters/mail/mimeDecoding.ts";
import { sanitizeMailHtml } from "../adapters/mail/sanitizeMailHtml.ts";
import { readMessageFile } from "../adapters/mail/storedMailFiles.ts";
import { decodeLosslessBlob } from "./blobCodec.ts";
import { formatBytesLabel, sqlGet } from "./queryRows.ts";

export interface HydratedMailBody {
  readonly paragraphs: Array<string>;
  readonly bodyHtml: string | undefined;
  readonly toList: Array<string>;
  readonly ccList: Array<string>;
  readonly isPartial: boolean;
  readonly isDeferred?: boolean | undefined;
  readonly parsedAttachments?: ReadonlyArray<AttachmentView> | undefined;
}

/** A picture Apple Mail takes away meanwhile is left out, so the rest of the mail still opens. */
function readPicture(att: ParsedEmlxAttachment): string | undefined {
  try {
    return `data:${att.mimeType};base64,${decodeAttachmentBytes(att).toString("base64")}`;
  } catch {
    return undefined;
  }
}

function buildInlineImagesMap(parsed: ParsedEmlxMessage): Map<string, string> {
  const inlineImages = new Map<string, string>();
  for (const att of parsed.attachments) {
    if (att.contentId === undefined || !att.isInline || !att.isDownloaded) continue;
    const uri = readPicture(att);
    if (uri !== undefined) inlineImages.set(contentIdKey(att.contentId), uri);
  }
  return inlineImages;
}

/** What can be shown of a message Apple Mail has not downloaded. */
export function missingMailBody(snippet: string, fallbackTo: string): HydratedMailBody {
  return {
    paragraphs: [snippet],
    bodyHtml: undefined,
    toList: [fallbackTo],
    ccList: [],
    isPartial: true,
  };
}

/** Stands in for a body that is only read once the message is opened. */
export function deferredMailBody(fallbackTo: string): HydratedMailBody {
  return {
    paragraphs: [],
    bodyHtml: undefined,
    toList: [fallbackTo],
    ccList: [],
    isPartial: false,
    isDeferred: true,
    parsedAttachments: [],
  };
}

/** Parses and sanitizes an `.emlx` email body (HTML + plain paragraphs + inline `cid:` images). */
export function hydrateMailBodyFromEmlx(
  bodyRef: string,
  messageId: string,
  fallbackSnippet: string,
  fallbackTo: string,
): HydratedMailBody {
  const parsed = readMessageFile(bodyRef, messageId);
  if (parsed === undefined) return missingMailBody(fallbackSnippet, fallbackTo);
  const inlineImages = buildInlineImagesMap(parsed);
  const safeHtml =
    parsed.htmlBody.trim().length > 0 ? sanitizeMailHtml(parsed.htmlBody, inlineImages) : "";
  const rawText =
    parsed.textBody.length > 0 ? parsed.textBody : htmlToParagraphs(parsed.htmlBody).join("\n\n");
  const paragraphs = rawText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const parsedAttachments: Array<AttachmentView> = parsed.attachments
    .filter((att) => !att.isInline || !att.isDownloaded)
    .map((att) => ({
      id: att.partId,
      name: att.filename,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      sizeLabel: formatBytesLabel(att.sizeBytes),
      isInline: att.isInline,
      isDownloaded: att.isDownloaded,
    }));
  return {
    paragraphs: paragraphs.length > 0 ? paragraphs : [fallbackSnippet],
    bodyHtml: safeHtml.length > 0 ? safeHtml : undefined,
    toList: parsed.to.length > 0 ? [...parsed.to] : [fallbackTo],
    ccList: [...parsed.cc],
    isPartial: parsed.isPartial && paragraphs.length === 0,
    parsedAttachments,
  };
}

/** Hydrates a stored `items` row from `.emlx` on disk or its compressed `item_blobs` record. */
export function hydrateStoredMailBody(
  db: DatabaseSync,
  row: {
    readonly rowid: number;
    readonly snippet: string;
    readonly body_state: number;
    readonly body_ref: string | null;
    readonly global_key: string;
  },
  fallbackTo: string,
): HydratedMailBody {
  if (row.body_state === 0 && row.body_ref !== null) {
    return hydrateMailBodyFromEmlx(row.body_ref, row.global_key, row.snippet, fallbackTo);
  }
  if (row.body_state === 1) {
    const blob = sqlGet<{ readonly rich_codec: number; readonly rich_ir_blob: Uint8Array }>(
      db,
      `SELECT rich_codec, rich_ir_blob FROM item_blobs WHERE item_rowid = ?`,
      row.rowid,
    );
    if (blob !== undefined) {
      const decoded = decodeLosslessBlob(blob.rich_codec, blob.rich_ir_blob) as {
        readonly paragraphs?: ReadonlyArray<string>;
        readonly to?: ReadonlyArray<string>;
        readonly cc?: ReadonlyArray<string>;
      };
      return {
        paragraphs:
          decoded.paragraphs !== undefined && decoded.paragraphs.length > 0
            ? [...decoded.paragraphs]
            : [row.snippet],
        bodyHtml: undefined,
        toList: decoded.to !== undefined && decoded.to.length > 0 ? [...decoded.to] : [fallbackTo],
        ccList: decoded.cc !== undefined ? [...decoded.cc] : [],
        isPartial: false,
      };
    }
  }
  return missingMailBody(row.snippet, fallbackTo);
}
