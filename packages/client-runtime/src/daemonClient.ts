// @effect-diagnostics globalFetch:off globalTimers:off
const DAEMON_UNREACHABLE_MESSAGE = "Airdust’s background service is not responding";
const EVENTS_RETRY_DELAY_MS = 1000;
const EVENTS_SILENCE_LIMIT_MS = 20_000;

/** Response envelope returned by `airdustd` `/api/rpc`. */
export interface DaemonRpcEnvelope<TResult> {
  readonly ok: boolean;
  readonly result?: TResult;
  readonly revision?: number;
  readonly error?: string;
}

/** Health response returned by `airdustd` `/api/health`. */
export interface DaemonHealth {
  readonly ok: boolean;
  readonly version: string;
  readonly mode: "live" | "local-fixtures";
  readonly allowSend: boolean;
  readonly revision: number;
}

function resolveEmbeddedUiToken(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const token = (window as { readonly __AIRDUST_UI_TOKEN__?: unknown }).__AIRDUST_UI_TOKEN__;
  return typeof token === "string" && token.length > 0 ? token : undefined;
}

/** Invokes a typed RPC method against `airdustd` over `/api/rpc`. */
export async function callDaemonRpc<TResult>(
  method: string,
  params: Record<string, unknown> = {},
  baseUrl = "/api",
): Promise<TResult> {
  const token = resolveEmbeddedUiToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers["x-airdust-ui-token"] = token;
  }
  const request = { method: "POST", headers, body: JSON.stringify({ method, params }) };
  const payload = await fetch(`${baseUrl}/rpc`, request)
    .then((response) => response.json() as Promise<DaemonRpcEnvelope<TResult>>)
    .catch(() => {
      throw new Error(DAEMON_UNREACHABLE_MESSAGE);
    });
  if (!payload.ok) {
    throw new Error(payload.error ?? `Daemon RPC ${method} failed`);
  }
  return payload.result as TResult;
}

/** Checks daemon health over `/api/health`. */
export async function fetchDaemonHealth(baseUrl = "/api"): Promise<DaemonHealth> {
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) {
    throw new Error(`Daemon health check failed (${String(response.status)})`);
  }
  return (await response.json()) as DaemonHealth;
}

/** Callbacks for the live event stream; the current revision is delivered on every (re)connect. */
export interface DaemonEventHandlers {
  readonly onRevision: (revision: number) => void;
  readonly onConnectionChange: (connected: boolean) => void;
}

function readRevision(data: string): number | null {
  try {
    const parsed = JSON.parse(data) as { readonly revision?: number };
    return parsed.revision ?? null;
  } catch {
    return null;
  }
}

/** Subscribes to live revision push events from `airdustd` and reconnects until unsubscribed. */
export function subscribeDaemonEvents(handlers: DaemonEventHandlers, baseUrl = "/api"): () => void {
  const token = resolveEmbeddedUiToken();
  const eventsUrl =
    token !== undefined
      ? `${baseUrl}/events?uiToken=${encodeURIComponent(token)}`
      : `${baseUrl}/events`;
  let source: EventSource;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  const reconnectAfterSilence = () => {
    handlers.onConnectionChange(false);
    source.close();
    connect();
  };
  const noteActivity = () => {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(reconnectAfterSilence, EVENTS_SILENCE_LIMIT_MS);
  };
  const connect = () => {
    noteActivity();
    source = new EventSource(eventsUrl);
    source.onopen = () => handlers.onConnectionChange(true);
    source.addEventListener("ping", noteActivity);
    source.onmessage = (event: MessageEvent<string>) => {
      noteActivity();
      const revision = readRevision(event.data);
      if (revision !== null) handlers.onRevision(revision);
    };
    source.onerror = () => {
      handlers.onConnectionChange(false);
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(silenceTimer);
        retryTimer = setTimeout(connect, EVENTS_RETRY_DELAY_MS);
      }
    };
  };
  connect();
  return () => {
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    source.close();
  };
}
