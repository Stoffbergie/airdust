// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off globalRandom:off globalTimers:off -- WebSocket adapter for Microsoft Teams Trouter v4 real-time push.
import * as NodeCrypto from "node:crypto";

import { isTrustedTeamsServiceUrl, type TeamsApiClient } from "./TeamsApi.ts";
import {
  asRecord,
  asString,
  parseSocketIoFrame,
  parseSocketIoHandshake,
  parseTeamsEventPayload,
  type TrouterDomainEvent,
} from "./teamsMessageParser.ts";

const TROUTER_ALLOCATE_URL = "https://go.trouter.teams.microsoft.com/v4/a";
const TEAMS_WEB_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TROUTER_CLIENT_INFO = JSON.stringify({
  cv: "2024.1.1",
  ua: "TeamsWeb",
  hr: "",
  v: "1.0.0",
});

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const STABLE_SESSION_MS = 15_000;
const HANDSHAKE_TIMEOUT_MS = 15_000;

export function computeReconnectDelayMs(attempt: number, randomUnit = Math.random()): number {
  const clampedAttempt = Math.max(0, Math.min(attempt, 10));
  const base = Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** clampedAttempt);
  const jitter = Math.floor(base * 0.2 * Math.max(0, Math.min(randomUnit, 1)));
  return Math.min(MAX_BACKOFF_MS, base + jitter);
}

export interface WebSocketLike {
  readonly readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  addEventListener: (type: string, listener: (event: unknown) => void) => void;
}

export interface TrouterClientOptions {
  readonly apiClient: TeamsApiClient;
  readonly onEvents: (events: ReadonlyArray<TrouterDomainEvent>) => void;
  readonly onConnectionChange: (connected: boolean) => void;
  readonly onVerified?: () => void;
  readonly onMessageLoss?: () => void;
  readonly conversationTitleLookup?: (conversationId: string) => string | null;
  readonly fetchImpl?: typeof fetch;
  readonly createWebSocket?: (url: string) => WebSocketLike;
  readonly allocateUrl?: string;
}

interface TrouterAllocation {
  readonly ccid: string;
  readonly socketioBase: string;
  readonly surl: string;
  readonly connectParams: Record<string, string>;
  readonly ttlSeconds: number;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.endsWith("/") ? rawUrl : `${rawUrl}/`;
}

function toWebSocketUrl(httpUrl: string): string {
  if (httpUrl.startsWith("https://")) return `wss://${httpUrl.slice("https://".length)}`;
  if (httpUrl.startsWith("http://")) return `ws://${httpUrl.slice("http://".length)}`;
  return httpUrl;
}

function extractMessageData(event: unknown): string {
  const record = asRecord(event);
  const data = record.data;
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
  }
  return "";
}

/** Persistent Microsoft Teams Trouter v4 WebSocket client with exponential backoff reconnect. */
export class TrouterClient {
  private readonly apiClient: TeamsApiClient;
  private readonly onEvents: (events: ReadonlyArray<TrouterDomainEvent>) => void;
  private readonly onConnectionChange: (connected: boolean) => void;
  private readonly onVerified: (() => void) | undefined;
  private readonly onMessageLoss: (() => void) | undefined;
  private readonly conversationTitleLookup: ((conversationId: string) => string | null) | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly createWebSocket: (url: string) => WebSocketLike;
  private readonly allocateUrl: string;
  private readonly epid = NodeCrypto.randomUUID();

  private stopped = false;
  private started = false;
  private immediateReconnect = false;
  private connectCount = 0;
  private activeSocket: WebSocketLike | null = null;
  private activeAbort: AbortController | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  private sleepResolve: (() => void) | null = null;

  constructor(options: TrouterClientOptions) {
    this.apiClient = options.apiClient;
    this.onEvents = options.onEvents;
    this.onConnectionChange = options.onConnectionChange;
    this.onVerified = options.onVerified;
    this.onMessageLoss = options.onMessageLoss;
    this.conversationTitleLookup = options.conversationTitleLookup;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.createWebSocket = options.createWebSocket ?? ((url) => new WebSocket(url));
    this.allocateUrl = options.allocateUrl ?? TROUTER_ALLOCATE_URL;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    void this.runLoop();
  }

