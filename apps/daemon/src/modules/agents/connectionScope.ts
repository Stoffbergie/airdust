import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../store/queryRows.ts";
import { hashBearerToken, type StoreDb } from "../../store/StoreDb.ts";
import type { LastRead } from "../accounts/store/accountReadState.ts";
import { findChatAppOf, getMailApp } from "../appModules.ts";
import { signMail } from "../outbox/mail/mailSignature.ts";
import type { SearchLane } from "../search/SearchLane.ts";
import { readAgentFile } from "./agentFiles.ts";
import type { AgentUploads } from "./agentUploads.ts";
import type { HeldSends } from "./HeldSends.ts";
import type { AttachmentPlace } from "./scoped/scopedAttachments.ts";
import { createScopedDb, type ScopedDb } from "./scoped/ScopedDb.ts";
import {
  type GrantableAccount,
  hasValidSignature,
  readSignedRights,
  type SignedConnectionRow,
} from "./store/AgentConnectionQueries.ts";
import type { ToneSeen } from "./ToneSeen.ts";

/** The parts of the daemon that a connection works with. */
export interface AgentHost {
  readonly store: StoreDb;
  readonly searchLane: SearchLane;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
  lastRead(account: GrantableAccount): LastRead | undefined;
}

/** Opens what the connection of a token may reach, or nothing when the token is not valid. */
export function resolveScopedDb(
  host: AgentHost,
  {
    uploads,
    toneSeen,
    heldSends,
  }: {
    readonly uploads: AgentUploads;
    readonly toneSeen: ToneSeen;
    readonly heldSends: HeldSends;
  },
  { token: rawToken, session }: { readonly token: string; readonly session?: string | undefined },
): ScopedDb | undefined {
  const { store } = host;
  if (rawToken.length === 0) {
    return undefined;
  }
  const tokenHash = hashBearerToken(rawToken);
  const row = sqlGet<SignedConnectionRow>(
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE token_hash = ?`,
    tokenHash,
  );
  if (row === undefined || row.revoked === 1 || !hasValidSignature(store, row)) {
    return undefined;
  }
  const scopedHost = {
    store,
    searchLane: host.searchLane,
    lastRead: (account: GrantableAccount) => host.lastRead(account),
    readFile: async (file: AttachmentPlace) => readAgentFile(host, file),
    openChatWithNumber: async (accountId: string, digits: string) => {
      const app = findChatAppOf(accountId);
      if (app?.openChatWithNumber === undefined) {
        throw new KnownFailure("This app does not know people by their phone number");
      }
      return app.openChatWithNumber(store, accountId, digits);
    },
  };
  return createScopedDb(scopedHost, {
    connectionId: row.id,
    session,
    rights: readSignedRights(row),
    sign: (accountId) => signMail(host, accountId, true),
    findFiles: (ids) => uploads.find(row.id, ids),
    toneSeen: toneSeen.openFor(session),
    heldSends: heldSends.openFor(row.id, session),
    readSignature: (accountId) =>
      host.mode === "live" ? getMailApp().readSignature(accountId)?.text : undefined,
  });
}
