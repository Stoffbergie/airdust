// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeTimersPromises from "node:timers/promises";

import type { TeamsAuthSession } from "../teamsApi.ts";
import type { CallSelf } from "./callBodies.ts";
import { buildCallLinks, type CallLinks, readCallEvent } from "./callLinks.ts";
import { logCall, logCallFailure } from "./callLog.ts";
import { askSignedIn, postCallStep } from "./callService.ts";
import { TrouterSocket } from "./TrouterSocket.ts";

/** Teams ends a call that says nothing for this long, unless it names another time. */
const KEEP_ALIVE_S = 2700;
/** This side speaks up after nine tenths of that time. */
const KEEP_ALIVE_MS_PER_S = 900;
/** When that fails, a few more tries fit in the time that is left. */
const KEEP_ALIVE_AGAIN_MS_PER_S = 20;
/** The pauses before each new try to be reachable again, while the sound goes on. */
const REACHABLE_PAUSES_MS = [0, 1000, 3000, 8000];

export interface CallLineOptions {
  readonly callId: string;
  /** Gives a session that still works, also when a call takes hours. */
  readonly openSession: () => Promise<TeamsAuthSession>;
  readonly readAuthToken: () => string;
  readonly onEvent: (event: string, body: Record<string, unknown>) => void;
  /** Tells Teams where to reach this side, which it also takes as a sign of life. */
  readonly tellAddress: () => Promise<unknown>;
  /** Teams can no longer reach this side, also after a few tries. */
  readonly onLost: () => void;
}

/** What goes to and comes from Teams about one call. The sound itself goes another way. */
export class CallLine {
  readonly self: CallSelf;
  private readonly options: CallLineOptions;
  private trouter: TrouterSocket | undefined;
  private keepAliveS = KEEP_ALIVE_S;
  private keepAliveTimer: ReturnType<typeof setTimeout> | undefined;
  private isClosed = false;

  private constructor(options: CallLineOptions, session: TeamsAuthSession) {
    this.options = options;
    this.self = {
      id: session.selfMri,
      displayName: session.displayName,
      endpointId: NodeCrypto.randomUUID(),
      participantId: NodeCrypto.randomUUID(),
      languageId: "en-US",
    };
  }

  static async open(options: CallLineOptions): Promise<CallLine> {
    const line = new CallLine(options, await options.openSession());
    await line.connect();
    return line;
  }

  /** Where Teams reaches this side now. */
  get links(): CallLinks {
    if (this.trouter === undefined) throw new Error("The call was left");
    return buildCallLinks(this.trouter.address, this.options.callId);
  }

  /** `beforeAttempt` can still stop it, also when it is sent again with a new sign-in. */
  async post(
    url: string,
    body: Record<string, unknown>,
    beforeAttempt?: () => void,
  ): Promise<Record<string, unknown>> {
    const { callId, openSession } = this.options;
    return askSignedIn(openSession, (session) => {
      beforeAttempt?.();
      return postCallStep(session, { callId, url, body });
    });
  }

  /** Speaks up in time, every time, so that Teams does not end a long call. */
  keepAlive(everySeconds = this.keepAliveS, msPerSecond = KEEP_ALIVE_MS_PER_S): void {
    clearTimeout(this.keepAliveTimer);
    if (this.isClosed) return;
    this.keepAliveS = everySeconds;
    this.keepAliveTimer = setTimeout(() => {
      void this.options.tellAddress().then(
        () => this.keepAlive(everySeconds),
        () => this.keepAlive(everySeconds, KEEP_ALIVE_AGAIN_MS_PER_S),
      );
    }, everySeconds * msPerSecond);
  }

  close(): void {
    this.isClosed = true;
    clearTimeout(this.keepAliveTimer);
    this.trouter?.close();
  }

  private async connect(): Promise<void> {
    const { openSession, readAuthToken, onEvent } = this.options;
    const trouter = await askSignedIn(openSession, (session) =>
      TrouterSocket.open(session, readAuthToken(), {
        endpointId: this.self.endpointId,
        isSomeoneThere: true,
        onRequest: ({ url, body }) => onEvent(readCallEvent(url), body),
        onLost: () => void this.reconnect(),
      }),
    );
    this.trouter?.close();
    this.trouter = trouter;
    if (this.isClosed) trouter.close();
  }

  private async reconnect(): Promise<void> {
    logCall("Teams closed the connection");
    for (const pauseMs of REACHABLE_PAUSES_MS) {
      await NodeTimersPromises.setTimeout(pauseMs);
      if (this.isClosed) return;
      const isReachable = await logCallFailure("reconnect", async () => {
        await this.connect();
        await this.options.tellAddress();
      }).then(
        () => true,
        () => false,
      );
      if (isReachable) return;
    }
    this.options.onLost();
  }
}
