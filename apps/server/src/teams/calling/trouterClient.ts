// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off globalJsonInEffect:off globalTimers:off -- Trouter v4 WebSocket and Registrar adapter for Teams signaling.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";

export interface TrouterConnectParams {
  readonly sr?: string;
  readonly issuer?: string;
  readonly sp?: string;
  readonly se?: string;
  readonly st?: string;
  readonly sig?: string;
  readonly [key: string]: string | number | undefined;
}

export interface TrouterAllocation {
  readonly socketio: string;
  readonly surl: string;
  readonly ccid: string;
  readonly ttlSeconds: number;
  readonly connectparams: TrouterConnectParams;
}

export interface TrouterIncomingRequest {
  readonly id: number;
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export type TrouterSignalEvent =
  | {
      readonly kind: "incomingCall";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "callEnd";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "rosterUpdate";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "mediaRenegotiation";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "mediaAnswer";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "callUpdate";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "chatEvent";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "presenceEvent";
      readonly requestUrl: string;
      readonly payload: Record<string, unknown>;
    }
  | {
      readonly kind: "unknown";
      readonly requestUrl: string;
      readonly payload: unknown;
    };

export interface TrouterSocketLike {
  readonly readyState?: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: () => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
}

export interface TrouterClientOptions {
  readonly skypeToken: string;
  readonly authToken?: string;
  readonly endpointId?: string;
  readonly region?: "global" | "eu";
  readonly registrarUrl?: string;
  readonly register?: boolean;
  readonly registerMessaging?: boolean;
  readonly onEvent?: (event: TrouterSignalEvent) => void;
  readonly onStateChange?: (state: "connecting" | "connected" | "registered" | "closed") => void;
  readonly fetchImpl?: typeof fetch;
  readonly webSocketFactory?: (
    url: string,
    headers: Readonly<Record<string, string>>,
  ) => TrouterSocketLike;
}

const GLOBAL_TROUTER_URL = "https://go.trouter.teams.microsoft.com/v4/a";
const EU_TROUTER_URL = "https://go-eu.trouter.teams.microsoft.com/v4/a";
const DEFAULT_REGISTRAR_URL = "https://teams.microsoft.com/registrar/prod/V2/registrations";
const TEAMS_CLIENT_VERSION = "27/1.0.0.2026040101";
const TROUTER_TCCV = "2024.23.01.2";
const REGISTRATION_TTL_SECONDS = 86_400;
const REGISTRATION_REFRESH_MS = 300_000;
const HEARTBEAT_INTERVAL_MS = 30_000;

const CV_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/+";
const CV_SUFFIX = "AgQw";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function findHeaderIgnoreCase(
  headers: Readonly<Record<string, string>>,
  name: string,
): string | null {
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return null;
}

/** Generates a Microsoft correlation vector base string for Trouter messages. */
function generateCorrelationVector(): string {
  let out = "";
  for (let i = 0; i < 21; i += 1) {
    out += CV_ALPHABET[NodeCrypto.randomInt(CV_ALPHABET.length)];
  }
  out += CV_SUFFIX[NodeCrypto.randomInt(CV_SUFFIX.length)];
  return out;
}

/**
 * Builds a Trouter 3::: acknowledgement frame matching Teams Web headers so pushes do not
 * redeliver.
 */
export function buildTrouterAckFrame(
  request: {
    readonly id: number;
    readonly headers: Readonly<Record<string, string>>;
  },
  status = 200,
  elapsedMs = 0,
): string {
  const headers: Record<string, string> = {};
  const cv = findHeaderIgnoreCase(request.headers, "MS-CV");
  if (cv !== null && cv.length > 0) {
    headers["MS-CV"] = `${cv}.0`;
  }
  const treq = findHeaderIgnoreCase(request.headers, "trouter-request");
  if (treq !== null && treq.length > 0) {
    headers["trouter-request"] = treq;
  }
  headers["trouter-client"] = JSON.stringify({ cd: Math.max(0, Math.round(elapsedMs)) });

  return `3:::${JSON.stringify({
    id: request.id,
    status,
    headers,
    body: "",
  })}`;
}

function unwrapCompressedEnvelope(parsedBody: unknown): unknown {
  const record = asRecord(parsedBody);
  if (typeof record.cp === "string" && record.cp.length > 0) {
    try {
      const unzipped = NodeZlib.gunzipSync(Buffer.from(record.cp, "base64")).toString("utf8");
      return JSON.parse(unzipped);
    } catch {
      return parsedBody;
    }
  }
  if (typeof record.gp === "string" && record.gp.length > 0) {
    try {
      const decoded = Buffer.from(record.gp, "base64").toString("utf8");
      return JSON.parse(decoded);
    } catch {
      return parsedBody;
    }
  }
  return parsedBody;
}

/** Decodes an incoming Trouter 3::: push frame, handling gzip headers and cp/gp envelopes. */
export function decodeTrouterFrame(rawFrame: string): TrouterIncomingRequest | null {
  if (!rawFrame.startsWith("3:")) return null;
  let colonsRemaining = 3;
  let index = 1;
  while (colonsRemaining > 0 && index < rawFrame.length) {
    if (rawFrame[index] === ":") colonsRemaining -= 1;
    index += 1;
  }
  if (colonsRemaining > 0) return null;

  let frame: Record<string, unknown>;
  try {
    frame = asRecord(JSON.parse(rawFrame.slice(index)));
  } catch {
    return null;
  }

  const id = typeof frame.id === "number" ? frame.id : 0;
  const method = asString(frame.method) || "POST";
  const url = asString(frame.url);
  const rawHeaders = asRecord(frame.headers);
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (typeof value === "string") headers[key] = value;
  }

