import type { MacAppModule } from "../appModule.ts";
import { findEnvelopeIndex } from "./mailPaths.ts";
import { MAIL_RPC_HANDLERS } from "./mailRpcHandlers.ts";
import { syncChangedMail, syncMailFromDisk } from "./syncMailFromDisk.ts";

export const mailModule: MacAppModule = {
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
};
