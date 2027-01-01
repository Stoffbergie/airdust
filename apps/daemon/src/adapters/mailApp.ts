import type { RefusedMailMove } from "@airdust/contracts";

import type { DaemonRpcContext } from "../server/DaemonRpcHandlers.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { MacAppModule } from "./appModule.ts";

/** The folder of its own account that a conversation goes to, made first when it is new. */
export interface MailTargetFolder {
  readonly name: string;
  readonly path: ReadonlyArray<string>;
  readonly isNew: boolean;
}

/** Files conversations in Apple Mail. */
export interface MailFiling {
  /** Reads which folder a conversation goes to: one of its own account, or a new one there. */
  readonly requireTargetFolder: (
    ctx: DaemonRpcContext,
    params: Record<string, unknown>,
  ) => MailTargetFolder;
  /** Forgets the move of a conversation that Apple Mail has not been given yet. */
  readonly dropWaitingMove: (store: StoreDb, inboxId: string) => void;
  /** Hands over the moves Apple Mail refused, each of them once. */
  readonly takeRefusedMoves: (store: StoreDb) => Array<RefusedMailMove>;
  /** Drops what has not reached Apple Mail yet, except what was read or marked unread. */
  readonly discardWaiting: (store: StoreDb) => boolean;
}

/** Everything the rest of the daemon may ask of Mail, apart from reading, which `MailReader` does. */
export interface MailApp extends MacAppModule {
  readonly id: "mail";
  readonly filing: MailFiling;
  /** Whether Apple Mail has a message among its sent mail. Nothing when that cannot be told. */
  readonly hasSentCopy: (messageId: string, accountId: string) => boolean | undefined;
}
