// @effect-diagnostics globalDate:off globalTimers:off
import { parseJsonSafe } from "../../store/queryRows.ts";
import type { ChatLineNews } from "../chat/sync/chatLines.ts";
import { openWebSocket } from "../chat/sync/webSocket.ts";
import { noteToldDeletion } from "./messages/slackToldDeletions.ts";
import { SlackApiError } from "./slackApiError.ts";
import { asRecord, asString, type SlackWorkspaceSession } from "./slackHttp.ts";

const LINE_URL = "wss://wss-primary.slack.com/";
const PING_EVERY_MS = 30_000;
const SILENT_AFTER_MS = 100_000;
const CONNECT_LIMIT_MS = 15_000;
const MAX_FOLLOWED = 200;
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

/** Called with the conversation where something happened, if it is about one. */
type OnSlackNews = (news: ChatLineNews) => void;

/** What Slack tells of that changes something in a conversation, or in the list of them. */
const NEWS_TYPE =
  /^(?:message|reaction_|thread_|channel_|group_|im_|mpim_|member_|pref_change|sh_room_)/;

/** Slack names the conversation in one of these places. */
function readChannelId(event: Record<string, unknown>): string | undefined {
  const { channel } = event;
  const item = asRecord(event["item"]);
  const id = asString(channel) || asString(asRecord(channel)["id"]) || asString(item["channel"]);
  return id === "" ? undefined : id;
}

function isReply(message: Record<string, unknown>): boolean {
  const threadTs = asString(message["thread_ts"]);
  return threadTs !== "" && threadTs !== message["ts"];
}

/**
 * A message in the conversation itself shows when that is read again. A reply can be in a thread
 * that is older than what is read then, and only the list says so.
 */
function isOnlyInChannel(event: Record<string, unknown>): boolean {
  return event["type"] === "message" && !isReply(event) && !isReply(asRecord(event["message"]));
}

/** Slack says hello once the sign-in is good, or what is wrong with it. */
async function waitForHello(socket: WebSocket): Promise<void> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Error("Slack opened no connection"));
    limit = setTimeout(fail, CONNECT_LIMIT_MS);
    socket.addEventListener("error", fail, { once: true });
    socket.addEventListener(
      "message",
      ({ data }) => {
        const first = asRecord(parseJsonSafe(String(data), {}));
        if (first["type"] === "hello") {
          resolve();
          return;
        }
        const code = asString(asRecord(first["error"])["msg"]) || asString(first["type"]);
        reject(new SlackApiError({ method: "connection", code }));
      },
      { once: true },
    );
    const onClose = ({ code }: CloseEvent) =>
      reject(new Error(`Slack closed the connection (${String(code)})`));
    socket.addEventListener("close", onClose, { once: true });
  }).finally(() => clearTimeout(limit));
}

/**
 * The connection that makes someone active in Slack, for as long as it is open and now and then
 * hears that they are there. Slack also says over it where something happened.
 */
export class SlackLine {
  /** The sign-in it was opened with. */
  readonly token: string;
  private readonly socket: WebSocket;
  private readonly pingTimer: ReturnType<typeof setInterval>;
  private heardAtMs = Date.now();
  private messageCount = 0;
  private followedPeople: ReadonlySet<string> = new Set();
  /** By person, whether they are active, for as long as Slack tells when that changes. */
  private readonly presences = new Map<string, string>();

  private constructor(socket: WebSocket, token: string, onNews: OnSlackNews) {
    this.socket = socket;
    this.token = token;
    this.pingTimer = setInterval(() => this.send({ type: "ping" }), PING_EVERY_MS).unref();
    socket.addEventListener("message", ({ data }) => {
      this.heardAtMs = Date.now();
      const event = asRecord(parseJsonSafe(String(data), {}));
      if (event["type"] === "presence_change") this.notePresence(event);
      if (NEWS_TYPE.test(asString(event["type"]))) {
        const externalId = readChannelId(event);
        if (event["subtype"] === "message_deleted" && externalId !== undefined) {
          noteToldDeletion({
            channelId: externalId,
            messageId: asString(event["deleted_ts"]),
            isReply: isReply(asRecord(event["previous_message"])),
          });
        }
        onNews({ externalId, isOnlyThere: isOnlyInChannel(event) });
      }
    });
    socket.addEventListener("close", () => clearInterval(this.pingTimer), { once: true });
  }

  static async open(session: SlackWorkspaceSession, onNews: OnSlackNews): Promise<SlackLine> {
    const socket = openWebSocket(buildLineUrl(session), {
      Cookie: `d=${session.dCookie}`,
      Origin: "https://app.slack.com",
    });
    try {
      await waitForHello(socket);
    } catch (err) {
      socket.close();
      throw err;
    }
    return new SlackLine(socket, session.xoxcToken, onNews);
  }

  isOpen(): boolean {
    const isSilent = Date.now() - this.heardAtMs > SILENT_AFTER_MS;
    return this.socket.readyState === WebSocket.OPEN && !isSilent;
  }

  /** Tells Slack that somebody is there, which it forgets after some minutes. */
  tellActive(): void {
    this.send({ type: "tickle", reason: "polling" });
  }

  /** Has Slack tell when these people come and go too, which it also does once right away. */
  followPeople(userIds: ReadonlyArray<string>): void {
    if (userIds.every((userId) => this.followedPeople.has(userId))) return;
    const everyone = new Set([...this.followedPeople, ...userIds]);
    this.followedPeople = everyone.size > MAX_FOLLOWED ? new Set(userIds) : everyone;
    this.presences.clear();
    this.send({ type: "presence_sub", ids: [...this.followedPeople] });
  }

  /** Whether someone is active or away, or nothing while Slack has not told. */
  readPresence(userId: string): string | undefined {
    return this.presences.get(userId);
  }

  private notePresence({ user, users, presence }: Record<string, unknown>): void {
    const people = Array.isArray(users) ? users : [user];
    for (const person of people) this.presences.set(asString(person), asString(presence));
  }

  close(): void {
    clearInterval(this.pingTimer);
    this.socket.close();
  }

  private send(message: Readonly<Record<string, string | ReadonlyArray<string>>>): void {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.messageCount += 1;
    this.socket.send(JSON.stringify({ ...message, id: this.messageCount }));
  }
}