  let bodyText = typeof frame.body === "string" ? frame.body : "";
  const contentEncoding = findHeaderIgnoreCase(headers, "X-Microsoft-Skype-Content-Encoding");
  if (bodyText.length > 0 && contentEncoding?.toLowerCase() === "gzip") {
    try {
      bodyText = NodeZlib.gunzipSync(Buffer.from(bodyText, "base64")).toString("utf8");
    } catch {
      return null;
    }
  }

  let parsedBody: unknown = bodyText;
  if (bodyText.length > 0) {
    try {
      parsedBody = unwrapCompressedEnvelope(JSON.parse(bodyText));
    } catch {
      parsedBody = bodyText;
    }
  }

  return { id, method, url, headers, body: parsedBody };
}

/** Classifies a decoded Trouter request into a typed Teams calling or messaging event. */
export function classifyTrouterEvent(request: TrouterIncomingRequest): TrouterSignalEvent {
  const url = request.url;
  const bodyObj = asRecord(request.body);

  if (url.endsWith("/TeamsUnifiedPresenceService") || url.endsWith("/unifiedPresenceService")) {
    return { kind: "presenceEvent", requestUrl: url, payload: bodyObj };
  }
  if (url.endsWith("/messaging")) {
    return { kind: "chatEvent", requestUrl: url, payload: bodyObj };
  }
  if (url.includes("/rosterUpdate") || url.includes("/convUpdate")) {
    return { kind: "rosterUpdate", requestUrl: url, payload: bodyObj };
  }
  if (url.includes("/end") || url.includes("/convEnd") || bodyObj.callEnd !== undefined) {
    return { kind: "callEnd", requestUrl: url, payload: bodyObj };
  }
  if (url.includes("/mediaRenegotiation") || bodyObj.mediaNegotiation !== undefined) {
    return { kind: "mediaRenegotiation", requestUrl: url, payload: bodyObj };
  }
  if (
    url.includes("/mediaAnswer") ||
    url.includes("/acceptance") ||
    bodyObj.callAcceptance !== undefined
  ) {
    return { kind: "mediaAnswer", requestUrl: url, payload: bodyObj };
  }
  if (
    url.includes("/localParticipantUpdate") ||
    url.includes("/addParticipantSuccess") ||
    url.includes("/addParticipantFailure") ||
    url.includes("/controlVideoStreaming") ||
    url.includes("/csrcInfo") ||
    url.includes("/dominantSpeakerInfo") ||
    url.includes("/updateMediaDescriptions") ||
    url.includes("/progress") ||
    url.includes("/redirection")
  ) {
    return { kind: "callUpdate", requestUrl: url, payload: bodyObj };
  }
  if (
    url.endsWith("/NGCallManagerWin") ||
    url.includes("/SkypeSpacesWeb") ||
    bodyObj.callNotification !== undefined
  ) {
    return { kind: "incomingCall", requestUrl: url, payload: bodyObj };
  }

  return { kind: "unknown", requestUrl: url, payload: request.body };
}

