// @effect-diagnostics globalTimers:off globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { OutgoingFile } from "../outbox/outgoingFiles.ts";
import { takeBackAgentReplies } from "../outbox/takeBackReplies.ts";
import { answerAccessCall, explainRefusedToken, isAccessCall } from "./accessCalls.ts";
import { AccessRequests } from "./AccessRequests.ts";
import { AgentNews } from "./AgentNews.ts";
import { AgentUploads, type HandedFile } from "./agentUploads.ts";
import { type AgentHost, resolveScopedDb } from "./connectionScope.ts";
import { HeldSends } from "./HeldSends.ts";
import { executeScopedLocalCall, type LocalAccessResult } from "./localAccess/ScopeGuard.ts";
import type { ScopedDb } from "./scoped/ScopedDb.ts";
import { saveShortIds } from "./scoped/shortIds.ts";
import { showHeldDraftsFrom } from "./store/drafts/heldDraft.ts";
import { ToneSeen } from "./ToneSeen.ts";

const USE_NOTICE_DELAY_MS = 1_000;
/** How long an assistant has to give a draft again that the person does not see yet. */
const HELD_MS = 45_000;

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
  private readonly toneSeen = new ToneSeen();
  private readonly heldSends = new HeldSends();
  private readonly outbox: { scheduleOutboxSweep(): void };
  private readonly onUsed: () => void;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private heldTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: AgentHost, outbox: { scheduleOutboxSweep(): void }, onUsed: () => void) {
    this.host = host;
    this.accessRequests = new AccessRequests(host.store);
    this.news = new AgentNews(
      this.accessRequests,
      (token) => this.resolveScope(token),
      () => this.onUsed(),
    );
    this.uploads = new AgentUploads(host);
    this.outbox = outbox;
    this.onUsed = onUsed;
    takeBackAgentReplies(host.store, { dueBefore: Date.now() });
    showHeldDraftsFrom(host.store, Date.now());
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
    /** Which of the chats that share the connection asks, when it says so. */
    readonly session: string | undefined;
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
      resolveScope: (token) => this.resolveScope(token, call.session),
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
      this.showHeldLater();
    }
    return outcome;
  }

  dispose(): void {
    clearTimeout(this.noticeTimer);
    clearTimeout(this.heldTimer);
  }

  private resolveScope(token: string, session?: string): ScopedDb | undefined {
    const { uploads, toneSeen, heldSends } = this;
    return resolveScopedDb(this.host, { uploads, toneSeen, heldSends }, { token, session });
  }

  /** Shows drafts after a while that no assistant gave again, so that none is lost. */
  private showHeldLater(): void {
    if (this.heldTimer !== undefined) return;
    this.heldTimer = setTimeout(() => {
      this.heldTimer = undefined;
      const { store } = this.host;
      const revisionBefore = store.revision;
      const { isDone } = showHeldDraftsFrom(store, Date.now() - HELD_MS);
      if (store.revision !== revisionBefore) this.onUsed();
      if (!isDone) this.showHeldLater();
    }, HELD_MS);
    this.heldTimer.unref();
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
