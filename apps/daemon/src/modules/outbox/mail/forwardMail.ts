// @effect-diagnostics nodeBuiltinImport:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { rowIdOfShownMessage } from "@airdust/shared/mail/mailMessageId";

import { decodeMimeHeaderWord } from "../../../formats/mimeHeaderWords.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { getMailReader } from "../../appModules.ts";
import type { MailContentFile } from "../../mailReading.ts";
import { type OutgoingFile, saveOutgoingFile } from "../outgoingFiles.ts";
import { readForwardedMail, saveOriginalMail } from "./originalMail.ts";
import { findThreadMessage } from "./replyContext.ts";

const PREVIEW_LENGTH = 1500;

function copyAttachments(
  store: StoreDb,
  dataDir: string,
  itemId: string,
  attachments: ReadonlyArray<MailContentFile>,
): { readonly files: Array<OutgoingFile>; readonly missingFiles: Array<string> } {
  const files: Array<OutgoingFile> = [];
  const missingFiles: Array<string> = [];
  for (const attachment of attachments) {
    const name = decodeMimeHeaderWord(attachment.filename);
    const content = getMailReader().messages.readAttachment(store, itemId, attachment.partId);
    if (content === undefined) missingFiles.push(name);
    else files.push(saveOutgoingFile(dataDir, { ...content, name }));
  }
  return { files, missingFiles };
}

/** Which message of a thread to pass on. A link may open one by its id without the ending. */
interface ForwardRequest {
  readonly inboxId: string;
  readonly itemId: string | undefined;
  readonly openedItemId: string | undefined;
}

/**
 * Prepares an unsent mail that passes on one message of a thread: the one asked for, else the one
 * search opened, else the one to answer.
 */
export function prepareForward(
  store: StoreDb,
  dataDir: string,
  { inboxId, itemId, openedItemId }: ForwardRequest,
) {
  const detail = getMailReader().threads.readDetail(store.db, inboxId);
  const opened = detail?.messages.find(({ id }) => rowIdOfShownMessage(id) === openedItemId);
  const isOneMail = openedItemId === inboxId || inboxId.startsWith("folder-row-");
  const openedMailId = isOneMail ? undefined : openedItemId;
  const message = findThreadMessage(detail, itemId ?? opened?.id ?? openedMailId);
  const forwarded = readForwardedMail(store, message.id);
  if (forwarded === undefined) {
    throw new KnownFailure("This email is not downloaded yet. Open it in Mail first");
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
      accountId: detail?.accountId,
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