/** Builds a Registrar v2/v3 registration payload binding a Trouter surl path to a Teams endpoint. */
export function buildRegistrationPayload(options: {
  readonly appId: string;
  readonly templateKey: string;
  readonly path: string;
  readonly registrationId: string;
  readonly transportContext?: string;
}): Record<string, unknown> {
  return {
    clientDescription: {
      appId: options.appId,
      aesKey: "",
      languageId: "en-US",
      platform: "edge",
      templateKey: options.templateKey,
      platformUIVersion: TEAMS_CLIENT_VERSION,
    },
    registrationId: options.registrationId,
    nodeId: "",
    transports: {
      TROUTER: [
        {
          context: options.transportContext ?? "",
          path: options.path,
          ttl: REGISTRATION_TTL_SECONDS,
        },
      ],
    },
  };
}

interface NodeWebSocketConstructor {
  new (
    targetUrl: string,
    options?: { readonly headers?: Readonly<Record<string, string>> },
  ): TrouterSocketLike;
}

function defaultWebSocketFactory(
  url: string,
  headers: Readonly<Record<string, string>>,
): TrouterSocketLike {
  const WebSocketCtor = globalThis.WebSocket as NodeWebSocketConstructor;
  return new WebSocketCtor(url, { headers });
}

/** Manages a live Trouter v4 signaling WebSocket and Teams Registrar registrations. */
export class TrouterClient {
  readonly endpointId: string;
  private readonly callingRegistrationId: string;
  private readonly skypeToken: string;
  private readonly authToken: string | undefined;
  private readonly region: "global" | "eu";
  private readonly registrarUrl: string;
  private readonly shouldRegister: boolean;
  private readonly registerMessaging: boolean;
  private readonly onEvent: ((event: TrouterSignalEvent) => void) | undefined;
  private readonly onStateChange:
    | ((state: "connecting" | "connected" | "registered" | "closed") => void)
    | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly webSocketFactory: (
    url: string,
    headers: Readonly<Record<string, string>>,
  ) => TrouterSocketLike;

  private allocation: TrouterAllocation | null = null;
  private socket: TrouterSocketLike | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private commandCounter = 1;
  private connectionAttempt = 1;

  constructor(options: TrouterClientOptions) {
    this.skypeToken = options.skypeToken;
    this.authToken = options.authToken;
    this.endpointId = options.endpointId ?? NodeCrypto.randomUUID();
    this.callingRegistrationId = NodeCrypto.randomUUID();
    this.region = options.region ?? "global";
    this.registrarUrl = options.registrarUrl ?? DEFAULT_REGISTRAR_URL;
    this.shouldRegister = options.register ?? true;
    this.registerMessaging = options.registerMessaging ?? true;
    this.onEvent = options.onEvent;
    this.onStateChange = options.onStateChange;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
  }

  get currentAllocation(): TrouterAllocation | null {
    return this.allocation;
  }

  get isConnected(): boolean {
    if (this.socket === null || this.allocation === null) return false;
    return this.socket.readyState === undefined || this.socket.readyState === 1;
  }

