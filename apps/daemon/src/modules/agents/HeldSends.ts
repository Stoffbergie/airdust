// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { DAY_MS } from "../../store/queryRows.ts";

const HELD_ID = "draft-agent-held-";

/** A message that an assistant wants to send by itself, as it gave it. */
export interface HeldSend {
  readonly kind: "reply" | "message";
  readonly params: Readonly<Record<string, unknown>>;
  /** Whether it went out, or is about to. A second call at the same time cannot send it too. */
  isTaken: boolean;
}

/** What one chat of an assistant wanted to send and has to give again. */
export interface HeldSendsByChat {
  hold(send: Omit<HeldSend, "isTaken">): string;
  find(id: string): HeldSend | undefined;
}

export function isHeldSendId(id: string): boolean {
  return id.startsWith(HELD_ID);
}

/** Keeps messages that did not go out yet for a day, in memory only. */
export class HeldSends {
  private readonly held = new Map<string, { readonly at: number; readonly send: HeldSend }>();

  /** Opens it for one run of the MCP server. Without a run nothing is held. */
  openFor(connectionId: string, session: string | undefined): HeldSendsByChat | undefined {
    if (session === undefined) return undefined;
    const nameKey = (id: string) => `${connectionId} ${session} ${id}`;
    return {
      hold: (send) => {
        this.forgetOld();
        const id = `${HELD_ID}${NodeCrypto.randomUUID()}`;
        this.held.set(nameKey(id), { at: Date.now(), send: { ...send, isTaken: false } });
        return id;
      },
      find: (id) => {
        this.forgetOld();
        return this.held.get(nameKey(id))?.send;
      },
    };
  }

  private forgetOld(): void {
    for (const [key, { at }] of this.held) {
      if (at <= Date.now() - DAY_MS) this.held.delete(key);
    }
  }
}
