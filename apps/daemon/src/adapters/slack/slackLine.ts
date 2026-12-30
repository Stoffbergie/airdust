// @effect-diagnostics globalTimers:off
import { openWebSocket } from "../webSocket.ts";
import type { SlackWorkspaceSession } from "./slackHttp.ts";

const LINE_URL = "wss://wss-primary.slack.com/";
const PING_EVERY_MS = 30_000;
const SILENT_AFTER_MS = 100_000;
const CONNECT_LIMIT_MS = 15_000;
/** What the Slack app sends along when it only wants the connection. */
const START_ARGS = "?agent=client&org_wide_aware=true&connect_only=true&ms_latest=true";

function buildLineUrl({ xoxcToken, teamId }: SlackWorkspaceSession): string {
  const query = new URLSearchParams({
    token: xoxcToken,
    sync_desync: "1",
    slack_client: "desktop",
    start_args: START_ARGS,
    no_query_on_subscribe: "1",
    flannel: "3",
    lazy_channels: "1",
    gateway_server: `${teamId}-1`,
    batch_presence_aware: "1",
  });
  return `${LINE_URL}?${query.toString()}`;
}

/**
 * The connection that makes someone active in Slack, for as long as it is open and now and then
 * hears that they are there. What else Slack sends over it is not looked at.
 */
export class SlackLine {
  private readonly socket: WebSocket;
  private readonly pingTimer: ReturnType<typeof setInterval>;
  private heardAtMs = performance.now();
  private messageCount = 0;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    this.pingTimer = setInterval(() => this.send({ type: "ping" }), PING_EVERY_MS).unref();
    socket.addEventListener("message", () => {
      this.heardAtMs = performance.now();
    });
    socket.addEventListener("close", () => clearInterval(this.pingTimer), { once: true });
  }

  static async open(session: SlackWorkspaceSession): Promise<SlackLine> {
    const socket = openWebSocket(buildLineUrl(session), {
      Cookie: `d=${session.dCookie}`,
      Origin: "https://app.slack.com",
    });
    const limit = setTimeout(() => socket.close(), CONNECT_LIMIT_MS);
    await new Promise<void>((resolve, reject) => {
      const onMessage = ({ data }: MessageEvent) => {
        if (!String(data).includes('"type":"hello"')) return;
        socket.removeEventListener("message", onMessage);
        resolve();
      };
      socket.addEventListener("message", onMessage);
      socket.addEventListener("close", () => reject(new Error("Slack closed the connection")), {
        once: true,
      });
    }).finally(() => clearTimeout(limit));
    return new SlackLine(socket);
  }

  isOpen(): boolean {
    const isSilent = performance.now() - this.heardAtMs > SILENT_AFTER_MS;
    return this.socket.readyState === WebSocket.OPEN && !isSilent;
  }

  /** Tells Slack that somebody is there, which it forgets after some minutes. */
  tellActive(): void {
    this.send({ type: "tickle", reason: "polling" });
  }

  close(): void {
    clearInterval(this.pingTimer);
    this.socket.close();
  }

  private send(message: Readonly<Record<string, string>>): void {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.messageCount += 1;
    this.socket.send(JSON.stringify({ ...message, id: this.messageCount }));
  }
}
