// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type { CallEvent } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { TeamsCall, type TeamsCallOptions } from "../adapters/teams/calls/TeamsCall.ts";
import { ensureTeamsSession } from "../adapters/teams/teamsApi.ts";
import { parseTeamsAccountId } from "../adapters/teams/tokenCrypto.ts";
import { getUnlockedTeamsAuthToken } from "../adapters/teams/tokenStore.ts";
import { sendJson } from "./httpHelpers.ts";

interface HostedCall {
  readonly callId: string;
  readonly stream: NodeHttp.ServerResponse;
  teams?: TeamsCall;
}

function writeCallEvent(event: CallEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/**
 * The one call Airdust can be in. It lives as long as the stream the window keeps open for it, so a
 * window that closes, reloads or crashes leaves the call. Outside a call this holds nothing.
 */
class CallHost {
  private hosted: HostedCall | undefined;
  private isStopped = false;

  /** Starts the stream of a new call. It takes the place of the call that is going on. */
  open(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse, callId: string): void {
    if (callId === "") {
      sendJson(res, 400, { ok: false, error: "A call needs an id" });
      return;
    }
    if (this.isStopped) {
      sendJson(res, 503, { ok: false, error: "Airdust is stopping" });
      return;
    }
    const before = this.hosted;
    before?.stream.end(writeCallEvent({ kind: "ended" }));
    void before?.teams?.leave().catch(() => undefined);
    const hosted: HostedCall = { callId, stream: res };
    this.hosted = hosted;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(": open\n\n");
    req.on("close", () => {
      if (this.hosted === hosted) this.hosted = undefined;
      void hosted.teams?.leave().catch(() => undefined);
    });
  }

  /** Gives a call the Teams account it is made with. */
  openTeamsCall(
    callId: string,
    accountId: string,
    outside: Pick<TeamsCallOptions, "findPicture" | "requireAllowed">,
  ): TeamsCall {
    const hosted = this.require(callId);
    const identity = parseTeamsAccountId(accountId);
    if (identity === undefined) throw new KnownFailure("This account cannot join calls");
    const { tenantId, oid } = identity;
    hosted.teams = new TeamsCall({
      callId,
      openSession: () => ensureTeamsSession(tenantId, oid),
      readAuthToken: () => getUnlockedTeamsAuthToken(tenantId, oid)?.token ?? "",
      ...outside,
      emit: (event) => hosted.stream.write(writeCallEvent(event)),
    });
    return hosted.teams;
  }

  requireTeamsCall(callId: string): TeamsCall {
    const { teams } = this.require(callId);
    if (teams === undefined) throw new KnownFailure("This call is over");
    return teams;
  }

  /** Leaves the call before Airdust stops, so nobody keeps seeing someone who is gone. */
  async stop(): Promise<void> {
    const { hosted } = this;
    this.isStopped = true;
    this.hosted = undefined;
    hosted?.stream.end();
    await hosted?.teams?.leave().catch(() => undefined);
  }

  private require(callId: string): HostedCall {
    if (this.hosted?.callId !== callId) throw new KnownFailure("This call is over");
    return this.hosted;
  }
}

export const callHost = new CallHost();
