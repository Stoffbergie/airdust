// @effect-diagnostics nodeBuiltinImport:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { readMailAttachmentBytes } from "../adapters/mail/attachmentReader.ts";
import type { ParsedEmlxAttachment } from "../adapters/mail/emlxParser.ts";
import { decodeMimeHeaderWord } from "../adapters/mail/mailSyncHelpers.ts";
import { queryMailThreadDetail } from "../store/MailDetailQuery.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readForwardedMail, saveOriginalMail } from "./originalMail.ts";
import { type OutgoingFile, saveOutgoingFile } from "./outgoingFiles.ts";
import { findThreadMessage } from "./replyContext.ts";

const PREVIEW_LENGTH = 1500;

function copyAttachments(
  store: StoreDb,
  dataDir: string,
  itemId: string,
  attachments: ReadonlyArray<ParsedEmlxAttachment>,
): { readonly files: Array<OutgoingFile>; readonly missingFiles: Array<string> } {
  const files: Array<OutgoingFile> = [];
  const missingFiles: Array<string> = [];
  for (const attachment of attachments) {
    const name = decodeMimeHeaderWord(attachment.filename);
    const content = readMailAttachmentBytes(store, itemId, attachment.partId);
    if (content === undefined) missingFiles.push(name);
    else files.push(saveOutgoingFile(dataDir, { ...content, name }));
  }
  return { files, missingFiles };
}

/** Prepares an unsent mail that passes on one message of a thread, the newest by default. */
export function prepareForward(
  store: StoreDb,
  dataDir: string,
  inboxId: string,
  itemId: string | undefined,
) {
  const detail = queryMailThreadDetail(store.db, inboxId);
  const message = findThreadMessage(detail?.messages, itemId);
  const forwarded = readForwardedMail(store, message.id);
  if (forwarded === undefined) {
    throw new Error("This email is not downloaded yet. Open it in Mail first");
  }
  const { files, missingFiles } = copyAttachments(
    store,
    dataDir,
    message.id,
    forwarded.attachments,
  );
  return {
    missingFiles,
    mail: {
      kind: "new",
      id: `forward-${NodeCrypto.randomUUID()}`,
      accountAddress: detail?.accountAddress,
      to: "",
      cc: "",
      bcc: "",
      subject: /^fwd?:/i.test(forwarded.subject) ? forwarded.subject : `Fwd: ${forwarded.subject}`,
      body: "",
      attachments: files,
      original: {
        ...saveOriginalMail(dataDir, forwarded.original),
        preview: forwarded.original.text.slice(0, PREVIEW_LENGTH),
      },
    },
  };
}
