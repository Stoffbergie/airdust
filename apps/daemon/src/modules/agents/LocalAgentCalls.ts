// @effect-diagnostics globalTimers:off globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../store/queryRows.ts";
import { hashBearerToken, type StoreDb } from "../../store/StoreDb.ts";
import type { LastRead } from "../accounts/store/accountReadState.ts";
import { findChatAppOf, getMailApp } from "../appModules.ts";
import { signMail } from "../outbox/mail/mailSignature.ts";
import type { OutgoingFile } from "../outbox/outgoingFiles.ts";
import { takeBackAgentReplies } from "../outbox/takeBackReplies.ts";
import type { SearchLane } from "../search/SearchLane.ts";
import { answerAccessCall, explainRefusedToken, isAccessCall } from "./accessCalls.ts";
import { AccessRequests } from "./AccessRequests.ts";
import { readAgentFile } from "./agentFiles.ts";
import { AgentNews } from "./AgentNews.ts";
import { AgentUploads, type HandedFile } from "./agentUploads.ts";
import { executeScopedLocalCall, type LocalAccessResult } from "./localAccess/ScopeGuard.ts";
import type { AttachmentPlace } from "./scoped/scopedAttachments.ts";
import { createScopedDb, type ScopedDb } from "./scoped/ScopedDb.ts";
import { saveShortIds } from "./scoped/shortIds.ts";
import {
  type GrantableAccount,
  hasValidSignature,
  readSignedRights,
  type SignedConnectionRow,
} from "./store/AgentConnectionQueries.ts";

const USE_NOTICE_DELAY_MS = 1_000;

/** The parts of the daemon that a connection works with. */
interface AgentHost {
  readonly store: StoreDb;
  readonly searchLane: SearchLane;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
  lastRead(account: GrantableAccount): LastRead | undefined;
}

function resolveScopedDb(
  host: AgentHost,
  uploads: AgentUploads,
  rawToken: string,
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
    rights: readSignedRights(row),
    sign: (accountId) => signMail(host, accountId, true),
    findFiles: (ids) => uploads.find(row.id, ids),
    readSignature: (accountId) =>
      host.mode === "live" ? getMailApp().readSignature(accountId)?.text : undefined,
  });
}

/** What puts something in the outbox. */
const SENDING_CALLS: ReadonlySet<string> = new Set([
  "replies.send",
  "messages.send",
  "reactions.send",
  "events.send",
]);

/** Answers token-holding assistants and tells the app, at most once a second, that they were active. */
export class LocalAgentCalls {
  readonly accessRequests: AccessRequests;
  readonly news: AgentNews;
  private readonly host: AgentHost;
  private readonly uploads: AgentUploads;
  private readonly outbox: { scheduleOutboxSweep(): void };
  private readonly onUsed: () => void;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: AgentHost, outbox: { scheduleOutboxSweep(): void }, onUsed: () => void) {
    this.host = host;
    this.accessRequests = new AccessRequests(host.store);
    this.news = new AgentNews(this.accessRequests, (token) => this.resolveScope(token));
    this.uploads = new AgentUploads(host);
    this.outbox = outbox;
    this.onUsed = onUsed;
    takeBackAgentReplies(host.store, { dueBefore: Date.now() });
  }

  /** Whether a connection may read the chats that tell whether a meeting is on. */
  seesCalls(token: string): boolean {
    const accounts = this.resolveScope(token)?.accounts ?? [];
    return accounts.some(({ source }) => source === "teams");
  }

  /** Lets a connection that may write hand over a file to send. It finds only its own again. */
  openUpload(token: string): (file: HandedFile) => OutgoingFile {
    const scoped = this.resolveScope(token);
    if (scoped === undefined) throw new KnownFailure("This token is not valid or was revoked");
    if (scoped.level === "read") {
      throw new KnownFailure("You may only read. Ask to write drafts with airdust ask");
    }
    return (file) => this.uploads.add(scoped.connectionId, file);
  }

  async run(call: {
    readonly token: string;
    readonly operation: string;
    readonly params: Record<string, unknown>;
  }): Promise<LocalAccessResult> {
    const { store } = this.host;
    if (isAccessCall(call.operation)) {
      const scoped = this.resolveScope(call.token);
      const answer = answerAccessCall(
        { store, accessRequests: this.accessRequests },
        { ...call, scoped },
      );
      if (answer.ok && call.operation === "access.request") this.onUsed();
      if (answer.ok && call.operation === "access.suggestIcon") this.scheduleNotice();
      return answer;
    }
    const revisionBefore = store.revision;
    const outcome = await executeScopedLocalCall({
      ...call,
      resolveScope: (token) => this.resolveScope(token),
    });
    saveShortIds(store);
    if (!outcome.ok && outcome.code === "unauthorized") {
      return (
        explainRefusedToken({ store, accessRequests: this.accessRequests }, call.token) ?? outcome
      );
    }
    if (outcome.ok && SENDING_CALLS.has(call.operation)) this.outbox.scheduleOutboxSweep();
    if (store.revision !== revisionBefore) {
      this.scheduleNotice();
    }
    return outcome;
  }

  dispose(): void {
    clearTimeout(this.noticeTimer);
  }

  private resolveScope(token: string): ScopedDb | undefined {
    return resolveScopedDb(this.host, this.uploads, token);
  }

  private scheduleNotice(): void {
    if (this.noticeTimer !== undefined) {
      return;
    }
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = undefined;
      this.onUsed();
    }, USE_NOTICE_DELAY_MS);
    this.noticeTimer.unref();
  }
}