  private interruptActive(reason: string): void {
    this.activeAbort?.abort();
    this.activeAbort = null;
    if (this.activeSocket !== null) {
      try {
        this.activeSocket.close(1000, reason);
      } catch {}
      this.activeSocket = null;
    }
    if (this.sleepTimer !== null) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    if (this.sleepResolve !== null) {
      this.sleepResolve();
      this.sleepResolve = null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.immediateReconnect = false;
    this.interruptActive("Client stopped");
    this.onConnectionChange(false);
  }

  reconnectNow(): void {
    if (!this.started || this.stopped) return;
    this.immediateReconnect = true;
    this.interruptActive("Reconnect requested");
  }

  private waitInterruptible(ms: number): Promise<void> {
    if (this.stopped || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.sleepResolve = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.sleepResolve = null;
        resolve();
      }, ms);
    });
  }

  private async runLoop(): Promise<void> {
    let attempt = 0;
    while (!this.stopped) {
      let establishedAt: number | null = null;
      try {
        await this.connectOnce(() => {
          establishedAt = Date.now();
        });
      } catch {}
      if (this.stopped) break;
      if (this.immediateReconnect) {
        this.immediateReconnect = false;
        attempt = 0;
        continue;
      }
      const connectedDuration = establishedAt !== null ? Date.now() - establishedAt : 0;
      if (connectedDuration >= STABLE_SESSION_MS) {
        attempt = 0;
      } else {
        attempt += 1;
      }
      const delayMs = computeReconnectDelayMs(attempt);
      await this.waitInterruptible(delayMs);
    }
  }

  private async allocateSession(
    skypeToken: string,
    conNum: string,
    signal: AbortSignal,
  ): Promise<TrouterAllocation> {
    const corId = NodeCrypto.randomUUID();
    const params = new URLSearchParams({
      epid: this.epid,
      cor_id: corId,
      con_num: conNum,
      tc: TROUTER_CLIENT_INFO,
    });
    const response = await this.fetchImpl(`${this.allocateUrl}?${params.toString()}`, {
      method: "POST",
      headers: {
        "X-Skypetoken": skypeToken,
        "User-Agent": TEAMS_WEB_UA,
        Origin: "https://teams.microsoft.com",
        Referer: "https://teams.microsoft.com/",
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(HANDSHAKE_TIMEOUT_MS)]),
    });
    if (!response.ok) {
      throw new Error(`Trouter allocation failed (${response.status})`);
    }
    const payload = asRecord(await response.json());
    const ccid = asString(payload.ccid).trim();
    const socketio = asString(payload.socketio).trim();
    const surl = asString(payload.surl).trim();
    if (ccid.length === 0 || socketio.length === 0 || surl.length === 0) {
      throw new Error("Trouter allocation missing ccid, socketio, or surl");
    }
    if (
      this.allocateUrl === TROUTER_ALLOCATE_URL &&
      (!isTrustedTeamsServiceUrl(socketio) || !isTrustedTeamsServiceUrl(surl))
    ) {
      throw new Error("Trouter allocation returned untrusted service URL");
    }
    const rawParams = asRecord(payload.connectparams);
    const connectParams: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawParams)) {
      if (typeof value === "string" && value.length > 0) {
        connectParams[key] = value;
      }
    }
    const ttlSeconds = typeof payload.ttl === "number" && payload.ttl > 0 ? payload.ttl : 86_400;
    return {
      ccid,
      socketioBase: normalizeBaseUrl(socketio),
      surl,
      connectParams,
      ttlSeconds,
    };
  }

  private async connectOnce(onEstablished: () => void): Promise<void> {
    const abort = new AbortController();
    this.activeAbort = abort;
    const session = await this.apiClient.ensureSession();
    if (this.stopped) return;

    this.connectCount += 1;
    const conNum = `${this.connectCount}_1`;
    const allocation = await this.allocateSession(session.skypeToken, conNum, abort.signal);
    if (this.stopped) return;

    const queryParams = new URLSearchParams({
      v: "v4",
      ...allocation.connectParams,
      ccid: allocation.ccid,
      tc: TROUTER_CLIENT_INFO,
      con_num: conNum,
      epid: this.epid,
      auth: "true",
      timeout: "40",
    });

    const handshakeRes = await this.fetchImpl(
      `${allocation.socketioBase}socket.io/1/?${queryParams.toString()}`,
      {
        method: "GET",
        headers: {
          "X-Skypetoken": session.skypeToken,
          "User-Agent": TEAMS_WEB_UA,
          Origin: "https://teams.microsoft.com",
        },
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(HANDSHAKE_TIMEOUT_MS)]),
      },
    );
    if (!handshakeRes.ok) {
      throw new Error(`Trouter Socket.IO handshake failed (${handshakeRes.status})`);
    }
    const handshake = parseSocketIoHandshake(await handshakeRes.text());
    if (handshake === null) {
      throw new Error("Invalid Trouter Socket.IO handshake response");
    }
    if (this.stopped) return;

    const wsUrl = `${toWebSocketUrl(allocation.socketioBase)}socket.io/1/websocket/${encodeURIComponent(handshake.sessionId)}?${queryParams.toString()}`;
    const socket = this.createWebSocket(wsUrl);
    this.activeSocket = socket;

    await new Promise<void>((resolve) => {
      let finished = false;
      let opened = false;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      let renewalTimer: ReturnType<typeof setInterval> | null = null;
      let lastActivityMs = Date.now();
      let registered = false;
      let verified = false;

      const markVerified = () => {
        if (verified || finished || this.stopped) return;
        verified = true;
        this.onVerified?.();
      };

      const openTimeoutTimer = setTimeout(() => {
        if (!opened && !finished) {
          try {
            socket.close(1001, "Open timeout");
          } catch {}
          finish();
        }
      }, HANDSHAKE_TIMEOUT_MS);

      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(openTimeoutTimer);
        if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
        if (renewalTimer !== null) clearInterval(renewalTimer);
        if (this.activeSocket === socket) this.activeSocket = null;
        this.onConnectionChange(false);
        resolve();
      };

      const sendSafe = (frame: string) => {
        if (socket.readyState === 1) {
          try {
            socket.send(frame);
          } catch {}
        }
      };

      const ensureRegistered = async () => {
        if (registered || finished || this.stopped) return;
        registered = true;
        try {
          await this.apiClient.registerTrouterEndpoint({
            surl: allocation.surl,
            epid: this.epid,
            ttlSeconds: allocation.ttlSeconds,
          });
        } catch {
          try {
            socket.close(1011, "Trouter registration failed");
          } catch {}
          finish();
          return;
        }
        if (finished || this.stopped) return;
        onEstablished();
        this.onConnectionChange(true);

        const heartbeatMs = Math.max(15, handshake.heartbeatTimeoutSeconds - 10) * 1000;
        const staleTimeoutMs = Math.max(60, handshake.heartbeatTimeoutSeconds * 2) * 1000;
        heartbeatTimer = setInterval(() => {
          if (Date.now() - lastActivityMs > staleTimeoutMs) {
            try {
              socket.close(1001, "Heartbeat timeout");
            } catch {}
            finish();
            return;
          }
          sendSafe("2::");
        }, heartbeatMs);

        const renewalMs =
          Math.max(300, Math.min(Math.floor(allocation.ttlSeconds / 2), 1_800)) * 1000;
        renewalTimer = setInterval(() => {
          void this.apiClient
            .registerTrouterEndpoint({
              surl: allocation.surl,
              epid: this.epid,
              ttlSeconds: allocation.ttlSeconds,
            })
            .catch(() => {
              try {
                socket.close(1011, "Registration renewal failed");
              } catch {}
              finish();
            });
        }, renewalMs);
      };

      socket.addEventListener("open", () => {
        opened = true;
        clearTimeout(openTimeoutTimer);
        lastActivityMs = Date.now();
        void ensureRegistered();
      });

      socket.addEventListener("message", (event) => {
        lastActivityMs = Date.now();
        const raw = extractMessageData(event);
        if (raw.length === 0) return;
        const frame = parseSocketIoFrame(raw);
        if (frame.kind === "heartbeat") {
          sendSafe("2::");
          return;
        }
        if (frame.kind === "connect") {
          void ensureRegistered();
          return;
        }
        if (frame.kind === "disconnect") {
          try {
            socket.close(1000, "Server disconnect");
          } catch {}
          finish();
          return;
        }
        if (frame.kind === "event") {
          if (frame.name === "trouter.connected") {
            markVerified();
          } else if (frame.name === "trouter.message_loss") {
            this.onMessageLoss?.();
          }
          return;
        }
        if (frame.kind === "message") {
          markVerified();
          const messageId = frame.payload.id;
          if (messageId !== undefined && messageId !== null) {
            sendSafe(
              `3:::${JSON.stringify({ id: messageId, status: 200, headers: {}, body: "" })}`,
            );
          } else if (frame.ackId !== null) {
            sendSafe(`6:::${frame.ackId}+[]`);
          }
          const bodySource = frame.payload.body !== undefined ? frame.payload.body : frame.payload;
          const domainEvents = parseTeamsEventPayload({
            payload: bodySource,
            tenantId: session.tenantId,
            selfMri: session.selfMri,
            conversationTitleLookup: this.conversationTitleLookup,
          });
          if (domainEvents.length > 0) {
            this.onEvents(domainEvents);
          }
        }
      });

      socket.addEventListener("error", () => {
        finish();
      });

      socket.addEventListener("close", () => {
        finish();
      });
    });
  }
}
