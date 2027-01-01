import type { MailApp } from "../mailApp.ts";
import {
  discardWaitingMailWriteback,
  dropWaitingMailMove,
  takeRefusedMailMoves,
} from "./appleMail/MailWritebackQueue.ts";
import { requireTargetFolder } from "./folders/mailFolderMove.ts";
import { MAIL_RPC_HANDLERS } from "./mailRpcHandlers.ts";
import { hasSentCopyByMessageId } from "./reading/mailEnvelopeLookup.ts";
import { makeMailWriter } from "./sending/mailWriter.ts";
import { readMailSignature } from "./sending/pickedSignature.ts";
import { findEnvelopeIndex } from "./sync/mailPaths.ts";
import { syncChangedMail, syncMailFromDisk } from "./sync/syncMailFromDisk.ts";

export const mailModule: MailApp = {
  id: "mail",
  listDatabases: () => {
    const index = findEnvelopeIndex();
    return index === undefined ? [] : [index.indexPath];
  },
  syncChanged: syncChangedMail,
  isReadLast: true,
  syncSamples: (store, { mailRoot }, nowMs) =>
    void syncMailFromDisk(store, { mailRoot, nowMs, isFixture: true }),
  rpcHandlers: MAIL_RPC_HANDLERS,
  filing: {
    requireTargetFolder,
    dropWaitingMove: dropWaitingMailMove,
    takeRefusedMoves: takeRefusedMailMoves,
    discardWaiting: discardWaitingMailWriteback,
  },
  makeWriter: makeMailWriter,
  hasSentCopy: (messageId, accountId) => hasSentCopyByMessageId(messageId, undefined, accountId),
  readSignature: readMailSignature,
};
