// @effect-diagnostics globalFetch:off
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
  const response = await fetch(`${baseUrl}/rpc`, {
    method: "POST",
    headers,
    body: JSON.stringify({ method, params }),
  });
  const payload = (await response.json()) as DaemonRpcEnvelope<TResult>;
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error ?? `Daemon RPC ${method} failed (${String(response.status)})`);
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

/** Subscribes to live revision push events from `airdustd` over Server-Sent Events (`/api/events`). */
export function subscribeDaemonEvents(
  onRevision: (revision: number) => void,
  baseUrl = "/api",
): () => void {
  if (typeof EventSource === "undefined") {
    return () => {};
  }
  const token = resolveEmbeddedUiToken();
  const eventsUrl =
    token !== undefined
      ? `${baseUrl}/events?uiToken=${encodeURIComponent(token)}`
      : `${baseUrl}/events`;
  const source = new EventSource(eventsUrl);
  source.onmessage = (event: MessageEvent<string>) => {
    try {
      const parsed = JSON.parse(event.data) as { readonly revision?: number };
      if (typeof parsed.revision === "number") {
        onRevision(parsed.revision);
      }
    } catch {
      void 0;
    }
  };
  return () => {
    source.close();
  };
}