  /** Allocates a Trouter v4 endpoint and surl without opening the WebSocket yet. */
  async allocate(): Promise<TrouterAllocation> {
    const baseUrl = this.region === "eu" ? EU_TROUTER_URL : GLOBAL_TROUTER_URL;
    const url = `${baseUrl}?epid=${encodeURIComponent(this.endpointId)}`;
    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "x-skypetoken": this.skypeToken,
        "Content-Length": "0",
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Trouter allocate failed (${response.status}): ${body.slice(0, 200)}`);
    }
    const raw = asRecord(await response.json());
    const socketio = asString(raw.socketio);
    const surl = asString(raw.surl);
    if (socketio.length === 0 || surl.length === 0) {
      throw new Error("Trouter allocate response missing socketio or surl.");
    }
    const rawConnectParams = asRecord(raw.connectparams);
    const connectparams: Record<string, string | number | undefined> = {};
    for (const [key, value] of Object.entries(rawConnectParams)) {
      if (typeof value === "string" || typeof value === "number") {
        connectparams[key] = value;
      }
    }
    const allocation: TrouterAllocation = {
      socketio: socketio.endsWith("/") ? socketio : `${socketio}/`,
      surl: surl.endsWith("/") ? surl : `${surl}/`,
      ccid: asString(raw.ccid),
      ttlSeconds: Number(raw.ttl) || REGISTRATION_TTL_SECONDS,
      connectparams,
    };
    this.allocation = allocation;
    return allocation;
  }

  private buildSocketIoQuery(allocation: TrouterAllocation): string {
    const params = new URLSearchParams();
    params.set("v", "v4");
    for (const [key, value] of Object.entries(allocation.connectparams)) {
      if (value !== undefined) params.set(key, String(value));
    }
    params.set(
      "tc",
      JSON.stringify({
        cv: TROUTER_TCCV,
        ua: "TeamsCDL",
        hr: "",
        v: TEAMS_CLIENT_VERSION,
      }),
    );
    params.set("con_num", `${Date.now()}_${this.connectionAttempt}`);
    params.set("t", String(Date.now()));
    this.connectionAttempt += 1;
    params.set("epid", this.endpointId);
    if (allocation.ccid.length > 0) {
      params.set("ccid", allocation.ccid);
    }
    params.set("auth", "true");
    params.set("timeout", "40");
    return params.toString();
  }

  /** Connects the Trouter WebSocket and registers calling + messaging endpoints with Registrar. */
  async connect(): Promise<TrouterAllocation> {
    this.stop();
    this.onStateChange?.("connecting");
    const allocation = await this.allocate();
    const query = this.buildSocketIoQuery(allocation);

    const handshakeRes = await this.fetchImpl(`${allocation.socketio}socket.io/1/?${query}`, {
      method: "GET",
      headers: {
        "X-Skypetoken": this.skypeToken,
      },
    });
    if (!handshakeRes.ok) {
      const body = await handshakeRes.text().catch(() => "");
      throw new Error(
        `Trouter Socket.IO handshake failed (${handshakeRes.status}): ${body.slice(0, 200)}`,
      );
    }
    const handshakeText = (await handshakeRes.text()).trim();
    const sessionId = handshakeText.split(":")[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      throw new Error(
        `Invalid Trouter Socket.IO handshake response: ${handshakeText.slice(0, 120)}`,
      );
    }

    const wsBase = allocation.socketio
      .replace(/^https:\/\//, "wss://")
      .replace(/^http:\/\//, "ws://");
    const wsUrl = `${wsBase}socket.io/1/websocket/${encodeURIComponent(sessionId)}?${query}`;
    const socket = this.webSocketFactory(wsUrl, {
      "X-Skypetoken": this.skypeToken,
    });
    this.socket = socket;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      socket.addEventListener("open", () => {
        if (!settled) {
          settled = true;
          this.onStateChange?.("connected");
          resolve();
        }
      });
      socket.addEventListener("error", (err) => {
        if (!settled) {
          settled = true;
          reject(err instanceof Error ? err : new Error("Trouter WebSocket connection failed."));
        }
      });
      socket.addEventListener("close", () => {
        this.clearTimers();
        if (this.socket === socket) {
          this.socket = null;
          this.allocation = null;
        }
        if (!settled) {
          settled = true;
          reject(new Error("Trouter WebSocket closed before open."));
        }
        this.onStateChange?.("closed");
      });
      socket.addEventListener("message", (event) => {
        const text = typeof event.data === "string" ? event.data : String(event.data ?? "");
        this.handleRawFrame(text);
      });
    });

    this.pingTimer = setInterval(() => {
      this.sendSequentialMessage({ name: "ping" });
    }, HEARTBEAT_INTERVAL_MS);

    if (this.shouldRegister) {
      this.refreshTimer = setInterval(() => {
        void this.registerEndpoints().catch(() => {});
      }, REGISTRATION_REFRESH_MS);
    }

    return allocation;
  }

  private registrationHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/javascript",
      "X-Skypetoken": this.skypeToken,
      "x-ms-migration": "True",
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }
    return headers;
  }

  /** Registers Enterprise Teams calling and optional CDL messaging endpoints with Registrar. */
  async registerEndpoints(): Promise<
    ReadonlyArray<{ readonly appId: string; readonly status: number }>
  > {
    const allocation = this.allocation;
    if (allocation === null) {
      throw new Error("Cannot register endpoints before Trouter allocation.");
    }

    const targets: Array<{
      readonly appId: string;
      readonly templateKey: string;
      readonly path: string;
      readonly registrationId: string;
    }> = [
      {
        appId: "NextGenCalling",
        templateKey: "DesktopNgc_2.3:SkypeNgc",
        path: `${allocation.surl}NGCallManagerWin`,
        registrationId: this.callingRegistrationId,
      },
      {
        appId: "SkypeSpacesWeb",
        templateKey: "SkypeSpacesWeb_2.3",
        path: `${allocation.surl}SkypeSpacesWeb`,
        registrationId: this.endpointId,
      },
    ];

    if (this.registerMessaging) {
      targets.push({
        appId: "TeamsCDLWebWorker",
        templateKey: "TeamsCDLWebWorker_2.1",
        path: allocation.surl,
        registrationId: this.endpointId,
      });
    }

    const headers = this.registrationHeaders();
    const results: Array<{ readonly appId: string; readonly status: number }> = [];
    for (const target of targets) {
      const res = await this.fetchImpl(this.registrarUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(buildRegistrationPayload(target)),
      });
      results.push({ appId: target.appId, status: res.status });
    }

    if (results.every((entry) => entry.status >= 200 && entry.status < 300)) {
      this.onStateChange?.("registered");
    }
    return results;
  }

  /** Deletes this client's Registrar registrations so dead endpoints do not receive ghost pushes. */
  async unregisterEndpoints(): Promise<
    ReadonlyArray<{ readonly id: string; readonly status: number }>
  > {
    const base = this.registrarUrl.replace(/\/+$/, "");
    const headers = this.registrationHeaders();
    const ids = [...new Set([this.callingRegistrationId, this.endpointId])];
    const results: Array<{ readonly id: string; readonly status: number }> = [];
    for (const id of ids) {
      const res = await this.fetchImpl(`${base}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers,
      });
      results.push({ id, status: res.status });
    }
    return results;
  }

  private sendSequentialMessage(payload: Record<string, unknown>): void {
    if (this.socket === null) return;
    const seq = this.commandCounter;
    this.commandCounter += 1;
    this.socket.send(`5:${seq}+::${JSON.stringify(payload)}`);
  }

  private sendEphemeralMessage(payload: Record<string, unknown>): void {
    if (this.socket === null) return;
    this.socket.send(`5:::${JSON.stringify(payload)}`);
  }

  private handleRawFrame(rawFrame: string): void {
    if (rawFrame.startsWith("1::")) {
      const allocation = this.allocation;
      if (allocation !== null) {
        const authHeaders: Record<string, string> = {
          "X-Ms-Test-User": "False",
          "X-MS-Migration": "True",
          "X-Skypetoken": this.skypeToken,
        };
        if (this.authToken) {
          authHeaders.Authorization = `Bearer ${this.authToken}`;
        }
        this.sendEphemeralMessage({
          name: "user.authenticate",
          args: [
            {
              headers: authHeaders,
              connectparams: allocation.connectparams,
            },
          ],
        });
        this.sendSequentialMessage({
          name: "user.activity",
          args: [{ state: "active", cv: `${generateCorrelationVector()}.0.1` }],
        });
        if (this.shouldRegister) {
          void this.registerEndpoints().catch(() => {});
        }
      }
      return;
    }

    if (rawFrame.startsWith("3:")) {
      const started = Date.now();
      const decoded = decodeTrouterFrame(rawFrame);
      if (decoded === null) {
        const idMatch = /"id"\s*:\s*(\d+)/.exec(rawFrame);
        if (idMatch?.[1]) {
          this.socket?.send(
            buildTrouterAckFrame(
              { id: Number(idMatch[1]), headers: {} },
              200,
              Date.now() - started,
            ),
          );
        }
        return;
      }
      const ack = buildTrouterAckFrame(decoded, 200, Date.now() - started);
      this.socket?.send(ack);
      this.onEvent?.(classifyTrouterEvent(decoded));
    }
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.refreshTimer !== null) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  /** Closes the Trouter WebSocket and stops heartbeat and registration timers. */
  stop(): void {
    this.clearTimers();
    this.allocation = null;
    if (this.socket !== null) {
      try {
        this.socket.close();
      } catch {}
      this.socket = null;
    }
  }
}
