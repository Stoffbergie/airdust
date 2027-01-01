const DIRECTION_RE = /^a=(?:sendrecv|sendonly|recvonly)$/m;

/** Changes nothing but the direction, so that a line can go on where it was. */
function restPictures(sdp: string, usedMids: ReadonlySet<string>): string {
  const parts = sdp.split(/^(?=m=)/m).map((part) => {
    const mid = /^a=mid:(\S+)/m.exec(part)?.[1] ?? "";
    const isResting = part.startsWith("m=video ") && !usedMids.has(mid);
    return isResting ? part.replace(DIRECTION_RE, "a=inactive") : part;
  });
  return parts.join("");
}

/**
 * What Teams last said about the connection, with every picture line at rest that nobody uses. An
 * open one reports to Teams about once a second, also without a picture. Resting and going on stays
 * between this window and its own connection: Teams is not asked and does not notice.
 */
export class ConnectionLines {
  private readonly peer: RTCPeerConnection;
  private latest: { readonly type: "answer" | "offer"; readonly sdp: string } | undefined;
  private readonly used = new Map<"in" | "out", ReadonlyArray<string>>();
  /** Two changes at once would get in each other's way. */
  private lastChange: Promise<void> = Promise.resolve();
  /** Limits the own pictures again, as every description of Teams turns all their sizes on. */
  limitPictures: () => Promise<void> = () => Promise.resolve();

  constructor(peer: RTCPeerConnection) {
    this.peer = peer;
  }

  /** Teams can say the same answer twice, of which only the first is news. */
  async takeAnswer(sdp: string): Promise<void> {
    if (this.latest !== undefined) return;
    this.latest = { type: "answer", sdp };
    await this.inTurn(async () => {
      const rested = restPictures(sdp, this.listUsed());
      await this.peer.setRemoteDescription({ type: "answer", sdp: rested });
      await this.limitPictures();
    });
  }

  /** Follows a change by Teams. `answer` sends the reply, which holds all lines. */
  async takeOffer(sdp: string, answer: () => Promise<void>): Promise<void> {
    this.latest = { type: "offer", sdp };
    await this.inTurn(async () => {
      await this.peer.setRemoteDescription({ type: "offer", sdp });
      await this.peer.setLocalDescription();
      await this.limitPictures();
      await answer();
    });
  }

  /** Lets the lines rest again that an offer of Teams opened. */
  async rest(): Promise<void> {
    await this.inTurn(() => this.applyAgain());
  }

  /** Opens the lines of these pictures, coming in or going out, and lets the others rest. */
  async use(way: "in" | "out", mids: ReadonlyArray<string>): Promise<void> {
    const before = new Set(this.used.get(way));
    this.used.set(way, mids);
    if (mids.length === before.size && mids.every((mid) => before.has(mid))) return;
    await this.inTurn(() => this.applyAgain());
  }

  /** Does this once every earlier change to the connection is done. */
  inTurn(change: () => Promise<void>): Promise<void> {
    const next = this.lastChange.then(change);
    this.lastChange = next.catch(() => undefined);
    return next;
  }

  private listUsed(): ReadonlySet<string> {
    return new Set([...this.used.values()].flat());
  }

  private async applyAgain(): Promise<void> {
    const { peer, latest } = this;
    if (latest === undefined || peer.signalingState === "closed") return;
    const isAnswer = latest.type === "answer";
    if (isAnswer) await peer.setLocalDescription();
    const sdp = restPictures(latest.sdp, this.listUsed());
    await peer.setRemoteDescription({ type: latest.type, sdp });
    if (!isAnswer) await peer.setLocalDescription();
    await this.limitPictures();
  }
}
