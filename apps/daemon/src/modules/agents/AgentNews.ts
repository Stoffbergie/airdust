import { hashBearerToken } from "../../store/StoreDb.ts";
import { describeAnswer } from "./accessCalls.ts";
import type { AccessRequests } from "./AccessRequests.ts";
import { findDraftNews, findUnheardNews, writeUnheardNews } from "./localAccess/draftNews.ts";
import { NOT_YOURS } from "./localAccess/ownMessages.ts";
import type { LocalAccessResult, ScopeResolver } from "./localAccess/ScopeGuard.ts";
import type { ScopedDb } from "./scoped/ScopedDb.ts";

/** Stands for the last request for access, where else the id of a draft is given. */
const ACCESS = "access";
const WRITING_CALL = /^(?:drafts|replies|messages|reactions|events)\./;
const NO_REQUEST = { ok: false, code: "notFound", message: "You did not ask for access" } as const;

/** Whose answers an assistant does not get to see whole, so that news in them would be lost. */
const CALLS_WITHOUT_NEWS: ReadonlySet<string> = new Set(["access.status", "rights"]);

/** What an assistant is told, with what to do once it was. */
interface ToldNews {
  readonly text: string;
  readonly noteHeard: () => void;
}

/** One answer to an assistant, to which news can be added. */
interface AnsweredCall {
  readonly token: string;
  readonly operation: string;
  readonly outcome: LocalAccessResult;
  /** Which of the chats that share a connection asked, when it says so. */
  readonly session: string | undefined;
}

/** Finds what became of what an assistant wrote or asked for, and keeps what it was told. */
export class AgentNews {
  /** Ends each wait that is open, which Airdust does before it closes. */
  readonly openWaits = new Set<() => void>();
  private readonly requests: AccessRequests;
  private readonly resolveScope: ScopeResolver;

  /** Tells the window that an assistant heard something. */
  private readonly onHeard: () => void;

  constructor(requests: AccessRequests, resolveScope: ScopeResolver, onHeard: () => void) {
    this.requests = requests;
    this.resolveScope = resolveScope;
    this.onHeard = onHeard;
  }

  /** Gives the news an assistant waits for, a refusal, or nothing while there is none. */
  findAwaited(token: string, id: string): ToldNews | LocalAccessResult | undefined {
    if (id === ACCESS) return this.findAccessAnswer(token);
    const scoped = this.resolveScope(token);
    if (scoped === undefined) return NOT_YOURS;
    const draftId = scoped.resolveId(id);
    if (scoped.messages.read(draftId) === undefined) return NOT_YOURS;
    const news = findDraftNews(scoped, draftId);
    if (news === undefined || (news.isHeard && !news.isLast)) return undefined;
    const noteHeard = () => {
      scoped.messages.noteHeard(draftId, news.mark);
      this.onHeard();
    };
    return { text: news.text, noteHeard };
  }

  /**
   * Gives what to add to an answer: the id to wait for when it started something, and the news that
   * was not told yet.
   */
  complete({ token, operation, outcome, session }: AnsweredCall) {
    if (!outcome.ok || CALLS_WITHOUT_NEWS.has(operation)) return undefined;
    const scoped = this.resolveScope(token);
    if (scoped === undefined) return undefined;
    const waitFor = this.findWhatToWaitFor(scoped, { operation, data: outcome.data, session });
    const access = this.findUnheardAccessAnswer(token);
    const drafts = findUnheardNews(scoped, session);
    const texts = [access, ...drafts].flatMap((one) => one?.text ?? []);
    const noteHeard = () => {
      access?.noteHeard();
      for (const { id, mark } of drafts) scoped.messages.noteHeard(id, mark);
      if (drafts.length > 0) this.onHeard();
    };
    return { waitFor, news: texts.length === 0 ? undefined : writeUnheardNews(texts), noteHeard };
  }

  private findWhatToWaitFor(
    scoped: ScopedDb,
    { operation, data, session }: Pick<AnsweredCall, "operation" | "session"> & { data: unknown },
  ): string | undefined {
    if (operation === "access.request") return ACCESS;
    const hasId = typeof data === "object" && data !== null && "id" in data;
    if (!WRITING_CALL.test(operation) || !hasId) return undefined;
    const shortId = String(data.id);
    const id = scoped.resolveId(shortId);
    if (session !== undefined && operation !== "messages.status") {
      scoped.messages.noteSession(id, session);
    }
    if ("how" in data) return undefined;
    return findDraftNews(scoped, id)?.isLast === true ? undefined : shortId;
  }

  private findRequest(token: string) {
    const scoped = this.resolveScope(token);
    const byToken = { tokenHash: hashBearerToken(token) };
    return scoped === undefined
      ? this.requests.findLast(byToken)
      : this.requests.findLast({ agentId: scoped.connectionId }, byToken);
  }

  private findAccessAnswer(token: string): ToldNews | LocalAccessResult | undefined {
    const request = this.findRequest(token);
    if (request === undefined) return NO_REQUEST;
    if (request.state === "waiting") return undefined;
    const noteHeard = () => {
      if (request.isHeard === false) this.requests.noteHeard(request.id);
    };
    return { text: `About the access you asked for: ${describeAnswer(request)}.`, noteHeard };
  }

  private findUnheardAccessAnswer(token: string): ToldNews | undefined {
    if (this.findRequest(token)?.isHeard !== false) return undefined;
    const answer = this.findAccessAnswer(token);
    return answer !== undefined && "text" in answer ? answer : undefined;
  }
}
