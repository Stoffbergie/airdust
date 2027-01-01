import * as Schema from "effect/Schema";

import type { ChatAppError, ChatAppProblem, ChatProblemKind } from "../chat/sync/chatProblem.ts";
import { parseRetryAfterMs } from "../chat/sync/httpRetryAfter.ts";
import { isTrustedTeamsUrl } from "./signIn/tokenCrypto.ts";

const REQUEST_TIMEOUT_MS = 15_000;

function classifyTeamsStatus(status: number): ChatProblemKind {
  if (status === 401) return "signed_out";
  if (status === 429) return "rate_limited";
  const isRefused = status >= 400 && status < 500 && status !== 408;
  return isRefused ? "refused" : "unreachable";
}

/** Microsoft Teams request that came back with an error status. */
export class TeamsApiError
  extends Schema.TaggedError<TeamsApiError>()("TeamsApiError", {
    operation: Schema.String,
    status: Schema.Number,
    retryAfterMs: Schema.optional(Schema.Number),
  })
  implements ChatAppError
{
  override get message(): string {
    return `Teams ${this.operation} failed with HTTP ${String(this.status)}.`;
  }

  get appProblem(): ChatAppProblem {
    return {
      kind: classifyTeamsStatus(this.status),
      isOnlyOneService: this.operation !== "sign-in",
      isNotFound: this.status === 404,
    };
  }
}

/** Hoisted schema guard for `TeamsApiError`. */
export const isTeamsApiError = Schema.is(TeamsApiError);

/** Turns an unsuccessful Teams response into a typed error. */
export function assertTeamsResponse(operation: string, response: Response): void {
  if (response.ok) return;
  throw new TeamsApiError({
    operation,
    status: response.status,
    retryAfterMs: parseRetryAfterMs(response),
  });
}

/** Performs a pinned-host HTTPS fetch against Microsoft Teams endpoints with redirects refused. */
export async function pinnedTeamsFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  if (!isTrustedTeamsUrl(url)) {
    throw new Error("Refused untrusted Microsoft Teams endpoint URL.");
  }
  const response = await fetchImpl(url, {
    ...init,
    redirect: "error",
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new Error("Refused redirect from Microsoft Teams endpoint.");
  }
  return response;
}
