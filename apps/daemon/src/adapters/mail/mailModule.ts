import type { MailApp } from "../mailApp.ts";
import { hasSentCopyByMessageId } from "./mailEnvelopeLookup.ts";
import { requireTargetFolder } from "./mailFolderMove.ts";
import { findEnvelopeIndex } from "./mailPaths.ts";
import { MAIL_RPC_HANDLERS } from "./mailRpcHandlers.ts";
import { readMailSignature } from "./mailSignature.ts";
import {
  discardWaitingMailWriteback,
  dropWaitingMailMove,
  takeRefusedMailMoves,
} from "./MailWritebackQueue.ts";
import { makeMailWriter } from "./mailWriter.ts";
import { syncChangedMail, syncMailFromDisk } from "./syncMailFromDisk.ts";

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
