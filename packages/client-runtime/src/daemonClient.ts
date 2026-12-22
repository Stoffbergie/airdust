// @effect-diagnostics globalFetch:off globalTimers:off
/** Error message of every request the background service did not answer. */
export const DAEMON_UNREACHABLE_MESSAGE = "Airdust’s background service is not responding";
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

const revisionListeners = new Set<(revision: number) => void>();

function reportRevision(revision: number | null | undefined): void {
  if (revision === null || revision === undefined) return;
  for (const listener of revisionListeners) listener(revision);
}

/** Invokes a typed RPC method and also returns the store revision its answer was read at. */
export async function callDaemonRpcAtRevision(
  method: string,
  params: Record<string, unknown> = {},
  baseUrl = "/api",
): Promise<{ readonly result: unknown; readonly revision: number }> {
  const token = resolveEmbeddedUiToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers["x-airdust-ui-token"] = token;
  }
  const request = { method: "POST", headers, body: JSON.stringify({ method, params }) };
  const payload = await fetch(`${baseUrl}/rpc`, request)
    .then((response) => response.json() as Promise<DaemonRpcEnvelope<unknown>>)
    .catch(() => {
      throw new Error(DAEMON_UNREACHABLE_MESSAGE);
    });
  if (!payload.ok) {
    throw new Error(payload.error ?? `Daemon RPC ${method} failed`);
  }
  reportRevision(payload.revision);
  return { result: payload.result, revision: payload.revision ?? 0 };
}

/** Invokes a typed RPC method against `airdustd` over `/api/rpc`. */
export async function callDaemonRpc<TResult>(
  method: string,
  params: Record<string, unknown> = {},
  baseUrl = "/api",
): Promise<TResult> {
  return (await callDaemonRpcAtRevision(method, params, baseUrl)).result as TResult;
}

/** Checks daemon health over `/api/health`. */
export async function fetchDaemonHealth(baseUrl = "/api"): Promise<DaemonHealth> {
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) {
    throw new Error(`Daemon health check failed (${String(response.status)})`);
  }
  const health = (await response.json()) as DaemonHealth;
  reportRevision(health.revision);
  return health;
}

/**
 * Callbacks for following the daemon. `onRevision` receives the store revision with every RPC
 * answer, every change and every (re)connect; numbering starts over when the daemon restarts.
 */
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
  const watchForSilence = () => {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => handlers.onConnectionChange(false), EVENTS_SILENCE_LIMIT_MS);
  };
  const noteActivity = () => {
    handlers.onConnectionChange(true);
    watchForSilence();
  };
  const connect = () => {
    watchForSilence();
    source = new EventSource(eventsUrl);
    source.onopen = noteActivity;
    source.addEventListener("ping", noteActivity);
    source.onmessage = (event: MessageEvent<string>) => {
      noteActivity();
      reportRevision(readRevision(event.data));
    };
    source.onerror = () => {
      handlers.onConnectionChange(false);
      if (source.readyState === EventSource.CLOSED) {
        clearTimeout(silenceTimer);
        retryTimer = setTimeout(connect, EVENTS_RETRY_DELAY_MS);
      }
    };
  };
  revisionListeners.add(handlers.onRevision);
  connect();
  return () => {
    revisionListeners.delete(handlers.onRevision);
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    source.close();
  };
}
