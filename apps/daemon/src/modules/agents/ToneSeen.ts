// @effect-diagnostics globalDate:off
/** A long chat of an assistant may have been summarised by then, without the messages it saw. */
const REMEMBERED_MS = 60 * 60_000;

/** Where one chat of an assistant saw messages of the person. */
export interface ToneSeenByChat {
  has(receiver: string): boolean;
  note(receiver: string): void;
}

const NEVER_SEEN: ToneSeenByChat = { has: () => false, note: () => undefined };

/** Keeps for an hour where each chat of an assistant saw messages of the person, and not which. */
export class ToneSeen {
  private readonly seenAt = new Map<string, number>();

  /**
   * Opens it for one run of the MCP server, which is one chat of an assistant. Several share a
   * connection, so without a run nothing counts as seen.
   */
  openFor(session: string | undefined): ToneSeenByChat {
    if (session === undefined) return NEVER_SEEN;
    const nameKey = (receiver: string) => `${session} ${receiver}`;
    return {
      has: (receiver) => (this.seenAt.get(nameKey(receiver)) ?? 0) > Date.now() - REMEMBERED_MS,
      note: (receiver) => {
        this.forgetOld();
        this.seenAt.set(nameKey(receiver), Date.now());
      },
    };
  }

  private forgetOld(): void {
    for (const [key, at] of this.seenAt) {
      if (at <= Date.now() - REMEMBERED_MS) this.seenAt.delete(key);
    }
  }
}
