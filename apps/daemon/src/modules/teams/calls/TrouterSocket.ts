// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off globalDate:off
import * as NodeCrypto from "node:crypto";

import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { openWebSocket } from "../../chat/sync/webSocket.ts";
import { isTrustedTeamsUrl } from "../signIn/tokenCrypto.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import { assertTeamsResponse, pinnedTeamsFetch } from "../teamsHttp.ts";
import { readTrouterRequest, type TrouterRequest, writeTrouterReceipt } from "./trouterFrames.ts";

const WORLD_URL = "https://go.trouter.teams.microsoft.com/v4/a";
const EUROPE_URL = "https://go-eu.trouter.teams.microsoft.com/v4/a";
const CLIENT_INFO = { cv: "2024.23.01.2", ua: "TeamsCDL", hr: "", v: "27/1.0.0.2026040101" };
const PING_INTERVAL_MS = 30_000;
const CONNECT_LIMIT_MS = 15_000;
/** Teams answers each ping, so without a word for this long the connection is gone. */
const SILENT_AFTER_MS = 100_000;

/** Where Teams can reach this side while the connection is open. */
export interface TrouterAddress {
  /** Ends with a slash. What Teams posts below it arrives here. */
  readonly inbox: string;
  readonly endpointId: string;
}

interface TrouterListener {
  /** Whether Teams is told that the owner is there, which a call needs. */
  readonly isSomeoneThere: boolean;
  readonly onRequest: (request: TrouterRequest) => void;
  /** The connection closed without being asked to. */
  readonly onLost: () => void;
}

interface Allocation {
  readonly server: string;
  readonly inbox: string;
  readonly query: string;
  readonly connectparams: Record<string, unknown>;
}

function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

async function allocate(session: TeamsAuthSession, endpointId: string): Promise<Allocation> {
  const baseUrl = /^(?:eu|emea)$/i.test(session.region) ? EUROPE_URL : WORLD_URL;
  const response = await pinnedTeamsFetch(
    `${baseUrl}?epid=${endpointId}`,
    { method: "POST", headers: { "x-skypetoken": session.skypeToken, "Content-Length": "0" } },
    fetch,
  );
  assertTeamsResponse("call connection", response);
  const answer = asRecord(await response.json());
  const connectparams = asRecord(answer["connectparams"]);
  const query = new URLSearchParams({ v: "v4" });
  for (const [name, value] of Object.entries(connectparams)) query.set(name, String(value));
  query.set("tc", JSON.stringify(CLIENT_INFO));
  query.set("con_num", `${String(Date.now())}_1`);
  query.set("epid", endpointId);
  const ccid = asString(answer["ccid"]);
  if (ccid !== "") query.set("ccid", ccid);
  query.set("auth", "true");
  query.set("timeout", "40");
  return {
    server: withSlash(asString(answer["socketio"])),
    inbox: withSlash(asString(answer["surl"])),
    query: query.toString(),
    connectparams,
  };
}

/** Opens the socket itself. The sign-in only goes to Teams, which `fetch` makes sure of first. */
async function openSocket(session: TeamsAuthSession, { server, query }: Allocation) {
  const headers = { "X-Skypetoken": session.skypeToken };
  const response = await pinnedTeamsFetch(`${server}socket.io/1/?${query}`, { headers }, fetch);
  assertTeamsResponse("call connection", response);
  const [socketId = ""] = (await response.text()).trim().split(":");
  const url = `${server}socket.io/1/websocket/${encodeURIComponent(socketId)}?${query}`;
  if (socketId === "" || !isTrustedTeamsUrl(url)) throw new Error("Teams opened no connection");
  const socket = openWebSocket(url.replace(/^https:/, "wss:"), headers);
  const limit = setTimeout(() => socket.close(), CONNECT_LIMIT_MS);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("close", () => reject(new Error("Teams closed the connection")), {
      once: true,
    });
  }).finally(() => clearTimeout(limit));
  return socket;
}

/**
 * The connection over which Teams reports on a call or on new messages. For a call it is open as
 * long as that call and no longer.
 */
export class TrouterSocket {
  readonly address: TrouterAddress;
  private readonly socket: WebSocket;
  private readonly pingTimer: ReturnType<typeof setInterval>;
  private messageCount = 0;
  private heardAtMs = Date.now();
  private isClosed = false;

  private constructor(socket: WebSocket, address: TrouterAddress) {
    this.socket = socket;
    this.address = address;
    this.pingTimer = setInterval(() => this.sendInOrder({ name: "ping" }), PING_INTERVAL_MS);
  }

  /** Connects and signs in. `authToken` is the sign-in of Teams itself, next to the chat token. */
  static async open(
    session: TeamsAuthSession,
    authToken: string,
    { endpointId, ...listener }: TrouterListener & Pick<TrouterAddress, "endpointId">,
  ): Promise<TrouterSocket> {
    const allocation = await allocate(session, endpointId);
    const socket = await openSocket(session, allocation);
    const trouter = new TrouterSocket(socket, { inbox: allocation.inbox, endpointId });
    socket.addEventListener("close", () => trouter.stop(listener), { once: true });
    socket.addEventListener("message", ({ data }) => {
      trouter.heardAtMs = Date.now();
      const frame = String(data);
      if (frame.startsWith("1::") && listener.isSomeoneThere)
        trouter.signIn(session, authToken, allocation);
      if (frame.startsWith("2:")) socket.send("2::");
      if (!frame.startsWith("3:")) return;
      const request = readTrouterRequest(frame);
      if (request === undefined) return;
      socket.send(writeTrouterReceipt(request));
      listener.onRequest(request);
    });
    return trouter;
  }

  /** Whether Teams still answers over it. */
  isHeard(): boolean {
    const isSilent = Date.now() - this.heardAtMs > SILENT_AFTER_MS;
    return this.socket.readyState === WebSocket.OPEN && !isSilent;
  }

  close(): void {
    this.isClosed = true;
    clearInterval(this.pingTimer);
    this.socket.close();
  }

  private stop(listener: TrouterListener): void {
    clearInterval(this.pingTimer);
    if (!this.isClosed) listener.onLost();
  }

  private signIn(session: TeamsAuthSession, authToken: string, { connectparams }: Allocation) {
    const headers = {
      "X-Ms-Test-User": "False",
      "X-MS-Migration": "True",
      "X-Skypetoken": session.skypeToken,
      Authorization: `Bearer ${authToken}`,
    };
    const signIn = { name: "user.authenticate", args: [{ headers, connectparams }] };
    this.socket.send(`5:::${JSON.stringify(signIn)}`);
    const trace = NodeCrypto.randomBytes(16).toString("base64").replaceAll("=", "");
    this.sendInOrder({ name: "user.activity", args: [{ state: "active", cv: `${trace}.0.1` }] });
  }

  private sendInOrder(message: Record<string, unknown>): void {
    this.messageCount += 1;
    this.socket.send(`5:${String(this.messageCount)}+::${JSON.stringify(message)}`);
  }
}
