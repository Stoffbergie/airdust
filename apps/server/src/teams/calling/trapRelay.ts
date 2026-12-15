// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- HTTP adapter for Teams TRAP TURN/STUN relay credentials.
import * as NodeCrypto from "node:crypto";

export interface IceServerConfig {
  readonly urls: ReadonlyArray<string>;
  readonly username?: string;
  readonly credential?: string;
}

export interface TrapRelayResult {
  readonly iceServers: ReadonlyArray<IceServerConfig>;
  readonly expiresInSeconds: number | null;
  readonly rawRelayCount: number;
}

export interface FetchTrapOptions {
  readonly skypeToken: string;
  readonly region?: "global" | "eu";
  readonly tokenUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_TRAP_TOKEN_URL = "https://teams.microsoft.com/trap/tokens";
const GLOBAL_STUN_URL = "stun:worldaz.relay.teams.microsoft.com:3478";
const EU_STUN_URL = "stun:euaz.relay.teams.microsoft.com:3478";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function generateTraceparent(): string {
  const traceId = NodeCrypto.randomBytes(16).toString("hex");
  const parentId = NodeCrypto.randomBytes(8).toString("hex");
  return `00-${traceId}-${parentId}-01`;
}

function collectRelayUrls(entry: Record<string, unknown>): ReadonlyArray<string> {
  const urls: Array<string> = [];
  if (Array.isArray(entry.urls)) {
    for (const item of entry.urls) {
      const value = asString(item);
      if (value.length > 0) urls.push(value);
    }
  } else if (typeof entry.urls === "string" && entry.urls.trim().length > 0) {
    urls.push(entry.urls.trim());
  }

  const host = asString(entry.hostname);
  if (host.length > 0) {
    const udpPort = typeof entry.udpPort === "number" ? entry.udpPort : 3478;
    const tcpPort = typeof entry.tcpPort === "number" ? entry.tcpPort : 443;
    urls.push(`turn:${host}:${udpPort}?transport=udp`);
    urls.push(`turns:${host}:${tcpPort}?transport=tcp`);
  }

  return [...new Set(urls)];
}

/** Parses a Microsoft TRAP token response into standard WebRTC RTCIceServer entries. */
export function parseTrapTokenPayload(
  payload: unknown,
  region: "global" | "eu" = "global",
): TrapRelayResult {
  const root = asRecord(payload);
  const topUsername = asString(root.username);
  const topPassword = asString(root.password);
  const expiresInSeconds = typeof root.expiresIn === "number" ? root.expiresIn : null;

  let relayList: ReadonlyArray<unknown> = [];
  if (Array.isArray(root.iceServers)) {
    relayList = root.iceServers;
  } else if (Array.isArray(root.relays)) {
    relayList = root.relays;
  }

  const servers: Array<IceServerConfig> = [];
  for (const rawRelay of relayList) {
    const relay = asRecord(rawRelay);
    const urls = collectRelayUrls(relay);
    if (urls.length === 0) continue;
    const username = asString(relay.username) || topUsername;
    const credential = asString(relay.credential || relay.password) || topPassword;
    servers.push({
      urls,
      ...(username.length > 0 ? { username } : {}),
      ...(credential.length > 0 ? { credential } : {}),
    });
  }

  const fallbackStun = region === "eu" ? EU_STUN_URL : GLOBAL_STUN_URL;
  const hasFallback = servers.some((server) => server.urls.includes(fallbackStun));
  if (!hasFallback) {
    servers.push({ urls: [fallbackStun] });
  }

  return {
    iceServers: servers,
    expiresInSeconds,
    rawRelayCount: relayList.length,
  };
}

/** Fetches TURN/STUN relay credentials from Microsoft Teams TRAP using a Skype token. */
export async function fetchTrapIceServers(options: FetchTrapOptions): Promise<TrapRelayResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const tokenUrl = options.tokenUrl ?? DEFAULT_TRAP_TOKEN_URL;
  const region = options.region ?? "global";

  const response = await fetchFn(tokenUrl, {
    method: "GET",
    headers: {
      "X-Skypetoken": options.skypeToken,
      "api-version": "2",
      traceparent: generateTraceparent(),
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`TRAP relay token request failed (${response.status}): ${body.slice(0, 200)}`);
  }

  const payload = await response.json();
  return parseTrapTokenPayload(payload, region);
}
