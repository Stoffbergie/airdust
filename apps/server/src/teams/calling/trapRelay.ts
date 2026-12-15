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
  readonly tokenCount: number;
}

export interface FetchTrapOptions {
  readonly skypeToken: string;
  readonly region?: string;
  readonly tokenUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_TRAP_TOKEN_URL = "https://teams.microsoft.com/trap/tokens";
const GLOBAL_RELAY_HOST = "worldaz.relay.teams.microsoft.com";
const EU_RELAY_HOST = "euaz.relay.teams.microsoft.com";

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

function relayHostForRegion(region: string | undefined): string {
  const normalized = (region ?? "").trim().toLowerCase();
  if (normalized === "eu" || normalized === "emea" || normalized.startsWith("eu")) {
    return EU_RELAY_HOST;
  }
  return GLOBAL_RELAY_HOST;
}

/** Parses a live Microsoft Teams TRAP /trap/tokens response into standard WebRTC RTCIceServer entries. */
export function parseTrapTokenPayload(payload: unknown, region?: string): TrapRelayResult {
  const root = asRecord(payload);
  const relayHost = relayHostForRegion(region);
  const expiresInSeconds = typeof root.expires === "number" ? root.expires : null;
  const rawTokens = Array.isArray(root.tokens) ? root.tokens : [];
  const servers: Array<IceServerConfig> = [];

  for (const rawEntry of rawTokens) {
    const entry = asRecord(rawEntry);
    const username = asString(entry.username);
    const credential = asString(entry.password);
    if (username.length === 0 || credential.length === 0) continue;
    servers.push({
      urls: [
        `turn:${relayHost}:3478?transport=udp`,
        `turns:${relayHost}:443?transport=tcp`,
        `turn:${GLOBAL_RELAY_HOST}:3478?transport=udp`,
      ],
      username,
      credential,
    });
  }

  servers.push({ urls: [`stun:${relayHost}:3478`] });

  return {
    iceServers: servers,
    expiresInSeconds,
    tokenCount: rawTokens.length,
  };
}

/** Fetches TURN/STUN relay credentials from Microsoft Teams TRAP using a Skype token. */
export async function fetchTrapIceServers(options: FetchTrapOptions): Promise<TrapRelayResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const tokenUrl = options.tokenUrl ?? DEFAULT_TRAP_TOKEN_URL;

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
  return parseTrapTokenPayload(payload, options.region);
}
