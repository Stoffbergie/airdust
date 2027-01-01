// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { getMailApp } from "../adapters/appModules.ts";
import type { MailSignature } from "../adapters/mailApp.ts";
import { type InlineImage, type OriginalMail, saveOriginalMail } from "./originalMail.ts";
import type { OutgoingFile } from "./outgoingFiles.ts";

const DATA_PICTURE_RE = /data:(image\/[\w.+-]+);base64,([\w+/=\s]+)/gi;
/** Whether a mail goes with a signature, and the one it goes with. */
export interface SignedMail {
  /** Not set when there was none to show. */
  readonly withSignature?: boolean | undefined;
  readonly signature?: OutgoingFile | undefined;
}

/** Many mail apps show no pictures that are part of the HTML, so they go as parts of the mail. */
function withPictureParts({ text, html }: MailSignature): OriginalMail {
  const inlineImages: Array<InlineImage> = [];
  const linkedHtml = html.replace(DATA_PICTURE_RE, (_data, mimeType: string, base64: string) => {
    const contentId = `signature-${NodeCrypto.randomUUID()}@airdust.local`;
    const name = `signature.${mimeType.slice("image/".length)}`;
    inlineImages.push({ contentId, name, mimeType, base64 });
    return `cid:${contentId}`;
  });
  return { text, html: linkedHtml, inlineImages };
}

/**
 * Keeps the signature with a mail that is being queued. A mail is worth more than its signature, so
 * it goes without one when that cannot be saved.
 */
export function signMail(
  { dataDir, mode }: { readonly dataDir: string; readonly mode: "live" | "local-fixtures" },
  accountId: string,
  withSignature: unknown,
): SignedMail {
  if (withSignature === false) return { withSignature };
  if (withSignature !== true || mode !== "live") return {};
  try {
    const signature = getMailApp().readSignature(accountId);
    const saved = signature && saveOriginalMail(dataDir, withPictureParts(signature));
    return { withSignature, signature: saved };
  } catch {
    return { withSignature };
  }
}
