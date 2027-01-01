// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import type * as NodeHttp from "node:http";

import { ownPace } from "../sync/OwnPace.ts";

const PING_INTERVAL_MS = 5000;

function revisionFrame(revision: number): string {
  return `data: ${JSON.stringify({ revision })}\n\n`;
}

/** Pushes store revisions to open windows, with a steady ping so they can tell a frozen daemon. */
export class WindowEventStream {
  private readonly clients = new Set<NodeHttp.ServerResponse>();
  private pingTimer: ReturnType<typeof setInterval> | undefined;

  start(): void {
    this.pingTimer = setInterval(() => this.send("event: ping\ndata: {}\n\n"), PING_INTERVAL_MS);
    ownPace.start();
  }

  add(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse, revision: number): void {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(revisionFrame(revision));
    this.clients.add(res);
    ownPace.noteWindows(true);
    req.on("close", () => {
      this.clients.delete(res);
      if (!this.hasWindow()) ownPace.noteWindows(false);
    });
  }

  hasWindow(): boolean {
    return this.clients.size > 0;
  }

  sendRevision(revision: number): void {
    this.send(revisionFrame(revision));
  }

  stop(): void {
    ownPace.stop();
    clearInterval(this.pingTimer);
    for (const client of this.clients) {
      client.end();
    }
    this.clients.clear();
  }

  private send(frame: string): void {
    for (const client of this.clients) {
      client.write(frame);
    }
  }
}
